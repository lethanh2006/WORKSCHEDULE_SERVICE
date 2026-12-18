import { HttpStatus } from '@nestjs/common';

import type { ErrorDefinition } from './app.exception';

type Reason = { reason: string };

/**
 * Mọi lỗi nghiệp vụ Workschedule trả cho client. Client rẽ nhánh theo mã; câu thông báo chỉ để
 * hiển thị và đổi được mà không ảnh hưởng client.
 */
export const ERRORS = {
  AUTH_REQUIRED: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Chưa xác thực người dùng',
  },
  AUTH_PAYLOAD_INVALID: {
    status: HttpStatus.UNAUTHORIZED,
    message: 'Thông tin người dùng không hợp lệ',
  },
  ROLE_FORBIDDEN: {
    status: HttpStatus.FORBIDDEN,
    message: 'Bạn không có quyền truy cập vào tài nguyên này.',
  },
  MONTH_FORMAT_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Tháng phải có định dạng YYYY-MM.',
  },

  POLICY_RANGE_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Thời gian kết thúc đăng ký phải sau thời gian bắt đầu.',
  },
  POLICY_SPANS_MONTHS: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Mỗi đợt đăng ký chỉ được nằm trong một tháng theo giờ Việt Nam.',
  },
  POLICY_IN_PAST: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Không thể mở đợt đăng ký vào ngày đã qua.',
  },
  REGISTRATION_CLOSED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Ngoài khoảng thời gian đăng ký lịch làm việc.',
  },
  REGISTRATION_MONTH_MISMATCH: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Chỉ được đăng ký trong tháng của đợt đăng ký đang mở.',
  },

  SCHEDULE_ENTRIES_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    message: ({ reason }: Reason) => reason,
  },
  SCHEDULE_MONTH_EXISTS: {
    status: HttpStatus.CONFLICT,
    message:
      'Bạn đã có đăng ký trong tháng này. Hãy tải lại để xem trạng thái hoặc gửi lại lịch bị từ chối.',
  },
  SCHEDULE_REQUEST_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    message: 'Không tìm thấy đơn lịch làm việc.',
  },
  SCHEDULE_NOT_REJECTED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Chỉ có thể gửi lại lịch đã bị từ chối.',
  },
  SCHEDULE_ALREADY_PROCESSED: {
    status: HttpStatus.CONFLICT,
    message: 'Lịch đã được xử lý, không thể gửi lại.',
  },
  SCHEDULE_NOT_PENDING: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Đơn lịch không tồn tại hoặc không còn chờ duyệt.',
  },
  SCHEDULE_IDS_REQUIRED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Cần danh sách ids của các đơn lịch.',
  },
  SCHEDULE_PAST_DAY_LOCKED: {
    status: HttpStatus.BAD_REQUEST,
    message: ({ date }: { date: string }) =>
      `Không được thêm, sửa hoặc xóa lịch của ngày đã qua (${date}).`,
  },
  SCHEDULE_LEGACY_READ_ONLY: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Lịch tuần cũ chỉ dùng để xem. Hãy tạo đăng ký theo tháng cho các ngày mới.',
  },
  SCHEDULE_LEGACY_OVERLAP: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Có ngày đã được đăng ký trong lịch tuần cũ. Vui lòng bỏ ngày trùng trước khi gửi lịch tháng.',
  },

  QR_TOKEN_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Mã QR không hợp lệ hoặc hết hạn.',
  },
  QR_TOKEN_USED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Bạn đã sử dụng mã QR này để chấm công.',
  },
  ATTENDANCE_NO_OFFICE_SCHEDULE: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Bạn không có lịch làm việc tại văn phòng được duyệt cho ngày hôm nay.',
  },
  ATTENDANCE_ALREADY_CHECKED_IN: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Bạn đã check-in hoặc đã sử dụng mã QR này.',
  },
  ATTENDANCE_ALREADY_CHECKED_OUT: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Bạn đã check-out hôm nay rồi.',
  },
  ATTENDANCE_CHANGED: {
    status: HttpStatus.CONFLICT,
    message: 'Trạng thái chấm công đã thay đổi, vui lòng thử lại.',
  },

  WORK_REQUEST_INVALID: {
    status: HttpStatus.BAD_REQUEST,
    message: ({ reason }: Reason) => reason,
  },
  WORK_REQUEST_DUPLICATE: {
    status: HttpStatus.CONFLICT,
    message: 'Bạn đã có một đơn cùng loại vào thời gian này.',
  },
  WORK_REQUEST_NOT_FOUND: {
    status: HttpStatus.NOT_FOUND,
    message: 'Không tìm thấy đơn.',
  },
  WORK_REQUEST_NOT_CANCELLABLE: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Chỉ có thể hủy đơn đang chờ duyệt.',
  },
  WORK_REQUEST_NOT_PENDING: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Đơn không tồn tại hoặc đã được xử lý.',
  },
  WORK_REQUEST_REASON_REQUIRED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Vui lòng nhập lý do từ chối.',
  },
} satisfies Record<string, ErrorDefinition>;

export type ErrorCode = keyof typeof ERRORS;
