# Workschedule: giải thích từng file

Tài liệu này đi qua từng file trong repo `workschedule`: file đó làm gì, ai gọi nó và vì sao nó có mặt. `README.md` giải thích vì sao dùng PostgreSQL và cách chạy test, `COMMON.md` tóm tắt luồng request; đây là bản chi tiết theo file.

Hai phần là bản sao, chỉ ghi điểm khác:

- Khung Nest (`main.ts`, `core/`, phần lớn `common/`, `modules/health/`) chép từ `todo`. Giải thích đầy đủ, kèm thuật ngữ Nest, ở [`todo/FILES.md`](../todo/FILES.md).
- Lớp PostgreSQL (`src/database/*` và cách viết repository) chép từ `auth`. Giải thích đầy đủ, kèm thuật ngữ PostgreSQL và TypeORM, ở [`auth/FILES.md`](../auth/FILES.md) mục 7.

## 1. Service này làm gì

Bốn mảng nghiệp vụ nhân sự:

| Mảng | Module | Bảng |
| --- | --- | --- |
| Đợt đăng ký lịch (một bản duy nhất) | `policy` | `work_policy` |
| Lịch làm việc theo tháng: đăng ký, duyệt, sửa | `schedule` | `schedule_requests`, `schedule_entries` |
| Chấm công: quét QR, chấm công tự động cho ngày làm từ xa | `attendance` | `attendance_records`, `attendance_qr_tokens` |
| Đơn từ: nghỉ, đi muộn, về sớm, làm thêm, công tác, làm từ xa | `work-request` | `work_requests` |

- Chạy ở cổng 5004. Dữ liệu ở PostgreSQL riêng (`workschedule-postgres`, cổng máy dev 5434).
- Không gọi service nào. Các danh sách cho quản lý chỉ có `employee_id`; Gateway đọc danh bạ của User (và Auth nếu người xem là admin) song song rồi gắn thêm `employee`. Các route được gắn: danh sách chờ duyệt, danh sách lịch, chi tiết một đơn lịch, chấm công hôm nay, báo cáo chấm công, danh sách đơn từ cho quản lý.
- "Quản lý" ở đây chỉ là vai trò `admin` (`SCHEDULE_MANAGERS = [Role.ADMIN]`).
  - Gateway cho cả ADMIN, MANAGER, CHEF vào các route quản lý, nhưng Workschedule trả 403 `ROLE_FORBIDDEN` với mọi vai trò khác `admin`.
  - Auth chỉ cho hai vai trò `admin` và `user`, nên thực tế chỉ admin dùng được các route này.

## 2. Nghiệp vụ trong một trang

1. **Admin mở đợt đăng ký** (`PATCH /api/workschedule/policy`): chọn giờ mở, giờ đóng và bỏ khoá. Cả đợt phải nằm trong một tháng theo giờ Việt Nam; tháng đó là tháng được đăng ký.
2. **Nhân viên đăng ký lịch tháng** (`POST /schedule/requests`):
   - Mỗi ngày chọn hình thức: `office` (văn phòng), `remote` (từ xa), `day_off` (nghỉ), `leave` (nghỉ phép).
   - Chọn buổi: `full_day`, `morning`, `afternoon`; có thể kèm ghi chú.
   - Mỗi nhân viên một đơn mỗi tháng. Đơn mới ở trạng thái `pending`.
3. **Admin duyệt hoặc từ chối.**
   - Duyệt: mỗi ngày `remote` tự sinh một bản ghi chấm công (nguồn `schedule`) với giờ cố định theo buổi.
   - Từ chối: nhân viên sửa rồi gửi lại (`rejected` thành `pending`) trong lúc đợt còn mở.
4. **Admin sửa hoặc xoá đơn.** Không ai được thêm, sửa, xoá ngày đã qua; đơn có ngày đã qua thì không xoá được.
5. **Ngày làm ở văn phòng: quét QR.**
   - Admin tạo mã QR; mã sống 30 giây và chỉ dùng cho hôm nay.
   - Nhân viên có lịch `office` đã duyệt cho hôm nay mới quét được. Lần quét đầu là check-in; lần sau bằng một mã khác là check-out.
6. **Đơn từ** (`/requests`): nhân viên tạo và huỷ đơn đang chờ, admin duyệt hoặc từ chối. Đơn từ không làm thay đổi lịch hay chấm công.

Giờ Việt Nam:

- Một ngày lịch được lưu là 00:00 UTC của ngày đó theo lịch Việt Nam. Ví dụ ngày 05/12 lưu là `2026-12-05T00:00:00Z`.
- "Hôm nay" và "ngày đã qua" tính theo UTC+7. Vì vậy ngày hôm qua bị khoá ngay lúc 00:00 giờ Việt Nam, dù UTC chưa sang ngày.

Đơn tuần cũ (dữ liệu trước khi chuyển sang đăng ký theo tháng, không có `month`):

- Vẫn hiển thị, nhưng chỉ để xem.
- Vẫn giữ các ngày của nó: lịch tháng mới không được trùng ngày với đơn tuần cũ đang chờ hoặc đã duyệt.
- Chấm công sinh từ đơn tuần cũ không gắn `schedule_request_id`, nên sửa hay xoá lịch tháng không đụng tới chúng.

## 3. Thuật ngữ riêng

| Từ | Nghĩa |
| --- | --- |
| Đợt đăng ký (policy) | Khoảng thời gian nhân viên được gửi lịch của một tháng. Chỉ có một bản, kèm cờ `locked`. |
| Đơn lịch (schedule request) | Lịch một tháng của một nhân viên, có trạng thái `pending`, `approved`, `rejected`. |
| Entry | Một ngày trong đơn lịch: ngày, hình thức, buổi, ghi chú. |
| Buổi (session) | Đơn vị thống kê: cả ngày tính 2 buổi, sáng hoặc chiều tính 1 buổi. |
| Bản ghi chấm công | Một dòng `attendance_records`: giờ vào, giờ ra của một nhân viên trong một ngày, từ một nguồn. |
| Nguồn `qr`, `schedule` | `qr`: nhân viên quét mã. `schedule`: tự sinh khi duyệt ngày làm từ xa. Mỗi nhân viên có tối đa một bản ghi mỗi ngày cho mỗi nguồn. |
| Khoá dòng (`FOR UPDATE`) | Đọc một dòng trong transaction và giữ khoá tới khi transaction kết thúc; transaction khác muốn sửa dòng đó phải chờ. TypeORM gọi là `lock: { mode: 'pessimistic_write' }`. |
| Cập nhật có điều kiện | `UPDATE ... WHERE id = ... AND status = 'pending'`: chỉ sửa khi dòng còn ở trạng thái mong đợi. Không dòng nào bị sửa nghĩa là đã có người xử lý trước. |
| Upsert (`ON CONFLICT ... DO UPDATE`) | Thêm dòng; nếu trùng khoá unique thì sửa dòng đã có, trong một câu lệnh. |
| Mã lỗi 23505 | PostgreSQL báo vi phạm ràng buộc unique. |
| Heatmap | Bảng đếm số người theo ngày và hình thức làm việc, để quản lý thấy ngày nào đông. |
| ISO week | Tuần đánh số theo chuẩn ISO, viết `2026-W49`; tuần bắt đầu thứ Hai. Chỉ dùng để lọc đơn tuần cũ. |

## 4. Cây thư mục

```text
workschedule/
├── .github/, eslint.config.mjs, .prettierrc, nest-cli.json, tsconfig*.json, .gitignore   giống todo
├── .env.example, package.json, package-lock.json
├── COMMON.md, README.md, FILES.md
├── scripts/monthly-flow.e2e.cjs           test tích hợp Gateway + Workschedule + PostgreSQL
└── src/
    ├── main.ts, app.module.ts, core/       giống todo
    ├── common/
    │   ├── enums/role.enum.ts              vai trò và nhóm quản lý lịch
    │   ├── errors/error-codes.ts           mã lỗi của Workschedule
    │   ├── utils/                          ngày giờ Việt Nam, tháng, tuần ISO, đọc chuỗi
    │   └── decorators/ errors/app.exception.ts filters/ guards/ interfaces/ logging/ middleware/ security/   giống todo
    ├── database/                           lớp PostgreSQL, chép từ auth
    │   ├── entities/                       6 entity
    │   └── migrations/                     1 migration
    ├── repositories/                       6 repository, mọi truy vấn nằm ở đây
    └── modules/
        ├── health/                         readiness = PostgreSQL
        ├── policy/                         đợt đăng ký
        ├── schedule/                       lịch tháng
        ├── attendance/                     chấm công
        └── work-request/                   đơn từ
```

