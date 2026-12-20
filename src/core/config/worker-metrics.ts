// 心跳只证明近期至少有一个消费者活动，不能据此宣称业务执行成功。
export const heartbeatKey = 'runtime:worker:v1';
export const failureKey = 'runtime:failed:v1';
export const heartbeatSeconds = 20;
export function workerSample(raw: string | null, failed: string | null) {
  const unavailable = { state: 'unknown' } as const;
  if (raw === null) return { state: 'missing' } as const;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof data.waiting !== 'number' ||
      typeof data.active !== 'number' ||
      typeof data.oldestMs !== 'number'
    )
      return unavailable;
    const waiting = data.waiting,
      active = data.active,
      oldestMs = data.oldestMs,
      failures = Number(failed ?? 0);
    if (
      ![waiting, active, oldestMs, failures].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      )
    )
      return unavailable;
    return { state: 'recent', waiting, active, oldestMs, failures } as const;
  } catch {
    return unavailable;
  }
}
