import { Logger } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

const logger = new Logger('HTTP');

/**
 * Measures wall-clock time per request with a monotonic clock, adds an
 * `X-Response-Time-Ms` header and logs `METHOD url status Nms` to the console.
 * Runs before routing/validation so rejected requests (400, 404, ...) are timed too.
 */
export function responseTimeMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  const elapsedMs = () => Number(process.hrtime.bigint() - start) / 1e6;

  // Headers must be set before they are flushed, so hook writeHead.
  const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
  res.writeHead = ((...args: unknown[]) => {
    if (!res.headersSent) res.setHeader('X-Response-Time-Ms', elapsedMs().toFixed(2));
    return writeHead(...args);
  }) as typeof res.writeHead;

  res.on('finish', () => {
    logger.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${elapsedMs().toFixed(2)}ms`);
  });
  next();
}
