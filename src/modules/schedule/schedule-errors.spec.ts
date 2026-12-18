import { rethrowMonthConflict } from './schedule-errors';

describe('rethrowMonthConflict', () => {
  it('vi phạm unique (23505) thành SCHEDULE_MONTH_EXISTS', () => {
    expect(() => rethrowMonthConflict({ code: '23505' })).toThrow(
      expect.objectContaining({ code: 'SCHEDULE_MONTH_EXISTS' }) as Error,
    );
  });

  it('lỗi khác ném nguyên vẹn để bộ lọc lỗi ghi log', () => {
    const error = new Error('Mất kết nối PostgreSQL');
    expect(() => rethrowMonthConflict(error)).toThrow(error);
  });
});
