import { AppException } from '../../common/errors/app.exception';
import {
  editableRequestMonth,
  remoteTimes,
  requestDateRange,
  requestPeriod,
} from './schedule-period';

describe('schedule period helpers', () => {
  describe('remoteTimes', () => {
    const day = new Date('2026-10-14T00:00:00.000Z');

    it('credits Vietnam working hours (UTC+7) for each period', () => {
      expect(remoteTimes(day, 'morning')).toEqual({
        checkIn: new Date('2026-10-14T01:30:00.000Z'),
        checkOut: new Date('2026-10-14T05:00:00.000Z'),
      });
      expect(remoteTimes(day, 'afternoon')).toEqual({
        checkIn: new Date('2026-10-14T06:30:00.000Z'),
        checkOut: new Date('2026-10-14T10:30:00.000Z'),
      });
      expect(remoteTimes(day, 'full_day')).toEqual({
        checkIn: new Date('2026-10-14T01:30:00.000Z'),
        checkOut: new Date('2026-10-14T10:30:00.000Z'),
      });
    });
  });

  describe('requestPeriod', () => {
    it('matches a month, plus legacy weekly requests starting up to six days before it', () => {
      expect(requestPeriod({ month: '2026-10' })).toEqual({
        kind: 'month',
        month: '2026-10',
        legacyFrom: new Date('2026-09-25T00:00:00.000Z'),
        to: new Date('2026-11-01T00:00:00.000Z'),
      });
    });

    it('rejects a month that is not YYYY-MM', () => {
      expect(() => requestPeriod({ month: '2026-13' })).toThrow(
        new AppException('MONTH_FORMAT_INVALID'),
      );
    });

    it('matches an ISO week by its Monday, with one day of tolerance', () => {
      expect(requestPeriod({ week: '2026-W42' })).toEqual({
        kind: 'week',
        from: new Date('2026-10-11T00:00:00.000Z'),
        to: new Date('2026-10-13T00:00:00.000Z'),
      });
    });

    it('matches everything when no period is given or the week is malformed', () => {
      expect(requestPeriod({})).toEqual({ kind: 'all' });
      expect(requestPeriod({ week: 'next' })).toEqual({ kind: 'all' });
    });
  });

  describe('editableRequestMonth', () => {
    it('returns the month of a monthly request', () => {
      expect(editableRequestMonth({ month: '2026-10' })).toBe('2026-10');
    });

    it('refuses legacy weekly requests, which are read-only', () => {
      expect(() => editableRequestMonth({})).toThrow(
        new AppException('SCHEDULE_LEGACY_READ_ONLY'),
      );
    });
  });

  describe('requestDateRange', () => {
    it('covers the whole month for a monthly request', () => {
      expect(requestDateRange({ month: '2026-02' })).toEqual({
        month: '2026-02',
        start: new Date('2026-02-01T00:00:00.000Z'),
        end: new Date('2026-03-01T00:00:00.000Z'),
      });
    });

    it('covers seven days from the week start for a legacy request', () => {
      expect(
        requestDateRange({ week_start: new Date('2026-10-12T00:00:00.000Z') }),
      ).toEqual({
        start: new Date('2026-10-12T00:00:00.000Z'),
        end: new Date('2026-10-19T00:00:00.000Z'),
      });
    });
  });
});
