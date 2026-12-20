import { createRuntime } from './runtime-bootstrap.js';

const runtime = await createRuntime();
if (runtime.http) await runtime.http.listen(runtime.port);
