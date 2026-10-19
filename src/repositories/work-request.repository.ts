import { Injectable } from '@nestjs/common';

import { Database } from '../database/database.service';
import type { NormalizedWorkRequest } from '../modules/work-request/work-request-validator';
import type { WorkRequestRow, WorkRequestStatus } from './rows';
import { allRows, asObjectId, firstRow, newObjectId, Params } from './sql';

const COLUMNS = `id AS "_id", employee_id, type, status, start_at, end_at, period,
  reason, location, project, estimated_cost, manager_id, attachment_urls,
  is_school_leave, reviewed_by, reviewed_at, reject_reason, v AS "__v",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Chỉ các trường đủ để thống kê. */
const STATS_COLUMNS = `type, status, start_at, end_at, period`;

export interface WorkRequestFilter {
  employeeId?: string;
  type?: string;
  status?: string;
  /** Lọc theo `start_at` trong [from, to). */
  startAt?: { from: Date; to: Date };
}

function whereClause(filter: WorkRequestFilter, params: Params): string | null {
  const clauses: string[] = [];
  if (filter.employeeId !== undefined) {
    const employee = asObjectId(filter.employeeId);
    if (!employee) return null;
    clauses.push(`employee_id = ${params.add(employee)}`);
  }
  if (filter.type) clauses.push(`type = ${params.add(filter.type)}`);
  if (filter.status) clauses.push(`status = ${params.add(filter.status)}`);
  if (filter.startAt) {
    clauses.push(
      `start_at >= ${params.add(filter.startAt.from)} AND start_at < ${params.add(filter.startAt.to)}`,
    );
  }
  return clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
}

/** Toàn bộ truy vấn bảng `work_requests` (đơn nghỉ, đi muộn, làm thêm...). */
@Injectable()
export class WorkRequestRepository {
  constructor(private readonly database: Database) {}

  /** Đơn cùng loại, cùng giờ bắt đầu còn hiệu lực của nhân viên (chờ duyệt hoặc đã duyệt). */
  async findActiveDuplicate(
    employeeId: string,
    type: string,
    startAt: Date,
  ): Promise<WorkRequestRow | null> {
    const employee = asObjectId(employeeId);
    if (!employee) return null;
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM work_requests
          WHERE employee_id = $1 AND type = $2 AND start_at = $3
            AND status IN ('pending', 'approved') LIMIT 1`,
        [employee, type, startAt],
      ),
    );
  }

  async create(
    employeeId: string,
    data: NormalizedWorkRequest,
  ): Promise<WorkRequestRow> {
    const row = firstRow<WorkRequestRow>(
      await this.database.query(
        `INSERT INTO work_requests
           (id, employee_id, type, start_at, end_at, period, reason, location, project,
            estimated_cost, manager_id, attachment_urls, is_school_leave)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         RETURNING ${COLUMNS}`,
        [
          newObjectId(),
          asObjectId(employeeId),
          data.type,
          data.start_at,
          data.end_at ?? null,
          data.period,
          data.reason,
          data.location ?? null,
          data.project ?? null,
          data.estimated_cost ?? null,
          data.manager_id ?? null,
          data.attachment_urls,
          data.is_school_leave,
        ],
      ),
    );
    return row!;
  }

  /** Đơn của một nhân viên, mới nhất trước, tối đa 100. */
  async listMine(filter: WorkRequestFilter): Promise<WorkRequestRow[]> {
    const params = new Params();
    const where = whereClause(filter, params);
    if (where === null) return [];
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM work_requests ${where}
          ORDER BY start_at DESC, created_at DESC, id LIMIT 100`,
        params.values,
      ),
    );
  }

  async listForStats(
    filter: WorkRequestFilter,
  ): Promise<
    Array<
      Pick<WorkRequestRow, 'type' | 'status' | 'start_at' | 'end_at' | 'period'>
    >
  > {
    const params = new Params();
    const where = whereClause(filter, params);
    if (where === null) return [];
    return allRows(
      await this.database.query(
        `SELECT ${STATS_COLUMNS} FROM work_requests ${where}`,
        params.values,
      ),
    );
  }

  async findOwned(
    id: string,
    employeeId: string,
  ): Promise<WorkRequestRow | null> {
    const key = asObjectId(id);
    const employee = asObjectId(employeeId);
    if (!key || !employee) return null;
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM work_requests WHERE id = $1 AND employee_id = $2`,
        [key, employee],
      ),
    );
  }

  async findById(id: string): Promise<WorkRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM work_requests WHERE id = $1`,
        [key],
      ),
    );
  }

  async listForAdmin(filter: WorkRequestFilter): Promise<WorkRequestRow[]> {
    const params = new Params();
    const where = whereClause(filter, params);
    if (where === null) return [];
    return allRows(
      await this.database.query(
        `SELECT ${COLUMNS} FROM work_requests ${where} ORDER BY created_at DESC, id`,
        params.values,
      ),
    );
  }

  /** Chuyển đơn đang chờ sang `status`; null nếu đơn không còn ở trạng thái chờ. */
  async resolvePending(
    id: string,
    resolution: {
      status: WorkRequestStatus;
      reviewedBy?: string;
      rejectReason?: string;
    },
  ): Promise<WorkRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return firstRow(
      await this.database.query(
        `UPDATE work_requests
            SET status = $2, reviewed_by = $3::text,
                reviewed_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END,
                reject_reason = $4, updated_at = now()
          WHERE id = $1 AND status = 'pending'
        RETURNING ${COLUMNS}`,
        [
          key,
          resolution.status,
          asObjectId(resolution.reviewedBy) ?? null,
          resolution.rejectReason ?? null,
        ],
      ),
    );
  }
}
