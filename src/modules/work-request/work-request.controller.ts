import {
  Body,
  Controller,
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
  CreateWorkRequestDto,
  RejectWorkRequestDto,
} from './dto/work-request.dto';
import { WorkRequestService } from './work-request.service';

/**
 * Đơn từ nhân sự (nghỉ, đi muộn, về sớm, OT, công tác, remote): nhân viên tạo và hủy, quản lý
 * duyệt hoặc từ chối.
 */
@Controller('api/workschedule/requests')
@UseGuards(RolesGuard)
export class WorkRequestController {
  constructor(private readonly workRequestService: WorkRequestService) {}

  @Get('my/stats')
  @Authenticated()
  stats(@Query('month') month: string, @Req() request: RequestWithContext) {
    return this.workRequestService.stats(month, request.user!);
  }

  @Get('my')
  @Authenticated()
  mine(
    @Query() query: Record<string, string>,
    @Req() request: RequestWithContext,
  ) {
    return this.workRequestService.getMine(query, request.user!);
  }

  @Post()
  @Authenticated()
  create(
    @Body() dto: CreateWorkRequestDto,
    @Req() request: RequestWithContext,
  ) {
    return this.workRequestService.create(dto, request.user!);
  }

  @Patch(':id/cancel')
  @Authenticated()
  cancel(@Param('id') id: string, @Req() request: RequestWithContext) {
    return this.workRequestService.cancel(id, request.user!);
  }

  @Get('admin')
  @Roles(...SCHEDULE_MANAGERS)
  admin(
    @Query() query: Record<string, string>,
    @Req() request: RequestWithContext,
  ) {
    return this.workRequestService.getAdmin(
      query,
      forwardedRequestContext(request),
    );
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Roles(...SCHEDULE_MANAGERS)
  approve(@Param('id') id: string, @Req() request: RequestWithContext) {
    return this.workRequestService.approve(id, request.user!);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Roles(...SCHEDULE_MANAGERS)
  reject(
    @Param('id') id: string,
    @Body() dto: RejectWorkRequestDto,
    @Req() request: RequestWithContext,
  ) {
    return this.workRequestService.reject(id, dto, request.user!);
  }
}
