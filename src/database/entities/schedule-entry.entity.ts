import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

export type ScheduleEntryType = 'office' | 'remote' | 'day_off' | 'leave';
export type WorkPeriod = 'full_day' | 'morning' | 'afternoon';

@Entity({ name: 'schedule_entries' })
@Unique('schedule_entries_request_id_date_key', ['requestId', 'date'])
export class ScheduleEntryEntity {
  @PrimaryColumn('text')
  id: string;

  @Column({ name: 'request_id', type: 'text' })
  requestId: string;

  @Column({ type: 'timestamptz' })
  date: Date;

  @Column({ type: 'text' })
  type: ScheduleEntryType;

  @Column({ type: 'text', default: 'full_day' })
  period: WorkPeriod;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @Column({ type: 'integer', default: 0 })
  v: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
