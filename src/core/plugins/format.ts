import {
  createHash,
  createPublicKey,
  sign,
  verify,
  type KeyObject,
} from 'node:crypto';
import { z } from 'zod';
export const moduleRelease = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/);
export function verificationKey(pem: string) {
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----'))
    throw Error('请配置签名公钥');
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('公钥必须为 Ed25519');
  return key;
}
export function compareRelease(a: string, b: string) {
  const x = a.split('.').map(Number),
    y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const reserved = new Set(
  'id tenantid orgid createdby updatedby createdat updatedat version deletedat activeguard deletebatch constructor prototype then tostring valueof hasownproperty tojson isprototypeof propertyisenumerable tolocalestring'.split(
    ' ',
  ),
);
export const pluginId = z
  .string()
  .regex(/^[a-z][a-z0-9]{1,19}$/)
  .refine((s) => !['constructor', 'prototype', 'then'].includes(s));
const title = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[\p{L}\p{N} _()./-]+$/u);
const fieldKey = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,30}$/)
  .refine((s) => !reserved.has(s.toLowerCase()));
const field = z.strictObject({
  key: fieldKey,
  title,
  type: z.enum(['string', 'integer', 'boolean']),
  required: z.boolean(),
});
const unique = (items: string[]) =>
  new Set(items.map((v) => v.toLowerCase())).size === items.length;
const resource = z
  .strictObject({
    key: pluginId,
    title,
    fields: z.array(field).min(1).max(24),
    dashboard: z.strictObject({ title, sum: fieldKey.optional() }).optional(),
    search: z.array(fieldKey).max(6),
    validate: z.string().min(1).max(16384).optional(),
    page: z.string().min(1).max(65536).optional(),
  })
  .refine(
    (r) =>
      unique(r.fields.map((f) => f.key)) &&
      unique(r.search) &&
      (!r.dashboard?.sum ||
        r.fields.some(
          (f) => f.key === r.dashboard?.sum && f.type === 'integer',
        )) &&
      r.search.every((k) =>
        r.fields.some((f) => f.key === k && f.type === 'string'),
      ),
  );
export const pluginManifest = z
  .strictObject({
    id: pluginId,
    version: moduleRelease,
    title,
    resources: z.array(resource).min(1).max(12),
  })
  .refine((m) => unique(m.resources.map((r) => r.key)));
export type PluginManifest = z.infer<typeof pluginManifest>;
export type PluginResource = z.infer<typeof resource>;
export type PluginField = z.infer<typeof field>;
export const pluginSize = 700 * 1024;
const format = 'jim.plugin.v1';
const envelope = z.strictObject({
  format: z.literal(format),
  payload: z.base64(),
  signature: z.base64(),
});
const bytes = (payload: string) =>
  Buffer.from(format + '\n' + payload, 'ascii');
export function signPlugin(input: PluginManifest, key: KeyObject) {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519')
    throw Error('仅允许 Ed25519 私钥');
  const payload = Buffer.from(
    JSON.stringify(pluginManifest.parse(input)),
  ).toString('base64');
  const signature = sign(null, bytes(payload), key).toString('base64');
  const content = JSON.stringify({ format, payload, signature });
  if (Buffer.byteLength(content) > pluginSize)
    throw Error('插件包超过 700 KiB');
  return content;
}
export type Publisher = { key: KeyObject; plugins: string[] };
export function verifyPlugin(content: string, publishers: Publisher[]) {
  if (Buffer.byteLength(content) > pluginSize) throw Error('插件包过大');
  const { payload, signature } = envelope.parse(JSON.parse(content));
  const sig = Buffer.from(signature, 'base64');
  const input = bytes(payload);
  if (sig.length !== 64 || sig.toString('base64') !== signature)
    throw Error('签名格式错误');
  const signer = publishers.find(
    (p) =>
      p.key.type === 'public' &&
      p.key.asymmetricKeyType === 'ed25519' &&
      verify(null, input, p.key, sig),
  );
  if (!signer) throw Error('插件签名不可信');
  const raw = Buffer.from(payload, 'base64');
  const manifest = pluginManifest.parse(JSON.parse(raw.toString()));
  if (!signer.plugins.some((id) => id === '*' || id === manifest.id))
    throw Error('发布者未获授权');
  return {
    manifest,
    content,
    digest: createHash('sha256').update(raw).digest('hex'),
    publisher: createHash('sha256')
      .update(signer.key.export({ format: 'der', type: 'spki' }))
      .digest('hex'),
  };
}
export type VerifiedPlugin = ReturnType<typeof verifyPlugin>;
