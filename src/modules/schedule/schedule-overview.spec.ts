import { buildMonthlyOverview } from './schedule-overview';

describe('buildMonthlyOverview', () => {
  const requests = [
    { _id: 'r1', month: '2026-10', status: 'approved' },
    {
      _id: 'r2',
      week_start: new Date('2026-09-28T00:00:00.000Z'),
      status: 'rejected',
      reject_reason: 'Trùng ca',
    },
    { _id: 'r3', month: '2026-09', status: 'pending' },
  ];
  const entries = [
    {
      _id: 'e1',
      request_id: 'r1',
      date: new Date('2026-10-05T00:00:00.000Z'),
      type: 'office',
      period: 'full_day',
    },
    {
      _id: 'e2',
      request_id: 'r1',
      date: new Date('2026-10-06T00:00:00.000Z'),
      type: 'remote',
      period: 'morning',
    },
    {
      _id: 'e3',
      request_id: 'r1',
      date: new Date('2026-10-07T00:00:00.000Z'),
      type: 'leave',
      period: 'afternoon',
    },
    {
      _id: 'e4',
      request_id: 'r2',
      date: new Date('2026-10-08T00:00:00.000Z'),
      type: 'office',
    },
  ];

  it('counts a full day as two sessions and a half day as one', () => {
    const { stats } = buildMonthlyOverview('2026-10', requests, entries);

    expect(stats.office_sessions).toBe(2);
    expect(stats.remote_sessions).toBe(1);
    expect(stats.leave_sessions).toBe(1);
    expect(stats.day_off_sessions).toBe(0);
  });

  it('registers office and remote sessions, ignoring leave and rejected requests', () => {
    const { stats } = buildMonthlyOverview('2026-10', requests, entries);

    expect(stats.registered_sessions).toBe(3);
    expect(stats.approved_sessions).toBe(3);
    expect(stats.approved_work_days).toBe(2);
  });

  it('counts only the requests that own entries in the month, by status', () => {
    const { stats } = buildMonthlyOverview('2026-10', requests, entries);

    expect(stats).toMatchObject({
      pending_requests: 0,
      approved_requests: 1,
      rejected_requests: 1,
    });
  });

  it('decorates each entry with its request status and defaults the period', () => {
    const { month, entries: calendar } = buildMonthlyOverview(
      '2026-10',
      requests,
      entries,
    );

    expect(month).toBe('2026-10');
    expect(calendar).toHaveLength(4);
    expect(calendar[0]).toMatchObject({
      _id: 'e1',
      schedule_request_id: 'r1',
      month: '2026-10',
      request_status: 'approved',
      period: 'full_day',
    });
    expect(calendar[3]).toMatchObject({
      _id: 'e4',
      request_status: 'rejected',
      reject_reason: 'Trùng ca',
      period: 'full_day',
      week_start: new Date('2026-09-28T00:00:00.000Z'),
    });
  });

  it('treats an entry whose request is unknown as pending', () => {
    const { entries: calendar } = buildMonthlyOverview(
      '2026-10',
      [],
      [entries[0]],
    );

    expect(calendar[0].request_status).toBe('pending');
  });

  it('returns zeroed statistics for an empty month', () => {
    expect(buildMonthlyOverview('2026-10', requests, [])).toEqual({
      month: '2026-10',
      entries: [],
      stats: {
        registered_sessions: 0,
        approved_sessions: 0,
        office_sessions: 0,
        remote_sessions: 0,
        leave_sessions: 0,
        day_off_sessions: 0,
        approved_work_days: 0,
        pending_requests: 0,
        approved_requests: 0,
        rejected_requests: 0,
      },
    });
  });
});
