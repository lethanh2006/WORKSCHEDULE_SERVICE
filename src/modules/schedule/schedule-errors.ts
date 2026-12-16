import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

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
 * Giữ nguyên lỗi HTTP; trùng lịch tháng (vi phạm unique) thành 400; còn lại thành
 * 500 kèm `message`.
 */
export function rethrowOrFail(error: unknown, message: string): never {
  if (error instanceof HttpException) throw error;
  if (isUniqueViolation(error)) {
    throw new BadRequestException({
      success: false,
      message: 'Bạn đã có đăng ký trong tháng này. Vui lòng tải lại lịch.',
    });
  }
  throw new HttpException(
    { success: false, message },
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}
