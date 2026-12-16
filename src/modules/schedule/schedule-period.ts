import { BadRequestException } from '@nestjs/common';

import { getWeekStartRange, parseIsoWeek } from '../../common/utils/date';
import { scheduleMonthRange } from '../../common/utils/schedule-month';
import { atVietnamTime } from '../../common/utils/vietnam-time';
import type { WorkPeriod } from '../../database/entities/schedule-entry.entity';
import type { RequestPeriod } from '../../repositories/schedule-request.repository';

export function remoteTimes(date: Date, period: WorkPeriod) {
  if (period === 'morning') {
    return {
      checkIn: atVietnamTime(date, 8, 30),
      checkOut: atVietnamTime(date, 12, 0),
    };
  }
  if (period === 'afternoon') {
    return {
      checkIn: atVietnamTime(date, 13, 30),
      checkOut: atVietnamTime(date, 17, 30),
    };
  }
  return {
    checkIn: atVietnamTime(date, 8, 30),
    checkOut: atVietnamTime(date, 17, 30),
  };
}

/**
 * Kỳ mà truy vấn danh sách yêu cầu lọc theo: `month`, hoặc `week` ISO của dữ liệu cũ.
 * Một tháng cũng khớp các đơn tuần cũ bắt đầu trong hoặc ngay trước tháng đó.
 */
export function requestPeriod(query: Record<string, string>): RequestPeriod {
  if (query.month !== undefined) {
    const range = scheduleMonthRange(query.month);
    if (!range)
      throw new BadRequestException({
        success: false,
        message: 'Tháng cần xem phải có định dạng YYYY-MM.',
      });
    const legacyStart = new Date(range.start);
    legacyStart.setUTCDate(legacyStart.getUTCDate() - 6);
    return {
      kind: 'month',
      month: query.month,
      legacyFrom: legacyStart,
      to: range.end,
    };
  }
  const week = typeof query.week === 'string' ? parseIsoWeek(query.week) : null;
  if (!week) return { kind: 'all' };
  const { from, to } = getWeekStartRange(week);
  return { kind: 'week', from, to };
}

/** Đơn theo tháng sửa được; đơn tuần cũ chỉ để xem. */
export function editableRequestMonth(request: { month?: string }): string {
  if (!scheduleMonthRange(request.month)) {
    throw new BadRequestException({
      success: false,
      message:
        'Lịch tuần cũ chỉ dùng để xem. Hãy tạo đăng ký theo tháng cho các ngày mới.',
    });
  }
  return request.month as string;
}

export function requestDateRange(request: {
  month?: string;
  week_start?: Date | string;
}) {
  const range = scheduleMonthRange(request.month);
  if (range) return range;
  const start = new Date(request.week_start as Date | string);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 7);
  return { start, end };
}
