import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In, Not } from 'typeorm';

import {
  ScheduleEntryEntity,
  type ScheduleEntryType,
  type WorkPeriod,
} from '../database/entities/schedule-entry.entity';
import { asObjectId, compact, newObjectId } from '../database/mongo-shape';
import type { NormalizedScheduleEntry } from '../modules/schedule/schedule-entry-validator';

export interface ScheduleEntryRow {
  _id: string;
  request_id: string;
  date: Date;
  type: ScheduleEntryType;
  period: WorkPeriod;
  note?: string;
  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

function toRow(entry: ScheduleEntryEntity): ScheduleEntryRow {
  return compact<ScheduleEntryRow>({
    _id: entry.id,
    request_id: entry.requestId,
    date: entry.date,
    type: entry.type,
    period: entry.period,
    note: entry.note,
    __v: entry.v,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  });
}

/** Id đơn hợp lệ; id sai định dạng không khớp entry nào nên bỏ luôn. */
function validIds(requestIds: string[]): string[] {
  return requestIds.flatMap((id) => asObjectId(id) ?? []);
}

function newEntries(requestId: string, entries: NormalizedScheduleEntry[]) {
  return entries.map((entry) => ({
    id: newObjectId(),
    requestId,
    date: entry.date,
    type: entry.type,
    period: entry.period,
    note: entry.note ?? null,
  }));
}

/** Toàn bộ truy vấn bảng `schedule_entries`. */
@Injectable()
export class ScheduleEntryRepository {
  constructor(private readonly dataSource: DataSource) {}

  /** Entry của các đơn, theo ngày tăng dần. */
  async listByRequests(requestIds: string[]): Promise<ScheduleEntryRow[]> {
    const ids = validIds(requestIds);
    if (ids.length === 0) return [];
    const entries = await this.dataSource
      .getRepository(ScheduleEntryEntity)
      .find({
        where: { requestId: In(ids) },
        order: { date: 'ASC', id: 'ASC' },
      });
    return entries.map(toRow);
  }

  /** Entry của các đơn rơi vào khoảng [start, end), theo ngày tăng dần. */
  async listByRequestsInRange(
    requestIds: string[],
    start: Date,
    end: Date,
  ): Promise<ScheduleEntryRow[]> {
    const ids = validIds(requestIds);
    if (ids.length === 0) return [];
    const entries = await this.dataSource
      .getRepository(ScheduleEntryEntity)
      .createQueryBuilder('entry')
      .where('entry.request_id IN (:...ids)', { ids })
      .andWhere('entry.date >= :start AND entry.date < :end', { start, end })
      .orderBy('entry.date')
      .addOrderBy('entry.id')
      .getMany();
    return entries.map(toRow);
  }

  findByRequests(requestIds: string[]): Promise<ScheduleEntryRow[]> {
    return this.listByRequests(requestIds);
  }

  async findByRequest(
    requestId: string,
    manager?: EntityManager,
  ): Promise<ScheduleEntryRow[]> {
    const key = asObjectId(requestId);
    if (!key) return [];
    const entries = await (manager ?? this.dataSource.manager)
      .getRepository(ScheduleEntryEntity)
      .find({ where: { requestId: key }, order: { date: 'ASC', id: 'ASC' } });
    return entries.map(toRow);
  }

  /** Entry remote của đơn, dùng để ghi chấm công. */
  async findRemote(
    requestId: string,
    manager: EntityManager,
  ): Promise<ScheduleEntryRow[]> {
    const key = asObjectId(requestId);
    if (!key) return [];
    const entries = await manager.getRepository(ScheduleEntryEntity).find({
      where: { requestId: key, type: 'remote' },
      order: { date: 'ASC', id: 'ASC' },
    });
    return entries.map(toRow);
  }

  /** Một entry bất kỳ rơi vào các ngày đã cho; null nếu không có ngày nào trùng. */
  async findOverlap(
    requestIds: string[],
    dates: Date[],
    manager: EntityManager,
  ): Promise<ScheduleEntryRow | null> {
    const ids = validIds(requestIds);
    if (ids.length === 0 || dates.length === 0) return null;
    const entry = await manager
      .getRepository(ScheduleEntryEntity)
      .findOneBy({ requestId: In(ids), date: In(dates) });
    return entry ? toRow(entry) : null;
  }

  /** Nhân viên có lịch làm tại văn phòng vào `date` trong các đơn này không. */
  async findOfficeEntry(
    requestIds: string[],
    date: Date,
  ): Promise<ScheduleEntryRow | null> {
    const ids = validIds(requestIds);
    if (ids.length === 0) return null;
    const entry = await this.dataSource
      .getRepository(ScheduleEntryEntity)
      .findOneBy({ requestId: In(ids), date, type: 'office' });
    return entry ? toRow(entry) : null;
  }

  async insertForRequest(
    requestId: string,
    entries: NormalizedScheduleEntry[],
    manager: EntityManager,
  ): Promise<void> {
    if (entries.length === 0) return;
    await manager
      .getRepository(ScheduleEntryEntity)
      .insert(newEntries(requestId, entries));
  }

  /** Ghi đè các ngày mới (giữ id của ngày đã có), rồi xóa những ngày không còn trong lịch. */
  async replace(
    requestId: string,
    replacement: NormalizedScheduleEntry[],
    manager: EntityManager,
  ): Promise<void> {
    const key = asObjectId(requestId);
    if (!key) return;
    const entries = manager.getRepository(ScheduleEntryEntity);
    if (replacement.length > 0) {
      await entries
        .createQueryBuilder()
        .insert()
        .values(newEntries(key, replacement))
        .orUpdate(
          ['type', 'period', 'note', 'updated_at'],
          ['request_id', 'date'],
        )
        .execute();
    }
    const keptDates = replacement.map((entry) => entry.date);
    await entries.delete(
      keptDates.length > 0
        ? { requestId: key, date: Not(In(keptDates)) }
        : { requestId: key },
    );
  }

  async deleteByRequest(
    requestId: string,
    manager: EntityManager,
  ): Promise<void> {
    const key = asObjectId(requestId);
    if (!key) return;
    await manager.getRepository(ScheduleEntryEntity).delete({ requestId: key });
  }

  /** Số entry theo (ngày, loại) của các đơn đã cho, theo ngày tăng dần. */
  async heatmap(
    requestIds: string[],
    range: { start: Date; end: Date } | null,
  ): Promise<
    Array<{ _id: Date; stats: Array<{ type: string; count: number }> }>
  > {
    const ids = validIds(requestIds);
    if (ids.length === 0) return [];
    const query = this.dataSource
      .getRepository(ScheduleEntryEntity)
      .createQueryBuilder('entry')
      .select('entry.date', 'date')
      .addSelect('entry.type', 'type')
      .addSelect('count(*)::int', 'count')
      .where('entry.request_id IN (:...ids)', { ids });
    if (range) {
      query.andWhere('entry.date >= :start AND entry.date < :end', range);
    }
    const counts = await query
      .groupBy('entry.date')
      .addGroupBy('entry.type')
      .orderBy('entry.date')
      .addOrderBy('entry.type')
      .getRawMany<{ date: Date; type: string; count: number }>();
    const days: Array<{
      _id: Date;
      stats: Array<{ type: string; count: number }>;
    }> = [];
    for (const row of counts) {
      const last = days.at(-1);
      const stat = { type: row.type, count: row.count };
      if (last && last._id.getTime() === row.date.getTime()) {
        last.stats.push(stat);
      } else {
        days.push({ _id: row.date, stats: [stat] });
      }
    }
    return days;
  }
}
