import { Injectable } from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  type SelectQueryBuilder,
} from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

import {
  ScheduleRequestEntity,
  type ScheduleRequestStatus,
} from '../database/entities/schedule-request.entity';
import { asObjectId, compact, newObjectId } from '../database/mongo-shape';

export interface ScheduleRequestRow {
  _id: string;
  employee_id: string;
  week_start: Date;
  month?: string;
  status: ScheduleRequestStatus;
  submitted_at?: Date;
  reviewed_by?: string;
  reviewed_at?: Date;
  reject_reason?: string;
  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Các trường đủ dựng lịch tháng của nhân viên. */
export type ScheduleRequestOverview = Pick<
  ScheduleRequestRow,
  | '_id'
  | 'month'
  | 'week_start'
  | 'status'
  | 'submitted_at'
  | 'reviewed_at'
  | 'reject_reason'
>;

/** Khoảng thời gian mà danh sách đơn lọc theo; `all` là không lọc. */
export type RequestPeriod =
  | { kind: 'all' }
  /** Đơn của tháng, cộng đơn tuần cũ (chưa có month) bắt đầu trong [legacyFrom, to). */
  | { kind: 'month'; month: string; legacyFrom: Date; to: Date }
  | { kind: 'week'; from: Date; to: Date };

export interface NewScheduleRequest {
  employeeId: string;
  month: string;
  /** Trường bắt buộc của dữ liệu cũ; đặt bằng ngày đầu tháng. */
  weekStart: Date;
}

function toRow(request: ScheduleRequestEntity): ScheduleRequestRow {
  return compact<ScheduleRequestRow>({
    _id: request.id,
    employee_id: request.employeeId,
    week_start: request.weekStart,
    month: request.month,
    status: request.status,
    submitted_at: request.submittedAt,
    reviewed_by: request.reviewedBy,
    reviewed_at: request.reviewedAt,
    reject_reason: request.rejectReason,
    __v: request.v,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  });
}

function inPeriod(
  query: SelectQueryBuilder<ScheduleRequestEntity>,
  period: RequestPeriod,
): SelectQueryBuilder<ScheduleRequestEntity> {
  switch (period.kind) {
    case 'all':
      return query;
    case 'week':
      return query.andWhere(
        'request.week_start >= :from AND request.week_start < :to',
        { from: period.from, to: period.to },
      );
    case 'month':
      return query.andWhere(
        `(request.month = :month OR (request.month IS NULL
          AND request.week_start >= :legacyFrom AND request.week_start < :to))`,
        { month: period.month, legacyFrom: period.legacyFrom, to: period.to },
      );
  }
}

/** Toàn bộ truy vấn bảng `schedule_requests`. */
@Injectable()
export class ScheduleRequestRepository {
  constructor(private readonly dataSource: DataSource) {}

  inTransaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(work);
  }

  async findByEmployeeMonth(
    employeeId: string,
    month: string,
    manager: EntityManager,
  ): Promise<ScheduleRequestRow | null> {
    const employee = asObjectId(employeeId);
    if (!employee) return null;
    const request = await manager
      .getRepository(ScheduleRequestEntity)
      .findOneBy({ employeeId: employee, month });
    return request ? toRow(request) : null;
  }

  /** Đơn của đúng nhân viên đó (khóa dòng cho đến hết transaction); null nếu không phải của họ. */
  async findOwned(
    id: string,
    employeeId: string,
    manager: EntityManager,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    const employee = asObjectId(employeeId);
    if (!key || !employee) return null;
    const request = await manager.getRepository(ScheduleRequestEntity).findOne({
      where: { id: key, employeeId: employee },
      lock: { mode: 'pessimistic_write' },
    });
    return request ? toRow(request) : null;
  }

  /** Trong transaction thì khóa dòng, để các thao tác sửa/duyệt/xóa cùng một đơn xếp hàng. */
  async findById(
    id: string,
    manager?: EntityManager,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    const request = await (manager ?? this.dataSource.manager)
      .getRepository(ScheduleRequestEntity)
      .findOne({
        where: { id: key },
        ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });
    return request ? toRow(request) : null;
  }

  /** Đơn của một nhân viên theo kỳ, mới nhất trước. */
  async listForEmployee(
    employeeId: string,
    period: RequestPeriod,
  ): Promise<ScheduleRequestRow[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const requests = await inPeriod(
      this.dataSource
        .getRepository(ScheduleRequestEntity)
        .createQueryBuilder('request')
        .where('request.employee_id = :employee', { employee }),
      period,
    )
      .orderBy('request.week_start', 'DESC')
      .addOrderBy('request.created_at')
      .addOrderBy('request.id')
      .getMany();
    return requests.map(toRow);
  }

  async listOverviewForEmployee(
    employeeId: string,
  ): Promise<ScheduleRequestOverview[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const requests = await this.dataSource
      .getRepository(ScheduleRequestEntity)
      .find({
        select: {
          id: true,
          month: true,
          weekStart: true,
          status: true,
          submittedAt: true,
          reviewedAt: true,
          rejectReason: true,
        },
        where: { employeeId: employee },
      });
    return requests.map((request) =>
      compact<ScheduleRequestOverview>({
        _id: request.id,
        month: request.month,
        week_start: request.weekStart,
        status: request.status,
        submitted_at: request.submittedAt,
        reviewed_at: request.reviewedAt,
        reject_reason: request.rejectReason,
      }),
    );
  }

