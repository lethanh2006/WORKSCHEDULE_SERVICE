import type { TypeOrmModuleOptions } from '@nestjs/typeorm';
import type { DataSourceOptions } from 'typeorm';

import { AttendanceQrTokenEntity } from './entities/attendance-qr-token.entity';
import { AttendanceRecordEntity } from './entities/attendance-record.entity';
import { ScheduleEntryEntity } from './entities/schedule-entry.entity';
import { ScheduleRequestEntity } from './entities/schedule-request.entity';
import { WorkPolicyEntity } from './entities/work-policy.entity';
import { WorkRequestEntity } from './entities/work-request.entity';
import { InitialWorkscheduleSchema1797000000000 } from './migrations/1797000000000-initial-workschedule-schema';

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Giá trị cấu hình số nguyên dương không hợp lệ: ${value}`);
  }
  return parsed;
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Thiếu biến môi trường ${name} của Workschedule Service`);
  }
  return value;
}

export function workscheduleDatabaseOptions(): TypeOrmModuleOptions &
  DataSourceOptions {
  const sslEnabled = process.env.WORKSCHEDULE_DB_SSL?.toLowerCase() === 'true';

  return {
    type: 'postgres',
    host: process.env.WORKSCHEDULE_DB_HOST?.trim() || '127.0.0.1',
    port: positiveInteger(process.env.WORKSCHEDULE_DB_PORT, 5432),
    username: requiredEnvironment('WORKSCHEDULE_DB_USER'),
    password: requiredEnvironment('WORKSCHEDULE_DB_PASSWORD'),
    database: requiredEnvironment('WORKSCHEDULE_DB_NAME'),
    entities: [
      AttendanceQrTokenEntity,
      AttendanceRecordEntity,
      ScheduleEntryEntity,
      ScheduleRequestEntity,
      WorkPolicyEntity,
      WorkRequestEntity,
    ],
    migrations: [InitialWorkscheduleSchema1797000000000],
    migrationsRun:
      process.env.WORKSCHEDULE_DB_RUN_MIGRATIONS?.toLowerCase() !== 'false',
    migrationsTableName: 'workschedule_migrations',
    migrationsTransactionMode: 'all',
    synchronize: false,
    retryAttempts: 10,
    retryDelay: 3000,
    poolSize: 10,
    connectTimeoutMS: 5_000,
    extra: {
      idleTimeoutMillis: 30_000,
      // Câu lệnh hoặc transaction treo không được giữ kết nối của pool vô thời hạn.
      statement_timeout: 15_000,
      idle_in_transaction_session_timeout: 15_000,
    },
    ssl: sslEnabled ? { rejectUnauthorized: true } : false,
  };
}
