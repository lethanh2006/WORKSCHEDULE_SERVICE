import { Module } from '@nestjs/common';

import { RepositoriesModule } from '../../repositories/repositories.module';
import { PolicyModule } from '../policy/policy.module';
import { UserClientModule } from '../user-client/user-client.module';
import { ScheduleEntryStore } from './schedule-entry-store';
import { ScheduleReviewService } from './schedule-review.service';
import { ScheduleController } from './schedule.controller';
import { ScheduleService } from './schedule.service';

@Module({
  imports: [RepositoriesModule, PolicyModule, UserClientModule],
  controllers: [ScheduleController],
  providers: [ScheduleService, ScheduleReviewService, ScheduleEntryStore],
})
export class ScheduleModule {}
