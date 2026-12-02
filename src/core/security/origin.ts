/** 统一去掉源站末尾的斜杠，最多扫描一遍字符串。 */
export function trimOriginTrailingSlashes(origin: string): string {
  let end = origin.length;
  while (end > 0 && origin[end - 1] === '/') end--;
  return origin.slice(0, end);
}
