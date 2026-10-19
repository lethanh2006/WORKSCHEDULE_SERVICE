import { Injectable } from '@nestjs/common';

import { Database, type Queryable } from '../database/database.service';
import { remoteTimes } from '../modules/schedule/schedule-period';
import type { AttendanceRecordRow, DateRange, WorkPeriod } from './rows';
import { allRows, asObjectId, firstRow, newObjectId, Params } from './sql';

const COLUMNS = `id AS "_id", employee_id, date, schedule_type, check_in_at,
  check_out_at, source, schedule_request_id, check_in_token_id,
  check_out_token_id, v AS "__v", created_at AS "createdAt", updated_at AS "updatedAt"`;

interface ScheduleOwner {
  _id: string;
  employee_id: string;
  month?: string;
}

function rangeClauses(range: DateRange, params: Params): string[] {
  return [
    ...(range.from ? [`date >= ${params.add(range.from)}`] : []),
    ...(range.to ? [`date <= ${params.add(range.to)}`] : []),
  ];
}

/** Toàn bộ truy vấn bảng `attendance_records`. */
@Injectable()
export class AttendanceRecordRepository {
  constructor(private readonly database: Database) {}

  /**
   * Ghi chấm công remote cho các ngày của đơn (giờ theo buổi). Đơn tuần cũ không có
   * month thì không gắn `schedule_request_id`.
   */
  async creditRemoteDays(
    request: ScheduleOwner,
    remote: Array<{ date: Date; period: WorkPeriod }>,
    tx: Queryable,
  ): Promise<void> {
    if (remote.length === 0) return;
    const times = remote.map((entry) => remoteTimes(entry.date, entry.period));
    await tx.query(
      `INSERT INTO attendance_records
         (id, employee_id, date, schedule_type, check_in_at, check_out_at, source, schedule_request_id)
       SELECT t.id, $1::text, t.date, 'remote', t.check_in, t.check_out, 'schedule', $2::text
         FROM unnest($3::text[], $4::timestamptz[], $5::timestamptz[], $6::timestamptz[])
              AS t(id, date, check_in, check_out)
        ORDER BY t.date
       ON CONFLICT (employee_id, date, source) DO UPDATE
         SET schedule_type = 'remote',
             check_in_at = EXCLUDED.check_in_at,
             check_out_at = EXCLUDED.check_out_at,
             schedule_request_id = COALESCE(EXCLUDED.schedule_request_id, attendance_records.schedule_request_id),
             updated_at = now()`,
      [
        asObjectId(request.employee_id),
        request.month ? asObjectId(request._id) : null,
        remote.map(() => newObjectId()),
        remote.map((entry) => entry.date),
        times.map((time) => time.checkIn),
        times.map((time) => time.checkOut),
      ],
    );
  }

  /** Xóa chấm công từ lịch của đơn trong khoảng, trừ những ngày còn remote. */
  async dropScheduleRecords(
    request: ScheduleOwner,
    range: { start: Date; end: Date },
    keepDates: Date[],
    tx: Queryable,
  ): Promise<void> {
    await tx.query(
      `DELETE FROM attendance_records
        WHERE employee_id = $1 AND source = 'schedule'
          AND schedule_request_id IS NOT DISTINCT FROM $2::text
          AND date >= $3 AND date < $4 AND date <> ALL($5::timestamptz[])`,
      [
        asObjectId(request.employee_id),
        request.month ? asObjectId(request._id) : null,
        range.start,
        range.end,
        keepDates,
      ],
    );
  }

  /** Xóa toàn bộ chấm công do đơn này sinh ra (khi xóa đơn). */
  async dropAllScheduleRecords(
    request: ScheduleOwner,
    tx: Queryable,
  ): Promise<void> {
    await tx.query(
      `DELETE FROM attendance_records
        WHERE employee_id = $1 AND source = 'schedule' AND schedule_request_id = $2`,
      [asObjectId(request.employee_id), asObjectId(request._id)],
    );
  }

  async findQrRecord(
    employeeId: string,
    date: Date,
  ): Promise<AttendanceRecordRow | null> {
    const employee = asObjectId(employeeId);
    if (!employee) return null;
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM attendance_records
          WHERE employee_id = $1 AND date = $2 AND source = 'qr'`,
        [employee, date],
      ),
    );
  }

  /**
   * Check-in nguyên tử: tạo bản ghi QR của ngày. Trả null nếu nhân viên đã có bản ghi
   * (đã check-in/out hoặc đã dùng mã này), kể cả khi hai request cùng tạo một lúc.
   */
  async checkIn(
    employeeId: string,
    date: Date,
    tokenId: string,
    at: Date,
  ): Promise<AttendanceRecordRow | null> {
    return firstRow(
      await this.database.query(
        `INSERT INTO attendance_records
           (id, employee_id, date, source, schedule_type, check_in_at, check_in_token_id)
         VALUES ($1, $2, $3, 'qr', 'office', $4, $5)
         ON CONFLICT (employee_id, date, source) DO UPDATE
           SET schedule_type = 'office', check_in_at = EXCLUDED.check_in_at,
               check_in_token_id = EXCLUDED.check_in_token_id, updated_at = now()
           WHERE attendance_records.check_in_at IS NULL
             AND attendance_records.check_out_at IS NULL
             AND attendance_records.check_in_token_id IS DISTINCT FROM EXCLUDED.check_in_token_id
             AND attendance_records.check_out_token_id IS DISTINCT FROM EXCLUDED.check_in_token_id
         RETURNING ${COLUMNS}`,
        [newObjectId(), asObjectId(employeeId), date, at, asObjectId(tokenId)],
      ),
    );
  }

  /** Check-out nguyên tử; null nếu bản ghi đã đổi hoặc mã đã dùng. */
  async checkOut(
    recordId: string,
    tokenId: string,
    at: Date,
  ): Promise<AttendanceRecordRow | null> {
    return firstRow(
      await this.database.query(
        `UPDATE attendance_records
            SET check_out_at = $3, check_out_token_id = $2, updated_at = now()
          WHERE id = $1 AND check_out_at IS NULL
            AND check_in_token_id IS DISTINCT FROM $2
            AND check_out_token_id IS DISTINCT FROM $2
        RETURNING ${COLUMNS}`,
        [asObjectId(recordId), asObjectId(tokenId), at],
      ),
    );
  }

  async listMine(
    employeeId: string,
    range: DateRange,
  ): Promise<AttendanceRecordRow[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const params = new Params();
    const clauses = [
      `employee_id = ${params.add(employee)}`,
      ...rangeClauses(range, params),
    ];
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM attendance_records
          WHERE ${clauses.join(' AND ')}
          ORDER BY date DESC, created_at, id LIMIT 100`,
        params.values,
      ),
    );
  }

  /** Người đã check-in vào `date`. */
  async listCheckedIn(date: Date): Promise<AttendanceRecordRow[]> {
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM attendance_records
          WHERE date = $1 AND check_in_at IS NOT NULL ORDER BY created_at, id`,
        [date],
      ),
    );
  }

  async listReport(
    employeeId: string | undefined,
    range: DateRange,
  ): Promise<AttendanceRecordRow[]> {
    const params = new Params();
    const clauses = rangeClauses(range, params);
    if (employeeId) {
      const employee = asObjectId(employeeId);
      if (!employee) return [];
      clauses.unshift(`employee_id = ${params.add(employee)}`);
    }
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM attendance_records
          ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
          ORDER BY date DESC, created_at, id`,
        params.values,
      ),
    );
  }
}
