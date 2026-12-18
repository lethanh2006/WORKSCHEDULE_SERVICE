import { Module } from '@nestjs/common';

import { RepositoriesModule } from '../../repositories/repositories.module';
import { WorkRequestController } from './work-request.controller';
import { WorkRequestService } from './work-request.service';

@Module({
  imports: [RepositoriesModule],
  controllers: [WorkRequestController],
  providers: [WorkRequestService],
})
export class WorkRequestModule {}
