/* Kiểm thử tích hợp HTTP tách biệt: Gateway thật + workschedule thật + PostgreSQL thật.
 * Introspect của Auth và danh bạ User dùng dữ liệu giả cục bộ; không request nào chạm dữ liệu người dùng thật.
 */
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');
const objectId = () => randomBytes(12).toString('hex');
const { setTimeout: pause } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const gatewayRoot = path.resolve(root, '../gateway');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nrapp-monthly-e2e-'));
const children = [];
const secret = randomBytes(32).toString('hex');
const tokenExpiry = Math.floor(Date.now() / 1000) + 3600;
let pg, fixture, container;

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function waitFor(check, label, timeout = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (await check()) return; } catch {}
    await pause(250);
  }
  throw new Error(`Timeout: ${label}. Logs: ${temp}`);
}
function start(command, args, cwd, env, name) {
  const log = fs.openSync(path.join(temp, `${name}.log`), 'a');
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', log, log] });
  children.push(child);
  child.on('error', error => { console.error(`${name}: ${error.message}`); });
  return child;
}
function snapshotBuild(source, name) {
  const destination = path.join(temp, name);
  fs.mkdirSync(destination);
  fs.cpSync(path.join(source, 'dist'), path.join(destination, 'dist'), { recursive: true });
  fs.symlinkSync(path.join(source, 'node_modules'), path.join(destination, 'node_modules'), 'dir');
  return destination;
}
function token(user) {
  const encode = object => Buffer.from(JSON.stringify(object)).toString('base64url');
  const data = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user._id, role: user.role, exp: tokenExpiry })}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
