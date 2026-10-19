import { randomBytes } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';

import { Database } from '../database/database.service';
import { AttendanceRecordRepository } from './attendance-record.repository';
import { QrTokenRepository } from './qr-token.repository';
import { ScheduleEntryRepository } from './schedule-entry.repository';
import { ScheduleRequestRepository } from './schedule-request.repository';
import { newObjectId } from './sql';
import { WorkPolicyRepository } from './work-policy.repository';
import { WorkRequestRepository } from './work-request.repository';

// Cần một PostgreSQL thật (không có trong CI): đặt WORKSCHEDULE_TEST_DATABASE_URL
// trỏ tới một server cho phép tạo database, ví dụ postgres://user:pass@127.0.0.1:5432/postgres.
const adminUrl = process.env.WORKSCHEDULE_TEST_DATABASE_URL;
const integration = adminUrl ? describe : describe.skip;
const anyDate: unknown = expect.any(Date);

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const entry = (
  date: string,
  type: 'office' | 'remote' = 'office',
  note?: string,
) => ({
  date: day(date),
  type,
  period: 'full_day' as const,
  ...(note ? { note } : {}),
});

integration('Repository workschedule với PostgreSQL thật', () => {
  const databaseName = `ws_test_${randomBytes(6).toString('hex')}`;
  let database: Database;
  let requests: ScheduleRequestRepository;
  let entries: ScheduleEntryRepository;
  let attendance: AttendanceRecordRepository;
  let tokens: QrTokenRepository;
  let policies: WorkPolicyRepository;
  let workRequests: WorkRequestRepository;
  const employee = newObjectId();
  const admin = newObjectId();

  async function adminClient() {
    const client = new Client({ connectionString: adminUrl });
    await client.connect();
    return client;
  }

  beforeAll(async () => {
    const control = await adminClient();
    await control.query(`CREATE DATABASE ${databaseName}`);
    await control.end();
    const url = new URL(adminUrl!);
    const values: Record<string, string> = {
      WORKSCHEDULE_DB_HOST: url.hostname,
      WORKSCHEDULE_DB_PORT: url.port || '5432',
      WORKSCHEDULE_DB_USER: decodeURIComponent(url.username),
      WORKSCHEDULE_DB_PASSWORD: decodeURIComponent(url.password) || 'unused',
      WORKSCHEDULE_DB_NAME: databaseName,
    };
    database = new Database({
      get: (key: string) => values[key],
    } as ConfigService);
    await database.onModuleInit();
    requests = new ScheduleRequestRepository(database);
    entries = new ScheduleEntryRepository(database);
    attendance = new AttendanceRecordRepository(database);
    tokens = new QrTokenRepository(database);
    policies = new WorkPolicyRepository(database);
    workRequests = new WorkRequestRepository(database);
  }, 30_000);

  afterAll(async () => {
    await database.onModuleDestroy();
    const control = await adminClient();
    await control.query(`DROP DATABASE IF EXISTS ${databaseName}`);
    await control.end();
  });

  async function createRequest(
    employeeId: string,
    month: string,
    entryList = [entry(`${month}-10`)],
  ) {
    return requests.inTransaction(async (tx) => {
      const request = requests.buildPending({
        employeeId,
        month,
        weekStart: day(`${month}-01`),
      });
      await requests.save(request, tx);
      await entries.insertForRequest(request._id, entryList, tx);
      return request;
    });
  }

  it('chạy migration lại không lỗi và không áp dụng lần hai', async () => {
    await expect(database.onModuleInit()).resolves.toBeUndefined();
    const { rows } = await database.query('SELECT id FROM schema_migrations');
    expect(rows).toEqual([{ id: '001_initial' }]);
  });

  it('trả đơn đúng hình dạng JSON cũ và bỏ các trường chưa có', async () => {
    const request = await createRequest(employee, '2027-01');

    const stored = await requests.findById(request._id);

    expect(stored).toEqual({
      _id: request._id,
      employee_id: employee,
      week_start: day('2027-01-01'),
      month: '2027-01',
      status: 'pending',
      submitted_at: anyDate,
      createdAt: anyDate,
      updatedAt: anyDate,
      __v: 0,
    });
    expect(stored).not.toHaveProperty('reject_reason');
  });

  it('id viết hoa hoặc sai định dạng không gây lỗi mà chỉ không khớp', async () => {
    const request = await createRequest(newObjectId(), '2027-02');

    await expect(
      requests.findById(request._id.toUpperCase()),
    ).resolves.toMatchObject({ _id: request._id });
    await expect(requests.findById('khong-phai-id')).resolves.toBeNull();
    await expect(
      requests.listForEmployee('x', { kind: 'all' }),
    ).resolves.toEqual([]);
  });

  it('mỗi nhân viên chỉ một đơn mỗi tháng, đơn thứ hai vi phạm unique', async () => {
    const owner = newObjectId();
    await createRequest(owner, '2027-03');

    const results = await Promise.allSettled([
      createRequest(owner, '2027-03'),
      createRequest(owner, '2027-03'),
    ]);

    expect(results.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    for (const result of results) {
      expect((result as PromiseRejectedResult).reason).toMatchObject({
        code: '23505',
      });
    }
  });

  it('ghi đè lịch giữ id ngày đã có, xóa ngày thừa và xóa ghi chú khi bỏ trống', async () => {
    const owner = newObjectId();
    const request = await createRequest(owner, '2027-04', [
      entry('2027-04-01', 'office', 'Họp'),
      entry('2027-04-02'),
    ]);
    const before = await entries.findByRequest(request._id);

    await requests.inTransaction((tx) =>
      entries.replace(
        request._id,
        [entry('2027-04-01', 'remote'), entry('2027-04-03')],
        tx,
      ),
    );

    const after = await entries.findByRequest(request._id);
    expect(after.map((row) => row.date)).toEqual([
      day('2027-04-01'),
      day('2027-04-03'),
    ]);
    expect(after[0]).toMatchObject({ _id: before[0]._id, type: 'remote' });
    expect(after[0]).not.toHaveProperty('note');
  });

  it('chỉ chuyển trạng thái khi đơn đang ở trạng thái mong đợi', async () => {
    const owner = newObjectId();
    const request = await createRequest(owner, '2027-05');

    const rejected = await requests.inTransaction((tx) =>
      requests.reject(request._id, admin, 'Sửa lịch', tx),
    );
    const rejectedAgain = await requests.inTransaction((tx) =>
      requests.reject(request._id, admin, 'Lần hai', tx),
    );
    const resubmitted = await requests.inTransaction((tx) =>
      requests.resubmit(request._id, owner, tx),
    );
    const approved = await requests.inTransaction((tx) =>
      requests.approve(request._id, 'pending', admin, tx),
    );
    const repeated = await requests.inTransaction((tx) =>
      requests.approve(request._id, 'approved', admin, tx),
    );

    expect(rejected).toMatchObject({
      status: 'rejected',
      reject_reason: 'Sửa lịch',
    });
    expect(rejectedAgain).toBeNull();
    expect(resubmitted).toMatchObject({ status: 'pending' });
    expect(resubmitted).not.toHaveProperty('reject_reason');
    expect(approved).toMatchObject({
      status: 'approved',
      reviewed_by: admin,
      __v: 1,
    });
    expect(repeated).toMatchObject({ status: 'approved', __v: 2 });
  });

  it('duyệt và sửa cùng lúc xếp hàng theo khóa dòng, cả hai thành công', async () => {
    const owner = newObjectId();
    const request = await createRequest(owner, '2027-06', [
      entry('2027-06-01', 'remote'),
    ]);

    const run = (
      work: (tx: Parameters<typeof entries.replace>[2]) => Promise<unknown>,
    ) =>
      requests.inTransaction(async (tx) => {
        await requests.findById(request._id, tx);
        return work(tx);
      });
    await Promise.all([
      run((tx) => requests.approve(request._id, 'pending', admin, tx)),
      run(async (tx) => {
        await requests.touch(request._id, tx);
        await entries.replace(request._id, [entry('2027-06-02', 'remote')], tx);
      }),
    ]);

    const final = await requests.findById(request._id);
    expect(final).toMatchObject({ status: 'approved', __v: 2 });
    const rows = await entries.findByRequest(request._id);
    expect(rows.map((row) => row.date)).toEqual([day('2027-06-02')]);
  });

  it('lọc theo tháng gồm cả đơn tuần cũ chưa có month', async () => {
    const owner = newObjectId();
    const legacyId = newObjectId();
    await database.query(
      `INSERT INTO schedule_requests (id, employee_id, week_start, status)
       VALUES ($1, $2, $3, 'approved')`,
      [legacyId, owner, day('2027-07-28')],
    );
    await createRequest(owner, '2027-08');
    await createRequest(owner, '2027-09');

    const august = await requests.listForEmployee(owner, {
      kind: 'month',
      month: '2027-08',
      legacyFrom: day('2027-07-26'),
      to: day('2027-09-01'),
    });

    expect(august.map((row) => row.month)).toEqual(['2027-08', undefined]);
    await expect(requests.activeLegacyIds(owner, database)).resolves.toEqual([
      legacyId,
    ]);
    await expect(
      requests.listForEmployee(owner, {
        kind: 'week',
        from: day('2027-07-27'),
        to: day('2027-07-29'),
      }),
    ).resolves.toMatchObject([{ _id: legacyId }]);
  });

  it('heatmap gom số entry theo ngày và loại', async () => {
    const owner = newObjectId();
    const request = await createRequest(owner, '2027-10', [
      entry('2027-10-01', 'office'),
      entry('2027-10-02', 'remote'),
    ]);
    const other = await createRequest(newObjectId(), '2027-10', [
      entry('2027-10-01', 'remote'),
    ]);

    const heatmap = await entries.heatmap([request._id, other._id], {
      start: day('2027-10-01'),
      end: day('2027-11-01'),
    });

    expect(heatmap).toEqual([
      {
        _id: day('2027-10-01'),
        stats: [
          { type: 'office', count: 1 },
          { type: 'remote', count: 1 },
        ],
      },
      { _id: day('2027-10-02'), stats: [{ type: 'remote', count: 1 }] },
    ]);
  });

  it('ghi chấm công remote, giữ ngày còn remote và dọn ngày đã bỏ', async () => {
    const owner = newObjectId();
    const request = await createRequest(owner, '2027-11', [
      entry('2027-11-01', 'remote'),
      entry('2027-11-02', 'remote'),
    ]);
    const remote = [
      { date: day('2027-11-01'), period: 'morning' as const },
      { date: day('2027-11-02'), period: 'full_day' as const },
    ];

    await requests.inTransaction(async (tx) => {
      await attendance.creditRemoteDays(request, remote, tx);
      await attendance.creditRemoteDays(request, remote, tx);
    });
    const credited = await attendance.listReport(owner, {});
    expect(credited).toHaveLength(2);
    expect(
      credited.find(
        (row) => row.date.getTime() === day('2027-11-01').getTime(),
      ),
    ).toMatchObject({
      source: 'schedule',
      schedule_type: 'remote',
      schedule_request_id: request._id,
      check_in_at: new Date('2027-11-01T01:30:00.000Z'),
      check_out_at: new Date('2027-11-01T05:00:00.000Z'),
    });

    await requests.inTransaction((tx) =>
      attendance.dropScheduleRecords(
        request,
        { start: day('2027-11-01'), end: day('2027-12-01') },
        [day('2027-11-02')],
        tx,
      ),
    );
    await expect(attendance.listReport(owner, {})).resolves.toMatchObject([
      { date: day('2027-11-02') },
    ]);
  });

  it('đơn tuần cũ ghi chấm công mà không gắn đơn', async () => {
    const owner = newObjectId();
    const legacy = { _id: newObjectId(), employee_id: owner };

    await requests.inTransaction((tx) =>
      attendance.creditRemoteDays(
        legacy,
        [{ date: day('2027-11-08'), period: 'afternoon' }],
        tx,
      ),
    );

    const [record] = await attendance.listReport(owner, {});
    expect(record).not.toHaveProperty('schedule_request_id');
  });

  it('check-in QR chỉ thành công một lần mỗi ngày, check-out không dùng lại mã', async () => {
    const owner = newObjectId();
    const date = day('2027-12-01');
    const first = newObjectId();
    const second = newObjectId();

    const results = await Promise.all([
      attendance.checkIn(owner, date, first, new Date()),
      attendance.checkIn(owner, date, second, new Date()),
    ]);
    const record = results.find((result) => result !== null)!;

    expect(results.filter((result) => result === null)).toHaveLength(1);
    const winningToken = record.check_in_token_id!;
    const reused = await attendance.checkOut(
      record._id,
      winningToken,
      new Date(),
    );
    const otherToken = winningToken === first ? second : first;
    const done = await attendance.checkOut(record._id, otherToken, new Date());
    const again = await attendance.checkOut(
      record._id,
      newObjectId(),
      new Date(),
    );

    expect(reused).toBeNull();
    expect(done).toMatchObject({ check_out_token_id: otherToken });
    expect(again).toBeNull();
  });

  it('phát và tra mã QR còn hạn của đúng ngày', async () => {
    const date = day('2027-12-02');
    const issued = await tokens.issue(
      'abc123',
      date,
      new Date(Date.now() + 30_000),
    );
    const expired = await tokens.issue(
      'old456',
      date,
      new Date(Date.now() - 1_000),
    );

    await expect(
      tokens.findValid('abc123', date, new Date()),
    ).resolves.toMatchObject({ _id: issued._id });
    await expect(
      tokens.findValid('old456', date, new Date()),
    ).resolves.toBeNull();
    await expect(
      tokens.findValid('abc123', day('2027-12-03'), new Date()),
    ).resolves.toBeNull();
    expect(expired.token).toBe('old456');
  });

  it('tạo policy mặc định một lần dù nhiều request cùng gọi', async () => {
    const now = new Date();
    const end = new Date(now.getTime() + 86_400_000);

    const created = await Promise.all([
      policies.createDefault(now, end),
      policies.createDefault(now, end),
      policies.createDefault(now, end),
    ]);

    expect(new Set(created.map((policy) => policy!._id)).size).toBe(1);
    const updated = await policies.update(created[0]!._id, {
      registration_start: now,
      registration_end: end,
      locked: false,
      updated_by: admin,
    });
    expect(updated).toMatchObject({ locked: false, updated_by: admin });
  });

  it('đơn nghỉ: chống trùng, lọc theo tháng và chỉ xử lý được khi đang chờ', async () => {
    const owner = newObjectId();
    const data = {
      type: 'leave' as const,
      start_at: new Date('2027-12-10T01:00:00.000Z'),
      period: 'morning' as const,
      reason: 'Việc gia đình',
      attachment_urls: [],
      is_school_leave: false,
    };

    const created = await workRequests.create(owner, data);
    const duplicate = await workRequests.findActiveDuplicate(
      owner,
      'leave',
      data.start_at,
    );
    const inMonth = await workRequests.listMine({
      employeeId: owner,
      startAt: { from: day('2027-12-01'), to: day('2028-01-01') },
    });
    const approved = await workRequests.resolvePending(created._id, {
      status: 'approved',
      reviewedBy: admin,
    });
    const cancelAfter = await workRequests.resolvePending(created._id, {
      status: 'cancelled',
    });

    expect(created).toMatchObject({
      status: 'pending',
      is_school_leave: false,
    });
    expect(duplicate?._id).toBe(created._id);
    expect(inMonth.map((row) => row._id)).toEqual([created._id]);
    expect(approved).toMatchObject({ status: 'approved', reviewed_by: admin });
    expect(cancelAfter).toBeNull();
    await expect(
      workRequests.findActiveDuplicate(owner, 'late', data.start_at),
    ).resolves.toBeNull();
  });
});
