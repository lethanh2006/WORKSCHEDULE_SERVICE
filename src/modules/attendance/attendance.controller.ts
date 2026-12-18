import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { Authenticated, Roles } from '../../common/decorators/access.decorator';
import { SCHEDULE_MANAGERS } from '../../common/enums/role.enum';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestWithContext } from '../../common/interfaces/request-context.interface';
import { AttendanceService } from './attendance.service';
import { ScanAttendanceDto } from './dto/scan-attendance.dto';

/** Chấm công: nhân viên quét QR và xem lịch sử của mình; quản lý tạo mã QR và xem báo cáo. */
@Controller('api/workschedule/attendance')
@UseGuards(RolesGuard)
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @Post('scan')
  @HttpCode(200)
  @Authenticated()
  scan(@Body() dto: ScanAttendanceDto, @Req() request: RequestWithContext) {
    return this.attendanceService.scan(dto, request.user!);
  }

  @Get('my')
  @Authenticated()
  mine(
    @Query() query: Record<string, string>,
    @Req() request: RequestWithContext,
  ) {
    return this.attendanceService.getMine(query, request.user!);
  }

  @Post('qr/generate')
  @Roles(...SCHEDULE_MANAGERS)
  generate() {
    return this.attendanceService.generateQrToken();
  }

  @Get('today')
  @Roles(...SCHEDULE_MANAGERS)
  today() {
    return this.attendanceService.getToday();
  }

  @Get('report')
  @Roles(...SCHEDULE_MANAGERS)
  report(@Query() query: Record<string, string>) {
    return this.attendanceService.getReport(query);
  }
}
