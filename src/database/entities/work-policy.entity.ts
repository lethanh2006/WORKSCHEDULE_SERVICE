import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Chỉ có một chính sách; khóa unique này chặn việc tạo bản thứ hai. */
export const WORK_POLICY_SINGLETON_KEY = 'default';

@Entity({ name: 'work_policy' })
@Check('work_policy_singleton_key_check', "singleton_key = 'default'")
export class WorkPolicyEntity {
  @PrimaryColumn('text')
  id!: string;

  @Column({
    name: 'singleton_key',
    type: 'text',
    unique: true,
    default: WORK_POLICY_SINGLETON_KEY,
  })
  singletonKey!: typeof WORK_POLICY_SINGLETON_KEY;

  @Column({ name: 'registration_start', type: 'timestamptz' })
  registrationStart!: Date;

  @Column({ name: 'registration_end', type: 'timestamptz' })
  registrationEnd!: Date;

  @Column({ type: 'boolean', default: true })
  locked!: boolean;

  @Column({ name: 'updated_by', type: 'text', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'integer', default: 0 })
  v!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
