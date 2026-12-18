import { catalog } from '../core/module-catalog.js';
import { DEFAULT_MENUS } from '../database/seeds/menus.js';
import { discoverPlugins } from './plugin-discovery.js';
import { profile } from './profile.js';

export function inventory(
  root: string,
  registered?: (code: string) => boolean,
) {
  const rows = discoverPlugins(root, registered);
  const selected = profile(root).order;
  for (const id of ['cms', 'member', 'file']) {
    const path = id === 'file' ? '/files' : '/' + id;
    const dir = DEFAULT_MENUS.find((d) => d.path === path)!;
    const permissions = dir.pages.map((p) => p.permission);
    const enabled = selected.includes(id);
    rows.unshift({
      id,
      title: dir.title,
      path,
      permissions,
      requires: catalog.find((c) => c.id === id)!.requires,
      state:
        registered && registered(permissions[0]) !== enabled
          ? 'stale'
          : enabled
            ? 'enabled'
            : 'disabled',
      optional: [],
      blocked: [],
      dictionaries: [],
      missing: [],
    });
  }
  for (const row of rows) {
    const key =
      row.id === 'order/test'
        ? 'order'
        : row.id === 'purchasing/supplier'
          ? 'supplier'
          : undefined;
    if (key && (row.state === 'manual' || row.state === 'discovered')) {
      const enabled = selected.includes(key);
      row.state =
        registered && registered(row.permissions[0]) !== enabled
          ? 'stale'
          : enabled
            ? 'enabled'
            : 'disabled';
    }
  }
  return rows;
}
