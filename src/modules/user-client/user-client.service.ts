import { createHmac } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { ForwardedRequestContext } from '../../common/utils/request.util';

const DIRECTORY_PATH = '/api/user/user/all';
const FORBIDDEN_INTERNAL_SECRETS = new Set([
  'replace_with_at_least_32_random_characters',
  'your-super-secret-key-chatapp',
  'your_jwt_secret_here',
]);

type DirectoryUser = Record<string, unknown>;

export type EnrichedRow = Record<string, unknown> & {
  employee: DirectoryUser | null;
};

function plainRow(row: object): Record<string, unknown> {
  return 'toObject' in row && typeof row.toObject === 'function'
    ? (row as { toObject(): Record<string, unknown> }).toObject()
    : (row as Record<string, unknown>);
}

/** Endpoint danh bạ trả `{ users }`, `{ data }` hoặc một mảng trần. */
function directoryUsers(payload: unknown): DirectoryUser[] {
  const body = payload as { users?: unknown; data?: unknown } | null;
  if (Array.isArray(body?.users)) return body.users as DirectoryUser[];
  if (Array.isArray(body?.data)) return body.data as DirectoryUser[];
  return Array.isArray(payload) ? (payload as DirectoryUser[]) : [];
}

@Injectable()
export class UserClientService {
  private readonly logger = new Logger(UserClientService.name);
  private readonly baseUrl: string;
  private readonly userInternalSecret: string;

  constructor(config: ConfigService) {
    this.baseUrl = (
      config.get<string>('USER_SERVICE_URL') ?? 'http://localhost:5000'
    ).replace(/\/+$/, '');
    this.userInternalSecret = this.requireInternalSecret(
      config.get<string>('USER_INTERNAL_SECRET'),
    );
  }

  async enrichRows(
    rows: object[],
    context: ForwardedRequestContext,
  ): Promise<EnrichedRow[]> {
    if (rows.length === 0) return [];
    const normalized: EnrichedRow[] = rows.map((row) => ({
      ...plainRow(row),
      employee: null,
    }));
    if (!context.userPayload) return normalized;

    try {
      const response = await fetch(`${this.baseUrl}${DIRECTORY_PATH}`, {
        headers: this.signedDirectoryHeaders(
          context.userPayload,
          context.requestId,
        ),
      });
      if (!response.ok) return normalized;
      const users = directoryUsers(await response.json());
      const map = new Map(
        users.map((user) => [String(user._id ?? user.id), user]),
      );
      return normalized.map((row) => ({
        ...row,
        employee: map.get(String(row.employee_id)) ?? null,
      }));
    } catch (error: unknown) {
      this.logger.warn({
        'event.name': 'user.directory.enrichment.skipped',
        'exception.type': error instanceof Error ? error.name : 'UnknownError',
      });
      return normalized;
    }
  }

  async enrichOne(
    row: object,
    context: ForwardedRequestContext,
  ): Promise<EnrichedRow | null> {
    const [enriched] = await this.enrichRows([row], context);
    return enriched ?? null;
  }

  private requireInternalSecret(value: string | undefined): string {
    const secret = value?.trim();
    if (
      !secret ||
      Buffer.byteLength(secret) < 32 ||
      FORBIDDEN_INTERNAL_SECRETS.has(secret.toLowerCase())
    ) {
      throw new Error('USER_INTERNAL_SECRET phải có ít nhất 32 byte');
    }
    return secret;
  }

  private signedDirectoryHeaders(
    payload: string,
    requestId: string,
  ): Record<string, string> {
    const timestamp = Date.now().toString();
    const context = `GET:${DIRECTORY_PATH}`;
    const signature = createHmac('sha256', this.userInternalSecret)
      .update(`${timestamp}.${requestId}.${payload}.${context}`)
      .digest('hex');
    return {
      'x-request-id': requestId,
      'x-user-payload': payload,
      'x-user-timestamp': timestamp,
      'x-user-signature': signature,
    };
  }
}
