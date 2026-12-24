import { it, expect } from 'vitest';
import { mkdtemp, writeFile, chmod, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseSelectedArguments,
  readSelectedApproval,
} from '@/modules/mail/mail.selected-policy.js';
const id = 'e494e9ad-8b75-48bd-bc55-008048e78e28';
it('requires explicit selected mode and valid exact ID', () => {
  expect(
    parseSelectedArguments([
      `--job-id=${id}`,
      '--single-attempt',
      '--approval-file=/private/approval.json',
    ]),
  ).toEqual({ jobId: id, path: '/private/approval.json' });
});
it.each(
  [
    [],
    ['--once'],
    ['--job-id=invalid', '--single-attempt', '--approval-file=/tmp/a'],
    [`--job-id=${id}`, '--single-attempt', '--approval-file=relative'],
    [`--job-id=${id}`, '--single-attempt', '--once'],
    [`--job-id=${id}`, '--single-attempt', '--single-attempt'],
    [`--job-id=${id}`, '--single-attempt', '--approval-file=/tmp/a', '--once'],
  ].map((args) => ({ args })),
)('rejects malformed/conflicting arguments %j', ({ args }) => {
  expect(() => parseSelectedArguments(args)).toThrow();
});
it('requires private regular operator-owned approval and rejects symlinks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cadna-selected-'));
  const file = join(dir, 'approval.json');
  const approval = {
    jobId: id,
    recipient: 'owner@example.test',
    category: 'welcome',
    payloadSha256: 'a'.repeat(64),
    databaseHost: '127.0.0.1',
    databasePort: '33317',
    databaseName: 'cadna_m12g7_test',
    releaseSha: 'b'.repeat(40),
    expiresAt: new Date().toISOString(),
    maximumAttempts: 1,
  };
  try {
    await writeFile(file, JSON.stringify(approval), { mode: 0o600 });
    expect(await readSelectedApproval(file)).toEqual(approval);
    await chmod(file, 0o644);
    await expect(readSelectedApproval(file)).rejects.toThrow();
    await chmod(file, 0o600);
    await symlink(file, join(dir, 'link'));
    await expect(readSelectedApproval(join(dir, 'link'))).rejects.toThrow();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
