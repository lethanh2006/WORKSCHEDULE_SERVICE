import { Module } from '@nestjs/common';

import { AttendanceRecordRepository } from './attendance-record.repository';
import { QrTokenRepository } from './qr-token.repository';
import { ScheduleEntryRepository } from './schedule-entry.repository';
import { ScheduleRequestRepository } from './schedule-request.repository';
import { WorkPolicyRepository } from './work-policy.repository';
import { WorkRequestRepository } from './work-request.repository';

const REPOSITORIES = [
  AttendanceRecordRepository,
  QrTokenRepository,
  ScheduleEntryRepository,
  ScheduleRequestRepository,
  WorkPolicyRepository,
  WorkRequestRepository,
];

/** Nơi duy nhất biết bảng nào ở đâu; các module nghiệp vụ chỉ dùng repository. */
@Module({ providers: REPOSITORIES, exports: REPOSITORIES })
export class RepositoriesModule {}
