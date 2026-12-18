import { Injectable } from '@nestjs/common';

import { AppException } from '../../common/errors/app.exception';
import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { scheduleMonthRange } from '../../common/utils/schedule-month';
import { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import { PolicyService } from '../policy/policy.service';
import {
  CreateScheduleRequestDto,
  ResubmitScheduleRequestDto,
} from './dto/schedule.dto';
import { groupEntriesByRequest } from './schedule-entries';
import { ScheduleEntryStore } from './schedule-entry-store';
import { normalizeScheduleEntries } from './schedule-entry-validator';
import { rethrowMonthConflict } from './schedule-errors';
import { buildMonthlyOverview } from './schedule-overview';
import { editableRequestMonth, requestPeriod } from './schedule-period';
import { assertRegistrationOpen } from './schedule-rules';

/** Việc nhân viên làm với lịch tháng của chính mình: xem, đăng ký, gửi lại. */
@Injectable()
export class ScheduleService {
  constructor(
    private readonly requests: ScheduleRequestRepository,
    private readonly entries: ScheduleEntryRepository,
    private readonly scheduleEntryStore: ScheduleEntryStore,
    private readonly policyService: PolicyService,
  ) {}

  async getMine(query: Record<string, string>, user: AuthenticatedUser) {
    const requests = await this.requests.listForEmployee(
      user._id,
      requestPeriod(query),
    );
    if (requests.length === 0) return { success: true, data: [] };

    // Đây là dữ liệu của chính người đang đăng nhập nên không cần gọi User
    // Service để enrich lại hồ sơ. Đọc entries theo batch cũng loại bỏ N+1
    // query khi tài khoản đã có nhiều lịch tuần/tháng cũ.
    const entries = await this.entries.listByRequests(
      requests.map((request) => request._id),
    );
    const entriesByRequest = groupEntriesByRequest(entries);
    const data = requests.map((request) => ({
      ...request,
      entries: entriesByRequest.get(String(request._id)) ?? [],
    }));
    return { success: true, data };
  }

  async create(dto: CreateScheduleRequestDto, user: AuthenticatedUser) {
    try {
      return await this.requests.inTransaction(async (manager) => {
        const range = scheduleMonthRange(dto.month);
        if (!range) throw new AppException('MONTH_FORMAT_INVALID');
        const normalized = normalizeScheduleEntries(dto.entries, dto.month);
        if (!normalized.entries) {
          throw new AppException('SCHEDULE_ENTRIES_INVALID', {
            reason: normalized.message ?? '',
          });
        }
        const employeeId = user._id;
        const existing = await this.requests.findByEmployeeMonth(
          employeeId,
          dto.month,
          manager,
        );
        if (existing) throw new AppException('SCHEDULE_MONTH_EXISTS');

        assertRegistrationOpen(
          await this.policyService.getActivePolicy(),
          dto.month,
        );
        await this.scheduleEntryStore.assertPastUnchanged(
          normalized.entries,
          undefined,
          manager,
        );
        await this.scheduleEntryStore.assertNoLegacyOverlap(
          employeeId,
          normalized.entries,
          manager,
        );

        const request = this.requests.buildPending({
          employeeId,
          month: dto.month,
          // Giữ trường/index bắt buộc của dữ liệu cũ trong khi nơi đọc đã dùng month.
          weekStart: range.start,
        });
        await this.requests.save(request, manager);
        await this.entries.insertForRequest(
          request._id,
          normalized.entries,
          manager,
        );
        return { success: true, data: request };
      });
    } catch (error) {
      rethrowMonthConflict(error);
    }
  }

  async resubmit(
    id: string,
    dto: ResubmitScheduleRequestDto,
    user: AuthenticatedUser,
  ) {
    return this.requests.inTransaction(async (manager) => {
      const employeeId = user._id;
      const request = await this.requests.findOwned(id, employeeId, manager);
      if (!request) throw new AppException('SCHEDULE_REQUEST_NOT_FOUND');
      if (request.status !== 'rejected') {
        throw new AppException('SCHEDULE_NOT_REJECTED');
      }

      const month = editableRequestMonth(request);
      const normalized = normalizeScheduleEntries(dto.entries, month);
      if (!normalized.entries) {
        throw new AppException('SCHEDULE_ENTRIES_INVALID', {
          reason: normalized.message ?? '',
        });
      }
      assertRegistrationOpen(await this.policyService.getActivePolicy(), month);
      await this.scheduleEntryStore.assertPastUnchanged(
        normalized.entries,
        id,
        manager,
      );
      await this.scheduleEntryStore.assertNoLegacyOverlap(
        employeeId,
        normalized.entries,
        manager,
      );

      await this.scheduleEntryStore.replace(id, normalized.entries, manager);
      const resubmitted = await this.requests.resubmit(id, employeeId, manager);
      if (!resubmitted) throw new AppException('SCHEDULE_ALREADY_PROCESSED');
      return {
        success: true,
        message: 'Resubmitted successfully',
        data: resubmitted,
      };
    });
  }

  async monthlyOverview(month: string, user: AuthenticatedUser) {
    const range = scheduleMonthRange(month);
    if (!range) throw new AppException('MONTH_FORMAT_INVALID');
    const requests = await this.requests.listOverviewForEmployee(user._id);
    const entries = await this.entries.listByRequestsInRange(
      requests.map((request) => request._id),
      range.start,
      range.end,
    );
    return {
      success: true,
      data: buildMonthlyOverview(range.month, requests, entries),
    };
  }
}
