import { Logger } from '@nestjs/common';
import { EventEmitter } from 'events';
import { responseTimeMiddleware } from './response-time.middleware';

function fakeRes() {
  const res: any = new EventEmitter();
  res.statusCode = 201;
  res.headersSent = false;
  res.headers = {} as Record<string, string>;
  res.setHeader = (k: string, v: string) => (res.headers[k] = v);
  res.writeHead = jest.fn(() => res);
  return res;
}

describe('responseTimeMiddleware', () => {
  it('sets X-Response-Time-Ms when headers are written and logs on finish', () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const res = fakeRes();
    const next = jest.fn();

    responseTimeMiddleware({ method: 'POST', originalUrl: '/api/v1/orders' } as any, res, next);
    expect(next).toHaveBeenCalledTimes(1);

    res.writeHead(201);
    expect(res.headers['X-Response-Time-Ms']).toMatch(/^\d+\.\d{2}$/);

    res.emit('finish');
    expect(logSpy).toHaveBeenCalledWith(expect.stringMatching(/^POST \/api\/v1\/orders 201 \d+\.\d{2}ms$/));
    logSpy.mockRestore();
  });

  it('does not set the header once headers were already sent', () => {
    const res = fakeRes();
    res.headersSent = true;
    responseTimeMiddleware({ method: 'GET', originalUrl: '/x' } as any, res, jest.fn());
    res.writeHead(200);
    expect(res.headers['X-Response-Time-Ms']).toBeUndefined();
  });
});
