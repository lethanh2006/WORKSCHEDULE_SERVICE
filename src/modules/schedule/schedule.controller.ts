import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { Authenticated, Roles } from '../../common/decorators/access.decorator';
import { SCHEDULE_MANAGERS } from '../../common/enums/role.enum';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestWithContext } from '../../common/interfaces/request-context.interface';
import { forwardedRequestContext } from '../../common/utils/request.util';
import {
  BulkApproveScheduleDto,
  CreateScheduleRequestDto,
  RejectScheduleRequestDto,
  ResubmitScheduleRequestDto,
  UpdateScheduleEntriesDto,
} from './dto/schedule.dto';
import { ScheduleReviewService } from './schedule-review.service';
import { ScheduleService } from './schedule.service';

/**
 * Lịch làm việc theo tháng: nhân viên đăng ký và gửi lại, quản lý duyệt, sửa, xóa và xem
 * heatmap.
 */
@Controller('api/workschedule')
@UseGuards(RolesGuard)
export class ScheduleController {
  constructor(
    private readonly scheduleService: ScheduleService,
    private readonly scheduleReviewService: ScheduleReviewService,
  ) {}

  @Get('schedule/pending')
  @Roles(...SCHEDULE_MANAGERS)
  pending(
    @Query() query: Record<string, string>,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleReviewService.getPending(
      query,
      forwardedRequestContext(request),
    );
  }

  @Get('schedule/all')
  @Roles(...SCHEDULE_MANAGERS)
  all(
    @Query() query: Record<string, string>,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleReviewService.getAll(
      query,
      forwardedRequestContext(request),
    );
  }

  @Post('schedule/requests/:id/approve')
  @HttpCode(200)
  @Roles(...SCHEDULE_MANAGERS)
  approve(@Param('id') id: string, @Req() request: RequestWithContext) {
    return this.scheduleReviewService.approve(id, request.user!);
  }

  @Post('schedule/requests/:id/reject')
  @HttpCode(200)
  @Roles(...SCHEDULE_MANAGERS)
  reject(
    @Param('id') id: string,
    @Body() dto: RejectScheduleRequestDto,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleReviewService.reject(id, dto, request.user!);
  }

  @Post('schedule/requests/bulk-approve')
  @HttpCode(200)
  @Roles(...SCHEDULE_MANAGERS)
  bulkApprove(
    @Body() dto: BulkApproveScheduleDto,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleReviewService.bulkApprove(dto, request.user!);
  }

  @Get('schedule/heatmap')
  @Roles(...SCHEDULE_MANAGERS)
  heatmap(@Query() query: Record<string, string>) {
    return this.scheduleReviewService.heatmap(query);
  }

  @Get('schedule/monthly-overview')
  @Authenticated()
  monthlyOverview(
    @Query('month') month: string,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleService.monthlyOverview(month, request.user!);
  }

  @Get('schedule/my')
  @Authenticated()
  mine(
    @Query() query: Record<string, string>,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleService.getMine(query, request.user!);
  }

  @Post('schedule/requests')
  @Authenticated()
  create(
    @Body() dto: CreateScheduleRequestDto,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleService.create(dto, request.user!);
  }

  @Post('schedule/requests/:id/resubmit')
  @HttpCode(200)
  @Authenticated()
  resubmit(
    @Param('id') id: string,
    @Body() dto: ResubmitScheduleRequestDto,
    @Req() request: RequestWithContext,
  ) {
    return this.scheduleService.resubmit(id, dto, request.user!);
  }

  @Get('schedule/requests/:id')
  @Roles(...SCHEDULE_MANAGERS)
  info(@Param('id') id: string, @Req() request: RequestWithContext) {
    return this.scheduleReviewService.getInfo(
      id,
      forwardedRequestContext(request),
    );
  }

  @Patch('schedule/requests/:id')
  @Roles(...SCHEDULE_MANAGERS)
  update(@Param('id') id: string, @Body() dto: UpdateScheduleEntriesDto) {
    return this.scheduleReviewService.update(id, dto);
  }

  @Delete('schedule/requests/:id')
  @Roles(...SCHEDULE_MANAGERS)
  remove(@Param('id') id: string) {
    return this.scheduleReviewService.remove(id);
  }
}
