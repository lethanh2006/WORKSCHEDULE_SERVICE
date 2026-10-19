/* Chuyển dữ liệu Workschedule từ MongoDB (Atlas) sang PostgreSQL, một lần khi cutover.
 *
 * Chỉ ĐỌC MongoDB. Ghi vào PostgreSQL trong một transaction duy nhất, nên lỗi giữa chừng
 * không để lại dữ liệu dở dang, và chạy lại nhiều lần an toàn (upsert theo id).
 *
 *   npm run build
 *   MONGO_URL=... [MONGO_DB_NAME=nrapp] WORKSCHEDULE_DB_USER=... WORKSCHEDULE_DB_PASSWORD=... \
 *   WORKSCHEDULE_DB_NAME=... [WORKSCHEDULE_DB_HOST=127.0.0.1] [WORKSCHEDULE_DB_PORT=5432] \
 *   node scripts/migrate-mongo-to-postgres.cjs [--dry-run]
 *
 * --dry-run đọc, kiểm tra và in báo cáo rồi ROLLBACK, không để lại gì trong PostgreSQL.
 * Document không hợp lệ (sai enum, id hỏng, mồ côi, trùng khóa duy nhất) bị bỏ qua và liệt
 * kê trong báo cáo; đối chiếu số lượng trước khi chuyển Workschedule sang PostgreSQL.
 */
const { MongoClient } = require('mongodb');
const { Pool } = require('pg');
const { runMigrations } = require('../dist/database/migrations');

