import { BadRequestException } from '@nestjs/common';

import {
  endOfVietnamMonth,
  policyScheduleMonth,
} from '../../common/utils/schedule-month';
import type { WorkPolicyRepository } from '../../repositories/work-policy.repository';
import { PolicyService } from './policy.service';

const admin = { _id: '507f1f77bcf86cd799439011', role: 'admin' };
const current = {
  _id: 'policy-id',
  singleton_key: 'default',
  locked: true,
  registration_start: new Date('2026-10-29T00:00:00+07:00'),
  registration_end: new Date('2026-10-31T23:59:59+07:00'),
};
function setup() {
  const policies = {
    findSingleton: jest.fn().mockResolvedValue(current),
    update: jest
      .fn()
      .mockImplementation((_id, changes) =>
        Promise.resolve({ ...current, ...changes }),
      ),
  };
  return {
    service: new PolicyService(policies as unknown as WorkPolicyRepository),
    policies,
  };
}

describe('Đợt đăng ký chỉ trong một tháng', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-29T03:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('từ chối khoảng 29/10–02/11 trước khi ghi dữ liệu', async () => {
    const { service, policies } = setup();
    await expect(
      service.updatePolicy(
        {
          registration_start: '2026-10-29T00:00:00+07:00',
          registration_end: '2026-11-02T23:59:59+07:00',
          locked: false,
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(policies.update).not.toHaveBeenCalled();
  });

  it('cho mở từ hôm nay đến cuối tháng và suy ra schedule_month', async () => {
    const { service, policies } = setup();
    await expect(
      service.updatePolicy(
        {
          registration_start: '2026-10-29T00:00:00+07:00',
          registration_end: '2026-10-31T23:59:59+07:00',
          locked: false,
        },
        admin,
      ),
    ).resolves.toMatchObject({
      data: { schedule_month: '2026-10', locked: false },
    });
    expect(policies.update).toHaveBeenCalledTimes(1);
  });

  it('không cho admin chọn ngày mở đã qua', async () => {
    const { service, policies } = setup();
    await expect(
      service.updatePolicy(
        { registration_start: '2026-10-28T23:59:59+07:00', locked: false },
        admin,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(policies.update).not.toHaveBeenCalled();
  });

  it('khóa policy cũ vắt tháng khi trả về FE và vẫn cho dừng đợt đó', async () => {
    const { service, policies } = setup();
    const legacy = {
      ...current,
      registration_end: new Date('2026-11-02T00:00:00+07:00'),
      locked: false,
    };
    policies.findSingleton.mockResolvedValue(legacy);
    await expect(service.getPolicy()).resolves.toMatchObject({
      data: { schedule_month: null, locked: true },
    });
    await expect(
      service.updatePolicy({ locked: true }, admin),
    ).resolves.toMatchObject({ success: true });
  });

  it('xác định cuối tháng và ranh giới theo múi giờ Việt Nam', () => {
    expect(
      endOfVietnamMonth(new Date('2028-02-01T00:00:00Z')).toISOString(),
    ).toBe('2028-02-29T16:59:59.999Z');
    expect(
      policyScheduleMonth({
        registration_start: new Date('2026-09-30T17:00:00Z'),
        registration_end: new Date('2026-10-31T16:59:59Z'),
      }),
    ).toBe('2026-10');
    expect(
      policyScheduleMonth({
        registration_start: new Date('2026-10-01T00:00:00Z'),
        registration_end: new Date('2026-10-31T17:00:00Z'),
      }),
    ).toBeNull();
  });
});
