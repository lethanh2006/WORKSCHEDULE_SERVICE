/**
 * Đọc chuỗi từ dữ liệu client chưa tin cậy: giá trị rỗng dùng `fallback`, số và boolean đổi sang chuỗi,
 * kiểu khác (object, mảng) thành chuỗi rỗng để bước kiểm tra phía sau từ chối.
 */
export function inputText(value: unknown, fallback = ''): string {
  if (!value) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}
