import type { Pool } from 'pg';

/** Khóa advisory để nhiều instance khởi động cùng lúc không chạy migration song song. */
const MIGRATION_LOCK_KEY = 5004_001;

/**
 * Mỗi migration chạy đúng một lần theo thứ tự và không bao giờ được sửa sau khi đã
 * phát hành; thay đổi schema thêm một migration mới ở cuối.
 */
const MIGRATIONS: ReadonlyArray<{ id: string; sql: string }> = [
  {
    id: '001_initial',
    sql: `
      -- ObjectId 24 ký tự hex của Auth/User; giữ nguyên định dạng id đang có trong API.
      CREATE DOMAIN object_id AS text CHECK (VALUE ~ '^[0-9a-f]{24}$');

      CREATE TABLE schedule_requests (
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
      );
      -- Đơn tuần cũ không có month nên không bị ràng buộc; mỗi nhân viên một đơn mỗi tháng.
      CREATE UNIQUE INDEX schedule_requests_employee_month
        ON schedule_requests (employee_id, month) WHERE month IS NOT NULL;
      CREATE INDEX schedule_requests_employee_week
        ON schedule_requests (employee_id, week_start DESC);
      CREATE INDEX schedule_requests_status_submitted
        ON schedule_requests (status, submitted_at);

      CREATE TABLE schedule_entries (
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
      );

      CREATE TABLE attendance_records (
        id                 object_id PRIMARY KEY,
        employee_id        object_id NOT NULL,
        date               timestamptz NOT NULL,
        schedule_type      text NOT NULL CHECK (schedule_type IN ('office', 'remote')),
        check_in_at        timestamptz,
        check_out_at       timestamptz,
        source             text NOT NULL CHECK (source IN ('qr', 'schedule')),
        schedule_request_id object_id,
        check_in_token_id  object_id,
        check_out_token_id object_id,
        v                  integer NOT NULL DEFAULT 0,
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now(),
        UNIQUE (employee_id, date, source)
      );
      CREATE INDEX attendance_records_date ON attendance_records (date);
      CREATE INDEX attendance_records_schedule_request
        ON attendance_records (schedule_request_id) WHERE schedule_request_id IS NOT NULL;

      CREATE TABLE attendance_qr_tokens (
        id         object_id PRIMARY KEY,
        token      text NOT NULL UNIQUE,
        date       timestamptz NOT NULL,
        expires_at timestamptz NOT NULL,
        v          integer NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX attendance_qr_tokens_expires ON attendance_qr_tokens (expires_at);

      CREATE TABLE work_policy (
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
      );

      CREATE TABLE work_requests (
        id             object_id PRIMARY KEY,
        employee_id    object_id NOT NULL,
        type           text NOT NULL
                       CHECK (type IN ('leave', 'late', 'early', 'overtime', 'business_trip', 'remote')),
        status         text NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
        start_at       timestamptz NOT NULL,
        end_at         timestamptz,
        period         text NOT NULL DEFAULT 'full_day'
                       CHECK (period IN ('full_day', 'morning', 'afternoon')),
        reason         text NOT NULL,
        location       text,
        project        text,
        estimated_cost double precision CHECK (estimated_cost >= 0),
        manager_id     object_id,
        attachment_urls text[] NOT NULL DEFAULT '{}',
        is_school_leave boolean NOT NULL DEFAULT false,
        reviewed_by    object_id,
        reviewed_at    timestamptz,
        reject_reason  text,
        v              integer NOT NULL DEFAULT 0,
        created_at     timestamptz NOT NULL DEFAULT now(),
        updated_at     timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX work_requests_employee_start ON work_requests (employee_id, start_at DESC);
      CREATE INDEX work_requests_employee_created ON work_requests (employee_id, created_at DESC);
      CREATE INDEX work_requests_status_created ON work_requests (status, created_at DESC);
    `,
  },
];

export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         id text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const applied = new Set(
      (
        await client.query<{ id: string }>('SELECT id FROM schema_migrations')
      ).rows.map((row) => row.id),
    );
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.id)) continue;
      try {
        await client.query('BEGIN');
        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [
          migration.id,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    }
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY])
      .catch(() => undefined);
    client.release();
  }
}