const dryRun = process.argv.includes('--dry-run');
const OBJECT_ID = /^[0-9a-f]{24}$/;
const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const PERIODS = ['full_day', 'morning', 'afternoon'];
const ENTRY_TYPES = ['office', 'remote', 'day_off', 'leave'];
const REQUEST_STATUSES = ['pending', 'approved', 'rejected'];
const WORK_TYPES = ['leave', 'late', 'early', 'overtime', 'business_trip', 'remote'];
const WORK_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'];

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Thiếu biến môi trường ${name}`);
  return value;
}

/** ObjectId hoặc chuỗi 24 hex -> chuỗi hex viết thường; ngược lại null. */
function id(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).toLowerCase();
  return OBJECT_ID.test(text) ? text : null;
}
const date = (value) => {
  if (value === undefined || value === null) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
};
const oneOf = (value, allowed, fallback) =>
  value === undefined || value === null ? fallback : allowed.includes(value) ? value : undefined;
const text = (value) => (value === undefined || value === null ? null : String(value));

/** Mỗi bảng: collection nguồn, bảng đích, và hàm chuyển một document thành hàng hoặc lỗi. */
const TABLES = [
  {
    name: 'schedule_requests',
    collection: 'schedulerequests',
    columns: ['id', 'employee_id', 'week_start', 'month', 'status', 'submitted_at', 'reviewed_by', 'reviewed_at', 'reject_reason', 'v', 'created_at', 'updated_at'],
    convert: (d) => {
      const row = {
        id: id(d._id), employee_id: id(d.employee_id), week_start: date(d.week_start),
        month: d.month ?? null, status: oneOf(d.status, REQUEST_STATUSES, 'pending'),
        submitted_at: date(d.submitted_at), reviewed_by: id(d.reviewed_by), reviewed_at: date(d.reviewed_at),
        reject_reason: text(d.reject_reason), v: d.__v ?? 0,
        created_at: date(d.createdAt) ?? new Date(), updated_at: date(d.updatedAt) ?? new Date(),
      };
      if (!row.id || !row.employee_id) return { error: 'id hoặc employee_id không phải ObjectId' };
      if (!row.week_start) return { error: 'thiếu hoặc sai week_start' };
      if (row.month !== null && !MONTH.test(row.month)) return { error: `month sai định dạng: ${row.month}` };
      if (!row.status) return { error: `status lạ: ${d.status}` };
      return { row };
    },
  },
  {
    name: 'schedule_entries',
    collection: 'scheduleentries',
    columns: ['id', 'request_id', 'date', 'type', 'period', 'note', 'v', 'created_at', 'updated_at'],
    convert: (d) => {
      const row = {
        id: id(d._id), request_id: id(d.request_id), date: date(d.date),
        type: oneOf(d.type, ENTRY_TYPES), period: oneOf(d.period, PERIODS, 'full_day'),
        note: text(d.note), v: d.__v ?? 0,
        created_at: date(d.createdAt) ?? new Date(), updated_at: date(d.updatedAt) ?? new Date(),
      };
      if (!row.id || !row.request_id) return { error: 'id hoặc request_id không phải ObjectId' };
      if (!row.date) return { error: 'thiếu hoặc sai date' };
      if (!row.type) return { error: `type lạ: ${d.type}` };
      if (!row.period) return { error: `period lạ: ${d.period}` };
      return { row };
    },
  },
  {
    name: 'attendance_records',
    collection: 'attendancerecords',
    columns: ['id', 'employee_id', 'date', 'schedule_type', 'check_in_at', 'check_out_at', 'source', 'schedule_request_id', 'check_in_token_id', 'check_out_token_id', 'v', 'created_at', 'updated_at'],
    convert: (d) => {
      const row = {
        id: id(d._id), employee_id: id(d.employee_id), date: date(d.date),
        schedule_type: oneOf(d.schedule_type, ['office', 'remote']),
        check_in_at: date(d.check_in_at), check_out_at: date(d.check_out_at),
        source: oneOf(d.source, ['qr', 'schedule']),
        schedule_request_id: id(d.schedule_request_id), check_in_token_id: id(d.check_in_token_id),
        check_out_token_id: id(d.check_out_token_id), v: d.__v ?? 0,
        created_at: date(d.createdAt) ?? new Date(), updated_at: date(d.updatedAt) ?? new Date(),
      };
      if (!row.id || !row.employee_id) return { error: 'id hoặc employee_id không phải ObjectId' };
      if (!row.date) return { error: 'thiếu hoặc sai date' };
      if (!row.schedule_type || !row.source) return { error: 'schedule_type hoặc source lạ' };
      if (row.check_in_at === undefined || row.check_out_at === undefined) return { error: 'check-in/out sai kiểu ngày' };
      return { row };
    },
  },
  {
    name: 'work_policy',
    collection: 'workpolicies',
    columns: ['id', 'singleton_key', 'registration_start', 'registration_end', 'locked', 'updated_by', 'v', 'created_at', 'updated_at'],
    // Dữ liệu cũ có thể thiếu singleton_key và (hiếm) có nhiều bản; chỉ giữ bản cập nhật mới nhất.
    pick: (docs) => [[...docs].sort((a, b) => new Date(b.updatedAt ?? 0) - new Date(a.updatedAt ?? 0))[0]].filter(Boolean),
    convert: (d) => {
      const row = {
        id: id(d._id), singleton_key: 'default', registration_start: date(d.registration_start),
        registration_end: date(d.registration_end), locked: d.locked ?? true, updated_by: id(d.updated_by),
        v: d.__v ?? 0, created_at: date(d.createdAt) ?? new Date(), updated_at: date(d.updatedAt) ?? new Date(),
      };
      if (!row.id) return { error: '_id không phải ObjectId' };
      if (!row.registration_start || !row.registration_end) return { error: 'thiếu thời gian đăng ký' };
      return { row };
    },
  },
  {
    name: 'work_requests',
    collection: 'workrequests',
    columns: ['id', 'employee_id', 'type', 'status', 'start_at', 'end_at', 'period', 'reason', 'location', 'project', 'estimated_cost', 'manager_id', 'attachment_urls', 'is_school_leave', 'reviewed_by', 'reviewed_at', 'reject_reason', 'v', 'created_at', 'updated_at'],
    convert: (d) => {
      const row = {
        id: id(d._id), employee_id: id(d.employee_id), type: oneOf(d.type, WORK_TYPES),
        status: oneOf(d.status, WORK_STATUSES, 'pending'), start_at: date(d.start_at), end_at: date(d.end_at),
        period: oneOf(d.period, PERIODS, 'full_day'), reason: text(d.reason), location: text(d.location),
        project: text(d.project), estimated_cost: d.estimated_cost ?? null, manager_id: id(d.manager_id),
        attachment_urls: Array.isArray(d.attachment_urls) ? d.attachment_urls.map(String) : [],
        is_school_leave: d.is_school_leave === true, reviewed_by: id(d.reviewed_by), reviewed_at: date(d.reviewed_at),
        reject_reason: text(d.reject_reason), v: d.__v ?? 0,
        created_at: date(d.createdAt) ?? new Date(), updated_at: date(d.updatedAt) ?? new Date(),
      };
      if (!row.id || !row.employee_id) return { error: 'id hoặc employee_id không phải ObjectId' };
      if (!row.type || !row.status || !row.period) return { error: 'type, status hoặc period lạ' };
      if (!row.start_at || !row.reason) return { error: 'thiếu start_at hoặc reason' };
      if (row.end_at === undefined || row.reviewed_at === undefined) return { error: 'sai kiểu ngày' };
      if (row.estimated_cost !== null && !(Number(row.estimated_cost) >= 0)) return { error: 'estimated_cost âm' };
      return { row };
    },
  },
];
// Token QR sống 30 giây nên không chuyển; bảng mới trống là đúng.

function upsert(table, columns) {
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
  const updates = columns.filter((column) => column !== 'id').map((column) => `${column} = EXCLUDED.${column}`).join(', ');
  return `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT (id) DO UPDATE SET ${updates}`;
}

async function main() {
  const mongo = new MongoClient(required('MONGO_URL'), { serverSelectionTimeoutMS: 15_000 });
  const pool = new Pool({
    host: process.env.WORKSCHEDULE_DB_HOST?.trim() || '127.0.0.1',
    port: Number(process.env.WORKSCHEDULE_DB_PORT) || 5432,
    user: required('WORKSCHEDULE_DB_USER'),
    password: required('WORKSCHEDULE_DB_PASSWORD'),
    database: required('WORKSCHEDULE_DB_NAME'),
    ssl: process.env.WORKSCHEDULE_DB_SSL?.toLowerCase() === 'true' ? { rejectUnauthorized: true } : false,
  });
  const report = [];
  try {
    await mongo.connect();
    const source = mongo.db(process.env.MONGO_DB_NAME?.trim() || 'nrapp');
    await runMigrations(pool);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Hàng được ghi theo thứ tự phụ thuộc: đơn trước, rồi entry trỏ vào đơn.
      const writtenRequestIds = new Set();
      for (const table of TABLES) {
        const docs = await source.collection(table.collection).find({}).toArray();
        const selected = table.pick ? table.pick(docs) : docs;
        const result = { table: table.name, read: docs.length, written: 0, skipped: [] };
        for (const doc of selected) {
          const { row, error } = table.convert(doc);
          if (error) { result.skipped.push(`${doc._id}: ${error}`); continue; }
          if (table.name === 'schedule_entries' && !writtenRequestIds.has(row.request_id)) {
            result.skipped.push(`${doc._id}: đơn ${row.request_id} không tồn tại (mồ côi)`);
            continue;
          }
          await client.query('SAVEPOINT row');
          try {
            await client.query(upsert(table.name, table.columns), table.columns.map((column) => row[column]));
            await client.query('RELEASE SAVEPOINT row');
            result.written += 1;
            if (table.name === 'schedule_requests') writtenRequestIds.add(row.id);
          } catch (error) {
            await client.query('ROLLBACK TO SAVEPOINT row');
            result.skipped.push(`${doc._id}: ${error.message}`);
          }
        }
        if (table.pick && docs.length > selected.length) {
          result.skipped.push(`${docs.length - selected.length} bản ghi cũ hơn bị bỏ vì chỉ giữ một chính sách`);
        }
        report.push(result);
      }
      await client.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await mongo.close().catch(() => undefined);
    await pool.end().catch(() => undefined);
  }

  console.log(dryRun ? 'DRY RUN (đã rollback, PostgreSQL không đổi)' : 'ĐÃ GHI vào PostgreSQL');
  let problems = 0;
  for (const item of report) {
    console.log(`${item.table}: đọc ${item.read}, ghi ${item.written}, bỏ qua ${item.skipped.length}`);
    for (const line of item.skipped.slice(0, 20)) console.log(`  - ${line}`);
    if (item.skipped.length > 20) console.log(`  … và ${item.skipped.length - 20} dòng nữa`);
    problems += item.skipped.length;
  }
  if (problems > 0) console.log(`\nCó ${problems} bản ghi bị bỏ qua; kiểm tra trước khi chuyển Workschedule sang PostgreSQL.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
