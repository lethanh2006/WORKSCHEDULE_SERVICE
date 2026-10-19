import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';

import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  endOfVietnamMonth,
  policyScheduleMonth,
  vietnamDateKey,
} from '../../common/utils/schedule-month';
import type { WorkPolicyRow } from '../../repositories/rows';
import { WorkPolicyRepository } from '../../repositories/work-policy.repository';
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
      throw new BadRequestException({
        success: false,
        message: 'Thời gian kết thúc đăng ký phải sau thời gian bắt đầu.',
      });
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
        throw new BadRequestException({
          success: false,
          message:
            'Mỗi đợt đăng ký chỉ được nằm trong một tháng theo giờ Việt Nam.',
        });
      }
      if (
        (dto.registration_start &&
          vietnamDateKey(registrationStart) < vietnamDateKey()) ||
        (dto.registration_end &&
          vietnamDateKey(registrationEnd) < vietnamDateKey()) ||
        (dto.locked === false && registrationEnd < new Date())
      ) {
        throw new BadRequestException({
          success: false,
          message: 'Không thể mở đợt đăng ký vào ngày đã qua.',
        });
      }
    }

    const policy = await this.policies.update(current._id, {
      registration_start: registrationStart,
      registration_end: registrationEnd,
      locked: typeof dto.locked === 'boolean' ? dto.locked : current.locked,
      updated_by: user._id,
    });
    if (!policy) {
      throw new InternalServerErrorException({
        success: false,
        message: 'Không thể cập nhật chính sách làm việc.',
      });
    }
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
    if (!created) {
      throw new InternalServerErrorException({
        success: false,
        message: 'Không thể khởi tạo chính sách làm việc.',
      });
    }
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
