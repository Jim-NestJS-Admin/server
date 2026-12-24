import type { ModuleInput } from './protocol.js';

// 只认工作进程本机的对象引用。外部请求不能通过构造 HTTP 头来跳过 IP 限流。
export const moduleRequests = new WeakMap<object, ModuleInput>();
