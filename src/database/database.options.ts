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
    // Schema luôn khớp code lúc khởi động; tắt khi chạy nhiều bản cùng lúc và migrate bằng tay.
    migrationsRun:
      process.env.WORKSCHEDULE_DB_RUN_MIGRATIONS?.toLowerCase() !== 'false',
    migrationsTableName: 'workschedule_migrations',
    // Lỗi giữa chừng thì hủy mọi migration của lần chạy, không để schema dở dang.
    migrationsTransactionMode: 'all',
    // Không cho TypeORM tự sửa schema theo entity (có thể xóa cột cùng dữ liệu).
    synchronize: false,
    // Chờ PostgreSQL khởi động tới khoảng 30 giây thay vì thoát ngay.
    retryAttempts: 10,
    retryDelay: 3000,
    // Mỗi request chỉ chạy vài câu ngắn; 10 kết nối đủ tải và chừa chỗ trong max_connections
    // của PostgreSQL (20–30 ở cụm Kubernetes) cho bản thứ hai, migration và psql.
    poolSize: 10,
    // Driver pg mặc định chờ kết nối vô hạn; database không tới được thì báo lỗi sau 5 giây.
    connectTimeoutMS: 5_000,
    extra: {
      // Giữ kết nối qua các đợt request liên tiếp, trả lại cho PostgreSQL khi rảnh.
      idleTimeoutMillis: 30_000,
      // Câu lệnh hoặc transaction treo không được giữ kết nối của pool vô thời hạn.
      statement_timeout: 15_000,
      idle_in_transaction_session_timeout: 15_000,
    },
    // Bật SSL thì luôn kiểm tra chứng chỉ server, không chấp nhận chứng chỉ giả.
    ssl: sslEnabled ? { rejectUnauthorized: true } : false,
  };
}
