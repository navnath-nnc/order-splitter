import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { DateTime } from 'luxon';

export const MARKET_TIME_ZONE = 'America/New_York';
const OPEN = { hour: 9, minute: 30 };
const CLOSE = { hour: 16, minute: 0 };

/**
 * NYSE full-day holidays (ISO dates, exchange local). Early 13:00 closes are ignored
 * for the PoC. Extend or load from config/a calendar service for production.
 */
export const NYSE_HOLIDAYS: ReadonlySet<string> = new Set([
  // 2026
  '2026-01-01',
  '2026-01-19',
  '2026-02-16',
  '2026-04-03',
  '2026-05-25',
  '2026-06-19',
  '2026-07-03',
  '2026-09-07',
  '2026-11-26',
  '2026-12-25',
  // 2027
  '2027-01-01',
  '2027-01-18',
  '2027-02-15',
  '2027-03-26',
  '2027-05-31',
  '2027-06-18',
  '2027-07-05',
  '2027-09-06',
  '2027-11-25',
  '2027-12-24',
]);

export const MARKET_HOLIDAYS = Symbol('MARKET_HOLIDAYS');

@Injectable()
export class MarketCalendarService {
  private readonly logger = new Logger(MarketCalendarService.name);
  private readonly holidays: ReadonlySet<string>;
  private readonly coveredYears: ReadonlySet<number>;
  private readonly warnedYears = new Set<number>();

  constructor(@Optional() @Inject(MARKET_HOLIDAYS) holidays?: ReadonlySet<string>) {
    this.holidays = holidays ?? NYSE_HOLIDAYS;
    this.coveredYears = new Set([...this.holidays].map((d) => Number(d.slice(0, 4))));
  }

  /** True when the regular session (Mon-Fri 09:30-16:00 ET, non-holiday) is open at `at`. */
  isMarketOpen(at: Date): boolean {
    const local = this.toLocal(at);
    if (!this.isTradingDay(local)) return false;
    const open = local.set({ ...OPEN, second: 0, millisecond: 0 });
    const close = local.set({ ...CLOSE, second: 0, millisecond: 0 });
    return local >= open && local < close;
  }

  /**
   * The earliest moment an order submitted at `at` can be executed:
   * immediately if the market is open, otherwise the next session open.
   */
  nextExecutionTime(at: Date): Date {
    if (this.isMarketOpen(at)) return at;

    let local = this.toLocal(at);
    const todayOpen = local.set({ ...OPEN, second: 0, millisecond: 0 });
    if (this.isTradingDay(local) && local < todayOpen) {
      return todayOpen.toUTC().toJSDate();
    }
    // Past today's close (or non-trading day): walk forward to the next trading day.
    do {
      local = local.plus({ days: 1 });
    } while (!this.isTradingDay(local));
    return local
      .set({ ...OPEN, second: 0, millisecond: 0 })
      .toUTC()
      .toJSDate();
  }

  private toLocal(at: Date): DateTime {
    return DateTime.fromJSDate(at, { zone: MARKET_TIME_ZONE });
  }

  private isTradingDay(local: DateTime): boolean {
    this.warnIfYearNotCovered(local.year);
    return local.weekday <= 5 && !this.holidays.has(local.toISODate()!);
  }

  /** Without holiday data for a year, holidays would silently be treated as trading days. */
  private warnIfYearNotCovered(year: number): void {
    if (this.coveredYears.has(year) || this.warnedYears.has(year)) return;
    this.warnedYears.add(year);
    this.logger.warn(`No market holiday data for ${year}; only weekends will be treated as closed`);
  }
}
