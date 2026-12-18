import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export type ScheduleRequestStatus = 'pending' | 'approved' | 'rejected';

@Entity({ name: 'schedule_requests' })
@Check(
  'schedule_requests_month_check',
  "month ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'",
)
@Check(
  'schedule_requests_status_check',
  "status IN ('pending', 'approved', 'rejected')",
)
@Index('schedule_requests_employee_month', ['employeeId', 'month'], {
  unique: true,
  where: 'month IS NOT NULL',
})
@Index('schedule_requests_employee_week', ['employeeId', 'weekStart'])
@Index('schedule_requests_status_submitted', ['status', 'submittedAt'])
export class ScheduleRequestEntity {
  @PrimaryColumn('text')
  id!: string;

  @Column({ name: 'employee_id', type: 'text' })
  employeeId!: string;

  @Column({ name: 'week_start', type: 'timestamptz' })
  weekStart!: Date;

  /** Đơn tuần cũ không có month. */
  @Column({ type: 'text', nullable: true })
  month!: string | null;

  @Column({ type: 'text', default: 'pending' })
  status!: ScheduleRequestStatus;

  @Column({ name: 'submitted_at', type: 'timestamptz', nullable: true })
  submittedAt!: Date | null;

  @Column({ name: 'reviewed_by', type: 'text', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @Column({ name: 'reject_reason', type: 'text', nullable: true })
  rejectReason!: string | null;

  /** Số lần đơn được sửa hoặc duyệt; API trả ra là `__v`. */
  @Column({ type: 'integer', default: 0 })
  v!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
