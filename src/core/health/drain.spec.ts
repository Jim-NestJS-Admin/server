import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { HttpDrain } from './drain.js';
import { vi } from 'vitest';

it('摘流拒绝新请求，在途响应结束或连接关闭只扣减一次', async () => {
  const drain = new HttpDrain();
  const open = () => {
    const res = new EventEmitter();
    drain.handle({} as Request, res as Response, vi.fn());
    return res;
  };
  const one = open(),
    two = open();
  const done = vi.fn();
  const wait = drain.begin().then(done);
  const res = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    end: vi.fn(),
  };
  const next = vi.fn();
  drain.handle({} as Request, res as unknown as Response, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(503);
  one.emit('finish');
  one.emit('close');
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  two.emit('close');
  await wait;
  expect(done).toHaveBeenCalledTimes(1);
});
it('在途请求超过宽限时间后继续关闭', async () => {
  const drain = new HttpDrain();
  drain.handle({} as Request, new EventEmitter() as Response, vi.fn());
  await drain.begin(5);
  expect(drain.started).toBe(true);
});
