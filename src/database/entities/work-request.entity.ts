import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { WorkPeriod } from './schedule-entry.entity';

export type WorkRequestType =
  'leave' | 'late' | 'early' | 'overtime' | 'business_trip' | 'remote';
export type WorkRequestStatus =
  'pending' | 'approved' | 'rejected' | 'cancelled';

@Entity({ name: 'work_requests' })
@Index('work_requests_employee_start', ['employeeId', 'startAt'])
@Index('work_requests_employee_created', ['employeeId', 'createdAt'])
@Index('work_requests_status_created', ['status', 'createdAt'])
export class WorkRequestEntity {
  @PrimaryColumn('text')
  id: string;

  @Column({ name: 'employee_id', type: 'text' })
  employeeId: string;

  @Column({ type: 'text' })
  type: WorkRequestType;

  @Column({ type: 'text', default: 'pending' })
  status: WorkRequestStatus;

  @Column({ name: 'start_at', type: 'timestamptz' })
  startAt: Date;

  @Column({ name: 'end_at', type: 'timestamptz', nullable: true })
  endAt: Date | null;

  @Column({ type: 'text', default: 'full_day' })
  period: WorkPeriod;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'text', nullable: true })
  location: string | null;

  @Column({ type: 'text', nullable: true })
  project: string | null;

  @Column({ name: 'estimated_cost', type: 'double precision', nullable: true })
  estimatedCost: number | null;

  @Column({ name: 'manager_id', type: 'text', nullable: true })
  managerId: string | null;

  @Column({
    name: 'attachment_urls',
    type: 'text',
    array: true,
    default: () => "'{}'",
  })
  attachmentUrls: string[];

  @Column({ name: 'is_school_leave', type: 'boolean', default: false })
  isSchoolLeave: boolean;

  @Column({ name: 'reviewed_by', type: 'text', nullable: true })
  reviewedBy: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'reject_reason', type: 'text', nullable: true })
  rejectReason: string | null;

  @Column({ type: 'integer', default: 0 })
  v: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
