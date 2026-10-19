import { Injectable } from '@nestjs/common';

import { Database, type Queryable } from '../database/database.service';
import type { NormalizedScheduleEntry } from '../modules/schedule/schedule-entry-validator';
import type { ScheduleEntryRow } from './rows';
import { allRows, asObjectId, asObjectIds, firstRow, newObjectId } from './sql';

const COLUMNS = `id AS "_id", request_id, date, type, period, note, v AS "__v",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Mảng song song cho `unnest`: ghi nhiều ngày bằng một câu lệnh. */
function entryArrays(entries: NormalizedScheduleEntry[]) {
  return [
    entries.map(() => newObjectId()),
    entries.map((entry) => entry.date),
    entries.map((entry) => entry.type),
    entries.map((entry) => entry.period),
    entries.map((entry) => entry.note ?? null),
  ];
}

const INSERT_ENTRIES = `
  INSERT INTO schedule_entries (id, request_id, date, type, period, note)
  SELECT t.id, $1::text, t.date, t.type, t.period, t.note
    FROM unnest($2::text[], $3::timestamptz[], $4::text[], $5::text[], $6::text[])
         AS t(id, date, type, period, note)
   ORDER BY t.date`;

/** Toàn bộ truy vấn bảng `schedule_entries`. */
@Injectable()
export class ScheduleEntryRepository {
  constructor(private readonly database: Database) {}

  /** Entry của các đơn, theo ngày tăng dần. */
  async listByRequests(requestIds: string[]): Promise<ScheduleEntryRow[]> {
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM schedule_entries
          WHERE request_id = ANY($1::text[]) ORDER BY date, id`,
        [asObjectIds(requestIds)],
      ),
    );
  }

  /** Entry của các đơn rơi vào khoảng [start, end), theo ngày tăng dần. */
  async listByRequestsInRange(
    requestIds: string[],
    start: Date,
    end: Date,
  ): Promise<ScheduleEntryRow[]> {
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM schedule_entries
          WHERE request_id = ANY($1::text[]) AND date >= $2 AND date < $3
          ORDER BY date, id`,
        [asObjectIds(requestIds), start, end],
      ),
    );
  }

  findByRequests(requestIds: string[]): Promise<ScheduleEntryRow[]> {
    return this.listByRequests(requestIds);
  }

  async findByRequest(
    requestId: string,
    tx?: Queryable,
  ): Promise<ScheduleEntryRow[]> {
    const key = asObjectId(requestId);
    if (!key) return [];
    return allRows(
      await (tx ?? this.database).query(
        `SELECT ${COLUMNS} FROM schedule_entries WHERE request_id = $1 ORDER BY date, id`,
        [key],
      ),
    );
  }

  /** Entry remote của đơn, dùng để ghi chấm công. */
  async findRemote(
    requestId: string,
    tx: Queryable,
  ): Promise<ScheduleEntryRow[]> {
    return allRows(
      await tx.query(
        `SELECT ${COLUMNS} FROM schedule_entries
          WHERE request_id = $1 AND type = 'remote' ORDER BY date, id`,
        [asObjectId(requestId)],
      ),
    );
  }

  /** Một entry bất kỳ rơi vào các ngày đã cho; null nếu không có ngày nào trùng. */
  async findOverlap(
    requestIds: string[],
    dates: Date[],
    tx: Queryable,
  ): Promise<ScheduleEntryRow | null> {
    return firstRow(
      await tx.query(
        `SELECT ${COLUMNS} FROM schedule_entries
          WHERE request_id = ANY($1::text[]) AND date = ANY($2::timestamptz[]) LIMIT 1`,
        [asObjectIds(requestIds), dates],
      ),
    );
  }

  /** Nhân viên có lịch làm tại văn phòng vào `date` trong các đơn này không. */
  async findOfficeEntry(
    requestIds: string[],
    date: Date,
  ): Promise<ScheduleEntryRow | null> {
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM schedule_entries
          WHERE request_id = ANY($1::text[]) AND date = $2 AND type = 'office' LIMIT 1`,
        [asObjectIds(requestIds), date],
      ),
    );
  }

  async insertForRequest(
    requestId: string,
    entries: NormalizedScheduleEntry[],
    tx: Queryable,
  ): Promise<void> {
    if (entries.length === 0) return;
    const [ids, ...columns] = entryArrays(entries);
    await tx.query(INSERT_ENTRIES, [requestId, ids, ...columns]);
  }

  /** Ghi đè các ngày mới (giữ id của ngày đã có), rồi xóa những ngày không còn trong lịch. */
  async replace(
    requestId: string,
    replacement: NormalizedScheduleEntry[],
    tx: Queryable,
  ): Promise<void> {
    const key = asObjectId(requestId);
    if (replacement.length > 0) {
      const [ids, ...columns] = entryArrays(replacement);
      await tx.query(
        `${INSERT_ENTRIES}
         ON CONFLICT (request_id, date) DO UPDATE
           SET type = EXCLUDED.type, period = EXCLUDED.period,
               note = EXCLUDED.note, updated_at = now()`,
        [key, ids, ...columns],
      );
    }
    await tx.query(
      `DELETE FROM schedule_entries
        WHERE request_id = $1 AND date <> ALL($2::timestamptz[])`,
      [key, replacement.map((entry) => entry.date)],
    );
  }

  async deleteByRequest(requestId: string, tx: Queryable): Promise<void> {
    await tx.query(`DELETE FROM schedule_entries WHERE request_id = $1`, [
      asObjectId(requestId),
    ]);
  }

  /** Số entry theo (ngày, loại) của các đơn đã cho, theo ngày tăng dần. */
  async heatmap(
    requestIds: string[],
    range: { start: Date; end: Date } | null,
  ): Promise<
    Array<{ _id: Date; stats: Array<{ type: string; count: number }> }>
  > {
    const result = await this.database.query<{
      date: Date;
      type: string;
      count: number;
    }>(
      `SELECT date, type, count(*)::int AS count FROM schedule_entries
        WHERE request_id = ANY($1::text[])
          AND ($2::timestamptz IS NULL OR (date >= $2 AND date < $3))
        GROUP BY date, type ORDER BY date, type`,
      [asObjectIds(requestIds), range?.start ?? null, range?.end ?? null],
    );
    const days: Array<{
      _id: Date;
      stats: Array<{ type: string; count: number }>;
    }> = [];
    for (const row of result.rows) {
      const last = days.at(-1);
      const stat = { type: row.type, count: row.count };
      if (last && last._id.getTime() === row.date.getTime()) {
        last.stats.push(stat);
      } else {
        days.push({ _id: row.date, stats: [stat] });
      }
    }
    return days;
  }
}
