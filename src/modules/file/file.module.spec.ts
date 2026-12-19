import { FileModule } from './file.module.js';
import { FileService } from './service/file.service.js';
import { FileAssetService } from './service/file-asset.service.js';
import { LocalBlobStore } from './storage/local.store.js';
import { tmpdir } from 'node:os';

it('关闭文件中心时移除全部入口，保留内部附件服务，重新启用后入口恢复', () => {
  const build = (endpoints: boolean) =>
    FileModule.register({
      endpoints,
      store: new LocalBlobStore(tmpdir()),
      catalog: 'database',
      configurableStorage: true,
      access: 'session',
      policy: { maxBytes: 1024, mimeTypes: ['image/jpeg'] },
    });
  const before = build(true);
  const disabled = build(false);
  expect(before.controllers).toHaveLength(3);
  expect(disabled.controllers).toEqual([]);
  expect(disabled.exports).toEqual(
    expect.arrayContaining([FileService, FileAssetService]),
  );
  expect(build(true).controllers).toEqual(before.controllers);
});
