import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

import { isUniqueViolation } from '../../repositories/sql';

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