  async listPending(period: RequestPeriod): Promise<ScheduleRequestRow[]> {
    const requests = await inPeriod(
      this.dataSource
        .getRepository(ScheduleRequestEntity)
        .createQueryBuilder('request')
        .where("request.status = 'pending'"),
      period,
    )
      .orderBy('request.submitted_at', 'ASC', 'NULLS FIRST')
      .addOrderBy('request.id')
      .getMany();
    return requests.map(toRow);
  }

  async list(
    period: RequestPeriod,
    status?: string,
  ): Promise<ScheduleRequestRow[]> {
    const query = inPeriod(
      this.dataSource
        .getRepository(ScheduleRequestEntity)
        .createQueryBuilder('request'),
      period,
    );
    if (status) query.andWhere('request.status = :status', { status });
    const requests = await query
      .orderBy('request.week_start', 'DESC')
      .addOrderBy('request.created_at')
      .addOrderBy('request.id')
      .getMany();
    return requests.map(toRow);
  }

  /** Id các đơn đã duyệt theo kỳ (cho heatmap). */
  async approvedIds(period: RequestPeriod): Promise<string[]> {
    const requests = await inPeriod(
      this.dataSource
        .getRepository(ScheduleRequestEntity)
        .createQueryBuilder('request')
        .select('request.id')
        .where("request.status = 'approved'"),
      period,
    ).getMany();
    return requests.map((request) => request.id);
  }

  /** Id mọi đơn đã duyệt của nhân viên; chỉ cần để tra entry. */
  async approvedIdsOf(employeeId: string): Promise<string[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const requests = await this.dataSource
      .getRepository(ScheduleRequestEntity)
      .find({
        select: { id: true },
        where: { employeeId: employee, status: 'approved' },
      });
    return requests.map((request) => request.id);
  }

  /** Id các đơn tuần cũ (chưa có month) còn hiệu lực của nhân viên. */
  async activeLegacyIds(
    employeeId: string,
    manager: EntityManager,
  ): Promise<string[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const requests = await manager.getRepository(ScheduleRequestEntity).find({
      select: { id: true },
      where: {
        employeeId: employee,
        month: IsNull(),
        status: In(['pending', 'approved']),
      },
    });
    return requests.map((request) => request.id);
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
  async save(
    request: ScheduleRequestRow,
    manager: EntityManager,
  ): Promise<void> {
    await manager.getRepository(ScheduleRequestEntity).insert({
      id: request._id,
      employeeId: request.employee_id,
      weekStart: request.week_start,
      month: request.month ?? null,
      status: request.status,
      submittedAt: request.submitted_at ?? null,
      v: request.__v,
      createdAt: request.createdAt,
      updatedAt: request.updatedAt,
    });
  }

  /** Tăng `__v` mỗi lần quản lý sửa lịch của đơn. */
  async touch(id: string, manager: EntityManager): Promise<void> {
    const key = asObjectId(id);
    if (!key) return;
    await manager
      .getRepository(ScheduleRequestEntity)
      .update({ id: key }, { v: () => 'v + 1' });
  }

  /** rejected -> pending, xóa dấu vết duyệt cũ; null nếu đơn đã đổi trạng thái. */
  async resubmit(
    id: string,
    employeeId: string,
    manager: EntityManager,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    const employee = asObjectId(employeeId);
    if (!key || !employee) return null;
    return this.updateWhere(
      manager,
      key,
      { employeeId: employee, status: 'rejected' },
      {
        status: 'pending',
        submittedAt: new Date(),
        rejectReason: null,
        reviewedBy: null,
        reviewedAt: null,
      },
    );
  }

  /** pending -> rejected; null nếu đơn không còn chờ duyệt. */
  async reject(
    id: string,
    reviewerId: string,
    reason: string,
    manager: EntityManager,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return this.updateWhere(
      manager,
      key,
      { status: 'pending' },
      {
        status: 'rejected',
        rejectReason: reason,
        reviewedBy: asObjectId(reviewerId),
        reviewedAt: () => 'now()',
      },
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
    manager: EntityManager,
  ): Promise<ScheduleRequestRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    return this.updateWhere(
      manager,
      key,
      { status: currentStatus },
      {
        v: () => 'v + 1',
        ...(currentStatus === 'pending'
          ? {
              status: 'approved' as const,
              reviewedBy: asObjectId(reviewerId),
              reviewedAt: () => 'now()',
            }
          : {}),
      },
    );
  }

  async remove(id: string, manager: EntityManager): Promise<void> {
    const key = asObjectId(id);
    if (!key) return;
    await manager.getRepository(ScheduleRequestEntity).delete({ id: key });
  }

  /** Cập nhật đơn nếu còn khớp `expected`; trả bản mới, hoặc null nếu đơn đã đổi. */
  private async updateWhere(
    manager: EntityManager,
    id: string,
    expected: Pick<Partial<ScheduleRequestEntity>, 'employeeId' | 'status'>,
    changes: QueryDeepPartialEntity<ScheduleRequestEntity>,
  ): Promise<ScheduleRequestRow | null> {
    const requests = manager.getRepository(ScheduleRequestEntity);
    const result = await requests.update({ id, ...expected }, changes);
    if (!result.affected) return null;
    const request = await requests.findOneBy({ id });
    return request ? toRow(request) : null;
  }
}
