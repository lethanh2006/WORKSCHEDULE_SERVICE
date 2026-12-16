import { Injectable } from '@nestjs/common';
import {
  DataSource,
  EntityManager,
  IsNull,
  Not,
  type SelectQueryBuilder,
} from 'typeorm';

import { AttendanceRecordEntity } from '../database/entities/attendance-record.entity';
import type { WorkPeriod } from '../database/entities/schedule-entry.entity';
import { asObjectId, compact, newObjectId } from '../database/mongo-shape';
import { remoteTimes } from '../modules/schedule/schedule-period';

export interface AttendanceRecordRow {
  _id: string;
  employee_id: string;
  date: Date;
  schedule_type: 'office' | 'remote';
  check_in_at?: Date;
  check_out_at?: Date;
  source: 'qr' | 'schedule';
  schedule_request_id?: string;
  check_in_token_id?: string;
  check_out_token_id?: string;
  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DateRange {
  from?: Date;
  to?: Date;
}

interface ScheduleOwner {
  _id: string;
  employee_id: string;
  month?: string;
}

function toRow(record: AttendanceRecordEntity): AttendanceRecordRow {
  return compact<AttendanceRecordRow>({
    _id: record.id,
    employee_id: record.employeeId,
    date: record.date,
    schedule_type: record.scheduleType,
    check_in_at: record.checkInAt,
    check_out_at: record.checkOutAt,
    source: record.source,
    schedule_request_id: record.scheduleRequestId,
    check_in_token_id: record.checkInTokenId,
    check_out_token_id: record.checkOutTokenId,
    __v: record.v,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  });
}

function inRange(
  query: SelectQueryBuilder<AttendanceRecordEntity>,
  range: DateRange,
): SelectQueryBuilder<AttendanceRecordEntity> {
  if (range.from) query.andWhere('record.date >= :from', { from: range.from });
  if (range.to) query.andWhere('record.date <= :to', { to: range.to });
  return query;
}

/** Đơn tuần cũ không có month thì không gắn `schedule_request_id`. */
function scheduleRequestIdOf(request: ScheduleOwner): string | null {
  return request.month ? asObjectId(request._id) : null;
}

/** Toàn bộ truy vấn bảng `attendance_records`. */
@Injectable()
export class AttendanceRecordRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** Ghi chấm công remote cho các ngày của đơn (giờ theo buổi). */
  async creditRemoteDays(
    request: ScheduleOwner,
    remote: Array<{ date: Date; period: WorkPeriod }>,
    manager: EntityManager,
  ): Promise<void> {
    const employee = asObjectId(request.employee_id);
    if (!employee || remote.length === 0) return;
    const scheduleRequestId = scheduleRequestIdOf(request);
    await manager
      .getRepository(AttendanceRecordEntity)
      .createQueryBuilder()
      .insert()
      .values(
        remote.map((entry) => {
          const times = remoteTimes(entry.date, entry.period);
          return {
            id: newObjectId(),
            employeeId: employee,
            date: entry.date,
            scheduleType: 'remote' as const,
            checkInAt: times.checkIn,
            checkOutAt: times.checkOut,
            source: 'schedule' as const,
            scheduleRequestId,
          };
        }),
      )
      .orUpdate(
        [
          'schedule_type',
          'check_in_at',
          'check_out_at',
          // Đơn tuần cũ không ghi đè liên kết của bản ghi đã có.
          ...(scheduleRequestId ? ['schedule_request_id'] : []),
          'updated_at',
        ],
        ['employee_id', 'date', 'source'],
      )
      .execute();
  }

  /** Xóa chấm công từ lịch của đơn trong khoảng, trừ những ngày còn remote. */
  async dropScheduleRecords(
    request: ScheduleOwner,
    range: { start: Date; end: Date },
    keepDates: Date[],
    manager: EntityManager,
  ): Promise<void> {
    const employee = asObjectId(request.employee_id);
    if (!employee) return;
    const scheduleRequestId = scheduleRequestIdOf(request);
    const query = manager
      .getRepository(AttendanceRecordEntity)
      .createQueryBuilder()
      .delete()
      .where('employee_id = :employee', { employee })
      .andWhere("source = 'schedule'")
      .andWhere(
        scheduleRequestId
          ? 'schedule_request_id = :scheduleRequestId'
          : 'schedule_request_id IS NULL',
        { scheduleRequestId },
      )
      .andWhere('date >= :start AND date < :end', range);
    if (keepDates.length > 0) {
      query.andWhere('date NOT IN (:...keepDates)', { keepDates });
    }
    await query.execute();
  }

  /** Xóa toàn bộ chấm công do đơn này sinh ra (khi xóa đơn). */
  async dropAllScheduleRecords(
    request: ScheduleOwner,
    manager: EntityManager,
  ): Promise<void> {
    const employee = asObjectId(request.employee_id);
    const scheduleRequestId = asObjectId(request._id);
    if (!employee || !scheduleRequestId) return;
    await manager
      .getRepository(AttendanceRecordEntity)
      .delete({ employeeId: employee, source: 'schedule', scheduleRequestId });
  }

