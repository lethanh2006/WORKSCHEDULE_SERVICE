import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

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
import { rethrowOrFail } from './schedule-errors';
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
    try {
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
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async create(dto: CreateScheduleRequestDto, user: AuthenticatedUser) {
    try {
      return await this.requests.inTransaction(async (manager) => {
        const range = scheduleMonthRange(dto.month);
        if (!range) {
          throw new BadRequestException({
            success: false,
            message: 'Tháng đăng ký phải có định dạng YYYY-MM.',
          });
        }
        const normalized = normalizeScheduleEntries(dto.entries, dto.month);
        if (!normalized.entries) {
          throw new BadRequestException({
            success: false,
            message: normalized.message,
          });
        }
        const employeeId = user._id;
        const existing = await this.requests.findByEmployeeMonth(
          employeeId,
          dto.month,
          manager,
        );
        if (existing) {
          throw new BadRequestException({
            success: false,
            message:
              'Bạn đã có đăng ký trong tháng này. Hãy xem trạng thái hoặc gửi lại lịch bị từ chối.',
          });
        }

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
      rethrowOrFail(error, 'Server Error');
    }
  }

  async resubmit(
    id: string,
    dto: ResubmitScheduleRequestDto,
    user: AuthenticatedUser,
  ) {
    try {
      return await this.requests.inTransaction(async (manager) => {
        const employeeId = user._id;
        const request = await this.requests.findOwned(id, employeeId, manager);
        if (!request) {
          throw new NotFoundException({
            success: false,
            message: 'Schedule request not found',
          });
        }
        if (request.status !== 'rejected') {
          throw new BadRequestException({
            success: false,
            message: 'Chỉ có thể gửi lại lịch đã bị từ chối',
          });
        }

        const month = editableRequestMonth(request);
        const normalized = normalizeScheduleEntries(dto.entries, month);
        if (!normalized.entries) {
          throw new BadRequestException({
            success: false,
            message: normalized.message,
          });
        }
        assertRegistrationOpen(
          await this.policyService.getActivePolicy(),
          month,
        );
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
        const resubmitted = await this.requests.resubmit(
          id,
          employeeId,
          manager,
        );
        if (!resubmitted) {
          throw new BadRequestException({
            success: false,
            message: 'Lịch đã được xử lý, không thể gửi lại',
          });
        }
        return {
          success: true,
          message: 'Resubmitted successfully',
          data: resubmitted,
        };
      });
    } catch (error) {
      rethrowOrFail(error, 'Server Error');
    }
  }

  async monthlyOverview(month: string, user: AuthenticatedUser) {
    try {
      const range = scheduleMonthRange(month);
      if (!range) {
        throw new BadRequestException({
          success: false,
          message: 'Tháng cần xem phải có định dạng YYYY-MM.',
        });
      }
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
    } catch (error) {
      rethrowOrFail(error, 'Không thể tải lịch làm việc trong tháng.');
    }
  }
}
