import type { RequestHandler } from 'express';

/** 先拒绝新流量，再等已进入应用的普通 HTTP 请求完成，最后才释放数据库和队列。 */
export class HttpDrain {
  private draining = false;
  get started() {
    return this.draining;
  }
  private active = 0;
  private complete?: () => void;
  readonly handle: RequestHandler = (_req, res, next) => {
    if (this.draining) {
      res.setHeader('Connection', 'close');
      res.setHeader('Retry-After', '1');
      res.status(503).end();
      return;
    }
    this.active++;
    const done = () => {
      res.off('finish', done);
      res.off('close', done);
      if (--this.active === 0) this.complete?.();
    };
    res.once('finish', done);
    res.once('close', done);
    next();
  };
  private pending?: Promise<void>;
  begin(timeoutMs = 30000) {
    this.draining = true;
    return (this.pending ??= new Promise<void>((resolve) => {
      if (!this.active) return resolve();
      const timer = setTimeout(resolve, timeoutMs);
      this.complete = () => {
        clearTimeout(timer);
        resolve();
      };
    }));
  }
}
