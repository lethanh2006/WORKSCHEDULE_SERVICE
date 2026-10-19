import { Injectable } from '@nestjs/common';

import { Database, type Queryable } from '../database/database.service';
import {
  type RequestPeriod,
  type ScheduleRequestRow,
  type ScheduleRequestStatus,
} from './rows';
import { allRows, asObjectId, firstRow, newObjectId, Params } from './sql';

const COLUMNS = `id AS "_id", employee_id, week_start, month, status, submitted_at,
  reviewed_by, reviewed_at, reject_reason, v AS "__v",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Các trường đủ dựng lịch tháng của nhân viên. */
const OVERVIEW_COLUMNS = `id AS "_id", month, week_start, status, submitted_at,
  reviewed_at, reject_reason`;

export interface NewScheduleRequest {
  employeeId: string;
  month: string;
  /** Trường bắt buộc của dữ liệu cũ; đặt bằng ngày đầu tháng. */
  weekStart: Date;
}

function periodClause(period: RequestPeriod, params: Params): string {
  switch (period.kind) {
    case 'all':
      return 'TRUE';
    case 'week':
      return `(week_start >= ${params.add(period.from)} AND week_start < ${params.add(period.to)})`;
    case 'month':
      return `(month = ${params.add(period.month)} OR (month IS NULL
        AND week_start >= ${params.add(period.legacyFrom)} AND week_start < ${params.add(period.to)}))`;
  }
}

/** Toàn bộ truy vấn bảng `schedule_requests`. */
@Injectable()
export class ScheduleRequestRepository {
  constructor(private readonly database: Database) {}

  inTransaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T> {
    return this.database.transaction(work);
  }

  async findByEmployeeMonth(
    employeeId: string,
    month: string,
    tx: Queryable,
  ): Promise<ScheduleRequestRow | null> {
    const employee = asObjectId(employeeId);
    if (!employee) return null;
    return firstRow(
      await tx.query(
        `SELECT ${COLUMNS} FROM schedule_requests WHERE employee_id = $1 AND month = $2`,
        [employee, month],
      ),
    );
  }

  /** Đơn của đúng nhân viên đó (khóa dòng cho đến hết transaction); null nếu không phải của họ. */
  async findOwned(
    id: string,
    employeeId: string,
    tx: Queryable,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    const employee = asObjectId(employeeId);
    if (!key || !employee) return null;
    return firstRow(
      await tx.query(
        `SELECT ${COLUMNS} FROM schedule_requests
          WHERE id = $1 AND employee_id = $2 FOR UPDATE`,
        [key, employee],
      ),
    );
  }

  /** Trong transaction thì khóa dòng, để các thao tác sửa/duyệt/xóa cùng một đơn xếp hàng. */
  async findById(
    id: string,
    tx?: Queryable,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return firstRow(
      await (tx ?? this.database).query(
        `SELECT ${COLUMNS} FROM schedule_requests WHERE id = $1${tx ? ' FOR UPDATE' : ''}`,
        [key],
      ),
    );
  }

  /** Đơn của một nhân viên theo kỳ, mới nhất trước. */
  async listForEmployee(
    employeeId: string,
    period: RequestPeriod,
  ): Promise<ScheduleRequestRow[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const params = new Params();
    const owner = params.add(employee);
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM schedule_requests
          WHERE employee_id = ${owner} AND ${periodClause(period, params)}
          ORDER BY week_start DESC, created_at, id`,
        params.values,
      ),
    );
  }

  async listOverviewForEmployee(
    employeeId: string,
  ): Promise<ScheduleRequestRow[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    return allRows(
      await this.database.query(
        `SELECT ${OVERVIEW_COLUMNS} FROM schedule_requests WHERE employee_id = $1`,
        [employee],
      ),
    );
  }

  async listPending(period: RequestPeriod): Promise<ScheduleRequestRow[]> {
    const params = new Params();
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM schedule_requests
          WHERE status = 'pending' AND ${periodClause(period, params)}
          ORDER BY submitted_at NULLS FIRST, id`,
        params.values,
      ),
    );
  }

  async list(
    period: RequestPeriod,
    status?: string,
  ): Promise<ScheduleRequestRow[]> {
    const params = new Params();
    const clauses = [periodClause(period, params)];
    if (status) clauses.push(`status = ${params.add(status)}`);
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM schedule_requests
          WHERE ${clauses.join(' AND ')}
          ORDER BY week_start DESC, created_at, id`,
        params.values,
      ),
    );
  }

  /** Id các đơn đã duyệt theo kỳ (cho heatmap). */
  async approvedIds(period: RequestPeriod): Promise<string[]> {
    const params = new Params();
    const result = await this.database.query<{ id: string }>(
      `SELECT id FROM schedule_requests
        WHERE status = 'approved' AND ${periodClause(period, params)}`,
      params.values,
    );
    return result.rows.map((row) => row.id);
  }

  /** Id mọi đơn đã duyệt của nhân viên; chỉ cần để tra entry. */
  async approvedIdsOf(employeeId: string): Promise<string[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const result = await this.database.query<{ id: string }>(
      `SELECT id FROM schedule_requests WHERE employee_id = $1 AND status = 'approved'`,
      [employee],
    );
    return result.rows.map((row) => row.id);
  }

  /** Id các đơn tuần cũ (chưa có month) còn hiệu lực của nhân viên. */
  async activeLegacyIds(employeeId: string, tx: Queryable): Promise<string[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const result = await tx.query<{ id: string }>(
      `SELECT id FROM schedule_requests
        WHERE employee_id = $1 AND month IS NULL AND status IN ('pending', 'approved')`,
      [employee],
    );
    return result.rows.map((row) => row.id);
  }

  /** Dựng đơn chờ duyệt mới nhưng chưa lưu; `_id` đã có để gắn entry sau khi lưu. */
  buildPending({
    employeeId,
    month,
    weekStart,
  }: NewScheduleRequest): ScheduleRequestRow {
    const now = new Date();
    return {
      _id: newObjectId(),
      employee_id: employeeId.toLowerCase(),
      week_start: weekStart,
      month,
      status: 'pending',
      submitted_at: now,
      createdAt: now,
      updatedAt: now,
      __v: 0,
    };
  }

  /** Lưu đơn mới; trùng (nhân viên, tháng) ném lỗi unique của PostgreSQL. */
  async save(request: ScheduleRequestRow, tx: Queryable): Promise<void> {
    await tx.query(
      `INSERT INTO schedule_requests
         (id, employee_id, week_start, month, status, submitted_at, v, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        request._id,
        request.employee_id,
        request.week_start,
        request.month ?? null,
        request.status,
        request.submitted_at ?? null,
        request.__v,
        request.createdAt,
        request.updatedAt,
      ],
    );
  }

  /** Tăng `__v` mỗi lần quản lý sửa lịch của đơn. */
  async touch(id: string, tx: Queryable): Promise<void> {
    await tx.query(
      `UPDATE schedule_requests SET v = v + 1, updated_at = now() WHERE id = $1`,
      [asObjectId(id)],
    );
  }

  /** rejected -> pending, xóa dấu vết duyệt cũ; null nếu đơn đã đổi trạng thái. */
  async resubmit(
    id: string,
    employeeId: string,
    tx: Queryable,
  ): Promise<ScheduleRequestRow | null> {
    return firstRow(
      await tx.query(
        `UPDATE schedule_requests
            SET status = 'pending', submitted_at = $3, reject_reason = NULL,
                reviewed_by = NULL, reviewed_at = NULL, updated_at = now()
          WHERE id = $1 AND employee_id = $2 AND status = 'rejected'
        RETURNING ${COLUMNS}`,
        [asObjectId(id), asObjectId(employeeId), new Date()],
      ),
    );
  }

  /** pending -> rejected; null nếu đơn không còn chờ duyệt. */
  async reject(
    id: string,
    reviewerId: string,
    reason: string,
    tx: Queryable,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return firstRow(
      await tx.query(
        `UPDATE schedule_requests
            SET status = 'rejected', reject_reason = $2, reviewed_by = $3,
                reviewed_at = now(), updated_at = now()
          WHERE id = $1 AND status = 'pending'
        RETURNING ${COLUMNS}`,
        [key, reason, asObjectId(reviewerId)],
      ),
    );
  }

  /**
   * Duyệt đơn đang `currentStatus`. Đơn đang chờ thì chuyển sang approved; đơn đã duyệt
   * chỉ tăng version để làm lại phần chấm công còn thiếu mà không duyệt lại.
   */
  async approve(
    id: string,
    currentStatus: ScheduleRequestStatus,
    reviewerId: string,
    tx: Queryable,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return firstRow(
      await tx.query(
        `UPDATE schedule_requests
            SET v = v + 1, updated_at = now(),
                status = CASE WHEN status = 'pending' THEN 'approved' ELSE status END,
                reviewed_by = CASE WHEN status = 'pending' THEN $3 ELSE reviewed_by END,
                reviewed_at = CASE WHEN status = 'pending' THEN now() ELSE reviewed_at END
          WHERE id = $1 AND status = $2
        RETURNING ${COLUMNS}`,
        [key, currentStatus, asObjectId(reviewerId)],
      ),
    );
  }

  async remove(id: string, tx: Queryable): Promise<void> {
    await tx.query(`DELETE FROM schedule_requests WHERE id = $1`, [
      asObjectId(id),
    ]);
  }
}
