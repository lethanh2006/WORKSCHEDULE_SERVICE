export type WorkPeriod = 'full_day' | 'morning' | 'afternoon';
export type ScheduleEntryType = 'office' | 'remote' | 'day_off' | 'leave';
export type ScheduleRequestStatus = 'pending' | 'approved' | 'rejected';
export type WorkRequestType =
  'leave' | 'late' | 'early' | 'overtime' | 'business_trip' | 'remote';
export type WorkRequestStatus =
  'pending' | 'approved' | 'rejected' | 'cancelled';

export const WORK_POLICY_SINGLETON_KEY = 'default';

/**
 * Hình dạng JSON mà frontend đã quen: `_id` là ObjectId 24 ký tự hex, thời điểm là
 * `createdAt`/`updatedAt`, `__v` là số lần đơn được sửa hoặc duyệt. Trường chưa có
 * giá trị bị bỏ khỏi object chứ không trả `null`.
 */
interface Stamped {
  _id: string;
  createdAt: Date;
  updatedAt: Date;
  __v: number;
}

export interface ScheduleRequestRow extends Stamped {
  employee_id: string;
  week_start: Date;
  month?: string;
  status: ScheduleRequestStatus;
  submitted_at?: Date;
  reviewed_by?: string;
  reviewed_at?: Date;
  reject_reason?: string;
}

export interface ScheduleEntryRow extends Stamped {
  request_id: string;
  date: Date;
  type: ScheduleEntryType;
  period: WorkPeriod;
  note?: string;
}

export interface AttendanceRecordRow extends Stamped {
  employee_id: string;
  date: Date;
  schedule_type: 'office' | 'remote';
  check_in_at?: Date;
  check_out_at?: Date;
  source: 'qr' | 'schedule';
  schedule_request_id?: string;
  check_in_token_id?: string;
  check_out_token_id?: string;
}

export interface AttendanceQrTokenRow extends Stamped {
  token: string;
  date: Date;
  expires_at: Date;
}

export interface WorkPolicyRow extends Stamped {
  singleton_key: typeof WORK_POLICY_SINGLETON_KEY;
  registration_start: Date;
  registration_end: Date;
  locked: boolean;
  updated_by?: string;
}

export interface WorkRequestRow extends Stamped {
  employee_id: string;
  type: WorkRequestType;
  status: WorkRequestStatus;
  start_at: Date;
  end_at?: Date;
  period: WorkPeriod;
  reason: string;
  location?: string;
  project?: string;
  estimated_cost?: number;
  manager_id?: string;
  attachment_urls: string[];
  is_school_leave: boolean;
  reviewed_by?: string;
  reviewed_at?: Date;
  reject_reason?: string;
}

/** Khoảng thời gian mà danh sách đơn lọc theo; `all` là không lọc. */
export type RequestPeriod =
  | { kind: 'all' }
  /** Đơn của tháng, cộng đơn tuần cũ (chưa có month) bắt đầu trong [legacyFrom, to). */
  | { kind: 'month'; month: string; legacyFrom: Date; to: Date }
  | { kind: 'week'; from: Date; to: Date };

export interface DateRange {
  from?: Date;
  to?: Date;
}
