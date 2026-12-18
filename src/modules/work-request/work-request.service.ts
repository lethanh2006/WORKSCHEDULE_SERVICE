import { Injectable } from '@nestjs/common';

import { AppException } from '../../common/errors/app.exception';
import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { WorkRequestRepository } from '../../repositories/work-request.repository';
import {
  CreateWorkRequestDto,
  RejectWorkRequestDto,
} from './dto/work-request.dto';
import { normalizeWorkRequest } from './work-request-validator';

@Injectable()
export class WorkRequestService {
  constructor(private readonly requests: WorkRequestRepository) {}

  async create(dto: CreateWorkRequestDto, user: AuthenticatedUser) {
    const normalized = normalizeWorkRequest(
      dto as unknown as Record<string, unknown>,
    );
    if (!normalized.data) {
      throw new AppException('WORK_REQUEST_INVALID', {
        reason: normalized.message ?? '',
      });
    }
    const employeeId = user._id;
    const duplicate = await this.requests.findActiveDuplicate(
      employeeId,
      normalized.data.type,
      normalized.data.start_at,
    );
    if (duplicate) throw new AppException('WORK_REQUEST_DUPLICATE');
    const request = await this.requests.create(employeeId, normalized.data);
    return { success: true, data: request };
  }

  async getMine(query: Record<string, string>, user: AuthenticatedUser) {
    const startAt = this.monthRange(query.month);
    if (query.month && !startAt) {
      throw new AppException('MONTH_FORMAT_INVALID');
    }
    const data = await this.requests.listMine({
      employeeId: user._id,
      ...(startAt ? { startAt } : {}),
      ...(query.type && query.type !== 'all' ? { type: query.type } : {}),
      ...(query.status && query.status !== 'all'
        ? { status: query.status }
        : {}),
    });
    return { success: true, count: data.length, data };
  }

  async stats(monthValue: string, user: AuthenticatedUser) {
    const startAt = this.monthRange(monthValue);
    if (monthValue && !startAt) {
      throw new AppException('MONTH_FORMAT_INVALID');
    }
    const rows = await this.requests.listForStats({
      employeeId: user._id,
      ...(startAt ? { startAt } : {}),
    });
    const byType: Record<string, number> = {};
    const approvedByType: Record<string, number> = {};
    const byStatus: Record<string, number> = {};
    let overtime = 0;
    rows.forEach((row) => {
      byType[row.type] = (byType[row.type] ?? 0) + 1;
      byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
      if (row.status === 'approved') {
        approvedByType[row.type] = (approvedByType[row.type] ?? 0) + 1;
      }
      if (row.type === 'overtime' && row.status === 'approved' && row.end_at) {
        overtime +=
          (new Date(row.end_at).getTime() - new Date(row.start_at).getTime()) /
          3_600_000;
      }
    });
    return {
      success: true,
      data: {
        total: rows.length,
        pending: byStatus.pending ?? 0,
        approved: byStatus.approved ?? 0,
        rejected: byStatus.rejected ?? 0,
        cancelled: byStatus.cancelled ?? 0,
        approved_overtime_hours: Math.round(overtime * 10) / 10,
        by_type: byType,
        approved_by_type: approvedByType,
      },
    };
  }

  async cancel(id: string, user: AuthenticatedUser) {
    const request = await this.requests.findOwned(id, user._id);
    if (!request) throw new AppException('WORK_REQUEST_NOT_FOUND');
    if (request.status !== 'pending') {
      throw new AppException('WORK_REQUEST_NOT_CANCELLABLE');
    }
    const cancelled = await this.requests.resolvePending(id, {
      status: 'cancelled',
    });
    if (!cancelled) {
      throw new AppException('WORK_REQUEST_NOT_CANCELLABLE');
    }
    return { success: true, data: cancelled };
  }

  async getAdmin(query: Record<string, string>) {
    const startAt = this.monthRange(query.month);
    const data = await this.requests.listForAdmin({
      ...(startAt ? { startAt } : {}),
      ...(query.type && query.type !== 'all' ? { type: query.type } : {}),
      ...(query.status && query.status !== 'all'
        ? { status: query.status }
        : {}),
    });
    return { success: true, count: data.length, data };
  }

  approve(id: string, user: AuthenticatedUser) {
    return this.review(id, undefined, user, 'approved');
  }

  reject(id: string, dto: RejectWorkRequestDto, user: AuthenticatedUser) {
    return this.review(id, dto, user, 'rejected');
  }

  private async review(
    id: string,
    dto: RejectWorkRequestDto | undefined,
    user: AuthenticatedUser,
    status: 'approved' | 'rejected',
  ) {
    const request = await this.requests.findById(id);
    if (!request || request.status !== 'pending') {
      throw new AppException('WORK_REQUEST_NOT_PENDING');
    }
    const reason = dto?.reason?.trim() ?? '';
    if (status === 'rejected' && !reason) {
      throw new AppException('WORK_REQUEST_REASON_REQUIRED');
    }
    const reviewed = await this.requests.resolvePending(id, {
      status,
      reviewedBy: user._id,
      rejectReason: status === 'rejected' ? reason : undefined,
    });
    if (!reviewed) {
      throw new AppException('WORK_REQUEST_NOT_PENDING');
    }
    return { success: true, data: reviewed };
  }

  private monthRange(value: unknown) {
    if (typeof value !== 'string') return null;
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    return {
      from: new Date(Date.UTC(year, month, 1)),
      to: new Date(Date.UTC(year, month + 1, 1)),
    };
  }
}
