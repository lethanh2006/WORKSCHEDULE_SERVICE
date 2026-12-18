import { AppException } from '../../common/errors/app.exception';
import {
  assertPastEntriesUnchanged,
  assertRegistrationOpen,
} from './schedule-rules';

describe('assertRegistrationOpen', () => {
  const policy = {
    locked: false,
    registration_start: new Date('2026-10-01T00:00:00+07:00'),
    registration_end: new Date('2026-10-31T23:59:59+07:00'),
  };
  const inWindow = new Date('2026-10-10T03:00:00Z');

  it('cho đăng ký trong khoảng mở của đúng tháng', () => {
    expect(() =>
      assertRegistrationOpen(policy, '2026-10', inWindow),
    ).not.toThrow();
  });

  it('từ chối khi policy đang khóa', () => {
    expect(() =>
      assertRegistrationOpen({ ...policy, locked: true }, '2026-10', inWindow),
    ).toThrow(new AppException('REGISTRATION_CLOSED'));
  });

  it('từ chối trước giờ mở và sau giờ đóng đăng ký', () => {
    expect(() =>
      assertRegistrationOpen(
        policy,
        '2026-10',
        new Date('2026-09-30T16:59:59Z'),
      ),
    ).toThrow('Ngoài khoảng thời gian đăng ký');
    expect(() =>
      assertRegistrationOpen(
        policy,
        '2026-10',
        new Date('2026-10-31T17:00:00Z'),
      ),
    ).toThrow('Ngoài khoảng thời gian đăng ký');
  });

  it('từ chối đăng ký tháng khác với đợt đang mở', () => {
    expect(() => assertRegistrationOpen(policy, '2026-11', inWindow)).toThrow(
      'tháng của đợt đăng ký đang mở',
    );
  });
});

describe('assertPastEntriesUnchanged', () => {
  const today = '2026-10-05';
  const stored = (date: string, extra: object = {}) => ({
    date: new Date(`${date}T00:00:00Z`),
    type: 'office',
    period: 'full_day',
    ...extra,
  });
  const next = (date: string, extra: object = {}) => ({
    date: new Date(`${date}T00:00:00Z`),
    type: 'office' as const,
    period: 'full_day' as const,
    ...extra,
  });

  it('cho sửa tự do từ hôm nay trở đi', () => {
    expect(() =>
      assertPastEntriesUnchanged(
        [stored('2026-10-05')],
        [next('2026-10-05', { type: 'remote' }), next('2026-10-06')],
        today,
      ),
    ).not.toThrow();
  });

  it('cho giữ nguyên ngày đã qua, kể cả khi thiếu period và note cũ', () => {
    expect(() =>
      assertPastEntriesUnchanged(
        [{ date: new Date('2026-10-04T00:00:00Z'), type: 'office' }],
        [next('2026-10-04'), next('2026-10-05')],
        today,
      ),
    ).not.toThrow();
  });

  it.each([
    ['thêm', [], [next('2026-10-04')]],
    ['xóa', [stored('2026-10-04')], []],
    [
      'đổi loại',
      [stored('2026-10-04')],
      [next('2026-10-04', { type: 'remote' })],
    ],
    [
      'đổi ca',
      [stored('2026-10-04')],
      [next('2026-10-04', { period: 'morning' })],
    ],
    [
      'đổi ghi chú',
      [stored('2026-10-04')],
      [next('2026-10-04', { note: 'Mới' })],
    ],
  ])('từ chối %s ngày đã qua', (_label, current, replacement) => {
    expect(() =>
      assertPastEntriesUnchanged(current, replacement, today),
    ).toThrow(
      'Không được thêm, sửa hoặc xóa lịch của ngày đã qua (2026-10-04)',
    );
  });

  it('bỏ qua khoảng trắng thừa của ghi chú đã lưu', () => {
    expect(() =>
      assertPastEntriesUnchanged(
        [stored('2026-10-04', { note: '  Họp  ' })],
        [next('2026-10-04', { note: 'Họp' })],
        today,
      ),
    ).not.toThrow();
  });
});
