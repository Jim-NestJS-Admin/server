import { evaluate } from './isolate.js';
type Message = {
  seq: number;
  init?: [string, string][];
  resource: string;
  data?: unknown;
};
const rules = new Map<string, string>();
let ready = false;
if (process.send) {
  process.once('disconnect', () => process.exit(0));
  process.on('message', (request: Message) => {
    void run(request).then(
      (ok) => process.send?.({ seq: request.seq, ok }),
      () => process.send?.({ seq: request.seq, error: true }),
    );
  });
}
async function run(request: Message) {
  if (!ready && request.init) {
    for (const [name, source] of request.init) {
      if (source) await evaluate(source);
      rules.set(name, source);
    }
    ready = true;
    return true;
  }
  if (!ready || !rules.has(request.resource)) throw Error();
  const rule = rules.get(request.resource);
  return (
    !rule || request.data === undefined || (await evaluate(rule, request.data))
  );
}
