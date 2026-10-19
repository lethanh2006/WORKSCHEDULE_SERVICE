import { Module } from '@nestjs/common';

import { RepositoriesModule } from '../../repositories/repositories.module';
import { UserClientModule } from '../user-client/user-client.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

@Module({
  imports: [RepositoriesModule, UserClientModule],
  controllers: [AttendanceController],
  providers: [AttendanceService],
})
export class AttendanceModule {}
