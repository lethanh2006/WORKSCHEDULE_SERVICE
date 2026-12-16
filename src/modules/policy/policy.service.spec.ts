import { BadRequestException } from '@nestjs/common';

import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { WORK_POLICY_SINGLETON_KEY } from '../../database/entities/work-policy.entity';
import type {
  WorkPolicyRepository,
  WorkPolicyRow,
} from '../../repositories/work-policy.repository';
import { PolicyService } from './policy.service';

describe('PolicyService', () => {
  const user: AuthenticatedUser = {
    _id: '507f1f77bcf86cd799439011',
    role: 'admin',
  };

  function setup(overrides: Record<string, jest.Mock> = {}) {
    const policies = {
      findSingleton: jest.fn().mockResolvedValue(null),
      createDefault: jest.fn(),
      update: jest.fn(),
      ...overrides,
    };
    return {
      service: new PolicyService(policies as unknown as WorkPolicyRepository),
      policies,
    };
  }

  it('dùng policy đã có thay vì tạo bản mặc định', async () => {
    const existing = { locked: false } as WorkPolicyRow;
    const { service, policies } = setup({
      findSingleton: jest.fn().mockResolvedValue(existing),
    });

    await expect(service.getActivePolicy()).resolves.toBe(existing);
    expect(policies.createDefault).not.toHaveBeenCalled();
  });

  it('tạo policy singleton ở trạng thái khoá khi chưa có dữ liệu', async () => {
    const created = {
      singleton_key: WORK_POLICY_SINGLETON_KEY,
      locked: true,
    } as WorkPolicyRow;
    const { service, policies } = setup({
      createDefault: jest.fn().mockResolvedValue(created),
    });

    await expect(service.getActivePolicy()).resolves.toBe(created);
    expect(policies.createDefault).toHaveBeenCalledWith(
      expect.any(Date),
      expect.any(Date),
    );
  });

  it('từ chối cửa sổ đăng ký có thời gian kết thúc không hợp lệ', async () => {
    const current = {
      _id: 'policy-id',
      singleton_key: WORK_POLICY_SINGLETON_KEY,
      registration_start: new Date('2026-08-01T00:00:00.000Z'),
      registration_end: new Date('2026-09-01T00:00:00.000Z'),
      locked: false,
    } as unknown as WorkPolicyRow;
    const { service, policies } = setup({
      findSingleton: jest.fn().mockResolvedValue(current),
    });

    await expect(
      service.updatePolicy(
        {
          registration_start: '2026-09-02T00:00:00.000Z',
          registration_end: '2026-09-01T00:00:00.000Z',
        },
        user,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(policies.update).not.toHaveBeenCalled();
  });

  it('ghi cả hai đầu cửa sổ trong cùng một lần cập nhật', async () => {
    const current = {
      _id: 'policy-id',
      singleton_key: WORK_POLICY_SINGLETON_KEY,
      registration_start: new Date('2026-08-01T00:00:00.000Z'),
      registration_end: new Date('2026-09-01T00:00:00.000Z'),
      locked: false,
    } as unknown as WorkPolicyRow;
    const updated = { ...current, locked: true } as WorkPolicyRow;
    const { service, policies } = setup({
      findSingleton: jest.fn().mockResolvedValue(current),
      update: jest.fn().mockResolvedValue(updated),
    });

    await expect(service.updatePolicy({ locked: true }, user)).resolves.toEqual(
      { success: true, data: { ...updated, schedule_month: null } },
    );
    expect(policies.update).toHaveBeenCalledWith(current._id, {
      registration_start: current.registration_start,
      registration_end: current.registration_end,
      locked: true,
      updated_by: user._id,
    });
  });
});
