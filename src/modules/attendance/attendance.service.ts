import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';

import { AppException } from '../../common/errors/app.exception';
import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AttendanceRecordRepository,
  type AttendanceRecordRow,
  type DateRange,
} from '../../repositories/attendance-record.repository';
import { QrTokenRepository } from '../../repositories/qr-token.repository';
import { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import { ScanAttendanceDto } from './dto/scan-attendance.dto';

function dateRange(query: Record<string, string>): DateRange {
  return {
    ...(query.from ? { from: new Date(query.from) } : {}),
    ...(query.to ? { to: new Date(query.to) } : {}),
  };
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly qrTokens: QrTokenRepository,
    private readonly attendanceRecords: AttendanceRecordRepository,
    private readonly entries: ScheduleEntryRepository,
    private readonly requests: ScheduleRequestRepository,
  ) {}

  async generateQrToken() {
    const now = new Date();
    const token = await this.qrTokens.issue(
      randomBytes(32).toString('hex'),
      this.vietnamDate(now),
      new Date(now.getTime() + 30_000),
    );
    return { success: true, data: token };
  }

  async scan(dto: ScanAttendanceDto, user: AuthenticatedUser) {
    const userId = user._id;
    const now = new Date();
    const today = this.vietnamDate(now);
    const candidate = await this.qrTokens.findValid(dto.token, today, now);
    if (!candidate) throw new AppException('QR_TOKEN_INVALID');

    const office = await this.entries.findOfficeEntry(
      await this.requests.approvedIdsOf(userId),
      today,
    );
    if (!office) throw new AppException('ATTENDANCE_NO_OFFICE_SCHEDULE');

    let record = await this.attendanceRecords.findQrRecord(userId, today);
    if (record?.check_out_at) {
      throw new AppException('ATTENDANCE_ALREADY_CHECKED_OUT');
    }
    if (this.hasUsedToken(record, candidate._id)) {
      throw new AppException('QR_TOKEN_USED');
    }

    const scannedAt = new Date();
    if (!record) {
      record = await this.attendanceRecords.checkIn(
        userId,
        today,
        candidate._id,
        scannedAt,
      );
      if (!record) throw new AppException('ATTENDANCE_ALREADY_CHECKED_IN');
      return { success: true, message: 'Check-in thành công', data: record };
    }

    const checkedOut = await this.attendanceRecords.checkOut(
      record._id,
      candidate._id,
      scannedAt,
    );
    if (!checkedOut) throw new AppException('ATTENDANCE_CHANGED');
    return {
      success: true,
      message: 'Check-out thành công',
      data: checkedOut,
    };
  }

  async getMine(query: Record<string, string>, user: AuthenticatedUser) {
    const data = await this.attendanceRecords.listMine(
      user._id,
      dateRange(query),
    );
    return { success: true, count: data.length, data };
  }

  async getToday() {
    const data = await this.attendanceRecords.listCheckedIn(
      this.vietnamDate(new Date()),
    );
    return { success: true, count: data.length, data };
  }

  async getReport(query: Record<string, string>) {
    const data = await this.attendanceRecords.listReport(
      query.employee_id || undefined,
      dateRange(query),
    );
    return { success: true, count: data.length, data };
  }

  private vietnamDate(now: Date): Date {
    const offset = 7 * 60;
    const local = new Date(
      now.getTime() + (offset + now.getTimezoneOffset()) * 60_000,
    );
    return new Date(
      Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()),
    );
  }

  private hasUsedToken(
    record: Pick<
      AttendanceRecordRow,
      'check_in_token_id' | 'check_out_token_id'
    > | null,
    tokenId: unknown,
  ): boolean {
    if (!record) return false;
    const expected = String(tokenId);
    return [record.check_in_token_id, record.check_out_token_id].some(
      (usedTokenId) => usedTokenId && String(usedTokenId) === expected,
    );
  }
}
