import { ServiceUnavailableException } from '@nestjs/common';
import type { DataSource } from 'typeorm';

import { HealthService } from './health.service';

describe('HealthService', () => {
  const build = (reachable: boolean) =>
    new HealthService({
      query: () =>
        reachable
          ? Promise.resolve([])
          : Promise.reject(new Error('connection refused')),
    } as unknown as DataSource);

  it('liveness luôn ok', () => {
    expect(build(false).getLiveness()).toEqual({
      status: 'ok',
      service: 'workschedule',
    });
  });

  it('ready khi PostgreSQL truy cập được', async () => {
    await expect(build(true).getReadiness()).resolves.toEqual({
      status: 'ok',
      service: 'workschedule',
      dependencies: { postgres: 'up' },
    });
  });

  it('trả 503 khi PostgreSQL không truy cập được', async () => {
    await expect(build(false).getReadiness()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
