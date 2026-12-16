import { Injectable } from '@nestjs/common';
import { DataSource, LessThan, MoreThan } from 'typeorm';

import { AttendanceQrTokenEntity } from '../database/entities/attendance-qr-token.entity';
import { compact, newObjectId } from '../database/mongo-shape';

export interface AttendanceQrTokenRow {
  _id: string;
  token: string;
  date: Date;
  expires_at: Date;
  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Token hết hạn đã lâu mới bị xóa; mã chỉ sống 30 giây nên không cần quét thường xuyên. */
const PURGE_AFTER_MS = 24 * 60 * 60 * 1000;

function toRow(token: AttendanceQrTokenEntity): AttendanceQrTokenRow {
  return compact<AttendanceQrTokenRow>({
    _id: token.id,
    token: token.token,
    date: token.date,
    expires_at: token.expiresAt,
    __v: token.v,
    createdAt: token.createdAt,
    updatedAt: token.updatedAt,
  });
}

/** Toàn bộ truy vấn bảng `attendance_qr_tokens`. */
@Injectable()
export class QrTokenRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** Phát mã mới và dọn các mã đã hết hạn từ lâu (PostgreSQL không có TTL index). */
  async issue(
    token: string,
    date: Date,
    expiresAt: Date,
  ): Promise<AttendanceQrTokenRow> {
    const tokens = this.dataSource.getRepository(AttendanceQrTokenEntity);
    await tokens.delete({
      expiresAt: LessThan(new Date(Date.now() - PURGE_AFTER_MS)),
    });
    const issued = tokens.create({
      id: newObjectId(),
      token,
      date,
      expiresAt,
    });
    await tokens.insert(issued);
    return toRow(issued);
  }

  /** Mã còn hạn của đúng ngày đó; null nếu sai hoặc đã hết hạn. */
  async findValid(
    token: string,
    date: Date,
    now: Date,
  ): Promise<AttendanceQrTokenRow | null> {
    const found = await this.dataSource
      .getRepository(AttendanceQrTokenEntity)
      .findOneBy({ token, date, expiresAt: MoreThan(now) });
    return found ? toRow(found) : null;
  }
}
