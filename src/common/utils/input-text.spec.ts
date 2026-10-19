import { inputText } from './input-text';

describe('inputText', () => {
  it('giữ chuỗi, đổi số và boolean sang chuỗi', () => {
    expect(inputText('2026-10-01')).toBe('2026-10-01');
    expect(inputText(5)).toBe('5');
    expect(inputText(true)).toBe('true');
  });

  it('giá trị rỗng dùng fallback', () => {
    expect(inputText(undefined)).toBe('');
    expect(inputText('', 'full_day')).toBe('full_day');
    expect(inputText(null, 'full_day')).toBe('full_day');
  });

  it('object và mảng không bao giờ thành chuỗi hợp lệ', () => {
    expect(inputText({ a: 1 }, 'full_day')).toBe('');
    expect(inputText(['2026-10-01'])).toBe('');
  });
});