## 5. File ở gốc repo

`.github/`, `eslint.config.mjs`, `.prettierrc`, `nest-cli.json`, `tsconfig.json`, `tsconfig.build.json` và `.gitignore` giống hệt todo.

### `package.json`

Script như todo, thêm:

| Script | Làm gì |
| --- | --- |
| `migration:run`, `migration:show`, `migration:revert` | Build rồi chạy CLI TypeORM với `dist/database/data-source.js`: chạy migration còn thiếu, liệt kê migration, hoặc hoàn tác migration cuối. |
| `migration:*:compiled` | Như trên nhưng không build lại. |
| `test:e2e` | Build Workschedule, build Gateway (`../gateway`), rồi chạy `scripts/monthly-flow.e2e.cjs`. |

Dependency khác todo: bỏ `mongoose`, `@nestjs/mongoose`; thêm `typeorm`, `@nestjs/typeorm`, `pg` (driver PostgreSQL) và `@types/pg` (dev). So với auth thì thiếu các gói riêng của auth (`@nestjs/jwt`, `bcryptjs`, `redis`, `amqplib`, `google-auth-library`).

### `.env.example`

| Biến | Ý nghĩa |
| --- | --- |
| `PORT` | Cổng HTTP, mặc định 5004. |
| `WORKSCHEDULE_DB_HOST`, `WORKSCHEDULE_DB_PORT` | Máy và cổng PostgreSQL; mặc định trong code `127.0.0.1` và 5432, file mẫu ghi 5434 (cổng của container dev). |
| `WORKSCHEDULE_DB_USER`, `WORKSCHEDULE_DB_PASSWORD`, `WORKSCHEDULE_DB_NAME` | Bắt buộc. Máy dev: `postgres` / `123456` / `nrapp`. `npm run dev` ở `backend/` tự điền các biến `WORKSCHEDULE_DB_*`. |
| `WORKSCHEDULE_DB_SSL` | `true` thì bật SSL và kiểm tra chứng chỉ. |
| `WORKSCHEDULE_DB_RUN_MIGRATIONS` | `false` thì không tự chạy migration khi khởi động. |
| `WORKSCHEDULE_INTERNAL_SECRET` | Khoá HMAC dùng chung với Gateway, tối thiểu 32 byte, phải giống hệt bên `gateway/.env`. |
| `WORKSCHEDULE_SIGNATURE_MAX_AGE_MS` | Tuổi tối đa của chữ ký Gateway, mặc định 5 phút. |
| `LOG_LEVEL`, `LOG_FORMAT`, `DEPLOYMENT_ENVIRONMENT` | Như todo (chỉ có tác dụng khi là biến môi trường thật, xem `todo/FILES.md`). |

### `README.md`, `COMMON.md`

- `README.md`: vì sao dùng PostgreSQL thay MongoDB, cấu hình kết nối, đơn tuần cũ, cách chạy migration, test repository với PostgreSQL thật và test e2e.
- `COMMON.md`: thứ tự đọc code, luồng request qua guard, cách mở transaction và khoá dòng, cách ném lỗi.

### `scripts/monthly-flow.e2e.cjs`

Test tích hợp qua HTTP, chạy bằng `npm run test:e2e`.

- **Chạy những gì:**
  - Gateway thật và Workschedule thật, mỗi bên một tiến trình với cổng trống ngẫu nhiên.
  - PostgreSQL tạm: container `postgres:17-alpine`, hoặc binary local khi có `PG_BIN_DIR`.
  - Auth (introspect) và User (danh bạ) là server giả trong chính script.
- **Không đụng dữ liệu thật:** không đọc `.env` của service, dùng secret ngẫu nhiên. Bản build được chép sang thư mục tạm, để tiến trình dev đang build lại không làm hỏng lần chạy.
- **Kiểm tra:**
  - Chỉ admin mở được đợt; chặn đợt vắt sang tháng sau.
  - Đăng ký sai tháng, ngày đã qua, đăng ký trùng.
  - Gửi lại đồng thời: chỉ một lần thành công.
  - Duyệt rồi đối chiếu chấm công remote và giờ UTC.
  - Gateway gắn `employee`.
  - Tổng hợp tháng; đơn tuần cũ vẫn giữ ngày; khoá đợt.
- **Khi lỗi:** in đường dẫn thư mục log tạm để xem.
- **Dọn dẹp:** container và tiến trình được dừng khi xong.

## 6. Khởi động và `common/`: điểm khác todo

- `src/main.ts`: như todo nhưng không có `dns.setServers` (không dùng MongoDB); cổng mặc định 5004. Vẫn bật CORS và `ValidationPipe({ whitelist: true, transform: true })`.
- `src/app.module.ts`: như todo; `DatabaseModule` là bản TypeORM; module nghiệp vụ theo thứ tự `PolicyModule`, `ScheduleModule`, `AttendanceModule`, `WorkRequestModule`.
- `src/core/core.module.ts`: như todo nhưng không có `StructuredLoggerService`.
- Giống hệt todo:
  - `common/decorators/access.decorator.ts`, `common/errors/app.exception.ts`, `common/filters/global-exception.filter.ts`;
  - `common/guards/roles.guard.ts`, `common/interfaces/*`, `common/middleware/request-id.middleware.ts`;
  - `common/security/replay-window.ts`, `common/utils/authenticated-user.util.ts`, `modules/health/health.controller.ts`, `modules/health/health.module.ts`.
- `common/logging/logger.ts` chỉ khác tên service.
- `common/security/gateway-signature.service.ts`: như todo (chặn phát lại, chuỗi ký có `METHOD:path`), đọc `WORKSCHEDULE_INTERNAL_SECRET` và `WORKSCHEDULE_SIGNATURE_MAX_AGE_MS`.
- Không có `common/utils/error.util.ts`.

Route không gắn `@Authenticated()` hay `@Roles()` thì `RolesGuard` cho qua mà không cần chữ ký. Ở Workschedule chỉ có `GET /api/workschedule/policy` như vậy, khớp với `@Public()` của route đó ở Gateway.

### `common/enums/role.enum.ts`

- `Role.ADMIN = 'admin'`, `Role.USER = 'user'`: chữ thường như Auth.
- `SCHEDULE_MANAGERS = [Role.ADMIN]`: những vai trò được làm việc của quản lý (duyệt lịch, tạo QR, xem báo cáo, xử lý đơn từ). Muốn cho thêm vai trò thì thêm vào đây.

### `common/errors/error-codes.ts`

