import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { ScheduleRequestEntity } from './schedule-request.entity';

export type ScheduleEntryType = 'office' | 'remote' | 'day_off' | 'leave';
export type WorkPeriod = 'full_day' | 'morning' | 'afternoon';

@Entity({ name: 'schedule_entries' })
@Check(
  'schedule_entries_type_check',
  "type IN ('office', 'remote', 'day_off', 'leave')",
)
@Check(
  'schedule_entries_period_check',
  "period IN ('full_day', 'morning', 'afternoon')",
)
@Unique('schedule_entries_request_id_date_key', ['requestId', 'date'])
export class ScheduleEntryEntity {
  @PrimaryColumn('text')
  id!: string;

  @Column({ name: 'request_id', type: 'text' })
  requestId!: string;

  /** Chỉ để khai báo khóa ngoại; code đọc và ghi qua `requestId`. */
  @ManyToOne(() => ScheduleRequestEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'request_id',
    foreignKeyConstraintName: 'schedule_entries_request_id_fkey',
  })
  request?: ScheduleRequestEntity;

  @Column({ type: 'timestamptz' })
  date!: Date;

  @Column({ type: 'text' })
  type!: ScheduleEntryType;

  @Column({ type: 'text', default: 'full_day' })
  period!: WorkPeriod;

  @Column({ type: 'text', nullable: true })
  note!: string | null;

  @Column({ type: 'integer', default: 0 })
  v!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
