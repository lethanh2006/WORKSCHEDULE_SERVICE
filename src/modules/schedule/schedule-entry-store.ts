import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { AppException } from '../../common/errors/app.exception';
import { vietnamDateKey } from '../../common/utils/schedule-month';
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
    manager: EntityManager,
  ): Promise<void> {
    return this.entries.replace(requestId, replacement, manager);
  }

  async assertPastUnchanged(
    replacement: NormalizedScheduleEntry[],
    requestId: string | undefined,
    manager: EntityManager,
  ): Promise<void> {
    const today = vietnamDateKey();
    const current = requestId
      ? await this.entries.findByRequest(requestId, manager)
      : [];
    assertPastEntriesUnchanged(current, replacement, today);
  }

  /** Lịch tháng không được lấy ngày mà lịch tuần cũ (chờ duyệt hoặc đã duyệt) đang giữ. */
  async assertNoLegacyOverlap(
    employeeId: string,
    replacement: NormalizedScheduleEntry[],
    manager: EntityManager,
  ): Promise<void> {
    const legacyIds = await this.requests.activeLegacyIds(employeeId, manager);
    if (legacyIds.length === 0) return;
    const overlap = await this.entries.findOverlap(
      legacyIds,
      replacement.map((entry) => entry.date),
      manager,
    );
    if (overlap) throw new AppException('SCHEDULE_LEGACY_OVERLAP');
  }
}