| Mã | HTTP | Khi nào |
| --- | --- | --- |
| `AUTH_REQUIRED` | 401 | Route cần đăng nhập mà không có `x-user-payload`. |
| `AUTH_PAYLOAD_INVALID` | 401 | Payload không đọc được hoặc thiếu `_id`. |
| `ROLE_FORBIDDEN` | 403 | Vai trò không nằm trong danh sách của route. |
| `MONTH_FORMAT_INVALID` | 400 | Tham số `month` không có dạng `YYYY-MM`. |
| `POLICY_RANGE_INVALID` | 400 | Giờ đóng không sau giờ mở. |
| `POLICY_SPANS_MONTHS` | 400 | Đợt đăng ký vắt qua hai tháng (giờ Việt Nam). |
| `POLICY_IN_PAST` | 400 | Mở đợt vào ngày đã qua, hoặc bỏ khoá khi giờ đóng đã qua. |
| `REGISTRATION_CLOSED` | 400 | Đợt đang khoá, hoặc ngoài giờ mở và đóng. |
| `REGISTRATION_MONTH_MISMATCH` | 400 | Đăng ký tháng khác tháng của đợt đang mở. |
| `SCHEDULE_ENTRIES_INVALID` | 400 | Danh sách ngày sai; câu thông báo nêu lý do cụ thể (xem `schedule-entry-validator.ts`). |
| `SCHEDULE_MONTH_EXISTS` | 409 | Nhân viên đã có đơn của tháng này. |
| `SCHEDULE_REQUEST_NOT_FOUND` | 404 | Không có đơn lịch đó (hoặc không phải của nhân viên khi gửi lại). |
| `SCHEDULE_NOT_REJECTED` | 400 | Gửi lại đơn không ở trạng thái bị từ chối. |
| `SCHEDULE_ALREADY_PROCESSED` | 409 | Đơn đổi trạng thái giữa lúc đang gửi lại. |
| `SCHEDULE_NOT_PENDING` | 400 | Duyệt đơn không có hoặc đã bị từ chối; từ chối đơn không còn chờ duyệt. |
| `SCHEDULE_IDS_REQUIRED` | 400 | Duyệt hàng loạt mà danh sách id rỗng. |
| `SCHEDULE_PAST_DAY_LOCKED` | 400 | Thêm, sửa hoặc xoá ngày đã qua; câu thông báo kèm ngày. |
| `SCHEDULE_LEGACY_READ_ONLY` | 400 | Sửa, gửi lại hoặc xoá đơn tuần cũ. |
| `SCHEDULE_LEGACY_OVERLAP` | 400 | Lịch tháng trùng ngày với đơn tuần cũ còn hiệu lực. |
| `QR_TOKEN_INVALID` | 400 | Mã QR sai, hết hạn, hoặc không phải mã của hôm nay. |
| `QR_TOKEN_USED` | 400 | Nhân viên đã dùng chính mã này. |
| `ATTENDANCE_NO_OFFICE_SCHEDULE` | 400 | Hôm nay nhân viên không có lịch văn phòng đã duyệt. |
| `ATTENDANCE_ALREADY_CHECKED_IN` | 400 | Check-in không thành vì đã có bản ghi (hai lần quét cùng lúc). |
| `ATTENDANCE_ALREADY_CHECKED_OUT` | 400 | Đã check-out hôm nay. |
| `ATTENDANCE_CHANGED` | 409 | Bản ghi đổi giữa lúc check-out; thử lại. |
| `WORK_REQUEST_INVALID` | 400 | Đơn từ sai; câu thông báo nêu lý do (xem `work-request-validator.ts`). |
| `WORK_REQUEST_DUPLICATE` | 409 | Đã có đơn cùng loại, cùng giờ bắt đầu đang chờ hoặc đã duyệt. |
| `WORK_REQUEST_NOT_FOUND` | 404 | Huỷ đơn không có hoặc không phải của mình. |
| `WORK_REQUEST_NOT_CANCELLABLE` | 400 | Huỷ đơn không còn chờ duyệt. |
| `WORK_REQUEST_NOT_PENDING` | 400 | Duyệt hoặc từ chối đơn không có hoặc đã xử lý. |
| `WORK_REQUEST_REASON_REQUIRED` | 400 | Từ chối đơn từ mà lý do chỉ toàn khoảng trắng. |

`SCHEDULE_ENTRIES_INVALID` và `WORK_REQUEST_INVALID` là mã chung cho nhiều lý do: client rẽ nhánh theo mã, còn câu thông báo hiện cho người dùng.

### `common/utils/`

| File, hàm | Làm gì | Ai dùng |
| --- | --- | --- |
| `schedule-month.ts`, `vietnamDateKey(date?)` | Ngày `YYYY-MM-DD` theo giờ Việt Nam (cộng 7 giờ rồi lấy phần ngày). | policy, schedule |
| `schedule-month.ts`, `scheduleMonthRange(value)` | `YYYY-MM` thành `{ month, start, end }`, với `start`, `end` là 00:00 UTC ngày đầu tháng này và tháng sau. Sai dạng hoặc năm nhỏ hơn 1000 thì `null`. | schedule |
| `schedule-month.ts`, `policyScheduleMonth(policy)` | Tháng của đợt đăng ký nếu giờ mở và giờ đóng cùng một tháng Việt Nam và mở trước đóng; ngược lại `null`. | policy, schedule |
| `schedule-month.ts`, `endOfVietnamMonth(now?)` | 23:59:59.999 ngày cuối tháng hiện tại theo giờ Việt Nam. Giờ đóng của đợt mặc định. | policy |
| `vietnam-time.ts`, `atVietnamTime(date, hour, minute)` | Thời điểm UTC ứng với giờ:phút Việt Nam của ngày đó. | `schedule-period.ts` |
| `date.ts`, `parseIsoWeek(text)` | `YYYY-Www` thành ngày thứ Hai của tuần ISO đó; sai dạng thì `null`. | `schedule-period.ts` |
| `date.ts`, `getWeekStartRange(monday)` | Khoảng từ chủ nhật trước tới thứ ba sau (lệch một ngày mỗi bên) để bắt `week_start` của đơn tuần cũ. | `schedule-period.ts` |
| `input-text.ts`, `inputText(value, fallback?)` | Đọc chuỗi từ dữ liệu client: rỗng thì `fallback`, số và boolean đổi sang chuỗi, object và mảng thành chuỗi rỗng để bước kiểm tra sau từ chối. | hai bộ kiểm tra |

`date.ts` và `vietnam-time.ts` hiện chỉ có `schedule-period.ts` dùng.

## 7. `src/database/`

`database.module.ts`, `database.options.ts`, `data-source.ts`, `mongo-shape.ts` giống auth, chỉ khác:

- Tên hàm `workscheduleDatabaseOptions()`.
- Tiền tố biến `WORKSCHEDULE_DB_*`.
- Danh sách 6 entity và 1 migration.
- Bảng ghi migration `workschedule_migrations`.

Bảng tuỳ chọn kết nối (pool 10, timeout câu lệnh 15 giây, `synchronize: false`…) và lý do từng tuỳ chọn ở `auth/FILES.md` mục 7.

Mọi bảng có các cột chung:

- `id`: khoá chính, 24 ký tự hex dạng ObjectId, kiểu `object_id` trong DB.
- `v`: số phiên bản, API trả ra tên `__v`.
- `created_at`, `updated_at`.

Mọi cột id người dùng (`employee_id`, `reviewed_by`…) cũng có kiểu `object_id`.

### `entities/schedule-request.entity.ts`: bảng `schedule_requests`

| Cột | Ý nghĩa |
| --- | --- |
| `employee_id` | Nhân viên. |
| `week_start` | Bắt buộc từ thời đơn tuần. Đơn tháng đặt bằng ngày đầu tháng. |
| `month` | `YYYY-MM`; `null` ở đơn tuần cũ. CHECK `schedule_requests_month_check`. |
| `status` | `pending`, `approved`, `rejected` (CHECK `schedule_requests_status_check`), mặc định `pending`. |
| `submitted_at`, `reviewed_by`, `reviewed_at`, `reject_reason` | Lần gửi, người duyệt, lúc duyệt, lý do từ chối. |
| `v` | Tăng mỗi lần admin sửa lịch hoặc duyệt đơn. |

Index:

- `schedule_requests_employee_month`: unique trên `(employee_id, month)` khi `month` khác `null`. Đây là thứ chặn hai đơn cùng tháng.
- `schedule_requests_employee_week`: `(employee_id, week_start)`, cho lịch của một nhân viên.
- `schedule_requests_status_submitted`: `(status, submitted_at)`, cho danh sách chờ duyệt.

### `entities/schedule-entry.entity.ts`: bảng `schedule_entries`

| Cột | Ý nghĩa |
| --- | --- |
| `request_id` | Đơn chứa ngày này. Khoá ngoại `schedule_entries_request_id_fkey`, xoá đơn thì xoá luôn các ngày (`ON DELETE CASCADE`). |
| `date` | Ngày, 00:00 UTC. |
| `type` | `office`, `remote`, `day_off`, `leave`. |
| `period` | `full_day`, `morning`, `afternoon`, mặc định `full_day`. |
| `note` | Ghi chú, có thể trống. |

Unique `schedule_entries_request_id_date_key` trên `(request_id, date)`: một đơn không có hai dòng cùng ngày. Upsert khi thay lịch dựa vào ràng buộc này.

