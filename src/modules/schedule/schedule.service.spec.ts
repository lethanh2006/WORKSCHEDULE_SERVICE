import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import type { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import type { PolicyService } from '../policy/policy.service';
import { ScheduleEntryStore } from './schedule-entry-store';
import { ScheduleService } from './schedule.service';

const session = { id: 'session' };
const inTransaction = jest.fn((work: (s: unknown) => Promise<unknown>) =>
  work(session),
);

function build(
  requests: Record<string, unknown>,
  entries: Record<string, unknown>,
  policies: Record<string, unknown> = {},
) {
  const requestRepo = requests as unknown as ScheduleRequestRepository;
  const entryRepo = entries as unknown as ScheduleEntryRepository;
  return new ScheduleService(
    requestRepo,
    entryRepo,
    new ScheduleEntryStore(requestRepo, entryRepo),
    policies as unknown as PolicyService,
  );
}

describe('ScheduleService - lịch cá nhân', () => {
  it('đọc requests và entries theo batch, không phụ thuộc User Service', async () => {
    const employeeId = '507f1f77bcf86cd799439012';
    const firstRequestId = '507f1f77bcf86cd799439021';
    const secondRequestId = '507f1f77bcf86cd799439022';
    const requestRows = [
      {
        _id: firstRequestId,
        employee_id: employeeId,
        week_start: new Date('2026-09-01T00:00:00.000Z'),
        month: '2026-09',
        status: 'pending',
      },
      {
        _id: secondRequestId,
        employee_id: employeeId,
        week_start: new Date('2026-08-25T00:00:00.000Z'),
        status: 'approved',
      },
    ];
    const entryRows = [
      {
        _id: '507f1f77bcf86cd799439031',
        request_id: firstRequestId,
        date: new Date('2026-09-02T00:00:00.000Z'),
        type: 'office',
      },
      {
        _id: '507f1f77bcf86cd799439032',
        request_id: secondRequestId,
        date: new Date('2026-08-26T00:00:00.000Z'),
        type: 'remote',
      },
    ];
    const requests = {
      listForEmployee: jest.fn().mockResolvedValue(requestRows),
    };
    const entries = { listByRequests: jest.fn().mockResolvedValue(entryRows) };
    const service = build(requests, entries);

    await expect(
      service.getMine({}, { _id: employeeId, role: 'user' }),
    ).resolves.toEqual({
      success: true,
      data: [
        { ...requestRows[0], entries: [entryRows[0]] },
        { ...requestRows[1], entries: [entryRows[1]] },
      ],
    });
    expect(requests.listForEmployee).toHaveBeenCalledWith(employeeId, {
      kind: 'all',
    });
    expect(entries.listByRequests).toHaveBeenCalledWith([
      firstRequestId,
      secondRequestId,
    ]);
  });

  it('không query entries khi người dùng chưa có lịch', async () => {
    const requests = { listForEmployee: jest.fn().mockResolvedValue([]) };
    const entries = { listByRequests: jest.fn() };
    const service = build(requests, entries);

    await expect(
      service.getMine({}, { _id: '507f1f77bcf86cd799439012', role: 'user' }),
    ).resolves.toEqual({ success: true, data: [] });
    expect(entries.listByRequests).not.toHaveBeenCalled();
  });
});

describe('ScheduleService - nhân viên gửi lại lịch bị từ chối', () => {
  const requestId = '507f1f77bcf86cd799439021';
  const employee: AuthenticatedUser = {
    _id: '507f1f77bcf86cd799439022',
    role: 'user',
  };
  const weekStart = new Date('2026-08-31T00:00:00.000Z');
  const dto = {
    entries: [
      {
        date: '2026-08-31T00:00:00.000Z',
        type: 'office' as const,
        period: 'full_day' as const,
        note: 'Đã điều chỉnh',
      },
    ],
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-08-24T03:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createResubmitService(options?: {
    request?: object | null;
    policy?: object;
    resubmitted?: object | null;
  }) {
    const rejected = {
      _id: requestId,
      employee_id: employee._id,
      week_start: weekStart,
      month: '2026-08',
      status: 'rejected',
      reject_reason: 'Cần sửa lịch',
      reviewed_by: '507f1f77bcf86cd799439023',
      reviewed_at: new Date('2026-08-23T00:00:00.000Z'),
    };
    const resubmitted = {
      ...rejected,
      status: 'pending',
      reject_reason: undefined,
      reviewed_by: undefined,
      reviewed_at: undefined,
    };
    const requests = {
      inTransaction,
      activeLegacyIds: jest.fn().mockResolvedValue([]),
      findOwned: jest
        .fn()
        .mockResolvedValue(
          options?.request === undefined ? rejected : options.request,
        ),
      resubmit: jest
        .fn()
        .mockResolvedValue(
          options?.resubmitted === undefined
            ? resubmitted
            : options.resubmitted,
        ),
    };
    const entries = {
      findByRequest: jest.fn().mockResolvedValue([]),
      replace: jest.fn().mockResolvedValue(undefined),
    };
    const policies = {
      getActivePolicy: jest.fn().mockResolvedValue(
        options?.policy ?? {
          locked: false,
          registration_start: new Date('2026-08-01T00:00:00.000Z'),
          registration_end: new Date('2026-08-31T16:59:59.999Z'),
        },
      ),
    };
    const service = build(requests, entries, policies);

    return { service, requests, entries, policies, rejected, resubmitted };
  }

  it('thay lịch, reset metadata duyệt và chuyển rejected về pending', async () => {
    const { service, requests, entries, policies, resubmitted } =
      createResubmitService();

    await expect(service.resubmit(requestId, dto, employee)).resolves.toEqual({
      success: true,
      message: 'Resubmitted successfully',
      data: resubmitted,
    });

    expect(requests.findOwned).toHaveBeenCalledWith(
      requestId,
      employee._id,
      session,
    );
    expect(policies.getActivePolicy).toHaveBeenCalledTimes(1);
    expect(entries.replace).toHaveBeenCalledTimes(1);
    expect(requests.resubmit).toHaveBeenCalledWith(
      requestId,
      employee._id,
      session,
    );
    expect(entries.replace.mock.invocationCallOrder[0]).toBeLessThan(
      requests.resubmit.mock.invocationCallOrder[0],
    );
  });

  it('không cho gửi lại lịch không thuộc nhân viên', async () => {
    const { service, requests, entries, policies } = createResubmitService({
      request: null,
    });

    await expect(
      service.resubmit(requestId, dto, employee),
    ).rejects.toMatchObject({ code: 'SCHEDULE_REQUEST_NOT_FOUND' });
    expect(policies.getActivePolicy).not.toHaveBeenCalled();
    expect(entries.replace).not.toHaveBeenCalled();
    expect(requests.resubmit).not.toHaveBeenCalled();
  });

  it('chỉ cho gửi lại request đang ở trạng thái rejected', async () => {
    const { service, requests, entries } = createResubmitService({
      request: {
        _id: requestId,
        employee_id: employee._id,
        week_start: weekStart,
        month: '2026-08',
        status: 'pending',
      },
    });

    await expect(
      service.resubmit(requestId, dto, employee),
    ).rejects.toMatchObject({ code: 'SCHEDULE_NOT_REJECTED' });
    expect(entries.replace).not.toHaveBeenCalled();
    expect(requests.resubmit).not.toHaveBeenCalled();
  });

  it('giữ nguyên request khi policy đang khóa', async () => {
    const { service, requests, entries } = createResubmitService({
      policy: {
        locked: true,
        registration_start: new Date('2026-08-01T00:00:00.000Z'),
        registration_end: new Date('2026-08-31T16:59:59.999Z'),
      },
    });

    await expect(
      service.resubmit(requestId, dto, employee),
    ).rejects.toMatchObject({ code: 'REGISTRATION_CLOSED' });
    expect(entries.replace).not.toHaveBeenCalled();
    expect(requests.resubmit).not.toHaveBeenCalled();
  });

  it('không cập nhật request nếu entries gửi lại không hợp lệ', async () => {
    const { service, requests, entries, policies } = createResubmitService();
    const invalidDto = {
      entries: [
        {
          ...dto.entries[0],
          date: '2026-09-14T00:00:00.000Z',
        },
      ],
    };

    await expect(
      service.resubmit(requestId, invalidDto, employee),
    ).rejects.toMatchObject({ code: 'SCHEDULE_ENTRIES_INVALID' });
    expect(policies.getActivePolicy).not.toHaveBeenCalled();
    expect(entries.replace).not.toHaveBeenCalled();
    expect(requests.resubmit).not.toHaveBeenCalled();
  });

  it('báo lỗi khi đơn đã đổi trạng thái giữa chừng', async () => {
    const { service } = createResubmitService({ resubmitted: null });

    await expect(
      service.resubmit(requestId, dto, employee),
    ).rejects.toMatchObject({ code: 'SCHEDULE_ALREADY_PROCESSED' });
  });
});
