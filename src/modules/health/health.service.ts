import { Injectable, ServiceUnavailableException } from '@nestjs/common';

import { Database } from '../../database/database.service';

export interface Health {
  status: 'ok' | 'error';
  service: 'workschedule';
  dependencies?: Record<string, 'up' | 'down'>;
}

@Injectable()
export class HealthService {
  constructor(private readonly database: Database) {}

  getLiveness(): Health {
    return { status: 'ok', service: 'workschedule' };
  }

  async getReadiness(): Promise<Health> {
    const dependencies: Record<string, 'up' | 'down'> = {
      postgres: (await this.database.isReachable()) ? 'up' : 'down',
    };
    const ready = Object.values(dependencies).every((state) => state === 'up');
    const result: Health = {
      status: ready ? 'ok' : 'error',
      service: 'workschedule',
      dependencies,
    };
    if (!ready) throw new ServiceUnavailableException(result);
    return result;
  }
}
