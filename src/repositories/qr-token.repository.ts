import { Injectable } from '@nestjs/common';

import { Database } from '../database/database.service';
import type { AttendanceQrTokenRow } from './rows';
import { firstRow, newObjectId } from './sql';

const COLUMNS = `id AS "_id", token, date, expires_at, v AS "__v",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Token hết hạn đã lâu mới bị xóa; mã chỉ sống 30 giây nên không cần quét thường xuyên. */
const PURGE_AFTER_MS = 24 * 60 * 60 * 1000;

/** Toàn bộ truy vấn bảng `attendance_qr_tokens`. */
@Injectable()
export class QrTokenRepository {
  constructor(private readonly database: Database) {}

  /** Phát mã mới và dọn các mã đã hết hạn từ lâu (PostgreSQL không có TTL index). */
  async issue(
    token: string,
    date: Date,
    expiresAt: Date,
  ): Promise<AttendanceQrTokenRow> {
    await this.database.query(
      `DELETE FROM attendance_qr_tokens WHERE expires_at < $1`,
      [new Date(Date.now() - PURGE_AFTER_MS)],
    );
    const row = firstRow<AttendanceQrTokenRow>(
      await this.database.query(
        `INSERT INTO attendance_qr_tokens (id, token, date, expires_at)
         VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
        [newObjectId(), token, date, expiresAt],
      ),
    );
    return row!;
  }

  /** Mã còn hạn của đúng ngày đó; null nếu sai hoặc đã hết hạn. */
  async findValid(
    token: string,
    date: Date,
    now: Date,
  ): Promise<AttendanceQrTokenRow | null> {
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM attendance_qr_tokens
          WHERE token = $1 AND date = $2 AND expires_at > $3`,
        [token, date, now],
      ),
    );
  }
}
