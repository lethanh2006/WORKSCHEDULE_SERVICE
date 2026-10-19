import { BadRequestException } from '@nestjs/common';

import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { AttendanceRecordRepository } from '../../repositories/attendance-record.repository';
import type { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import type { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import type { PolicyService } from '../policy/policy.service';
import type { UserClientService } from '../user-client/user-client.service';
import { ScheduleEntryStore } from './schedule-entry-store';
import { normalizeScheduleEntries } from './schedule-entry-validator';
import { ScheduleReviewService } from './schedule-review.service';
import { ScheduleService } from './schedule.service';

const employee: AuthenticatedUser = {
  _id: '507f1f77bcf86cd799439011',
  role: 'user',
};
const day = (date: string) => ({
  date,
  type: 'office' as const,
  period: 'full_day' as const,
  note: '',
});
const policy = {
  registration_start: new Date('2026-10-01T00:00:00+07:00'),
  registration_end: new Date('2026-10-31T23:59:59+07:00'),
  locked: false,
};

const session = { id: 'session' };

function harness(existingEntries: object[] = []) {
  const requests = {
    inTransaction: jest.fn((work: (s: unknown) => Promise<unknown>) =>
      work(session),
    ),
    findByEmployeeMonth: jest.fn().mockResolvedValue(null),
    activeLegacyIds: jest.fn().mockResolvedValue([]),
    buildPending: jest
      .fn()
      .mockImplementation(
        ({ employeeId, month }: { employeeId: string; month: string }) => ({
          _id: 'monthly-id',
          employee_id: employeeId,
          month,
        }),
      ),
    save: jest.fn().mockResolvedValue(undefined),
    touch: jest.fn().mockResolvedValue(undefined),
    findById: jest.fn().mockResolvedValue({
      _id: 'monthly-id',
      employee_id: employee._id,
      month: '2026-10',
      status: 'pending',
    }),
    findOwned: jest.fn().mockResolvedValue(null),
    resubmit: jest
      .fn()
      .mockResolvedValue({ _id: 'monthly-id', status: 'pending' }),
    remove: jest.fn().mockResolvedValue(undefined),
    list: jest.fn().mockResolvedValue([]),
  };
  const entries = {
    findByRequest: jest.fn().mockResolvedValue(existingEntries),
    findByRequests: jest.fn().mockResolvedValue([]),
    findOverlap: jest.fn().mockResolvedValue(null),
    insertForRequest: jest.fn().mockResolvedValue(undefined),
    replace: jest.fn().mockResolvedValue(undefined),
    deleteByRequest: jest.fn().mockResolvedValue(undefined),
  };
  const policies = { getActivePolicy: jest.fn().mockResolvedValue(policy) };
  const users = { enrichRows: jest.fn() };
  const requestRepo = requests as unknown as ScheduleRequestRepository;
  const entryRepo = entries as unknown as ScheduleEntryRepository;
  const entryStore = new ScheduleEntryStore(requestRepo, entryRepo);
  const service = new ScheduleService(
    requestRepo,
    entryRepo,
    entryStore,
    policies as unknown as PolicyService,
  );
  const review = new ScheduleReviewService(
    requestRepo,
    entryRepo,
    {} as AttendanceRecordRepository,
    entryStore,
    users as unknown as UserClientService,
  );
  return { service, review, requests, entries, policies, users };
}

describe('Lịch tháng - phạm vi và ngày Việt Nam', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-01T03:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('tạo đủ 31 ngày trong một yêu cầu tháng', async () => {
    const { service, entries, requests } = harness();
    const result = await service.create(
      {
        month: '2026-10',
        entries: Array.from({ length: 31 }, (_, i) =>
          day(`2026-10-${String(i + 1).padStart(2, '0')}`),
        ),
      },
      employee,
    );
    expect(result.data.month).toBe('2026-10');
    expect(
      (entries.insertForRequest.mock.calls[0] as unknown[])[1],
    ).toHaveLength(31);
    expect(requests.save).toHaveBeenCalledTimes(1);
  });

  it.each(['user', 'admin'])(
    'vai trò %s không vượt policy đang khóa hoặc tháng đang mở',
    async (role) => {
      const { service, policies, entries } = harness();
      await expect(
        service.create(
          { month: '2026-11', entries: [day('2026-11-01')] },
          { ...employee, role },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      policies.getActivePolicy.mockResolvedValue({ ...policy, locked: true });
      await expect(
        service.create(
          { month: '2026-10', entries: [day('2026-10-01')] },
          { ...employee, role },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(entries.insertForRequest).not.toHaveBeenCalled();
    },
  );

  it('không tạo trùng yêu cầu tháng', async () => {
    const { service, requests, entries } = harness();
    requests.findByEmployeeMonth.mockResolvedValue({ _id: 'existing' });
    await expect(
      service.create(
        { month: '2026-10', entries: [day('2026-10-01')] },
        employee,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(entries.insertForRequest).not.toHaveBeenCalled();
  });

  it('không đăng ký chồng ngày thuộc lịch tuần cũ', async () => {
    const { service, requests, entries } = harness();
    requests.activeLegacyIds.mockResolvedValue(['legacy-id']);
    entries.findOverlap.mockResolvedValue({ date: '2026-10-01' });
    await expect(
      service.create(
        { month: '2026-10', entries: [day('2026-10-01')] },
        employee,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(entries.insertForRequest).not.toHaveBeenCalled();
  });

  it('khóa ngày hôm qua ngay lúc qua 00:00 Việt Nam dù UTC chưa đổi ngày', async () => {
    jest.setSystemTime(new Date('2026-10-01T17:00:00Z'));
    const { service, entries } = harness();
    await expect(
      service.create(
        { month: '2026-10', entries: [day('2026-10-01')] },
        employee,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(entries.insertForRequest).not.toHaveBeenCalled();
    await expect(
      service.create(
        { month: '2026-10', entries: [day('2026-10-02')] },
        employee,
      ),
    ).resolves.toMatchObject({ success: true });
  });

  it.each(['sửa', 'xóa', 'thêm'])(
    'admin không được %s ngày đã qua',
    async (operation) => {
      jest.setSystemTime(new Date('2026-10-05T03:00:00Z'));
      const { review, entries } = harness(
        operation === 'thêm' ? [] : [day('2026-10-04')],
      );
      const replacement =
        operation === 'xóa'
          ? [day('2026-10-05')]
          : [{ ...day('2026-10-04'), note: 'Thay đổi' }, day('2026-10-05')];
      await expect(
        review.update('monthly-id', { entries: replacement }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(entries.replace).not.toHaveBeenCalled();
    },
  );

  it('gửi lại giữ nguyên ngày quá khứ và cho sửa ngày còn lại', async () => {
    jest.setSystemTime(new Date('2026-10-05T03:00:00Z'));
    const { service, requests, entries } = harness([day('2026-10-04')]);
    requests.findOwned.mockResolvedValue({
      _id: 'monthly-id',
      month: '2026-10',
      employee_id: employee._id,
      status: 'rejected',
    });
    await expect(
      service.resubmit(
        'monthly-id',
        { entries: [day('2026-10-04'), day('2026-10-05')] },
        employee,
      ),
    ).resolves.toMatchObject({ success: true });
    expect(entries.replace).toHaveBeenCalledTimes(1);
  });

  it('không xóa cả yêu cầu khi có ngày quá khứ', async () => {
    jest.setSystemTime(new Date('2026-10-05T03:00:00Z'));
    const { review, entries, requests } = harness([day('2026-10-04')]);
    await expect(review.remove('monthly-id')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(entries.deleteByRequest).not.toHaveBeenCalled();
    expect(requests.remove).not.toHaveBeenCalled();
  });

  it('từ chối ngày khác tháng, ngày trùng, ngày không tồn tại và tháng sai định dạng', () => {
    for (const [month, entries] of [
      ['2026-10', [day('2026-10-29'), day('2026-11-02')]],
      ['2026-10', [day('2026-10-01'), day('2026-10-01')]],
      ['2026-02', [day('2026-02-29')]],
      ['2026-13', [day('2026-12-01')]],
    ] as const)
      expect(normalizeScheduleEntries(entries, month).entries).toBeUndefined();
    expect(
      normalizeScheduleEntries([day('2028-02-29')], '2028-02').entries,
    ).toHaveLength(1);
  });

  it('danh sách tháng trả entry của từng nhân viên cho bảng lịch admin', async () => {
    const { review, requests, entries, users } = harness();
    requests.list.mockResolvedValue([{ _id: 'a' }, { _id: 'b' }]);
    entries.findByRequests.mockResolvedValue([
      { ...day('2026-10-07'), request_id: 'b' },
    ]);
    users.enrichRows.mockResolvedValue([{ _id: 'a' }, { _id: 'b' }]);

    const result = await review.getAll({ month: '2026-10' }, {} as never);

    expect(result.data[0].entries).toEqual([]);
    expect(result.data[1].entries).toEqual([
      { ...day('2026-10-07'), request_id: 'b' },
    ]);
    expect(requests.list).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'month', month: '2026-10' }),
      undefined,
    );
  });
});
