import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { AttendanceRecordRepository } from '../../repositories/attendance-record.repository';
import type { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import type { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import type { UserClientService } from '../user-client/user-client.service';
import { ScheduleEntryStore } from './schedule-entry-store';
import { ScheduleReviewService } from './schedule-review.service';

const session = { id: 'session' };
const inTransaction = jest.fn((work: (s: unknown) => Promise<unknown>) =>
  work(session),
);

function build(
  requests: Record<string, unknown>,
  entries: Record<string, unknown>,
  attendance: Record<string, unknown> = {},
) {
  const requestRepo = requests as unknown as ScheduleRequestRepository;
  const entryRepo = entries as unknown as ScheduleEntryRepository;
  return new ScheduleReviewService(
    requestRepo,
    entryRepo,
    attendance as unknown as AttendanceRecordRepository,
    new ScheduleEntryStore(requestRepo, entryRepo),
    {} as UserClientService,
  );
}

const anyDate: unknown = expect.any(Date);

describe('ScheduleReviewService - thay thế lịch', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-08-24T03:00:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  const requestId = '507f1f77bcf86cd799439011';
  const dto = {
    entries: [
      {
        date: '2026-08-24T00:00:00.000Z',
        type: 'office' as const,
        period: 'full_day' as const,
        note: 'Họp nhóm',
      },
      {
        date: '2026-08-25T00:00:00.000Z',
        type: 'remote' as const,
        period: 'morning' as const,
      },
    ],
  };

  function createService(replace: jest.Mock) {
    const requests = {
      inTransaction,
      touch: jest.fn().mockResolvedValue(undefined),
      activeLegacyIds: jest.fn().mockResolvedValue([]),
      findById: jest.fn().mockResolvedValue({
        _id: requestId,
        week_start: new Date('2026-08-24T00:00:00.000Z'),
        month: '2026-08',
        status: 'pending',
      }),
    };
    const entries = {
      findByRequest: jest.fn().mockResolvedValue([]),
      replace,
    };
    return { service: build(requests, entries), requests };
  }

  it('ghi vào đơn để tuần tự hoá rồi thay toàn bộ lịch bằng entry đã chuẩn hoá', async () => {
    const replace = jest.fn().mockResolvedValue(undefined);
    const { service, requests } = createService(replace);

    await expect(service.update(requestId, dto)).resolves.toEqual({
      success: true,
      message: 'Updated successfully',
    });

    expect(requests.touch).toHaveBeenCalledWith(requestId, session);
    expect(replace).toHaveBeenCalledWith(
      requestId,
      [
        {
          date: new Date(dto.entries[0].date),
          type: 'office',
          period: 'full_day',
          note: 'Họp nhóm',
        },
        expect.objectContaining({
          date: new Date(dto.entries[1].date),
          type: 'remote',
          period: 'morning',
        }),
      ],
      session,
    );
    expect(requests.touch.mock.invocationCallOrder[0]).toBeLessThan(
      replace.mock.invocationCallOrder[0],
    );
  });

  it('báo lỗi hệ thống khi thay lịch thất bại', async () => {
    const { service } = createService(
      jest.fn().mockRejectedValue(new Error('db error')),
    );

    await expect(service.update(requestId, dto)).rejects.toMatchObject({
      status: 500,
    });
  });
});

describe('ScheduleReviewService - duyệt lịch và đồng bộ chấm công', () => {
  const requestId = '507f1f77bcf86cd799439011';
  const employeeId = '507f1f77bcf86cd799439012';
  const admin: AuthenticatedUser = {
    _id: '507f1f77bcf86cd799439013',
    role: 'admin',
  };
  const remoteDate = new Date('2026-08-25T00:00:00.000Z');
  const remote = [{ date: remoteDate, type: 'remote', period: 'morning' }];

  function createApprovalService(options?: {
    initialStatus?: 'pending' | 'approved';
    creditRemoteDays?: jest.Mock;
  }) {
    const request = {
      _id: requestId,
      employee_id: employeeId,
      week_start: new Date('2026-08-24T00:00:00.000Z'),
      month: '2026-08',
      status: options?.initialStatus ?? 'pending',
    };
    const approved = { ...request, status: 'approved' };
    const requests = {
      inTransaction,
      findById: jest.fn().mockResolvedValue(request),
      approve: jest.fn().mockResolvedValue(approved),
    };
    const entries = { findRemote: jest.fn().mockResolvedValue(remote) };
    const attendance = {
      creditRemoteDays:
        options?.creditRemoteDays ?? jest.fn().mockResolvedValue(undefined),
      dropScheduleRecords: jest.fn().mockResolvedValue(undefined),
    };
    return {
      service: build(requests, entries, attendance),
      requests,
      entries,
      attendance,
      approved,
    };
  }

  it('chuyển trạng thái pending bằng điều kiện atomic rồi ghi chấm công remote', async () => {
    const { service, requests, entries, attendance, approved } =
      createApprovalService();

    await expect(service.approve(requestId, admin)).resolves.toEqual({
      success: true,
      message: 'Approved successfully',
    });

    expect(requests.approve).toHaveBeenCalledWith(
      requestId,
      'pending',
      admin._id,
      session,
    );
    expect(entries.findRemote).toHaveBeenCalledWith(requestId, session);
    expect(attendance.creditRemoteDays).toHaveBeenCalledWith(
      approved,
      remote,
      session,
    );
    expect(attendance.dropScheduleRecords).toHaveBeenCalledWith(
      approved,
      expect.objectContaining({
        start: anyDate,
        end: anyDate,
      }),
      [remoteDate],
      session,
    );
    expect(requests.approve.mock.invocationCallOrder[0]).toBeLessThan(
      attendance.creditRemoteDays.mock.invocationCallOrder[0],
    );
  });

  it('không duyệt đơn đã bị từ chối hoặc không tồn tại', async () => {
    const { service, requests, attendance } = createApprovalService();
    requests.findById.mockResolvedValue({ _id: requestId, status: 'rejected' });

    await expect(service.approve(requestId, admin)).rejects.toMatchObject({
      status: 400,
    });
    expect(requests.approve).not.toHaveBeenCalled();
    expect(attendance.creditRemoteDays).not.toHaveBeenCalled();
  });

  it('retry một lịch đã duyệt để sửa chấm công còn thiếu mà không duyệt lại', async () => {
    const creditRemoteDays = jest
      .fn()
      .mockRejectedValueOnce(new Error('db error'))
      .mockResolvedValueOnce(undefined);
    const { service, requests, attendance } = createApprovalService({
      initialStatus: 'approved',
      creditRemoteDays,
    });

    await expect(service.approve(requestId, admin)).rejects.toMatchObject({
      status: 500,
    });
    await expect(service.approve(requestId, admin)).resolves.toMatchObject({
      success: true,
    });

    expect(requests.approve).toHaveBeenCalledTimes(2);
    expect(requests.approve).toHaveBeenLastCalledWith(
      requestId,
      'approved',
      admin._id,
      session,
    );
    expect(attendance.creditRemoteDays).toHaveBeenCalledTimes(2);
    expect(attendance.dropScheduleRecords).toHaveBeenCalledTimes(1);
  });
});
