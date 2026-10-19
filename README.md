# WorkSchedule

Nhân viên đăng ký lịch theo tháng, xem trạng thái duyệt và chấm công. Quản lý mở đợt đăng ký, duyệt lịch, chỉnh các ngày chưa qua và tạo mã QR.

## Kho dữ liệu: PostgreSQL

Workschedule dùng **PostgreSQL riêng** (container `workschedule-postgres`, đặt cùng máy với ứng dụng), không dùng MongoDB. Lý do:

- Dữ liệu mang tính quan hệ: đơn tháng 1-N ngày, ngày liên kết chấm công, có ràng buộc unique (một đơn mỗi nhân viên mỗi tháng, một chấm công mỗi ngày mỗi nguồn).
- Duyệt hoặc sửa đơn phải cập nhật đơn, các ngày và chấm công remote cùng lúc. Trong PostgreSQL việc này là một transaction thường, các thao tác trên cùng một đơn xếp hàng nhờ khóa dòng (`SELECT … FOR UPDATE`) thay vì giao dịch nhiều tài liệu trên replica set.
- Báo cáo heatmap và tổng hợp tháng là phép gom nhóm, SQL làm trực tiếp.
- Đặt cùng máy với ứng dụng nên mỗi câu lệnh chỉ tốn vài phần nghìn giây. Với MongoDB Atlas nằm ngoài VPS (ping khoảng 202 ms), một lần duyệt hay đăng ký tốn khoảng 6 lần đi về, tức hơn một giây chỉ ở phần DB.

Chi tiết và so sánh với các service khác: [docs/DATA_STORES.md](../docs/DATA_STORES.md).

Schema nằm trong `src/database/migrations.ts` và được áp dụng tự động khi service khởi động (khóa advisory để nhiều instance không chạy song song). Migration đã phát hành không bao giờ được sửa; thay đổi schema là thêm một migration mới ở cuối. Mọi truy vấn nằm trong `src/repositories/`; service và controller không biết SQL.

API trả về giữ nguyên hình dạng JSON cũ (`_id` là chuỗi 24 ký tự hex, `createdAt`, `updatedAt`, `__v`, trường chưa có giá trị bị bỏ khỏi object) nên Gateway và frontend không phải đổi. `__v` tăng mỗi lần quản lý sửa hoặc duyệt đơn.

### Cấu hình

```dotenv
WORKSCHEDULE_DB_HOST=127.0.0.1
WORKSCHEDULE_DB_PORT=5434
WORKSCHEDULE_DB_USER=
WORKSCHEDULE_DB_PASSWORD=
WORKSCHEDULE_DB_NAME=
WORKSCHEDULE_DB_SSL=false
```

`npm run dev` ở thư mục gốc tự khởi động `workschedule-postgres` và điền các biến này. Trên máy dev mặc định là user `postgres`, mật khẩu `123456`, database `nrapp`, cổng `5434` (kết nối thẳng bằng pgAdmin/DBeaver; đổi bằng `WORKSCHEDULE_POSTGRES_*` trong `backend/.env`). Pool tối đa 10 kết nối; mỗi câu lệnh và mỗi transaction bị giới hạn 15 giây để một truy vấn treo không giữ kết nối mãi. Không lưu tài khoản hoặc mật khẩu thật vào repository.

Readiness (`GET /health/ready`) trả `dependencies.postgres`.

### Đơn tuần cũ

Không cần xóa lịch cũ. Đơn tuần cũ (không có `month`) vẫn hiển thị, vẫn chiếm ngày khi đăng ký tháng mới và không sửa được; đăng ký mới dùng `month` dạng `YYYY-MM`. Lịch từ xa mới có `schedule_request_id`, vì vậy sửa hoặc xóa lịch tháng không xóa chấm công của lịch tuần cũ.

Ngày đăng ký và giới hạn ngày đã qua được tính theo giờ Việt Nam. Một đợt đăng ký chỉ nằm trong một tháng; policy cũ kéo dài qua hai tháng được hiển thị ở trạng thái khóa để quản lý cấu hình lại.

## Chuyển dữ liệu từ MongoDB (cutover một lần)

Dữ liệu Workschedule hiện có nằm ở MongoDB Atlas (database `nrapp`: `schedulerequests`, `scheduleentries`, `attendancerecords`, `workpolicies`, `workrequests`). Thứ tự an toàn:

