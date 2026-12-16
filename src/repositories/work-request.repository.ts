import { Injectable } from '@nestjs/common';
import { DataSource, In, type SelectQueryBuilder } from 'typeorm';

import type { WorkPeriod } from '../database/entities/schedule-entry.entity';
import {
  WorkRequestEntity,
  type WorkRequestStatus,
  type WorkRequestType,
} from '../database/entities/work-request.entity';
import { asObjectId, compact, newObjectId } from '../database/mongo-shape';
import type { NormalizedWorkRequest } from '../modules/work-request/work-request-validator';

export interface WorkRequestRow {
  _id: string;
  employee_id: string;
  type: WorkRequestType;
  status: WorkRequestStatus;
  start_at: Date;
  end_at?: Date;
  period: WorkPeriod;
  reason: string;
  location?: string;
  project?: string;
  estimated_cost?: number;
  manager_id?: string;
  attachment_urls: string[];
  is_school_leave: boolean;
  reviewed_by?: string;
  reviewed_at?: Date;
  reject_reason?: string;
  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Chỉ các trường đủ để thống kê. */
export type WorkRequestStats = Pick<
  WorkRequestRow,
  'type' | 'status' | 'start_at' | 'end_at' | 'period'
>;

export interface WorkRequestFilter {
  employeeId?: string;
  type?: string;
  status?: string;
  /** Lọc theo `start_at` trong [from, to). */
  startAt?: { from: Date; to: Date };
}

function toRow(request: WorkRequestEntity): WorkRequestRow {
  return compact<WorkRequestRow>({
    _id: request.id,
    employee_id: request.employeeId,
    type: request.type,
    status: request.status,
    start_at: request.startAt,
    end_at: request.endAt,
    period: request.period,
    reason: request.reason,
    location: request.location,
    project: request.project,
    estimated_cost: request.estimatedCost,
    manager_id: request.managerId,
    attachment_urls: request.attachmentUrls,
    is_school_leave: request.isSchoolLeave,
    reviewed_by: request.reviewedBy,
    reviewed_at: request.reviewedAt,
    reject_reason: request.rejectReason,
    __v: request.v,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  });
}

/** Áp bộ lọc vào truy vấn; null nếu id nhân viên sai định dạng (không khớp đơn nào). */
function filtered(
  query: SelectQueryBuilder<WorkRequestEntity>,
  filter: WorkRequestFilter,
): SelectQueryBuilder<WorkRequestEntity> | null {
  if (filter.employeeId !== undefined) {
    const employee = asObjectId(filter.employeeId);
    if (!employee) return null;
    query.andWhere('request.employee_id = :employee', { employee });
  }
  if (filter.type) {
    query.andWhere('request.type = :type', { type: filter.type });
  }
  if (filter.status) {
    query.andWhere('request.status = :status', { status: filter.status });
  }
  if (filter.startAt) {
    query.andWhere(
      'request.start_at >= :from AND request.start_at < :to',
      filter.startAt,
    );
  }
  return query;
}

/** Toàn bộ truy vấn bảng `work_requests` (đơn nghỉ, đi muộn, làm thêm...). */
@Injectable()
export class WorkRequestRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** Đơn cùng loại, cùng giờ bắt đầu còn hiệu lực của nhân viên (chờ duyệt hoặc đã duyệt). */
  async findActiveDuplicate(
    employeeId: string,
    type: WorkRequestType,
    startAt: Date,
  ): Promise<WorkRequestRow | null> {
    const employee = asObjectId(employeeId);
    if (!employee) return null;
    const request = await this.dataSource
      .getRepository(WorkRequestEntity)
      .findOneBy({
        employeeId: employee,
        type,
        startAt,
        status: In(['pending', 'approved']),
      });
    return request ? toRow(request) : null;
  }

  async create(
    employeeId: string,
    data: NormalizedWorkRequest,
  ): Promise<WorkRequestRow> {
    const requests = this.dataSource.getRepository(WorkRequestEntity);
    const request = requests.create({
      id: newObjectId(),
      // Domain object_id của PostgreSQL từ chối id sai định dạng.
      employeeId: employeeId.toLowerCase(),
      type: data.type,
      startAt: data.start_at,
      endAt: data.end_at ?? null,
      period: data.period,
      reason: data.reason,
      location: data.location ?? null,
      project: data.project ?? null,
      estimatedCost: data.estimated_cost ?? null,
      managerId: data.manager_id ?? null,
      attachmentUrls: data.attachment_urls,
      isSchoolLeave: data.is_school_leave,
    });
    await requests.insert(request);
    return toRow(request);
  }

  /** Đơn của một nhân viên, mới nhất trước, tối đa 100. */
  async listMine(filter: WorkRequestFilter): Promise<WorkRequestRow[]> {
    const query = filtered(this.query(), filter);
    if (!query) return [];
    const requests = await query
      .orderBy('request.start_at', 'DESC')
      .addOrderBy('request.created_at', 'DESC')
      .addOrderBy('request.id')
      .limit(100)
      .getMany();
    return requests.map(toRow);
  }

  async listForStats(filter: WorkRequestFilter): Promise<WorkRequestStats[]> {
    const query = filtered(
      this.query().select([
        'request.type',
        'request.status',
        'request.startAt',
        'request.endAt',
        'request.period',
      ]),
      filter,
    );
    if (!query) return [];
    const requests = await query.getMany();
    return requests.map((request) =>
      compact<WorkRequestStats>({
        type: request.type,
        status: request.status,
        start_at: request.startAt,
        end_at: request.endAt,
        period: request.period,
      }),
    );
  }

  async findOwned(
    id: string,
    employeeId: string,
  ): Promise<WorkRequestRow | null> {
    const key = asObjectId(id);
    const employee = asObjectId(employeeId);
    if (!key || !employee) return null;
    const request = await this.dataSource
      .getRepository(WorkRequestEntity)
      .findOneBy({ id: key, employeeId: employee });
    return request ? toRow(request) : null;
  }

  async findById(id: string): Promise<WorkRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    const request = await this.dataSource
      .getRepository(WorkRequestEntity)
      .findOneBy({ id: key });
    return request ? toRow(request) : null;
  }

  async listForAdmin(filter: WorkRequestFilter): Promise<WorkRequestRow[]> {
    const query = filtered(this.query(), filter);
    if (!query) return [];
    const requests = await query
      .orderBy('request.created_at', 'DESC')
      .addOrderBy('request.id')
      .getMany();
    return requests.map(toRow);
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
    const reviewedBy = asObjectId(resolution.reviewedBy);
    const requests = this.dataSource.getRepository(WorkRequestEntity);
    const result = await requests.update(
      { id: key, status: 'pending' },
      {
        status: resolution.status,
        reviewedBy,
        reviewedAt: reviewedBy ? () => 'now()' : null,
        rejectReason: resolution.rejectReason ?? null,
      },
    );
    if (!result.affected) return null;
    const request = await requests.findOneBy({ id: key });
    return request ? toRow(request) : null;
  }

  private query(): SelectQueryBuilder<WorkRequestEntity> {
    return this.dataSource
      .getRepository(WorkRequestEntity)
      .createQueryBuilder('request');
  }
}
