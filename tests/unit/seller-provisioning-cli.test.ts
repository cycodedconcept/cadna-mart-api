import { spawnSync } from 'node:child_process';
import { it, expect } from 'vitest';
import { provisioningFixture } from '../seller-provisioning-fixture.js';
function cli(
  input: string,
  args: string[] = [],
  override: NodeJS.ProcessEnv = {},
) {
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/provision-seller.ts', ...args],
    {
      input,
      encoding: 'utf8',
      timeout: 15000,
      env: { ...process.env, ...override },
    },
  );
}
it.each(['not-json-secret', '{"password":"private-value"}', '"private-value"'])(
  'rejects malformed input without echoing it',
  (input) => {
    const result = cli(input);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('{"error":"INPUT_INVALID"}\n');
  },
);
it('bounds UTF-8 bytes and rejects unknown flags before configuration or database access', () => {
  const oversized = cli('😀'.repeat(9000));
  expect(oversized.status).toBe(1);
  expect(oversized.stderr).toBe('{"error":"INPUT_TOO_LARGE"}\n');
  const flag = cli('{}', ['--force']);
  expect(flag.status).toBe(1);
  expect(flag.stderr).toBe('{"error":"INPUT_INVALID"}\n');
});
it('fails closed on absent Railway runtime variables before dotenv loading', () => {
  const input = provisioningFixture();
  input.target.kind = 'railway-staging';
  const result = cli(JSON.stringify(input), [], {
    DATABASE_URL: '',
    AUTH_ENCRYPTION_KEY: '',
    RAILWAY_PROJECT_ID: '',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe('{"error":"CONFIGURATION_INVALID"}\n');
});
it('sanitizes application configuration validation errors', () => {
  const result = cli(JSON.stringify(provisioningFixture()), [], {
    AUTH_ENCRYPTION_KEY: 'private-invalid-secret',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe('{"error":"CONFIGURATION_INVALID"}\n');
});