async function main() {
  const backendBuild = snapshotBuild(root, 'workschedule-build');
  const gatewayBuild = snapshotBuild(gatewayRoot, 'gateway-build');
  const [pgPort, backendPort, gatewayPort, fixturePort] = await Promise.all(Array.from({length:4}, freePort));
  const dbConfig = { host:'127.0.0.1', port:pgPort, user:'postgres', password:'e2e-password', database:'postgres' };
  if (process.env.PG_BIN_DIR) {
    // Cụm PostgreSQL tạm bằng binary có sẵn (thư mục chứa initdb và postgres), không cần Docker.
    const dataDir = path.join(temp, 'pgdata'); fs.mkdirSync(dataDir);
    execFileSync(path.join(process.env.PG_BIN_DIR, 'initdb'), ['-D', dataDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], {stdio:'pipe'});
    start(path.join(process.env.PG_BIN_DIR, 'postgres'), ['-D', dataDir, '-p', String(pgPort), '-k', temp, '-c', 'listen_addresses=127.0.0.1', '-c', 'fsync=off'], root, process.env, 'postgres');
  } else {
    container = `nrapp-monthly-e2e-${process.pid}`;
    execFileSync('docker', ['run', '--rm', '-d', '--name', container, '-e', `POSTGRES_PASSWORD=${dbConfig.password}`, '-p', `127.0.0.1:${pgPort}:5432`, 'postgres:17-alpine'], {stdio:'pipe'});
  }
  await waitFor(async () => { const probe = new Client(dbConfig); await probe.connect(); await probe.end(); return true; }, 'PostgreSQL');
  pg = new Client(dbConfig);
  await pg.connect();
  await pg.query('CREATE DATABASE workschedule_e2e');
  await pg.end();
  pg = new Client({ ...dbConfig, database:'workschedule_e2e' });
  await pg.connect();
  const users = Array.from({length:6}, (_, index) => ({ _id: objectId(), username:`Kiểm tra ${index}`, email:`test-${index}@example.test`, role:index===0?'admin':'user' }));
  const tokens = new Map(users.map(user => [token(user), user]));
  fixture = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    const identity = tokens.get((request.headers.authorization || '').replace('Bearer ', ''));
    if (request.url === '/api/auth/introspect') {
      response.statusCode = identity ? 200 : 401;
      response.end(JSON.stringify({valid:Boolean(identity), user:identity}));
    } else if (request.url === '/api/user/user/all') response.end(JSON.stringify({users:users.map(({_id,username})=>({_id,username}))}));
    // Gateway gọi Auth bằng header ký x-user-payload, không chuyển tiếp Bearer token.
    else if (request.url === '/api/auth/users' && JSON.parse(Buffer.from(request.headers['x-user-payload'] || 'e30=', 'base64').toString()).role === 'admin') response.end(JSON.stringify({users:users.map(({_id,email,role})=>({_id,email,role}))}));
    else if (request.url === '/api/user/me' && identity) response.end(JSON.stringify({user:identity}));
    else { response.statusCode=404; response.end('{}'); }
  });
  await new Promise(resolve => fixture.listen(fixturePort,'127.0.0.1',resolve));
  const env = {...process.env, NODE_ENV:'test', LOG_FORMAT:'json', JWT_SECRET:secret, USER_INTERNAL_SECRET:secret, WORKSCHEDULE_INTERNAL_SECRET:secret,
    WORKSCHEDULE_DB_HOST:dbConfig.host, WORKSCHEDULE_DB_PORT:String(pgPort), WORKSCHEDULE_DB_USER:dbConfig.user, WORKSCHEDULE_DB_PASSWORD:dbConfig.password, WORKSCHEDULE_DB_NAME:'workschedule_e2e', AUTH_SERVICE_URL:`http://127.0.0.1:${fixturePort}`, USER_SERVICE_URL:`http://127.0.0.1:${fixturePort}`, WORKSCHEDULE_SERVICE_URL:`http://127.0.0.1:${backendPort}`};
  start(process.execPath,['dist/main.js'],backendBuild,{...env,PORT:String(backendPort)},'workschedule');
  await waitFor(async () => (await fetch(`http://127.0.0.1:${backendPort}/health/ready`)).ok, 'Work schedule ready');
  start(process.execPath,['dist/main.js'],gatewayBuild,{...env,PORT:String(gatewayPort)},'gateway');
  await waitFor(async () => (await fetch(`http://127.0.0.1:${gatewayPort}/health`)).ok, 'Gateway ready');
  const base = `http://127.0.0.1:${gatewayPort}/api/workschedule`;
  async function call(method, endpoint, user = users[0], body, expected) {
    const response = await fetch(base+endpoint, {method, headers:{Authorization:`Bearer ${token(user)}`,'Content-Type':'application/json'}, ...(body === undefined ? {} : {body:JSON.stringify(body)})});
    const result = await response.json();
    if (expected !== undefined) assert.equal(response.status, expected, `${method} ${endpoint}: ${JSON.stringify(result)}`);
    return {status:response.status, ...result};
  }
  const today = new Date(Date.now()+7*3600_000).toISOString().slice(0,10);
  const month = today.slice(0,7);
  const [year,number] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
  const nextMonth = new Date(Date.UTC(year,number,1)).toISOString().slice(0,7);
  const entry = (date=today, type='office', period='full_day') => ({date,type,period});
  await call('PATCH','/policy',users[1],{locked:false},403);
  await call('PATCH','/policy',users[0],{registration_start:`${today}T00:00:00+07:00`,registration_end:`${nextMonth}-02T23:59:59+07:00`,locked:false},400);
  const opened = await call('PATCH','/policy',users[0],{registration_start:`${today}T00:00:00+07:00`,registration_end:`${lastDay}T23:59:59+07:00`,locked:false},200);
  assert.equal(opened.data.schedule_month,month);
  await call('POST','/schedule/requests',users[1],{month:nextMonth,entries:[entry(`${nextMonth}-01`)]},400);
  const dates=[...new Set([today,lastDay])];
  const created = await call('POST','/schedule/requests',users[1],{month,entries:dates.map(date=>entry(date,'remote','morning'))},201);
  const id=created.data._id;
  const duplicate=await call('POST','/schedule/requests',users[1],{month,entries:[entry()]},409);
  assert.equal(duplicate.code,'SCHEDULE_MONTH_EXISTS');
  const list=await call('GET',`/schedule/all?month=${month}`,users[0],undefined,200);
  assert.equal(list.data.find(request=>request._id===id).entries.length,dates.length);
  // Workschedule chỉ trả employee_id; Gateway gắn tên từ User, email và vai trò từ Auth.
  assert.deepEqual(list.data.find(request=>request._id===id).employee,{_id:users[1]._id,username:users[1].username,email:users[1].email,role:'user'});
  await call('POST',`/schedule/requests/${id}/reject`,users[0],{reason:'Điều chỉnh ca'},200);
  const competing=await Promise.all(['morning','afternoon'].map(period=>call('POST',`/schedule/requests/${id}/resubmit`,users[1],{entries:dates.map(date=>entry(date,'remote',period))})));
  assert.equal(competing.filter(result=>result.status===200).length,1,'Only one resubmit may succeed');
  await call('POST',`/schedule/requests/${id}/approve`,users[0],{},200);
  const final=await call('GET',`/schedule/requests/${id}`,users[0],undefined,200);
  const attendance=(await pg.query("SELECT check_out_at FROM attendance_records WHERE employee_id=$1 AND source='schedule'",[users[1]._id])).rows;
  assert.equal(attendance.length,dates.length);
  const expectedHour=final.data.entries[0].period==='morning'?5:10; // 12:00 / 17:30 giờ Việt Nam đổi sang UTC.
  assert(attendance.every(row=>row.check_out_at.getUTCHours()===expectedHour),'Attendance matches accepted resubmission');
  const concurrentCreate=await Promise.all(Array.from({length:5},()=>call('POST','/schedule/requests',users[2],{month,entries:[entry()]})));
  assert.equal(concurrentCreate.filter(result=>result.status===201).length,1);
  const mixed=await call('POST','/schedule/requests',users[3],{month,entries:[entry(today,'remote','morning')]},201);
  const approveEdit=await Promise.all([
    call('POST',`/schedule/requests/${mixed.data._id}/approve`,users[0],{}),
    call('PATCH',`/schedule/requests/${mixed.data._id}`,users[0],{entries:[entry(today,'remote','afternoon')]}),
  ]);
  assert(approveEdit.every(result=>result.status===200),JSON.stringify(approveEdit));
  const current=await call('GET',`/schedule/requests/${mixed.data._id}`,users[0],undefined,200);
  const record=(await pg.query("SELECT check_out_at FROM attendance_records WHERE employee_id=$1 AND source='schedule'",[users[3]._id])).rows[0];
  assert.equal(current.data.status,'approved');
  assert.equal(record.check_out_at.getUTCHours(),current.data.entries[0].period==='morning'?5:10);
  const yesterday=new Date(new Date(`${today}T00:00:00Z`).getTime()-86400_000).toISOString().slice(0,10);
  await call('POST','/schedule/requests',users[4],{month,entries:[entry(yesterday)]},400);
  // Đơn tuần cũ (chưa có month) vẫn chiếm ngày và chặn đăng ký tháng trùng ngày.
  const legacyId=objectId();
  await pg.query("INSERT INTO schedule_requests (id, employee_id, week_start, status) VALUES ($1,$2,$3,'approved')",[legacyId,users[4]._id,new Date(`${today}T00:00:00Z`)]);
  await pg.query("INSERT INTO schedule_entries (id, request_id, date, type, period) VALUES ($1,$2,$3,'office','full_day')",[objectId(),legacyId,new Date(`${today}T00:00:00Z`)]);
  await call('POST','/schedule/requests',users[4],{month,entries:[entry()]},400);
  const overview=await call('GET',`/schedule/monthly-overview?month=${month}`,users[1],undefined,200);
  assert.equal(overview.data.entries.length,dates.length);
  assert.equal(overview.data.stats.approved_sessions,dates.length);
  const indexes=(await pg.query("SELECT indexname FROM pg_indexes WHERE tablename='schedule_requests'")).rows.map(row=>row.indexname);
  assert(indexes.includes('schedule_requests_employee_month'));
  await call('PATCH','/policy',users[0],{locked:true},200);
  await call('POST','/schedule/requests',users[5],{month,entries:[entry()]},400);
  await call('POST','/schedule/requests',users[0],{month,entries:[entry()]},400);
  console.log('PASS: Gateway + PostgreSQL thật; mở tháng, phân quyền, lịch sai tháng/quá khứ, đăng ký trùng, gửi lại đồng thời, duyệt/sửa đồng thời, chấm công, tổng hợp tháng, lịch cũ và khóa đợt.');
}
main().catch(error=>{console.error(error);console.error(`Nhật ký: ${temp}`);process.exitCode=1;}).finally(async()=>{
  await pg?.end().catch(()=>{});
  fixture?.close();
  for(const child of children.reverse()) child.kill('SIGTERM');
  await pause(500);
  for(const child of children) if(child.exitCode===null) child.kill('SIGKILL');
  if(container) { try {execFileSync('docker',['rm','-f',container],{stdio:'ignore'});} catch {} }
});
