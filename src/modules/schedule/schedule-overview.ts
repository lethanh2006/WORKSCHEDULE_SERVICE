interface OverviewRequest {
  _id: unknown;
  month?: string;
  week_start?: Date;
  status: string;
  reject_reason?: string;
}

interface OverviewEntry {
  _id: unknown;
  request_id: unknown;
  date: Date | string;
  type: string;
  period?: string;
  note?: string;
}

interface CalendarEntry {
  type: string;
  period: string;
  date: Date | string;
  request_status: string;
  schedule_request_id: unknown;
}

const WORKING_TYPES = ['office', 'remote'];

/** Một ngày đủ tính 2 buổi, buổi sáng hoặc buổi chiều tính 1 buổi. */
function sessions(rows: Array<{ period?: string }>): number {
  return rows.reduce(
    (sum, entry) =>
      sum + (entry.period === 'full_day' || !entry.period ? 2 : 1),
    0,
  );
}

export function buildMonthlyOverview(
  month: string,
  requests: OverviewRequest[],
  entries: OverviewEntry[],
) {
  const byId = new Map(
    requests.map((request) => [String(request._id), request]),
  );
  const calendarEntries = entries.map((entry) => {
    const request = byId.get(String(entry.request_id));
    return {
      _id: entry._id,
      schedule_request_id: entry.request_id,
      week_start: request?.week_start,
      month: request?.month,
      request_status: request?.status ?? 'pending',
      reject_reason: request?.reject_reason,
      date: entry.date,
      type: entry.type,
      period: entry.period ?? 'full_day',
      note: entry.note,
    };
  });
  const active = calendarEntries.filter(
    (entry) => entry.request_status !== 'rejected',
  );
  const approved = calendarEntries.filter(
    (entry) => entry.request_status === 'approved',
  );
  const working = (rows: CalendarEntry[]) =>
    rows.filter((entry) => WORKING_TYPES.includes(entry.type));
  const sessionsByType = (rows: CalendarEntry[], type: string) =>
    sessions(rows.filter((entry) => entry.type === type));
  const relevant = new Set(
    calendarEntries.map((entry) => String(entry.schedule_request_id)),
  );
  const requestCounts = requests
    .filter((request) => relevant.has(String(request._id)))
    .reduce<Record<string, number>>((result, request) => {
      result[request.status] = (result[request.status] ?? 0) + 1;
      return result;
    }, {});

  return {
    month,
    entries: calendarEntries,
    stats: {
      registered_sessions: sessions(working(active)),
      approved_sessions: sessions(working(approved)),
      office_sessions: sessionsByType(approved, 'office'),
      remote_sessions: sessionsByType(approved, 'remote'),
      leave_sessions: sessionsByType(approved, 'leave'),
      day_off_sessions: sessionsByType(approved, 'day_off'),
      approved_work_days: new Set(
        working(approved).map((entry) =>
          new Date(entry.date).toISOString().slice(0, 10),
        ),
      ).size,
      pending_requests: requestCounts.pending ?? 0,
      approved_requests: requestCounts.approved ?? 0,
      rejected_requests: requestCounts.rejected ?? 0,
    },
  };
}
