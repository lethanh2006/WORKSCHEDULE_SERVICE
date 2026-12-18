import { AppException } from '../../common/errors/app.exception';

/** PostgreSQL báo vi phạm ràng buộc unique bằng mã 23505. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}

/**
 * Hai lượt đăng ký cùng tháng chạy song song đều qua bước kiểm tra; unique (nhân viên, tháng)
 * chặn lượt sau. Lỗi đó thành SCHEDULE_MONTH_EXISTS, lỗi khác giữ nguyên.
 */
export function rethrowMonthConflict(error: unknown): never {
  if (isUniqueViolation(error)) throw new AppException('SCHEDULE_MONTH_EXISTS');
  throw error;
}