  async findQrRecord(
    employeeId: string,
    date: Date,
  ): Promise<AttendanceRecordRow | null> {
    const employee = asObjectId(employeeId);
    if (!employee) return null;
    const record = await this.dataSource
      .getRepository(AttendanceRecordEntity)
      .findOneBy({ employeeId: employee, date, source: 'qr' });
    return record ? toRow(record) : null;
  }

  /**
   * Check-in nguyên tử: tạo bản ghi QR của ngày. Trả null nếu nhân viên đã có bản ghi
   * (đã check-in/out hoặc đã dùng mã này), kể cả khi hai request cùng tạo một lúc.
   * SQL thuần: `orUpdate` của TypeORM nhận được điều kiện cho nhánh DO UPDATE, nhưng bốn điều kiện
   * chặn check-in trùng vẫn phải viết thành chuỗi SQL, nên viết thẳng để đọc trọn một câu lệnh.
   */
  async checkIn(
    employeeId: string,
    date: Date,
    tokenId: string,
    at: Date,
  ): Promise<AttendanceRecordRow | null> {
    const [created] = await this.dataSource.query<Array<{ id: string }>>(
      `INSERT INTO attendance_records
         (id, employee_id, date, source, schedule_type, check_in_at, check_in_token_id)
       VALUES ($1, $2, $3, 'qr', 'office', $4, $5)
       ON CONFLICT (employee_id, date, source) DO UPDATE
         SET schedule_type = 'office', check_in_at = EXCLUDED.check_in_at,
             check_in_token_id = EXCLUDED.check_in_token_id, updated_at = now()
         WHERE attendance_records.check_in_at IS NULL
           AND attendance_records.check_out_at IS NULL
           AND attendance_records.check_in_token_id IS DISTINCT FROM EXCLUDED.check_in_token_id
           AND attendance_records.check_out_token_id IS DISTINCT FROM EXCLUDED.check_in_token_id
       RETURNING id`,
      [newObjectId(), asObjectId(employeeId), date, at, asObjectId(tokenId)],
    );
    return created ? this.findById(created.id) : null;
  }

  /** Check-out nguyên tử; null nếu bản ghi đã đổi hoặc mã đã dùng. */
  async checkOut(
    recordId: string,
    tokenId: string,
    at: Date,
  ): Promise<AttendanceRecordRow | null> {
    const key = asObjectId(recordId);
    if (!key) return null;
    const token = asObjectId(tokenId);
    const result = await this.dataSource
      .getRepository(AttendanceRecordEntity)
      .createQueryBuilder()
      .update()
      .set({ checkOutAt: at, checkOutTokenId: token })
      .where('id = :key', { key })
      .andWhere('check_out_at IS NULL')
      .andWhere('check_in_token_id IS DISTINCT FROM :token', { token })
      .andWhere('check_out_token_id IS DISTINCT FROM :token')
      .execute();
    return result.affected ? this.findById(key) : null;
  }

  async listMine(
    employeeId: string,
    range: DateRange,
  ): Promise<AttendanceRecordRow[]> {
    const employee = asObjectId(employeeId);
    if (!employee) return [];
    const records = await inRange(
      this.dataSource
        .getRepository(AttendanceRecordEntity)
        .createQueryBuilder('record')
        .where('record.employee_id = :employee', { employee }),
      range,
    )
      .orderBy('record.date', 'DESC')
      .addOrderBy('record.created_at')
      .addOrderBy('record.id')
      .limit(100)
      .getMany();
    return records.map(toRow);
  }

  /** Người đã check-in vào `date`. */
  async listCheckedIn(date: Date): Promise<AttendanceRecordRow[]> {
    const records = await this.dataSource
      .getRepository(AttendanceRecordEntity)
      .find({
        where: { date, checkInAt: Not(IsNull()) },
        order: { createdAt: 'ASC', id: 'ASC' },
      });
    return records.map(toRow);
  }

  async listReport(
    employeeId: string | undefined,
    range: DateRange,
  ): Promise<AttendanceRecordRow[]> {
    const query = this.dataSource
      .getRepository(AttendanceRecordEntity)
      .createQueryBuilder('record');
    if (employeeId) {
      const employee = asObjectId(employeeId);
      if (!employee) return [];
      query.where('record.employee_id = :employee', { employee });
    }
    const records = await inRange(query, range)
      .orderBy('record.date', 'DESC')
      .addOrderBy('record.created_at')
      .addOrderBy('record.id')
      .getMany();
    return records.map(toRow);
  }

  private async findById(id: string): Promise<AttendanceRecordRow | null> {
    const record = await this.dataSource
      .getRepository(AttendanceRecordEntity)
      .findOneBy({ id });
    return record ? toRow(record) : null;
  }
}
