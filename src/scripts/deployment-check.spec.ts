import { inspectDeployment } from './deployment-check.js';
import { runJim } from './jim.js';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('部署诊断只读，缺失配置、过期的初始化信息与敏感值不冒充运行验收', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-deploy-'));
  try {
    expect(inspectDeployment(root).issues).toContain('DEPLOY_ENV');
    mkdirSync(join(root, 'deploy', 'stack'), { recursive: true });
    writeFileSync(
      join(root, 'deploy', 'stack', '.env'),
      'JIM_VERSION=latest\nBOOTSTRAP_PASSWORD=hidden-marker\nPUBLIC_ORIGIN=http://test.invalid\n',
    );
    mkdirSync(join(root, 'deploy', 'stack', 'runtime-user.sh'));
    const result = inspectDeployment(root);
    expect(runJim(['deployment'], root)).toEqual(result);
    expect(result).toMatchObject({
      valid: false,
      rollbackVerified: false,
      runtimeVerified: false,
    });
    expect(result.issues).toEqual(
      expect.arrayContaining([
        'RUNTIME_ACCOUNT_PERMISSIONS',
        'CREDENTIALS',
        'RELEASE_TAG',
        'RETIRE_INITIAL_PASSWORDS',
        'HTTPS_OR_CERTIFICATE',
      ]),
    );
    expect(JSON.stringify(result)).not.toMatch(/hidden-marker|test.invalid/);
    expect(result.panel).toBeNull();
    const dir = join(root, 'deploy', 'stack');
    writeFileSync(join(dir, '.env'), 'JIM_PANEL_PROJECT=bad/project\n');
    expect(inspectDeployment(root).issues).toContain('PANEL_PROJECT');
    writeFileSync(join(dir, '.env'), 'JIM_PANEL_PROJECT=hidden-marker\n');
    expect(inspectDeployment(root).panel?.generated).toBe(false);
    writeFileSync(
      join(dir, 'docker-compose.panel.yml'),
      JSON.stringify({
        name: 'other',
        volumes: {},
        services: {
          web: { volumes: [{ type: 'bind', source: root, read_only: false }] },
        },
      }),
    );
    const conflict = inspectDeployment(root);
    expect(conflict.issues).toEqual(
      expect.arrayContaining(['PANEL_VOLUME_OWNER', 'PANEL_CONFIG']),
    );
    expect(JSON.stringify(conflict)).not.toContain(root);
    expect(JSON.stringify(conflict)).not.toContain('hidden-marker');
    expect(conflict.panel).toMatchObject({
      generated: true,
      migrationVerified: false,
      volumeOwnershipVerified: false,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
