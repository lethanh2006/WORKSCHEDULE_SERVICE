import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Database local cũ đã được runner SQL trước TypeORM (bảng `schema_migrations`) tạo đúng
 * schema này, nên mọi câu lệnh đều bỏ qua đối tượng đã có thay vì báo lỗi khi khởi động.
 */
export class InitialWorkscheduleSchema1797000000000 implements MigrationInterface {
  name = 'InitialWorkscheduleSchema1797000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        -- ObjectId 24 ký tự hex của Auth/User; giữ nguyên định dạng id đang có trong API.
        CREATE DOMAIN object_id AS text CHECK (VALUE ~ '^[0-9a-f]{24}$');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS schedule_requests (
        id            object_id PRIMARY KEY,
        employee_id   object_id NOT NULL,
        week_start    timestamptz NOT NULL,
        month         text CHECK (month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'),
        status        text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected')),
        submitted_at  timestamptz,
        reviewed_by   object_id,
        reviewed_at   timestamptz,
        reject_reason text,
        v             integer NOT NULL DEFAULT 0,
        created_at    timestamptz NOT NULL DEFAULT now(),
        updated_at    timestamptz NOT NULL DEFAULT now()
      )
    `);
    // Đơn tuần cũ không có month nên không bị ràng buộc; mỗi nhân viên một đơn mỗi tháng.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS schedule_requests_employee_month
        ON schedule_requests (employee_id, month) WHERE month IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS schedule_requests_employee_week
        ON schedule_requests (employee_id, week_start DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS schedule_requests_status_submitted
        ON schedule_requests (status, submitted_at)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS schedule_entries (
        id         object_id PRIMARY KEY,
        request_id object_id NOT NULL REFERENCES schedule_requests (id) ON DELETE CASCADE,
        date       timestamptz NOT NULL,
        type       text NOT NULL CHECK (type IN ('office', 'remote', 'day_off', 'leave')),
        period     text NOT NULL DEFAULT 'full_day'
                   CHECK (period IN ('full_day', 'morning', 'afternoon')),
        note       text,
        v          integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (request_id, date)
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS attendance_records (
        id                  object_id PRIMARY KEY,
        employee_id         object_id NOT NULL,
        date                timestamptz NOT NULL,
        schedule_type       text NOT NULL CHECK (schedule_type IN ('office', 'remote')),
        check_in_at         timestamptz,
        check_out_at        timestamptz,
        source              text NOT NULL CHECK (source IN ('qr', 'schedule')),
        schedule_request_id object_id,
        check_in_token_id   object_id,
        check_out_token_id  object_id,
        v                   integer NOT NULL DEFAULT 0,
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now(),
        UNIQUE (employee_id, date, source)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS attendance_records_date ON attendance_records (date)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS attendance_records_schedule_request
        ON attendance_records (schedule_request_id) WHERE schedule_request_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS attendance_qr_tokens (
        id         object_id PRIMARY KEY,
        token      text NOT NULL UNIQUE,
        date       timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        v          integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS attendance_qr_tokens_expires
        ON attendance_qr_tokens (expires_at)
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS work_policy (
        id                 object_id PRIMARY KEY,
        singleton_key      text NOT NULL UNIQUE DEFAULT 'default'
                           CHECK (singleton_key = 'default'),
        registration_start timestamptz NOT NULL,
        registration_end   timestamptz NOT NULL,
        locked             boolean NOT NULL DEFAULT true,
        updated_by         object_id,
        v                  integer NOT NULL DEFAULT 0,
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS work_requests (
        id              object_id PRIMARY KEY,
        employee_id     object_id NOT NULL,
        type            text NOT NULL
                        CHECK (type IN ('leave', 'late', 'early', 'overtime', 'business_trip', 'remote')),
        status          text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        start_at        timestamptz NOT NULL,
        end_at          timestamptz,
        period          text NOT NULL DEFAULT 'full_day'
                        CHECK (period IN ('full_day', 'morning', 'afternoon')),
        reason          text NOT NULL,
        location        text,
        project         text,
        estimated_cost  double precision CHECK (estimated_cost >= 0),
        manager_id      object_id,
        attachment_urls text[] NOT NULL DEFAULT '{}',
        is_school_leave boolean NOT NULL DEFAULT false,
        reviewed_by     object_id,
        reviewed_at     timestamptz,
        reject_reason   text,
        v               integer NOT NULL DEFAULT 0,
        created_at      timestamptz NOT NULL DEFAULT now(),
        updated_at      timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS work_requests_employee_start
        ON work_requests (employee_id, start_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS work_requests_employee_created
        ON work_requests (employee_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS work_requests_status_created
        ON work_requests (status, created_at DESC)
    `);
    await queryRunner.query('DROP TABLE IF EXISTS schema_migrations');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS work_requests');
    await queryRunner.query('DROP TABLE IF EXISTS work_policy');
    await queryRunner.query('DROP TABLE IF EXISTS attendance_qr_tokens');
    await queryRunner.query('DROP TABLE IF EXISTS attendance_records');
    await queryRunner.query('DROP TABLE IF EXISTS schedule_entries');
    await queryRunner.query('DROP TABLE IF EXISTS schedule_requests');
    await queryRunner.query('DROP DOMAIN IF EXISTS object_id');
  }
}