1. **Dựng PostgreSQL trên VPS.** Thêm service `workschedule-postgres` vào Compose đang chạy trên VPS (mẫu ở `compose.yaml` và `compose.vps.yaml`), đặt `WORKSCHEDULE_POSTGRES_USER/PASSWORD/DB` trong env của VPS, rồi `docker compose up -d --wait workschedule-postgres`. Container Workschedule cần thêm `WORKSCHEDULE_DB_HOST=workschedule-postgres`, `WORKSCHEDULE_DB_PORT=5432`, `WORKSCHEDULE_DB_USER`, `WORKSCHEDULE_DB_PASSWORD`, `WORKSCHEDULE_DB_NAME`. Compose trên VPS được quản lý riêng nên sửa file trong repo này không tự đổi gì ở đó.
2. **Chạy thử, chưa ghi gì.** Từ máy có quyền tới Atlas và tới PostgreSQL của VPS (ví dụ qua SSH tunnel):

   ```bash
   npm ci && npm run build
   MONGO_URL='mongodb+srv://…' MONGO_DB_NAME=nrapp \
   WORKSCHEDULE_DB_HOST=127.0.0.1 WORKSCHEDULE_DB_PORT=5434 \
   WORKSCHEDULE_DB_USER=… WORKSCHEDULE_DB_PASSWORD=… WORKSCHEDULE_DB_NAME=… \
   npm run migrate:from-mongo -- --dry-run
   ```

   Lệnh chỉ đọc MongoDB, ghi trong một transaction rồi ROLLBACK, và in số lượng đọc, ghi, bỏ qua của từng bảng kèm lý do từng bản ghi bị bỏ (sai enum, id hỏng, đơn mồ côi, trùng khóa duy nhất, tháng sai định dạng). Xử lý hoặc chấp nhận các bản ghi đó trước khi tiếp tục.
3. **Dừng ghi, chuyển thật.** Dừng container Workschedule cũ (tránh ghi mới vào Atlas), chạy lại lệnh trên không có `--dry-run`. Chạy lại nhiều lần an toàn (upsert theo id). Token QR không cần chuyển vì chỉ sống 30 giây.
4. **Triển khai bản mới.** Triển khai image Workschedule bản PostgreSQL; healthcheck `/health/ready` chỉ xanh khi kết nối được PostgreSQL. Nếu lỗi, bộ nhận triển khai tự quay về image cũ, vẫn đọc Atlas.
5. **Kiểm tra rồi mới dọn.** Đối chiếu số lượng, mở lịch tháng và chấm công trên ứng dụng. Giữ nguyên các collection Workschedule trong Atlas một thời gian làm bản dự phòng; xóa sau khi `workschedule.dump` đã xuất hiện trong backup (xem `nrapp-backup/README.md`).

Quay lại MongoDB nghĩa là triển khai lại image cũ; dữ liệu ghi vào PostgreSQL sau cutover không tự quay về Atlas.

## Kiểm tra

```bash
npm test -- --runInBand
npm run build
npm run lint
```

### Kiểm tra repository với PostgreSQL thật

Bộ test này bị bỏ qua nếu không có PostgreSQL (CI không có). Đặt `WORKSCHEDULE_TEST_DATABASE_URL` trỏ tới một server cho phép tạo database; mỗi lần chạy tạo một database riêng rồi xóa:

```bash
WORKSCHEDULE_TEST_DATABASE_URL='postgres://user:pass@127.0.0.1:5434/postgres' npx jest src/repositories
```

Bộ test kiểm tra ràng buộc unique khi tạo đồng thời, khóa dòng khi duyệt và sửa cùng lúc, nâng cấp trạng thái có điều kiện, upsert lịch giữ id ngày đã có, check-in QR nguyên tử, ghi chấm công remote và hình dạng JSON trả về.

### Kiểm tra tích hợp luồng tháng

```bash
npm run test:e2e
```

Cần cài dependency của cả `workschedule` và `gateway`, cùng Docker đang chạy. Lệnh tự build hai dịch vụ, khởi tạo PostgreSQL tạm bằng image `postgres:17-alpine`, rồi gọi HTTP qua Gateway. Có thể dùng `PG_BIN_DIR=/đường/dẫn/tới/bin npm run test:e2e` (thư mục chứa `initdb` và `postgres`) nếu đã cài PostgreSQL trên máy và không dùng Docker.

Bài kiểm tra dùng database, cổng và tài khoản giả lập riêng; không đọc `.env` của dịch vụ và không ghi vào dữ liệu đang sử dụng. Gateway và WorkSchedule chạy thật; xác thực và danh bạ dùng HTTP fixture. Container PostgreSQL cùng các tiến trình kiểm tra được dừng khi hoàn tất. Nếu lỗi, đường dẫn nhật ký trong thư mục tạm được in ra để chẩn đoán.

Các tình huống gồm phân quyền mở đợt, chặn khoảng ngày vắt tháng, lịch sai tháng/ngày quá khứ, đăng ký trùng, gửi lại đồng thời, duyệt và sửa đồng thời, đồng bộ chấm công từ xa, tổng hợp tháng, giữ lịch tuần cũ và khóa đăng ký. Bản build được sao chép sang thư mục tạm để tiến trình phát triển tự biên dịch lại không xóa file dịch vụ đang kiểm tra.
