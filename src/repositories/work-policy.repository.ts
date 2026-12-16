import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import {
  WORK_POLICY_SINGLETON_KEY,
  WorkPolicyEntity,
} from '../database/entities/work-policy.entity';
import { asObjectId, compact, newObjectId } from '../database/mongo-shape';

export interface WorkPolicyRow {
  _id: string;
  singleton_key: typeof WORK_POLICY_SINGLETON_KEY;
  registration_start: Date;
  registration_end: Date;
  locked: boolean;
  updated_by?: string;
  __v: number;
  createdAt: Date;
  updatedAt: Date;
}

function toRow(policy: WorkPolicyEntity): WorkPolicyRow {
  return compact<WorkPolicyRow>({
    _id: policy.id,
    singleton_key: policy.singletonKey,
    registration_start: policy.registrationStart,
    registration_end: policy.registrationEnd,
    locked: policy.locked,
    updated_by: policy.updatedBy,
    __v: policy.v,
    createdAt: policy.createdAt,
    updatedAt: policy.updatedAt,
  });
}

/** Toàn bộ truy vấn bảng `work_policy` (chỉ có một chính sách duy nhất). */
@Injectable()
export class WorkPolicyRepository {
  constructor(private readonly dataSource: DataSource) {}

  async findSingleton(): Promise<WorkPolicyRow | null> {
    const policy = await this.dataSource
      .getRepository(WorkPolicyEntity)
      .findOneBy({ singletonKey: WORK_POLICY_SINGLETON_KEY });
    return policy ? toRow(policy) : null;
  }

  /** Tạo chính sách mặc định (đang khóa) nếu chưa có; an toàn khi nhiều request cùng gọi. */
  async createDefault(
    now: Date,
    registrationEnd: Date,
  ): Promise<WorkPolicyRow | null> {
    await this.dataSource
      .getRepository(WorkPolicyEntity)
      .createQueryBuilder()
      .insert()
      .values({
        id: newObjectId(),
        singletonKey: WORK_POLICY_SINGLETON_KEY,
        registrationStart: now,
        registrationEnd,
        locked: true,
      })
      .orIgnore()
      .execute();
    return this.findSingleton();
  }

  async update(
    id: string,
    changes: {
      registration_start: Date;
      registration_end: Date;
      locked: boolean;
      updated_by: string;
    },
  ): Promise<WorkPolicyRow | null> {
    const key = asObjectId(id);
    if (!key) return null;
    const policies = this.dataSource.getRepository(WorkPolicyEntity);
    const result = await policies.update(
      { id: key, singletonKey: WORK_POLICY_SINGLETON_KEY },
      {
        registrationStart: changes.registration_start,
        registrationEnd: changes.registration_end,
        locked: changes.locked,
        updatedBy: asObjectId(changes.updated_by),
      },
    );
    if (!result.affected) return null;
    const policy = await policies.findOneBy({ id: key });
    return policy ? toRow(policy) : null;
  }
}
