import { BadRequestException, Injectable } from '@nestjs/common';

import { vietnamDateKey } from '../../common/utils/schedule-month';
import type { Queryable } from '../../database/database.service';
import { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import type { NormalizedScheduleEntry } from './schedule-entry-validator';
import { assertPastEntriesUnchanged } from './schedule-rules';

/**
 * Kiểm tra và ghi entry của một đơn lịch trong transaction do nơi gọi mở. Dùng chung
 * cho nhân viên đăng ký và quản lý duyệt.
 */
@Injectable()
export class ScheduleEntryStore {
  constructor(
    private readonly requests: ScheduleRequestRepository,
    private readonly entries: ScheduleEntryRepository,
  ) {}

  replace(
    requestId: string,
    replacement: NormalizedScheduleEntry[],
    tx: Queryable,
  ): Promise<void> {
    return this.entries.replace(requestId, replacement, tx);
  }

  async assertPastUnchanged(
    replacement: NormalizedScheduleEntry[],
    requestId: string | undefined,
    tx: Queryable,
  ): Promise<void> {
    const today = vietnamDateKey();
    const current = requestId
      ? await this.entries.findByRequest(requestId, tx)
      : [];
    assertPastEntriesUnchanged(current, replacement, today);
  }

  /** Lịch tháng không được lấy ngày mà lịch tuần cũ (chờ duyệt hoặc đã duyệt) đang giữ. */
  async assertNoLegacyOverlap(
    employeeId: string,
    replacement: NormalizedScheduleEntry[],
    tx: Queryable,
  ): Promise<void> {
    const legacyIds = await this.requests.activeLegacyIds(employeeId, tx);
    if (legacyIds.length === 0) return;
    const overlap = await this.entries.findOverlap(
      legacyIds,
      replacement.map((entry) => entry.date),
      tx,
    );
    if (overlap)
      throw new BadRequestException({
        success: false,
        message:
          'Có ngày đã được đăng ký trong lịch tuần cũ. Vui lòng bỏ ngày trùng trước khi gửi lịch tháng.',
      });
  }
}
