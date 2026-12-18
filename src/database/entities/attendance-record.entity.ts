import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity({ name: 'attendance_records' })
@Check(
  'attendance_records_schedule_type_check',
  "schedule_type IN ('office', 'remote')",
)
@Check('attendance_records_source_check', "source IN ('qr', 'schedule')")
@Unique('attendance_records_employee_id_date_source_key', [
  'employeeId',
  'date',
  'source',
])
@Index('attendance_records_date', ['date'])
@Index('attendance_records_schedule_request', ['scheduleRequestId'], {
  where: 'schedule_request_id IS NOT NULL',
})
export class AttendanceRecordEntity {
  @PrimaryColumn('text')
  id!: string;

  @Column({ name: 'employee_id', type: 'text' })
  employeeId!: string;

  @Column({ type: 'timestamptz' })
  date!: Date;

  @Column({ name: 'schedule_type', type: 'text' })
  scheduleType!: 'office' | 'remote';

  @Column({ name: 'check_in_at', type: 'timestamptz', nullable: true })
  checkInAt!: Date | null;

  @Column({ name: 'check_out_at', type: 'timestamptz', nullable: true })
  checkOutAt!: Date | null;

  @Column({ type: 'text' })
  source!: 'qr' | 'schedule';

  /** Chỉ có khi bản ghi sinh từ đơn lịch tháng; đơn tuần cũ không gắn. */
  @Column({ name: 'schedule_request_id', type: 'text', nullable: true })
  scheduleRequestId!: string | null;

  @Column({ name: 'check_in_token_id', type: 'text', nullable: true })
  checkInTokenId!: string | null;

  @Column({ name: 'check_out_token_id', type: 'text', nullable: true })
  checkOutTokenId!: string | null;

  @Column({ type: 'integer', default: 0 })
  v!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
