import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { ForwardedRequestContext } from '../../common/utils/request.util';
import {
  scheduleMonthRange,
  vietnamDateKey,
} from '../../common/utils/schedule-month';
import { AttendanceRecordRepository } from '../../repositories/attendance-record.repository';
import { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import {
  ScheduleRequestRepository,
  type ScheduleRequestRow,
} from '../../repositories/schedule-request.repository';
import { UserClientService } from '../user-client/user-client.service';
import {
  BulkApproveScheduleDto,
  RejectScheduleRequestDto,
  UpdateScheduleEntriesDto,
} from './dto/schedule.dto';
import { groupEntriesByRequest } from './schedule-entries';
import { ScheduleEntryStore } from './schedule-entry-store';
import {
  type NormalizedScheduleEntry,
  normalizeScheduleEntries,
} from './schedule-entry-validator';
import { rethrowOrFail } from './schedule-errors';
import {
  editableRequestMonth,
  requestDateRange,
  requestPeriod,
} from './schedule-period';

/** Thao tác của quản lý trên lịch của nhân viên: duyệt, sửa, xoá và báo cáo. */
@Injectable()
export class ScheduleReviewService {
  constructor(
    private readonly requests: ScheduleRequestRepository,
    private readonly entries: ScheduleEntryRepository,
    private readonly attendanceRecords: AttendanceRecordRepository,
    private readonly scheduleEntryStore: ScheduleEntryStore,
    private readonly userClient: UserClientService,
  ) {}

  async getPending(
    query: Record<string, string>,
    context: ForwardedRequestContext,
  ) {
    try {
      const rows = await this.requests.listPending(requestPeriod(query));
      const data = await this.userClient.enrichRows(rows, context);
      return { success: true, count: data.length, data };
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async getAll(
    query: Record<string, string>,
    context: ForwardedRequestContext,
  ) {
    try {
      // status lấy từ query; giá trị lạ chỉ khiến truy vấn không khớp dòng nào.
      const rows = await this.requests.list(
        requestPeriod(query),
        query.status && query.status !== 'all' ? query.status : undefined,
      );
      const enriched = await this.userClient.enrichRows(rows, context);
      const monthEntries = await this.entries.listByRequests(
        rows.map((row) => row._id),
      );
      const entriesByRequest = groupEntriesByRequest(monthEntries);
      const data = enriched.map((request) => ({
        ...request,
        entries: entriesByRequest.get(String(request._id)) || [],
      }));
      return { success: true, count: data.length, data };
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async getInfo(id: string, context: ForwardedRequestContext) {
    try {
      const request = await this.requests.findById(id);
      if (!request) {
        throw new NotFoundException({
          success: false,
          message: 'Request not found',
        });
      }
      const entries = await this.entries.findByRequest(id);
      const enriched = await this.userClient.enrichOne(request, context);
      return { success: true, data: { ...enriched, entries } };
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async update(id: string, dto: UpdateScheduleEntriesDto) {
    try {
      return await this.requests.inTransaction(async (manager) => {
        const request = await this.requests.findById(id, manager);
        if (!request) {
          throw new NotFoundException({ success: false, message: 'Not found' });
        }
        // Ghi vào request để tuần tự hoá việc sửa entry với duyệt/xoá.
        await this.requests.touch(id, manager);
        const month = editableRequestMonth(request);
        const normalized = normalizeScheduleEntries(dto.entries, month);
        if (!normalized.entries) {
          throw new BadRequestException({
            success: false,
            message: normalized.message,
          });
        }
        await this.scheduleEntryStore.assertPastUnchanged(
          normalized.entries,
          id,
          manager,
        );
        await this.scheduleEntryStore.assertNoLegacyOverlap(
          String(request.employee_id),
          normalized.entries,
          manager,
        );
        await this.scheduleEntryStore.replace(id, normalized.entries, manager);
        if (request.status === 'approved') {
          await this.syncScheduleAttendance(
            request,
            manager,
            normalized.entries,
          );
        }
        return { success: true, message: 'Updated successfully' };
      });
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async remove(id: string) {
    try {
      return await this.requests.inTransaction(async (manager) => {
        const request = await this.requests.findById(id, manager);
        if (!request)
          throw new NotFoundException({ success: false, message: 'Not found' });
        editableRequestMonth(request);
        await this.scheduleEntryStore.assertPastUnchanged([], id, manager);
        await this.entries.deleteByRequest(id, manager);
        if (request.status === 'approved') {
          await this.attendanceRecords.dropAllScheduleRecords(request, manager);
        }
        await this.requests.remove(id, manager);
        return { success: true, message: 'Deleted successfully' };
      });
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async approve(id: string, user: AuthenticatedUser) {
    try {
      const approved = await this.approveAndSyncAttendance(id, user._id);
      if (!approved) {
        throw new BadRequestException({
          success: false,
          message: 'Invalid or missing pending request',
        });
      }
      return { success: true, message: 'Approved successfully' };
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async reject(
    id: string,
    dto: RejectScheduleRequestDto,
    user: AuthenticatedUser,
  ) {
    try {
      return await this.requests.inTransaction(async (manager) => {
        const request = await this.requests.reject(
          id,
          user._id,
          dto.reason,
          manager,
        );
        if (!request) {
          throw new BadRequestException({
            success: false,
            message: 'Invalid or missing pending request',
          });
        }
        return { success: true, message: 'Rejected successfully' };
      });
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async bulkApprove(dto: BulkApproveScheduleDto, user: AuthenticatedUser) {
    try {
      if (!Array.isArray(dto.ids) || dto.ids.length === 0) {
        throw new BadRequestException({
          success: false,
          message: 'List ids is required',
        });
      }
      const reviewer = user._id;
      for (const id of dto.ids) {
        await this.approveAndSyncAttendance(id, reviewer);
      }
      return { success: true, message: 'Bulk approval complete' };
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async heatmap(query: Record<string, string>) {
    try {
      const month =
        query.month ?? (!query.week ? vietnamDateKey().slice(0, 7) : undefined);
      const range = month ? scheduleMonthRange(month) : null;
      const requestIds = await this.requests.approvedIds(
        requestPeriod({ ...query, ...(month ? { month } : {}) }),
      );
      return {
        success: true,
        data: await this.entries.heatmap(requestIds, range),
      };
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  private async approveAndSyncAttendance(
    id: string,
    reviewer: string,
  ): Promise<boolean> {
    return this.requests.inTransaction(async (manager) => {
      const current = await this.requests.findById(id, manager);
      if (!current || !['pending', 'approved'].includes(current.status))
        return false;

      const request = await this.requests.approve(
        id,
        current.status,
        reviewer,
        manager,
      );
      if (!request) return false;
      await this.syncScheduleAttendance(request, manager);
      return true;
    });
  }

  private async syncScheduleAttendance(
    request: ScheduleRequestRow,
    manager: EntityManager,
    scheduleEntries?: NormalizedScheduleEntry[],
  ): Promise<void> {
    const remote = scheduleEntries
      ? scheduleEntries.filter((entry) => entry.type === 'remote')
      : await this.entries.findRemote(request._id, manager);

    if (remote.length > 0) {
      await this.attendanceRecords.creditRemoteDays(request, remote, manager);
    }

    await this.attendanceRecords.dropScheduleRecords(
      request,
      requestDateRange(request),
      remote.map((entry) => entry.date),
      manager,
    );
  }
}
