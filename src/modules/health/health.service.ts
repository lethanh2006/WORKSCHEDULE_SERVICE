import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';

export interface Health {
  status: 'ok' | 'error';
  service: 'workschedule';
  dependencies?: Record<string, 'up' | 'down'>;
}

@Injectable()
export class HealthService {
  constructor(private readonly dataSource: DataSource) {}

  getLiveness(): Health {
    return { status: 'ok', service: 'workschedule' };
  }

  async getReadiness(): Promise<Health> {
    const dependencies: Record<string, 'up' | 'down'> = {
      postgres: (await this.isPostgresReachable()) ? 'up' : 'down',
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

  private async isPostgresReachable(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
}