Entity khai báo quan hệ `request` chỉ để TypeORM biết khoá ngoại và tên của nó; code luôn đọc và ghi qua `requestId`.

### `entities/attendance-record.entity.ts`: bảng `attendance_records`

| Cột | Ý nghĩa |
| --- | --- |
| `employee_id`, `date` | Ai, ngày nào. |
| `schedule_type` | `office` (quét QR) hoặc `remote` (tự sinh). |
| `source` | `qr` hoặc `schedule`. |
| `check_in_at`, `check_out_at` | Giờ vào, giờ ra. |
| `schedule_request_id` | Đơn tháng sinh ra bản ghi này; `null` với bản ghi QR và bản ghi từ đơn tuần cũ. |
| `check_in_token_id`, `check_out_token_id` | Mã QR đã dùng để vào, ra. |

- Unique `attendance_records_employee_id_date_source_key` trên `(employee_id, date, source)`.
- Index `attendance_records_date` (chấm công hôm nay, báo cáo).
- Index một phần `attendance_records_schedule_request` (khi `schedule_request_id` khác `null`), để xoá chấm công của một đơn.

### `entities/attendance-qr-token.entity.ts`: bảng `attendance_qr_tokens`

`token` (unique), `date` (ngày dùng được), `expires_at`, kèm index `attendance_qr_tokens_expires` để dọn mã hết hạn.

### `entities/work-policy.entity.ts`: bảng `work_policy`

- `registration_start`, `registration_end`: giờ mở và giờ đóng.
- `locked`: mặc định `true`.
- `updated_by`: người sửa cuối.
- `singleton_key`: unique, CHECK chỉ nhận `'default'`. Hai ràng buộc này bảo đảm bảng chỉ có một dòng. Hằng `WORK_POLICY_SINGLETON_KEY = 'default'` export từ đây.

### `entities/work-request.entity.ts`: bảng `work_requests`

| Cột | Ý nghĩa |
| --- | --- |
| `type` | `leave`, `late`, `early`, `overtime`, `business_trip`, `remote`. |
| `status` | `pending`, `approved`, `rejected`, `cancelled`. |
| `start_at`, `end_at` | Thời điểm bắt đầu, kết thúc (`end_at` có thể trống). |
| `period` | Buổi. |
| `reason` | Lý do, bắt buộc. |
| `location`, `project`, `estimated_cost` | Nơi công tác, dự án làm thêm, chi phí dự kiến (CHECK không âm). |
| `manager_id` | Người quản lý được chọn (chỉ lưu, không dùng để phân quyền). |
| `attachment_urls` | Mảng đường dẫn tệp, mặc định mảng rỗng. |
| `is_school_leave` | Cờ nghỉ học. |
| `reviewed_by`, `reviewed_at`, `reject_reason` | Kết quả xử lý. |

Index `(employee_id, start_at)`, `(employee_id, created_at)`, `(status, created_at)`, phục vụ danh sách của nhân viên và của admin.

### `migrations/1797000000000-initial-workschedule-schema.ts`

- Tạo domain `object_id` (text đúng 24 ký tự hex thường), sáu bảng và các index ở trên.
- Xoá bảng `schema_migrations` của bộ chạy SQL cũ.
- Mọi câu dùng `IF NOT EXISTS` hoặc bỏ qua lỗi "đã tồn tại": database local cũ đã được bộ chạy SQL trước TypeORM tạo đúng schema này, nên khởi động trên database cũ không lỗi.
- `down` xoá sáu bảng và domain.
- Migration đã phát hành không được sửa. Đổi schema là thêm migration mới, theo các bước ở `auth/FILES.md` mục 13.

## 8. `src/repositories/`

Mọi truy vấn của service nằm ở đây, mỗi bảng một repository. `RepositoriesModule` là nơi duy nhất liệt kê chúng (provider và export); các module nghiệp vụ import module này.

Cách viết chung, theo auth:

- Mỗi repository có interface `<Tên>Row` (hình dạng JSON trả ra: `_id`, cột tên `snake_case`, `__v`, `createdAt`, `updatedAt`) và hàm `toRow()` dùng `compact()`, nên trường `null` không xuất hiện trong JSON, giống thời MongoDB.
- Id nhận từ ngoài đi qua `asObjectId()`. Id sai định dạng cho kết quả "không có" (`null`, mảng rỗng), không gây lỗi PostgreSQL. Ví dụ `GET /schedule/requests/abc` trả 404 `SCHEDULE_REQUEST_NOT_FOUND`.
- Tham số `manager: EntityManager` nghĩa là "chạy trong transaction của nơi gọi". Transaction mở bằng `ScheduleRequestRepository.inTransaction()` rồi truyền `manager` cho các repository khác.
- Id mới tạo bằng `newObjectId()`. Id nhân viên được viết thường trước khi ghi, vì domain `object_id` chỉ nhận chữ thường.

### `schedule-request.repository.ts`: `ScheduleRequestRepository`

Kiểu phụ:

- `RequestPeriod`: `all`; `month` (đơn của tháng, cộng đơn tuần cũ bắt đầu trong khoảng `[legacyFrom, to)`); hoặc `week`.
- `inPeriod()` dựng điều kiện tương ứng; nhiều phần tử là OR.

| Phương thức | Làm gì |
| --- | --- |
| `inTransaction(work)` | Mở transaction (`dataSource.transaction`). |
| `findByEmployeeMonth(employee, month, manager)` | Đơn tháng của nhân viên. |
| `findOwned(id, employee, manager)` | Đơn của đúng nhân viên đó, **khoá dòng**. |
| `findById(id, manager?)` | Có `manager` thì khoá dòng; không có thì đọc thường. |
| `listForEmployee(employee, period)` | Đơn của nhân viên theo kỳ, `week_start` mới nhất trước. |
| `listOverviewForEmployee(employee)` | Mọi đơn của nhân viên, chỉ các cột đủ dựng lịch tháng. |
| `listPending(period)` | Đơn chờ duyệt, gửi sớm nhất trước. |
| `list(period, status?)` | Đơn theo kỳ và trạng thái. `status` lấy thẳng từ query; giá trị lạ chỉ làm không khớp dòng nào. |
| `approvedIds(period)`, `approvedIdsOf(employee)` | Id đơn đã duyệt theo kỳ (heatmap), hoặc của một nhân viên (quét QR). |
| `activeLegacyIds(employee, manager)` | Id đơn tuần cũ đang chờ hoặc đã duyệt. |
| `buildPending({ employeeId, month, weekStart })` | Dựng đơn mới (chưa lưu), có sẵn `_id` để gắn các ngày. |
| `save(request, manager)` | `INSERT`. Trùng (nhân viên, tháng) thì PostgreSQL ném lỗi 23505. |
| `touch(id, manager)` | `v = v + 1`. |
| `resubmit(id, employee, manager)` | `rejected` thành `pending`, xoá dấu vết duyệt cũ; chỉ khi đơn còn `rejected` và đúng chủ. |
| `reject(id, reviewer, reason, manager)` | `pending` thành `rejected`; chỉ khi còn `pending`. |
| `approve(id, currentStatus, reviewer, manager)` | Còn đúng `currentStatus` thì `v + 1`; nếu đang `pending` thì thêm chuyển sang `approved` và ghi người duyệt. |
| `remove(id, manager)` | Xoá đơn. |

`resubmit`, `reject`, `approve` dùng chung `updateWhere()`: `UPDATE ... WHERE id AND <trạng thái mong đợi>`. Không dòng nào bị sửa thì trả `null`; có thì đọc lại bản mới.

### `schedule-entry.repository.ts`: `ScheduleEntryRepository`

