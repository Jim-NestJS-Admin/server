import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import { crudErrors } from '../../../core/crud/index.js';
import type { CmsMenuNode } from '../content.dto.js';
import type { CmsSite } from '../entity/cms.entity.js';

const invalid = (msg: string) => crudErrors.badRequest(msg);
const unsafe = /[\s\\\p{Cc}]/u;
function safeLink(value: string) {
  if (unsafe.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const u = new URL(value);
    return !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function checkMenu(
  items: CmsMenuNode[],
  site: CmsSite,
  publishing: boolean,
) {
  const levels = new Map<string, number>([['', 0]]);
  for (const item of items) {
    const depth = levels.get(item.parent);
    if (depth === undefined || depth >= 3 || levels.has(item.id))
      throw invalid('请按上级在前的顺序设置最多三级菜单，节点不可重复');
    levels.set(item.id, depth + 1);
    if (
      [
        ...Object.keys(item.labels),
        ...Object.keys(item.links),
        ...item.hidden,
      ].some((key) => !site.locales.includes(key))
    )
      throw invalid('菜单语言不属于本站');
    if (
      Object.values(item.labels).some(
        (v) => typeof v !== 'string' || v.length > 96 || /[<>]/.test(v),
      )
    )
      throw invalid('菜单标题无效');
    if (publishing && !item.labels[site.defaultLocale]?.trim())
      throw invalid('请填写默认语言的菜单标题');
    if (item.kind === 'external') {
      if (
        item.target ||
        Object.values(item.links).some(
          (v) =>
            typeof v !== 'string' || v.length > 1024 || (v && !safeLink(v)),
        ) ||
        (publishing && !item.links[site.defaultLocale])
      )
        throw invalid('请填写有效的外部链接');
    } else if (Object.keys(item.links).length)
      throw invalid('仅外链菜单可以填写分语言网址');
    if (
      item.kind === 'path' &&
      (item.target || publishing) &&
      (!/^\/(?!\/)/.test(item.target) || unsafe.test(item.target))
    )
      throw invalid('站内路径必须以单个 / 开头');
    if (item.kind === 'group' && item.target)
      throw invalid('分组不支持目标地址');
    if (
      item.kind === 'content' &&
      (publishing || item.target) &&
      !ID_PATTERN.test(item.target)
    )
      throw invalid('请选择本站页面');
  }
}

export function menuTargets(items: CmsMenuNode[]) {
  return [
    ...new Set(
      items
        .filter((i) => i.kind === 'content' && i.target)
        .map((i) => i.target),
    ),
  ];
}

export type Item = {
  id: string;
  label: string;
  kind: string;
  locale: string;
  target: string;
  targetLocale?: string;
  children: Item[];
};
export function renderMenu(
  items: CmsMenuNode[],
  locale: string,
  langs: string[],
  pages: Map<string, { slug: string; locale: string }>,
) {
  function children(parent: string): Item[] {
    const out: Item[] = [];
    for (const n of items) {
      if (n.parent !== parent || n.hidden.includes(locale)) continue;
      const lang = langs.find(
        (l) =>
          !n.hidden.includes(l) &&
          n.labels[l]?.trim() &&
          (n.kind !== 'external' || n.links[l]),
      );
      if (!lang) continue;
      const page = pages.get(n.target);
      if (n.kind === 'content' && !page) continue;
      const nested = children(n.id);
      if (n.kind === 'group' && !nested.length) continue;
      out.push({
        id: n.id,
        label: n.labels[lang],
        kind: n.kind,
        locale: lang,
        target:
          n.kind === 'external'
            ? n.links[lang]
            : n.kind === 'content'
              ? page!.slug
              : n.target,
        targetLocale: n.kind === 'content' ? page!.locale : undefined,
        children: nested,
      });
    }
    return out;
  }
  return children('');
}
