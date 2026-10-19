import type { AttendanceRecordRepository } from '../../repositories/attendance-record.repository';
import type { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import type { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import type { PolicyService } from '../policy/policy.service';
import type { UserClientService } from '../user-client/user-client.service';
import { ScheduleEntryStore } from './schedule-entry-store';
import { ScheduleReviewService } from './schedule-review.service';
import { ScheduleService } from './schedule.service';

describe('Lưu lịch và chấm công trong cùng transaction', () => {
  const employee = { _id: 'employee-id', role: 'user' };
  const admin = { _id: 'admin-id', role: 'admin' };
  const requestId = 'request-id';
  const original = {
    date: new Date('2026-10-06T00:00:00Z'),
    type: 'office',
    period: 'full_day',
  };
  const replacement = {
    entries: [
      {
        date: '2026-10-06',
        type: 'remote' as const,
        period: 'morning' as const,
      },
    ],
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-05T03:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  // Kho trong bộ nhớ có ngữ nghĩa transaction: mọi ghi nằm trên bản chụp và chỉ được
  // giữ lại khi transaction hoàn tất; ghi ngoài transaction là lỗi.
  function harness(status: string, failAt: 'transition' | 'attendance') {
    let committed = {
      request: {
        _id: requestId,
        employee_id: employee._id,
        month: '2026-10',
        status,
      },
      entries: [structuredClone(original)],
    };
    let snapshot: typeof committed | null = null;
    const session = { id: 'session' };
    const state = (used: unknown) => {
      expect(used).toBe(session);
      if (!snapshot) throw new Error('Ghi dữ liệu ngoài transaction');
      return snapshot;
    };
    const transactions = {
      begin: jest.fn(),
      rollback: jest.fn(),
    };
    const requests = {
      inTransaction: jest.fn(async (work: (s: unknown) => Promise<unknown>) => {
        transactions.begin();
        snapshot = structuredClone(committed);
        try {
          const result = await work(session);
          committed = snapshot;
          return result;
        } catch (error) {
          transactions.rollback();
          throw error;
        } finally {
          snapshot = null;
        }
      }),
      findById: jest.fn((_id: string, used: unknown) =>
        structuredClone(state(used).request),
      ),
      findOwned: jest.fn((_id: string, _employee: string, used: unknown) =>
        structuredClone(state(used).request),
      ),
      activeLegacyIds: jest.fn((_employee: string, used: unknown) => {
        state(used);
        return [];
      }),
      touch: jest.fn((_id: string, used: unknown) => {
        state(used);
      }),
      resubmit: jest.fn((_id: string, _employee: string, used: unknown) => {
        const data = state(used);
        if (failAt === 'transition') return null;
        data.request.status = 'pending';
        return structuredClone(data.request);
      }),
      approve: jest.fn(
        (_id: string, _status: string, _reviewer: string, used: unknown) => {
          const data = state(used);
          if (failAt === 'transition') return null;
          data.request.status = 'approved';
          return structuredClone(data.request);
        },
      ),
    };
    const entries = {
      findByRequest: jest.fn((_id: string, used: unknown) =>
        structuredClone(state(used).entries),
      ),
      findRemote: jest.fn((_id: string, used: unknown) =>
        structuredClone(
          state(used).entries.filter((entry) => entry.type === 'remote'),
        ),
      ),
      replace: jest.fn((_id: string, _entries: unknown, used: unknown) => {
        state(used).entries = [
          { ...original, type: 'remote', period: 'morning' },
        ];
      }),
    };
    const attendance = {
      creditRemoteDays: jest.fn((_request: unknown, _days: unknown, used) => {
        state(used);
        throw new Error('Mất kết nối khi lưu chấm công');
      }),
      dropScheduleRecords: jest.fn(
        (_request: unknown, _range: unknown, _keep: unknown, used) => {
          state(used);
          throw new Error('Mất kết nối khi lưu chấm công');
        },
      ),
    };
    const policies = {
      getActivePolicy: jest.fn().mockResolvedValue({
        locked: false,
        registration_start: new Date('2026-10-01T00:00:00+07:00'),
        registration_end: new Date('2026-10-31T23:59:59+07:00'),
      }),
    };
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
      attendance as unknown as AttendanceRecordRepository,
      entryStore,
      {} as UserClientService,
    );
    return {
      service,
      review,
      transactions,
      entries,
      requests,
      committed: () => committed,
    };
  }

  it('gửi lại không ghi đè ngày khi điều kiện chuyển rejected sang pending thất bại', async () => {
    const { service, transactions, entries, committed } = harness(
      'rejected',
      'transition',
    );
    await expect(
      service.resubmit(requestId, replacement, employee),
    ).rejects.toMatchObject({ status: 400 });
    expect(entries.replace).toHaveBeenCalledTimes(1);
    expect(committed().entries).toEqual([original]);
    expect(committed().request.status).toBe('rejected');
    expect(transactions.rollback).toHaveBeenCalledTimes(1);
  });

  it('duyệt lỗi chấm công không để lại trạng thái approved', async () => {
    const { review, transactions, requests, committed } = harness(
      'pending',
      'attendance',
    );
    await expect(review.approve(requestId, admin)).rejects.toMatchObject({
      status: 500,
    });
    expect(requests.approve).toHaveBeenCalledTimes(1);
    expect(committed().request.status).toBe('pending');
    expect(transactions.rollback).toHaveBeenCalledTimes(1);
  });

  it('sửa lịch đã duyệt lỗi chấm công giữ nguyên các ngày đã lưu', async () => {
    const { review, transactions, committed } = harness(
      'approved',
      'attendance',
    );
    await expect(review.update(requestId, replacement)).rejects.toMatchObject({
      status: 500,
    });
    expect(committed().entries).toEqual([original]);
    expect(committed().request.status).toBe('approved');
    expect(transactions.rollback).toHaveBeenCalledTimes(1);
  });
});
