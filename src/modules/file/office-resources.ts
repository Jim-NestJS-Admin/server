import { SaxesParser } from 'saxes';

const relBase =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const svgNamespace = 'http://www.w3.org/2000/svg';
const shapes = new Set(
  'svg g defs rect path circle ellipse polygon polyline line title desc'.split(
    ' ',
  ),
);
const attributes = new Set(
  'id viewBox width height version baseProfile x y rx ry cx cy r x1 x2 y1 y2 d points transform fill stroke opacity fill-opacity stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-dasharray fill-rule preserveAspectRatio'.split(
    ' ',
  ),
);

// 不加载外部实体、样式或资源。只识别静态图形和明确的网页超链接。
export function inspectResources(
  name: string,
  text: string,
  charts: Set<string>,
) {
  const svg = name.endsWith('.svg');
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on('doctype', () => {
    throw Error();
  });
  parser.on('processinginstruction', () => {
    throw Error();
  });
  parser.on('closetag', () => {
    depth--;
  });
  parser.on('opentag', (node) => {
    if (++depth > 128) throw Error();
    if (svg) {
      if (
        node.uri !== svgNamespace ||
        !shapes.has(node.local) ||
        (depth === 1 && node.local !== 'svg')
      )
        throw Error();
      for (const attr of Object.values(node.attributes)) {
        if (attr.uri === 'http://www.w3.org/2000/xmlns/') continue;
        if (attr.name === 'id' && /^[\p{L}\p{N}_. -]+$/u.test(attr.value))
          continue;
        if (
          !attributes.has(attr.name) ||
          !/^[a-zA-Z0-9#.,%()+ _\s-]*$/.test(attr.value) ||
          /url\s*\(/i.test(attr.value)
        )
          throw Error();
      }
      return;
    }
    if (depth === 1 && node.name === 'Relationships') return;
    if (depth !== 2 || node.name !== 'Relationship') throw Error();
    const type = node.attributes.Type?.value;
    const target = node.attributes.Target?.value;
    const mode = node.attributes.TargetMode?.value;
    if (!target || /[\\\p{Cc}]/u.test(target) || target.trim() !== target)
      throw Error();
    if (mode === 'External') {
      if (type !== relBase + 'hyperlink' || !/^https?:\/\/[^/]/i.test(target))
        throw Error();
      const url = new URL(target);
      if (!url.hostname || url.username || url.password) throw Error();
      return;
    }
    if (
      (mode && mode !== 'Internal') ||
      /^(?:\s*[a-z][\w+.-]*:|\/\/)/i.test(target)
    )
      throw Error();
    if (type === relBase + 'package' || /embeddings\//i.test(target)) {
      const match =
        /^(?:\.\.\/|\/(?:ppt|word)\/)embeddings\/([\w.-]+\.xlsx)$/.exec(target);
      const chart = /^(ppt|word)\/charts\/_rels\/chart\d+\.xml\.rels$/.exec(
        name,
      );
      if (
        !match ||
        !chart ||
        type !== relBase + 'package' ||
        (target.startsWith('/') && !target.startsWith('/' + chart[1] + '/'))
      )
        throw Error();
      charts.add(chart[1] + '/embeddings/' + match[1]);
    }
  });
  parser.write(text).close();
}