| Phương thức | Làm gì |
| --- | --- |
| `listByRequests(ids)`, `listByRequestsInRange(ids, start, end)` | Các ngày của nhiều đơn (cả tháng hoặc trong khoảng), một truy vấn, ngày tăng dần. |
| `findByRequest(id, manager?)` | Các ngày của một đơn. |
| `findRemote(id, manager)` | Các ngày `remote` của đơn, để ghi chấm công. |
| `findOverlap(ids, dates, manager)` | Một ngày bất kỳ của các đơn rơi vào các ngày đã cho. |
| `findOfficeEntry(ids, date)` | Có ngày `office` vào `date` trong các đơn không. |
| `insertForRequest(id, entries, manager)` | Thêm các ngày cho đơn mới. |
| `replace(id, entries, manager)` | Thay lịch: upsert theo `(request_id, date)` (ngày đã có giữ nguyên id, chỉ đổi `type`, `period`, `note`), rồi xoá các ngày không còn trong lịch mới. |
| `deleteByRequest(id, manager)` | Xoá mọi ngày của đơn. |
| `heatmap(ids, range)` | Đếm `(date, type)` bằng `GROUP BY` trong SQL, trả `[{ _id: ngày, stats: [{ type, count }] }]`. |

### `attendance-record.repository.ts`: `AttendanceRecordRepository`

| Phương thức | Làm gì |
| --- | --- |
| `creditRemoteDays(request, remote, manager)` | Upsert một bản ghi nguồn `schedule` cho mỗi ngày `remote`, giờ vào và ra theo buổi (`remoteTimes`). Đơn tuần cũ không ghi đè `schedule_request_id` của bản ghi đã có. |
| `dropScheduleRecords(request, range, keepDates, manager)` | Xoá bản ghi nguồn `schedule` của đơn trong khoảng ngày, trừ những ngày vẫn còn `remote`. |
| `dropAllScheduleRecords(request, manager)` | Xoá mọi bản ghi do đơn này sinh ra (khi xoá đơn). |
| `findQrRecord(employee, date)` | Bản ghi QR của nhân viên trong ngày. |
| `checkIn(employee, date, tokenId, at)` | Check-in bằng một câu SQL (xem dưới). |
| `checkOut(recordId, tokenId, at)` | `UPDATE ... WHERE check_out_at IS NULL` và mã khác mã đã dùng; không khớp thì `null`. |
| `listMine(employee, range)` | Chấm công của nhân viên, mới nhất trước, tối đa 100 dòng. |
| `listCheckedIn(date)` | Bản ghi trong ngày đã có giờ vào, mọi nguồn. |
| `listReport(employee?, range)` | Báo cáo theo nhân viên và khoảng ngày. |

`checkIn` là SQL thuần `INSERT ... ON CONFLICT (employee_id, date, source) DO UPDATE ... WHERE ...`:

- Chưa có bản ghi QR của ngày thì tạo.
- Đã có thì chỉ cập nhật khi bản ghi chưa check-in, chưa check-out và chưa dùng mã này.
- Không thoả thì câu lệnh không trả dòng nào, hàm trả `null`.
- Một câu lệnh nguyên tử nên hai lần quét cùng lúc chỉ một lần thành công. Bốn điều kiện của nhánh `DO UPDATE` vẫn phải viết thành chuỗi SQL, nên viết thẳng cả câu cho dễ đọc.

### `qr-token.repository.ts`: `QrTokenRepository`

- `issue(token, date, expiresAt)`: xoá mã đã hết hạn quá 24 giờ, rồi lưu mã mới. PostgreSQL không có TTL index như MongoDB, nên dọn mỗi lần phát mã.
- `findValid(token, date, now)`: mã đúng, đúng ngày, còn hạn.

### `work-policy.repository.ts`: `WorkPolicyRepository`

- `findSingleton()`: đọc dòng duy nhất.
- `createDefault(now, end)`: `INSERT ... ON CONFLICT DO NOTHING` một đợt đang khoá, rồi đọc lại. Nhiều request cùng gọi vẫn chỉ ra một dòng.
- `update(id, changes)`: ghi giờ mở, giờ đóng, cờ khoá, người sửa trong một câu.

### `work-request.repository.ts`: `WorkRequestRepository`

| Phương thức | Làm gì |
| --- | --- |
| `findActiveDuplicate(employee, type, startAt)` | Đơn cùng loại, cùng giờ bắt đầu, đang chờ hoặc đã duyệt. |
| `create(employee, data)` | Thêm đơn. |
| `listMine(filter)` | Đơn của nhân viên, tối đa 100, mới nhất trước. |
| `listForStats(filter)` | Chỉ các cột đủ thống kê. |
| `findOwned(id, employee)`, `findById(id)` | Một đơn. |
| `listForAdmin(filter)` | Đơn cho admin theo tháng, loại, trạng thái. |
| `resolvePending(id, { status, reviewedBy?, rejectReason? })` | `UPDATE ... WHERE status = 'pending'`; dùng cho duyệt, từ chối và huỷ. Không còn chờ thì `null`. |

`filtered()` dựng điều kiện; `type`, `status` lấy thẳng từ query (giá trị lạ chỉ làm không khớp dòng nào).

## 9. `src/modules/policy/`: đợt đăng ký

| Route | Quyền | Làm gì |
| --- | --- | --- |
| `GET /api/workschedule/policy` | Ai cũng được (Gateway để `@Public()`) | `{ success, count: 1, data }`. |
| `PATCH /api/workschedule/policy` | `admin` | Sửa đợt; body `UpdatePolicyDto`. |

`UpdatePolicyDto`: `registration_start?`, `registration_end?` (chuỗi ISO 8601), `locked?` (boolean).

`PolicyService` (được export, vì `ScheduleService` cần đọc đợt đang mở):

- `getActivePolicy()`: đọc đợt; chưa có thì tạo một đợt mặc định **đang khoá**, từ lúc này tới cuối tháng hiện tại (giờ Việt Nam).
- `updatePolicy(dto, user)`:
  1. Trường không gửi thì giữ giá trị cũ.
  2. Giờ đóng phải sau giờ mở, nếu không thì `POLICY_RANGE_INVALID`.
  3. Nếu chỉ gửi `locked: true` (dừng đợt) thì bỏ qua các kiểm tra còn lại. Nhờ vậy admin vẫn dừng được một đợt cũ đang vắt tháng.
  4. Còn lại: đợt phải nằm trong một tháng (`POLICY_SPANS_MONTHS`).
  5. Ngày mở hoặc ngày đóng mới không được là ngày đã qua; bỏ khoá khi giờ đóng đã qua cũng không được (`POLICY_IN_PAST`).
  6. Ghi, kèm `updated_by`.
- `serializePolicy()`: thêm `schedule_month` (tháng của đợt, hoặc `null` nếu vắt tháng). Đợt vắt tháng luôn hiện `locked: true`, để giao diện bắt admin cấu hình lại.

## 10. `src/modules/schedule/`: lịch tháng

### `schedule.controller.ts`

Đường dẫn gốc `api/workschedule`. "Admin" là các vai trò trong `SCHEDULE_MANAGERS`. Các route danh sách nhận `month` hoặc `week` trong query (xem "Kỳ lọc" bên dưới).

| Route | Quyền | Service |
| --- | --- | --- |
| `GET schedule/pending` | admin | `ScheduleReviewService.getPending` |
| `GET schedule/all` (thêm `status`) | admin | `getAll` |
| `POST schedule/requests/:id/approve` (200) | admin | `approve` |
| `POST schedule/requests/:id/reject` (200) | admin | `reject` |
| `POST schedule/requests/bulk-approve` (200) | admin | `bulkApprove` |
| `GET schedule/heatmap` | admin | `heatmap` |
| `GET schedule/monthly-overview?month=` | đăng nhập | `ScheduleService.monthlyOverview` |
| `GET schedule/my` | đăng nhập | `getMine` |
| `POST schedule/requests` (201) | đăng nhập | `create` |
| `POST schedule/requests/:id/resubmit` (200) | đăng nhập | `resubmit` |
| `GET schedule/requests/:id` | admin | `getInfo` |
| `PATCH schedule/requests/:id` | admin | `update` |
| `DELETE schedule/requests/:id` | admin | `remove` |

Kỳ lọc (`requestPeriod`):

- Có `month` thì lọc theo tháng; `month` sai dạng thì `MONTH_FORMAT_INVALID`.
- Không có `month` mà có `week` (ISO) thì lọc đơn tuần cũ theo tuần.
- Không có cả hai thì lấy tất cả.

### `schedule.service.ts`: `ScheduleService` (nhân viên)

