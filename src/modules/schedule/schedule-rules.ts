import { AppException } from '../../common/errors/app.exception';
import {
  policyScheduleMonth,
  vietnamDateKey,
} from '../../common/utils/schedule-month';
import type { NormalizedScheduleEntry } from './schedule-entry-validator';

interface RegistrationPolicy {
  locked: boolean;
  registration_start: Date;
  registration_end: Date;
}

interface StoredEntry {
  date: Date | string;
  type: string;
  period?: string;
  note?: string;
}

export function assertRegistrationOpen(
  policy: RegistrationPolicy,
  month: string,
  now: Date = new Date(),
): void {
  if (
    policy.locked ||
    now < policy.registration_start ||
    now > policy.registration_end
  ) {
    throw new AppException('REGISTRATION_CLOSED');
  }

  if (policyScheduleMonth(policy) !== month) {
    throw new AppException('REGISTRATION_MONTH_MISMATCH');
  }
}

export function assertPastEntriesUnchanged(
  current: StoredEntry[],
  replacement: NormalizedScheduleEntry[],
  today: string = vietnamDateKey(),
): void {
  const previous = new Map(
    current.map((entry) => [
      new Date(entry.date).toISOString().slice(0, 10),
      entry,
    ]),
  );
  const next = new Map(
    replacement.map((entry) => [entry.date.toISOString().slice(0, 10), entry]),
  );
  for (const date of new Set([...previous.keys(), ...next.keys()])) {
    if (date >= today) continue;
    const before = previous.get(date);
    const after = next.get(date);
    if (
      !before ||
      !after ||
      before.type !== after.type ||
      (before.period ?? 'full_day') !== after.period ||
      (before.note ?? '').trim() !== (after.note ?? '')
    ) {
      throw new AppException('SCHEDULE_PAST_DAY_LOCKED', { date });
    }
  }
}
