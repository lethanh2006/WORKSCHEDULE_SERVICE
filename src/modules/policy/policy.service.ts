import { Injectable } from '@nestjs/common';

import { AppException } from '../../common/errors/app.exception';
import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  endOfVietnamMonth,
  policyScheduleMonth,
  vietnamDateKey,
} from '../../common/utils/schedule-month';
import {
  WorkPolicyRepository,
  type WorkPolicyRow,
} from '../../repositories/work-policy.repository';
import { UpdatePolicyDto } from './dto/update-policy.dto';

@Injectable()
export class PolicyService {
  constructor(private readonly policies: WorkPolicyRepository) {}

  async getPolicy() {
    const policy = await this.getActivePolicy();
    return { success: true, count: 1, data: this.serializePolicy(policy) };
  }

  async updatePolicy(dto: UpdatePolicyDto, user: AuthenticatedUser) {
    const current = await this.getActivePolicy();
    const registrationStart = dto.registration_start
      ? new Date(dto.registration_start)
      : current.registration_start;
    const registrationEnd = dto.registration_end
      ? new Date(dto.registration_end)
      : current.registration_end;

    if (registrationStart >= registrationEnd) {
      throw new AppException('POLICY_RANGE_INVALID');
    }

    const lockingOnly =
      dto.locked === true &&
      dto.registration_start === undefined &&
      dto.registration_end === undefined;
    if (!lockingOnly) {
      if (
        !policyScheduleMonth({
          registration_start: registrationStart,
          registration_end: registrationEnd,
        })
      ) {
        throw new AppException('POLICY_SPANS_MONTHS');
      }
      if (
        (dto.registration_start &&
          vietnamDateKey(registrationStart) < vietnamDateKey()) ||
        (dto.registration_end &&
          vietnamDateKey(registrationEnd) < vietnamDateKey()) ||
        (dto.locked === false && registrationEnd < new Date())
      ) {
        throw new AppException('POLICY_IN_PAST');
      }
    }

    const policy = await this.policies.update(current._id, {
      registration_start: registrationStart,
      registration_end: registrationEnd,
      locked: typeof dto.locked === 'boolean' ? dto.locked : current.locked,
      updated_by: user._id,
    });
    // Bản ghi chính sách duy nhất vừa đọc xong đã biến mất: lỗi dữ liệu, không phải lỗi client.
    if (!policy) throw new Error('Không thể cập nhật chính sách làm việc');
    return { success: true, data: this.serializePolicy(policy) };
  }

  async getActivePolicy(): Promise<WorkPolicyRow> {
    const existing = await this.policies.findSingleton();
    if (existing) return existing;

    const now = new Date();
    const created = await this.policies.createDefault(
      now,
      endOfVietnamMonth(now),
    );
    if (!created) throw new Error('Không thể khởi tạo chính sách làm việc');
    return created;
  }

  private serializePolicy(policy: WorkPolicyRow) {
    const scheduleMonth = policyScheduleMonth(policy);
    return {
      ...policy,
      schedule_month: scheduleMonth,
      locked: policy.locked || !scheduleMonth,
    };
  }
}