- `getMine(query, user)`:
  - Đọc đơn của chính người gọi theo kỳ, rồi đọc ngày của mọi đơn trong **một** truy vấn (không đọc từng đơn một), gắn vào `entries`.
  - Không gọi User: dữ liệu của chính người đang đăng nhập.
- `create(dto, user)`, trong một transaction:
  1. Tháng hợp lệ.
  2. Chuẩn hoá ngày (`normalizeScheduleEntries`).
  3. Chưa có đơn tháng này (`SCHEDULE_MONTH_EXISTS`).
  4. Đợt đang mở đúng tháng (`assertRegistrationOpen`).
  5. Không có ngày đã qua.
  6. Không trùng ngày đơn tuần cũ.
  7. Lưu đơn `pending` và các ngày.

  Hai lần đăng ký cùng lúc đều qua bước 3; unique index chặn lần sau, `rethrowMonthConflict` đổi lỗi 23505 thành `SCHEDULE_MONTH_EXISTS`. Trả `{ success, data: đơn }` (không kèm ngày).
- `resubmit(id, dto, user)`, trong một transaction:
  1. Đọc và khoá đơn của chính người gọi (`SCHEDULE_REQUEST_NOT_FOUND`).
  2. Đơn phải đang `rejected` (`SCHEDULE_NOT_REJECTED`) và là đơn tháng (`SCHEDULE_LEGACY_READ_ONLY`).
  3. Chuẩn hoá ngày, kiểm tra đợt đang mở, ngày đã qua phải giữ nguyên, không trùng đơn tuần cũ.
  4. Thay lịch.
  5. Chuyển `rejected` thành `pending`; không chuyển được thì `SCHEDULE_ALREADY_PROCESSED`.
- `monthlyOverview(month, user)`: đọc mọi đơn của người gọi và các ngày trong tháng, rồi `buildMonthlyOverview`.

### `schedule-review.service.ts`: `ScheduleReviewService` (admin)

| Phương thức | Làm gì |
| --- | --- |
| `getPending(query)` | Đơn chờ duyệt theo kỳ, kèm `count`. Không kèm các ngày. |
| `getAll(query)` | Đơn theo kỳ và `status` (`all` hoặc trống là mọi trạng thái), kèm các ngày của từng đơn (một truy vấn cho mọi đơn). |
| `getInfo(id)` | Một đơn và các ngày (`SCHEDULE_REQUEST_NOT_FOUND`). |
| `update(id, dto)` | Transaction: khoá đơn; `touch` (tăng `v`) để xếp hàng với duyệt và xoá; chỉ đơn tháng; chuẩn hoá ngày; ngày đã qua giữ nguyên; không trùng đơn tuần cũ; thay lịch. Đơn đã duyệt thì đồng bộ lại chấm công. Sửa được cả đơn đang chờ và đơn bị từ chối. |
| `remove(id)` | Transaction: khoá đơn; chỉ đơn tháng; đơn có bất kỳ ngày đã qua thì không xoá (`SCHEDULE_PAST_DAY_LOCKED`); xoá các ngày, chấm công do đơn sinh ra (nếu đã duyệt) và đơn. |
| `approve(id, user)` | Xem bên dưới. Đơn không có hoặc đã bị từ chối thì `SCHEDULE_NOT_PENDING`. |
| `reject(id, dto, user)` | `pending` thành `rejected` kèm lý do; không còn chờ thì `SCHEDULE_NOT_PENDING`. |
| `bulkApprove(dto, user)` | Duyệt lần lượt từng id, mỗi id một transaction. Id không duyệt được (không có, bị từ chối) bị bỏ qua, không báo; vẫn trả "Bulk approval complete". |
| `heatmap(query)` | Không có `month` và `week` thì lấy tháng hiện tại (giờ Việt Nam). Chỉ đếm đơn đã duyệt. |

`approveAndSyncAttendance` (dùng cho `approve` và `bulkApprove`), trong một transaction:

1. Khoá đơn. Đơn không có, hoặc không ở `pending`/`approved`, thì trả `false`.
2. `approve`: đơn đang chờ thì chuyển sang `approved`. Đơn đã duyệt thì chỉ tăng `v`: duyệt lại một đơn đã duyệt là cách làm lại phần chấm công còn thiếu, không báo lỗi.
3. `syncScheduleAttendance`:
   - Upsert chấm công cho mọi ngày `remote`.
   - Xoá chấm công nguồn `schedule` của đơn trong khoảng ngày của đơn, trừ những ngày còn `remote`.
4. Lỗi ở bước 3 thì cả transaction huỷ: đơn không bị kẹt ở `approved` mà thiếu chấm công.

Giờ chấm công tự sinh (`remoteTimes`, giờ Việt Nam):

| Buổi | Vào | Ra |
| --- | --- | --- |
| `morning` | 08:30 | 12:00 |
| `afternoon` | 13:30 | 17:30 |
| `full_day` | 08:30 | 17:30 |

### File hỗ trợ cạnh service

| File | Làm gì |
| --- | --- |
| `schedule-rules.ts` | `assertRegistrationOpen(policy, month, now?)`: đợt khoá hoặc ngoài giờ thì `REGISTRATION_CLOSED`; khác tháng của đợt thì `REGISTRATION_MONTH_MISMATCH`. `assertPastEntriesUnchanged(current, replacement, today?)`: mọi ngày trước hôm nay (giờ Việt Nam) phải có ở cả lịch cũ lẫn lịch mới và giống hệt (hình thức, buổi với mặc định `full_day`, ghi chú đã bỏ khoảng trắng), nếu không thì `SCHEDULE_PAST_DAY_LOCKED`. Không có lịch cũ (đăng ký mới) thì mọi ngày đã qua đều bị từ chối. |
| `schedule-entry-validator.ts` | `normalizeScheduleEntries(entries, month)`: 1–31 ngày; ngày dạng `YYYY-MM-DD` (có thể kèm giờ) và có thật; trong tháng; không trùng; hình thức và buổi hợp lệ (buổi trống là `full_day`); ghi chú tối đa 200 ký tự sau khi bỏ khoảng trắng. Trả `{ entries }` (ngày đưa về 00:00 UTC) hoặc `{ message }` bằng tiếng Việt. |
| `schedule-entry-store.ts` | Provider `ScheduleEntryStore`, dùng chung cho nhân viên và admin, chạy trong transaction của nơi gọi: `replace` (gọi `ScheduleEntryRepository.replace`), `assertPastUnchanged` (đọc lịch hiện tại rồi gọi `assertPastEntriesUnchanged`), `assertNoLegacyOverlap` (`SCHEDULE_LEGACY_OVERLAP`). |
| `schedule-period.ts` | `remoteTimes(date, period)`; `requestPeriod(query)`: tháng gồm cả đơn tuần cũ bắt đầu từ 6 ngày trước đầu tháng; `editableRequestMonth(request)`: đơn tuần cũ thì `SCHEDULE_LEGACY_READ_ONLY`; `requestDateRange(request)`: cả tháng, hoặc 7 ngày từ `week_start` với đơn tuần cũ. |
| `schedule-overview.ts` | `buildMonthlyOverview(month, requests, entries)`: gắn trạng thái đơn vào từng ngày và tính số buổi đăng ký (không tính đơn bị từ chối), đã duyệt, theo từng hình thức, số ngày làm việc đã duyệt và số đơn theo trạng thái (chỉ đơn có ngày trong tháng). |
| `schedule-entries.ts` | `groupEntriesByRequest(entries)`: gom ngày theo `request_id`. |
| `schedule-errors.ts` | `rethrowMonthConflict(error)`: lỗi 23505 thành `SCHEDULE_MONTH_EXISTS`, lỗi khác ném nguyên. |
| `schedule.module.ts` | Import `RepositoriesModule`, `PolicyModule`; provider `ScheduleService`, `ScheduleReviewService`, `ScheduleEntryStore`. |

### `dto/schedule.dto.ts`

