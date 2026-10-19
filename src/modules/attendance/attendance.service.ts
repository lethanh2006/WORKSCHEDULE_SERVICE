import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

import { type AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { ForwardedRequestContext } from '../../common/utils/request.util';
import { AttendanceRecordRepository } from '../../repositories/attendance-record.repository';
import { QrTokenRepository } from '../../repositories/qr-token.repository';
import type { AttendanceRecordRow, DateRange } from '../../repositories/rows';
import { ScheduleEntryRepository } from '../../repositories/schedule-entry.repository';
import { ScheduleRequestRepository } from '../../repositories/schedule-request.repository';
import { UserClientService } from '../user-client/user-client.service';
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
    private readonly userClient: UserClientService,
  ) {}

  async generateQrToken() {
    try {
      const now = new Date();
      const token = await this.qrTokens.issue(
        randomBytes(32).toString('hex'),
        this.vietnamDate(now),
        new Date(now.getTime() + 30_000),
      );
      return { success: true, data: token };
    } catch {
      this.fail('Lỗi hệ thống');
    }
  }

  async scan(dto: ScanAttendanceDto, user: AuthenticatedUser) {
    try {
      const userId = user._id;
      const now = new Date();
      const today = this.vietnamDate(now);
      const candidate = await this.qrTokens.findValid(dto.token, today, now);
      if (!candidate) {
        throw new BadRequestException({
          success: false,
          message: 'Mã QR không hợp lệ hoặc hết hạn',
        });
      }

      const office = await this.entries.findOfficeEntry(
        await this.requests.approvedIdsOf(userId),
        today,
      );
      if (!office) {
        throw new BadRequestException({
          success: false,
          message:
            'Bạn không có lịch làm việc tại văn phòng được duyệt cho ngày hôm nay',
        });
      }

      let record = await this.attendanceRecords.findQrRecord(userId, today);
      if (record?.check_out_at) {
        throw new BadRequestException({
          success: false,
          message: 'Bạn đã check-out hôm nay rồi',
        });
      }

      if (this.hasUsedToken(record, candidate._id)) {
        throw new BadRequestException({
          success: false,
          message: 'Bạn đã sử dụng mã QR này để chấm công',
        });
      }

      const scannedAt = new Date();
      if (!record) {
        record = await this.attendanceRecords.checkIn(
          userId,
          today,
          candidate._id,
          scannedAt,
        );
        if (!record) {
          throw new BadRequestException({
            success: false,
            message: 'Bạn đã check-in hoặc đã sử dụng mã QR này',
          });
        }
        return { success: true, message: 'Check-in thành công', data: record };
      }

      const checkedOut = await this.attendanceRecords.checkOut(
        record._id,
        candidate._id,
        scannedAt,
      );
      if (!checkedOut) {
        throw new BadRequestException({
          success: false,
          message: 'Trạng thái chấm công đã thay đổi, vui lòng thử lại',
        });
      }
      return {
        success: true,
        message: 'Check-out thành công',
        data: checkedOut,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.fail('Lỗi hệ thống');
    }
  }

  async getMine(query: Record<string, string>, user: AuthenticatedUser) {
    try {
      const rows = await this.attendanceRecords.listMine(
        user._id,
        dateRange(query),
      );
      const data = rows.map((row) => ({ ...row, employee: user }));
      return { success: true, count: data.length, data };
    } catch {
      this.fail('Lỗi hệ thống');
    }
  }

  async getToday(context: ForwardedRequestContext) {
    try {
      const rows = await this.attendanceRecords.listCheckedIn(
        this.vietnamDate(new Date()),
      );
      const data = await this.userClient.enrichRows(rows, context);
      return { success: true, count: data.length, data };
    } catch {
      this.fail('Lỗi hệ thống');
    }
  }

  async getReport(
    query: Record<string, string>,
    context: ForwardedRequestContext,
  ) {
    try {
      const rows = await this.attendanceRecords.listReport(
        query.employee_id || undefined,
        dateRange(query),
      );
      const data = await this.userClient.enrichRows(rows, context);
      return { success: true, count: data.length, data };
    } catch {
      this.fail('Lỗi hệ thống');
    }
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

  private fail(message: string): never {
    throw new HttpException(
      { success: false, message },
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
