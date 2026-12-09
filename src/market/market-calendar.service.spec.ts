import { Logger } from '@nestjs/common';
import { MarketCalendarService } from './market-calendar.service';

describe('MarketCalendarService', () => {
  const calendar = new MarketCalendarService();
  const at = (iso: string) => new Date(iso);

  describe('isMarketOpen', () => {
    it.each([
      ['mid-session weekday', '2026-12-09T15:00:00Z', true], // Wed 10:00 EST
      ['exactly at open', '2026-12-09T14:30:00Z', true], // 09:30 EST
      ['one second before open', '2026-12-09T14:29:59Z', false],
      ['exactly at close', '2026-12-09T21:00:00Z', false], // 16:00 EST
      ['one second before close', '2026-12-09T20:59:59Z', true],
      ['Saturday', '2026-12-12T16:00:00Z', false],
      ['Sunday', '2026-12-13T16:00:00Z', false],
      ['holiday (Christmas)', '2026-12-25T16:00:00Z', false],
      ['summer DST: 09:30 EDT', '2026-07-01T13:30:00Z', true],
      ['summer DST: 09:29 EDT', '2026-07-01T13:29:00Z', false],
    ])('%s', (_name, iso, expected) => {
      expect(calendar.isMarketOpen(at(iso))).toBe(expected);
    });
  });

  describe('nextExecutionTime', () => {
    it.each([
      ['open now -> immediately', '2026-12-09T15:00:00Z', '2026-12-09T15:00:00.000Z'],
      ['before open same day -> today 09:30 ET', '2026-12-09T13:00:00Z', '2026-12-09T14:30:00.000Z'],
      ['after close -> next day open', '2026-12-09T22:00:00Z', '2026-12-10T14:30:00.000Z'],
      ['Friday after close -> Monday', '2026-12-11T22:00:00Z', '2026-12-14T14:30:00.000Z'],
      ['Saturday -> Monday', '2026-12-12T12:00:00Z', '2026-12-14T14:30:00.000Z'],
      ['Sunday -> Monday', '2026-12-13T23:00:00Z', '2026-12-14T14:30:00.000Z'],
      ['before Christmas weekend skips holiday', '2026-12-24T22:00:00Z', '2026-12-28T14:30:00.000Z'],
      ['holiday itself -> next trading day', '2026-12-25T15:00:00Z', '2026-12-28T14:30:00.000Z'],
      ['DST: skips Jul 3 holiday, opens 09:30 EDT', '2026-07-02T22:00:00Z', '2026-07-06T13:30:00.000Z'],
      ['across US DST end (Nov 1 2026)', '2026-10-30T22:00:00Z', '2026-11-02T14:30:00.000Z'],
    ])('%s', (_name, from, expected) => {
      expect(calendar.nextExecutionTime(at(from)).toISOString()).toBe(expected);
    });
  });

  describe('holiday data coverage', () => {
    afterEach(() => jest.restoreAllMocks());

    it('warns once per year that has no holiday data', () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const limited = new MarketCalendarService(new Set(['2026-12-25']));

      limited.isMarketOpen(at('2026-12-09T15:00:00Z'));
      expect(warn).not.toHaveBeenCalled();

      limited.isMarketOpen(at('2028-03-01T15:00:00Z'));
      limited.isMarketOpen(at('2028-03-02T15:00:00Z'));
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('2028'));
    });
  });
});
