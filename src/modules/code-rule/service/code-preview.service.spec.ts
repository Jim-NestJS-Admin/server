import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  CodePreviewService,
  type PreviewInput,
} from './code-preview.service.js';
import {
  createServiceWorker,
  definitionOf,
  probeService,
} from '../../../core/services/index.js';
import { callService } from '../../../core/services/worker.js';
const secret = randomBytes(32).toString('hex');
const input: PreviewInput = {
  timezone: 'Asia/Shanghai',
  resetPeriod: 'day',
  start: '98',
  timestamp: Date.UTC(2026, 11, 31, 18),
  segments: [
    { type: 'literal', value: 'J-' },
    { type: 'date', format: 'yyyyMMdd' },
    { type: 'sequence', width: 2 },
  ],
};
const expected = {
  codes: ['J-2027010198', 'J-2027010199'],
  periodKey: '2027-01-01',
  consumes: false,
};
const servers = new Set<Server>();
async function listen(server: Server) {
  servers.add(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}
afterEach(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  servers.clear();
});

describe('编码预览', () => {
  it('独立进程与本机共用时区和流水上限逻辑，探针不增加实际调用数', async () => {
    expect(await new CodePreviewService().render(input)).toEqual(expected);
    const def = definitionOf(CodePreviewService)!;
    const worker = createServiceWorker(def, secret);
    const entry = {
      source: 'code-rule/code-preview',
      active: 'blue',
      previous: 'local',
      secret,
      targets: { blue: { origin: await listen(worker), version: '1.0.0' } },
    };
    expect(await probeService(def, entry, 'blue')).toMatchObject({
      calls: 0,
      methods: ['render'],
    });
    expect(await callService(def, entry, 'render', '1', input)).toEqual(
      expected,
    );
    expect(await probeService(def, entry, 'blue')).toMatchObject({
      calls: 1,
      inFlight: 0,
    });
  });
});