| Class | Dùng cho | Trường |
| --- | --- | --- |
| `ScheduleEntryDto` | Một ngày | `date` (chuỗi ngày), `type`, `period` (cả hai bắt buộc, nằm trong danh sách), `note?` tối đa 200. |
| `CreateScheduleRequestDto` | `POST schedule/requests` | `month` khớp `^[1-9]\d{3}-(0[1-9]\|1[0-2])$`; `entries` 1–31 `ScheduleEntryDto`. |
| `UpdateScheduleEntriesDto`, `ResubmitScheduleRequestDto` | `PATCH schedule/requests/:id`, `resubmit` | `entries` 1–31. |
| `RejectScheduleRequestDto` | `reject` | `reason` khác rỗng, tối đa 500. |
| `BulkApproveScheduleDto` | `bulk-approve` | `ids`: mảng chuỗi, ít nhất một phần tử. |

- DTO kiểm tra hình dạng; `normalizeScheduleEntries` kiểm tra nghiệp vụ (ngày có thật, trong tháng, không trùng).
- DTO bắt buộc `period`, nên mặc định `full_day` của bộ chuẩn hoá chỉ áp dụng cho dữ liệu cũ.
- Câu thông báo của `month` bắt đầu bằng tiếng Việt, nên khi sai, Workschedule trả `400 BAD_REQUEST` "Bad Request Exception" (không nêu được tên trường). Qua Gateway, DTO của Gateway bắt lỗi này trước và trả `VALIDATION_ERROR` kèm tên trường.

## 11. `src/modules/attendance/`: chấm công

| Route | Quyền | Làm gì |
| --- | --- | --- |
| `POST api/workschedule/attendance/scan` (200) | đăng nhập | Quét QR; body `{ token }`. |
| `GET api/workschedule/attendance/my?from=&to=` | đăng nhập | Chấm công của mình, tối đa 100 dòng. |
| `POST api/workschedule/attendance/qr/generate` (201) | admin | Tạo mã QR. |
| `GET api/workschedule/attendance/today` | admin | Bản ghi hôm nay đã có giờ vào: cả quét QR lẫn ngày làm từ xa tự sinh. |
| `GET api/workschedule/attendance/report?employee_id=&from=&to=` | admin | Báo cáo. |

`AttendanceService`:

- `generateQrToken()`: 32 byte ngẫu nhiên viết hex, dùng cho hôm nay (giờ Việt Nam), hết hạn sau 30 giây. Mã dùng chung cho mọi nhân viên; mỗi người không dùng một mã hai lần.
- `scan(dto, user)`:
  1. Mã phải đúng, còn hạn, đúng ngày (`QR_TOKEN_INVALID`).
  2. Hôm nay phải có ngày `office` trong một đơn đã duyệt của chính người quét (`ATTENDANCE_NO_OFFICE_SCHEDULE`).
  3. Đã check-out thì `ATTENDANCE_ALREADY_CHECKED_OUT`; đã dùng chính mã này thì `QR_TOKEN_USED`.
  4. Chưa có bản ghi QR hôm nay: check-in (`checkIn`); hai lần quét cùng lúc thì lần thua nhận `ATTENDANCE_ALREADY_CHECKED_IN`.
  5. Đã có: check-out (`checkOut`); bản ghi đổi giữa chừng thì `ATTENDANCE_CHANGED`.
- `getMine`, `getReport`:
  - `from`, `to` đổi thẳng bằng `new Date(...)` và lọc khoảng đóng `[from, to]`.
  - Giá trị không phải ngày làm câu truy vấn lỗi ở PostgreSQL và client nhận 500.
  - `getReport` không giới hạn số dòng.
- `getToday()`: bản ghi hôm nay có giờ vào, mọi nguồn (`qr` và `schedule`), không giới hạn số dòng.
- `vietnamDate(now)`: 00:00 UTC của ngày hôm nay theo giờ Việt Nam. Cho cùng ngày với `vietnamDateKey` nhưng viết riêng trong service này.

`ScanAttendanceDto`: `token` chuỗi khác rỗng.

## 12. `src/modules/work-request/`: đơn từ

| Route (gốc `api/workschedule/requests`) | Quyền | Làm gì |
| --- | --- | --- |
| `GET my/stats?month=` | đăng nhập | Thống kê đơn của mình. |
| `GET my?month=&type=&status=` | đăng nhập | Đơn của mình, tối đa 100. |
| `POST` (201) | đăng nhập | Tạo đơn. |
| `PATCH :id/cancel` | đăng nhập | Huỷ đơn của mình đang chờ. |
| `GET admin?month=&type=&status=` | admin | Mọi đơn, không giới hạn số dòng. |
| `POST :id/approve` (200) | admin | Duyệt. |
| `POST :id/reject` (200) | admin | Từ chối, body `{ reason }`. |

`WorkRequestService`:

- `create(dto, user)`:
  1. `normalizeWorkRequest` (sai thì `WORK_REQUEST_INVALID` kèm lý do).
  2. Đã có đơn cùng loại, cùng giờ bắt đầu đang chờ hoặc đã duyệt thì `WORK_REQUEST_DUPLICATE`.
  3. Lưu.

  Bước 2 là đọc rồi mới ghi và bảng không có ràng buộc unique tương ứng, nên hai request trùng gửi cùng lúc có thể tạo hai đơn.
- `getMine`, `stats`: `month` sai dạng thì `MONTH_FORMAT_INVALID`. `type`, `status` bằng `all` hoặc trống là không lọc.
  - `stats` đếm theo trạng thái và loại.
  - Tính tổng giờ làm thêm đã duyệt (`end_at - start_at`, làm tròn 0,1 giờ).
- `getAdmin`: như `getMine` cho mọi nhân viên, nhưng `month` sai dạng thì bỏ qua bộ lọc tháng thay vì báo lỗi.
- `cancel`: đơn phải của mình (`WORK_REQUEST_NOT_FOUND`) và đang chờ (`WORK_REQUEST_NOT_CANCELLABLE`).
- `approve`, `reject` dùng chung `review()`:
  - Đơn phải đang chờ (`WORK_REQUEST_NOT_PENDING`).
  - Từ chối cần lý do khác khoảng trắng (`WORK_REQUEST_REASON_REQUIRED`).
  - Ghi bằng `resolvePending` có điều kiện.
- Lọc tháng ở module này theo tháng UTC của `start_at` (`monthRange`), không theo giờ Việt Nam như lịch.

`work-request-validator.ts`, `normalizeWorkRequest(body)`:

| Luật | Câu báo |
| --- | --- |
| `type` thuộc 6 loại | Loại đơn không hợp lệ. |
| `start_at` là ngày giờ hợp lệ; `end_at` (nếu có) hợp lệ và sau `start_at` | Thời gian bắt đầu/kết thúc không hợp lệ; Thời gian kết thúc phải sau thời gian bắt đầu. |
| `overtime`, `business_trip` cần `end_at` | Loại đơn này cần có thời gian kết thúc. |
| `period` hợp lệ (trống là `full_day`) | Buổi đăng ký không hợp lệ. |
| `reason` bắt buộc, tối đa 1000 ký tự | Vui lòng nhập lý do / Lý do không được quá 1000 ký tự. |
| `business_trip` cần `location`; `overtime` cần `project` | Vui lòng nhập nơi đi công tác / dự án làm ngoài giờ. |
| `estimated_cost` là số không âm | Chi phí dự kiến phải là số không âm. |
| `manager_id` (nếu có) là ObjectId | Người quản lý không hợp lệ. |
| Tối đa 5 đường dẫn đính kèm (chuỗi rỗng bị bỏ) | Mỗi đơn chỉ được đính kèm tối đa 5 tệp. |

`dto/work-request.dto.ts`:

- `CreateWorkRequestDto` kiểm tra kiểu từng trường trước: ISO 8601 cho thời gian, `location` và `project` tối đa 300 ký tự, `estimated_cost` là số không âm, `attachment_urls` là mảng chuỗi, `is_school_leave` boolean.
- `RejectWorkRequestDto`: `reason` khác rỗng, tối đa 500.

## 13. `src/modules/health/`

Như todo: `/health` và `/health/live` báo process còn sống, `/health/ready` kiểm tra phụ thuộc. Readiness chạy `SELECT 1` trên PostgreSQL và trả `dependencies.postgres`. Healthcheck của Compose gọi `/health/ready`.

## 14. Chạy đồng thời: chỗ nào chặn

