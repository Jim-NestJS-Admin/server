/** CLI 与开发 MCP 共同使用的完成条件。手改保护也需要人工复核。 */
export function incompleteResult(result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;
  return (
    ('valid' in result && !result.valid) ||
    ('failed' in result &&
      Array.isArray(result.failed) &&
      result.failed.length > 0) ||
    ('skipped' in result &&
      Array.isArray(result.skipped) &&
      result.skipped.length > 0)
  );
}
