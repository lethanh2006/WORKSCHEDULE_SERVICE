import { Injectable } from '@nestjs/common';

import { Database } from '../database/database.service';
import { WORK_POLICY_SINGLETON_KEY, type WorkPolicyRow } from './rows';
import { asObjectId, firstRow, newObjectId } from './sql';

const COLUMNS = `id AS "_id", singleton_key, registration_start, registration_end,
  locked, updated_by, v AS "__v", created_at AS "createdAt", updated_at AS "updatedAt"`;

/** Toàn bộ truy vấn bảng `work_policy` (chỉ có một chính sách duy nhất). */
@Injectable()
export class WorkPolicyRepository {
  constructor(private readonly database: Database) {}

  async findSingleton(): Promise<WorkPolicyRow | null> {
    return firstRow(
      await this.database.query(
        `SELECT ${COLUMNS} FROM work_policy WHERE singleton_key = $1`,
        [WORK_POLICY_SINGLETON_KEY],
      ),
    );
  }

  /** Tạo chính sách mặc định (đang khóa) nếu chưa có; an toàn khi nhiều request cùng gọi. */
  async createDefault(
    now: Date,
    registrationEnd: Date,
  ): Promise<WorkPolicyRow | null> {
    await this.database.query(
      `INSERT INTO work_policy (id, singleton_key, registration_start, registration_end, locked)
       VALUES ($1, $2, $3, $4, true) ON CONFLICT (singleton_key) DO NOTHING`,
      [newObjectId(), WORK_POLICY_SINGLETON_KEY, now, registrationEnd],
    );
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
    return firstRow(
      await this.database.query(
        `UPDATE work_policy
            SET registration_start = $2, registration_end = $3, locked = $4,
                updated_by = $5, updated_at = now()
          WHERE id = $1 AND singleton_key = $6
        RETURNING ${COLUMNS}`,
        [
          asObjectId(id),
          changes.registration_start,
          changes.registration_end,
          changes.locked,
          asObjectId(changes.updated_by),
          WORK_POLICY_SINGLETON_KEY,
        ],
      ),
    );
  }
}
