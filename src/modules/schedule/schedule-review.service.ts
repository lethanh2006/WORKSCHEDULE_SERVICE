import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { AppException } from '../../common/errors/app.exception';
import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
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
  ) {}

  async getPending(query: Record<string, string>) {
    const data = await this.requests.listPending(requestPeriod(query));
    return { success: true, count: data.length, data };
  }

  async getAll(query: Record<string, string>) {
    // status lấy từ query; giá trị lạ chỉ khiến truy vấn không khớp dòng nào.
    const rows = await this.requests.list(
      requestPeriod(query),
      query.status && query.status !== 'all' ? query.status : undefined,
    );
    const monthEntries = await this.entries.listByRequests(
      rows.map((row) => row._id),
    );
    const entriesByRequest = groupEntriesByRequest(monthEntries);
    const data = rows.map((request) => ({
      ...request,
      entries: entriesByRequest.get(String(request._id)) || [],
    }));
    return { success: true, count: data.length, data };
  }

  async getInfo(id: string) {
    const request = await this.requests.findById(id);
    if (!request) throw new AppException('SCHEDULE_REQUEST_NOT_FOUND');
    const entries = await this.entries.findByRequest(id);
    return { success: true, data: { ...request, entries } };
  }

  async update(id: string, dto: UpdateScheduleEntriesDto) {
    return this.requests.inTransaction(async (manager) => {
      const request = await this.requests.findById(id, manager);
      if (!request) throw new AppException('SCHEDULE_REQUEST_NOT_FOUND');
      // Ghi vào request để tuần tự hoá việc sửa entry với duyệt/xoá.
      await this.requests.touch(id, manager);
      const month = editableRequestMonth(request);
      const normalized = normalizeScheduleEntries(dto.entries, month);
      if (!normalized.entries) {
        throw new AppException('SCHEDULE_ENTRIES_INVALID', {
          reason: normalized.message ?? '',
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
        await this.syncScheduleAttendance(request, manager, normalized.entries);
      }
      return { success: true, message: 'Updated successfully' };
    });
  }

  async remove(id: string) {
    return this.requests.inTransaction(async (manager) => {
      const request = await this.requests.findById(id, manager);
      if (!request) throw new AppException('SCHEDULE_REQUEST_NOT_FOUND');
      editableRequestMonth(request);
      await this.scheduleEntryStore.assertPastUnchanged([], id, manager);
      await this.entries.deleteByRequest(id, manager);
      if (request.status === 'approved') {
        await this.attendanceRecords.dropAllScheduleRecords(request, manager);
      }
      await this.requests.remove(id, manager);
      return { success: true, message: 'Deleted successfully' };
    });
  }

  async approve(id: string, user: AuthenticatedUser) {
    const approved = await this.approveAndSyncAttendance(id, user._id);
    if (!approved) {
      throw new AppException('SCHEDULE_NOT_PENDING');
    }
    return { success: true, message: 'Approved successfully' };
  }

  async reject(
    id: string,
    dto: RejectScheduleRequestDto,
    user: AuthenticatedUser,
  ) {
    return this.requests.inTransaction(async (manager) => {
      const request = await this.requests.reject(
        id,
        user._id,
        dto.reason,
        manager,
      );
      if (!request) {
        throw new AppException('SCHEDULE_NOT_PENDING');
      }
      return { success: true, message: 'Rejected successfully' };
    });
  }

  async bulkApprove(dto: BulkApproveScheduleDto, user: AuthenticatedUser) {
    if (!Array.isArray(dto.ids) || dto.ids.length === 0) {
      throw new AppException('SCHEDULE_IDS_REQUIRED');
    }
    const reviewer = user._id;
    for (const id of dto.ids) {
      await this.approveAndSyncAttendance(id, reviewer);
    }
    return { success: true, message: 'Bulk approval complete' };
  }

  async heatmap(query: Record<string, string>) {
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