| Tình huống | Chặn bằng | Kết quả |
| --- | --- | --- |
| Hai lần đăng ký cùng tháng cùng lúc | Unique `schedule_requests_employee_month` | Lần sau nhận 409 `SCHEDULE_MONTH_EXISTS`. |
| Gửi lại cùng một đơn hai lần cùng lúc | `findOwned` khoá dòng, `resubmit` chỉ sửa khi còn `rejected` | Một lần thành công; lần sau chờ khoá rồi thấy `pending`, nhận `SCHEDULE_NOT_REJECTED`. |
| Admin duyệt và sửa (hoặc xoá) cùng một đơn | Cả hai khoá dòng trong transaction | Xếp hàng, chạy lần lượt. |
| Duyệt và từ chối cùng lúc | Khoá dòng của duyệt; từ chối là `UPDATE ... WHERE status = 'pending'` | Bên tới sau không còn khớp, nhận `SCHEDULE_NOT_PENDING`. |
| Hai lần quét QR cùng lúc | Một câu `INSERT ... ON CONFLICT ... DO UPDATE ... WHERE` | Một lần check-in, lần kia `ATTENDANCE_ALREADY_CHECKED_IN`. |
| Hai lần check-out cùng lúc | `UPDATE ... WHERE check_out_at IS NULL` | Một lần thành công, lần kia `ATTENDANCE_CHANGED`. |
| Nhiều request tạo đợt mặc định | Unique `singleton_key` và `ON CONFLICT DO NOTHING` | Chỉ một dòng. |
| Duyệt, từ chối, huỷ cùng một đơn từ | `UPDATE ... WHERE status = 'pending'` | Một bên thành công. |
| Hai đơn từ giống nhau gửi cùng lúc | Không có (chỉ đọc trước rồi ghi) | Có thể ra hai đơn. |

## 15. Test

Chạy `npm test`. Bài cần PostgreSQL thật chỉ chạy khi đặt `WORKSCHEDULE_TEST_DATABASE_URL`; `npm run test:e2e` là test tích hợp riêng (mục 5).

| File | Kiểm tra |
| --- | --- |
| `common/errors/app.exception.spec.ts`, `common/filters/global-exception.filter.spec.ts`, `common/middleware/request-id.middleware.spec.ts`, `common/security/gateway-signature.service.spec.ts`, `common/security/replay-window.spec.ts`, `common/utils/authenticated-user.util.spec.ts` | Như todo. |
| `common/utils/input-text.spec.ts` | Giữ chuỗi, đổi số và boolean; rỗng thì dùng mặc định; object và mảng không thành chuỗi hợp lệ. |
| `modules/health/health.service.spec.ts` | Liveness luôn ok; ready khi PostgreSQL trả lời; 503 khi không. |
| `modules/policy/policy.service.spec.ts` | Dùng đợt đã có; tạo đợt mặc định đang khoá; từ chối giờ đóng không hợp lệ; ghi cả hai đầu trong một lần. |
| `modules/policy/monthly-policy.spec.ts` | Từ chối đợt 29/10–02/11; mở từ hôm nay tới cuối tháng và suy ra `schedule_month`; không mở vào ngày đã qua; đợt cũ vắt tháng hiện là khoá nhưng vẫn dừng được; cuối tháng theo giờ Việt Nam. |
| `modules/schedule/monthly-schedule.spec.ts` | Đơn 31 ngày; không tạo trùng tháng; không trùng ngày đơn tuần cũ; khoá ngày hôm qua ngay lúc 00:00 giờ Việt Nam; không thêm/sửa/xoá ngày đã qua; gửi lại giữ ngày đã qua; không xoá đơn có ngày đã qua; từ chối ngày sai tháng, trùng, không tồn tại; danh sách tháng kèm ngày của từng nhân viên. |
| `modules/schedule/schedule.service.spec.ts` | Đọc đơn và ngày theo lô, không gọi User; gửi lại: thay lịch và xoá dấu vết duyệt, chỉ đơn của mình và đang bị từ chối, giữ nguyên khi đợt khoá hoặc ngày sai, báo lỗi khi đơn đổi trạng thái giữa chừng. |
| `modules/schedule/schedule-review.service.spec.ts` | Sửa: tăng `v` để xếp hàng rồi thay lịch; duyệt có điều kiện rồi ghi chấm công remote; không duyệt đơn bị từ chối; duyệt lại đơn đã duyệt để bù chấm công. |
| `modules/schedule/schedule-transactions.spec.ts` | Lịch và chấm công nằm trong cùng transaction: gửi lại thất bại không ghi đè ngày; lỗi chấm công không để đơn ở `approved`; sửa đơn đã duyệt lỗi thì giữ ngày cũ. |
| `modules/schedule/schedule-rules.spec.ts`, `schedule-period.spec.ts`, `schedule-overview.spec.ts`, `schedule-entries.spec.ts`, `schedule-errors.spec.ts` | Các hàm thuần cùng tên. |
| `modules/schedule/schedule.controller.spec.ts` | Controller gửi lại chuyển id, ngày và người dùng xuống service. |
| `modules/attendance/attendance.service.spec.ts` | Không có lịch văn phòng thì không chấm; đã check-out thì không ghi thêm; tra lịch văn phòng theo đơn đã duyệt của chính người quét; hai người dùng chung một mã; check-out bằng mã khác; không dùng lại mã; lỗi ghi không làm mất mã; hai lần check-in cùng lúc trả lỗi nghiệp vụ. |
| `modules/personal-reads.spec.ts` | Lọc đơn từ theo tháng và chấm công theo khoảng ngày của chính người gọi. |
| `repositories/repositories.integration.spec.ts` | Cần PostgreSQL thật. Migration chạy lại không lỗi; hình dạng JSON cũ; id sai không gây lỗi; unique theo tháng; thay lịch giữ id ngày cũ; chuyển trạng thái có điều kiện; duyệt và sửa cùng lúc xếp hàng; lọc tháng gồm đơn tuần cũ; heatmap; chấm công remote; check-in QR một lần mỗi ngày; mã QR còn hạn; đợt mặc định tạo một lần; đơn từ chống trùng và chỉ xử lý khi đang chờ. |

## 16. Lưu ý đã thấy khi đọc code

- Vai trò quản lý lệch nhau: Gateway cho ADMIN, MANAGER, CHEF; Workschedule chỉ nhận `admin` (mục 1).
- Một số danh sách không giới hạn số dòng (không lọc kỳ thì đọc toàn bộ):
  - `schedule/pending`, `schedule/all`;
  - `attendance/today`, `attendance/report`;
  - `requests/admin`.
- `from`, `to` sai định dạng ở chấm công làm client nhận 500 (mục 11).
- Hai đơn từ giống nhau gửi cùng lúc có thể cùng được tạo (mục 14).
- `requests/admin` bỏ qua `month` sai dạng; `requests/my` thì báo `MONTH_FORMAT_INVALID`.
- Duyệt hàng loạt bỏ qua id không duyệt được mà không báo.

## 17. Khi cần thay đổi

- **Thêm route:**
  1. Thêm vào controller với `@Authenticated()` hoặc `@Roles(...SCHEDULE_MANAGERS)`; route không gắn gì là công khai.
  2. Thêm route tương ứng ở Gateway (`gateway/src/modules/workschedule/`).
  3. Nếu là danh sách có `employee_id` cho admin, bọc bằng `withEmployees` ở Gateway để có `employee`.
- **Thêm lỗi nghiệp vụ:** thêm mã vào `error-codes.ts`, ném `new AppException('MÃ')`. Lỗi PostgreSQL không bọc lại, trừ khi đổi một vi phạm ràng buộc cụ thể thành lỗi nghiệp vụ như `rethrowMonthConflict`.
- **Thao tác ghi nhiều bảng:** mở `inTransaction`, đọc đơn bằng `findById(id, manager)` hoặc `findOwned` để khoá dòng, truyền `manager` cho mọi repository trong cùng transaction.
- **Đổi bảng:** làm theo `auth/FILES.md` mục 13; cập nhật `<Tên>Row`, `toRow()` và `repositories.integration.spec.ts`.
- **Đổi file khung hoặc lớp database:** chúng là bản sao của todo và auth; sửa ở một nơi thì sửa cả các nơi kia.
