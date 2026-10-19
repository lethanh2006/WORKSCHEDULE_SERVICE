import { randomBytes } from 'node:crypto';
import type { QueryResult, QueryResultRow } from 'pg';

const OBJECT_ID = /^[0-9a-f]{24}$/i;

/** Id mới dạng ObjectId (4 byte thời gian + 8 byte ngẫu nhiên) để id vẫn tăng theo thời gian. */
export function newObjectId(): string {
  const seconds = Buffer.alloc(4);
  seconds.writeUInt32BE(Math.floor(Date.now() / 1000));
  return Buffer.concat([seconds, randomBytes(8)]).toString('hex');
}

/** Id hợp lệ viết thường, hoặc null; id sai định dạng đơn giản là không khớp dòng nào. */
export function asObjectId(value: unknown): string | null {
  return typeof value === 'string' && OBJECT_ID.test(value)
    ? value.toLowerCase()
    : null;
}

export function asObjectIds(values: ReadonlyArray<unknown>): string[] {
  return values.flatMap((value) => asObjectId(value) ?? []);
}

/** Bỏ các cột NULL để JSON trả về giống tài liệu MongoDB cũ (trường chưa đặt thì vắng mặt). */
function compact<T>(row: QueryResultRow): T {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null),
  ) as T;
}

export function allRows<T>(result: QueryResult): T[] {
  return result.rows.map((row) => compact<T>(row as QueryResultRow));
}

export function firstRow<T>(result: QueryResult): T | null {
  const row = result.rows[0] as QueryResultRow | undefined;
  return row ? compact<T>(row) : null;
}

/** Gom tham số `$1, $2…` khi ghép điều kiện động. */
export class Params {
  readonly values: unknown[] = [];

  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/** PostgreSQL báo vi phạm ràng buộc unique bằng mã 23505. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}
