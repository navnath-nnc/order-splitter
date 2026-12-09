import { Injectable } from '@nestjs/common';

/** Abstraction over system time so time-dependent logic is deterministic in tests. */
export abstract class Clock {
  abstract now(): Date;
}

@Injectable()
export class SystemClock extends Clock {
  now(): Date {
    return new Date();
  }
}
