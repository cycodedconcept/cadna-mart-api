import path from 'node:path';
import { z } from 'zod';
import {
  authenticatedSql,
  backup,
  configFrom,
  guard,
  keyFrom,
  restoreLocal,
  retentionPlan,
} from './core.js';
process.umask(0o077);
try {
  const args = z.array(z.string()).parse(process.argv.slice(2));
  const [mode, file, ...rest] = args;
  guard(file, 'CONFIG_REQUIRED');
  const c = configFrom(file);
  if (mode === 'create') {
    guard(
      rest.length === 1 && rest[0] === '--quiet-window-confirmed',
      'QUIET_WINDOW_REQUIRED',
    );
    if (c.source.kind === 'railway-staging')
      guard(
        process.env.CADNA_BACKUP_AUTHORIZED === 'yes',
        'REMOTE_BACKUP_NOT_AUTHORIZED',
      );
    const id = await backup(c);
    console.log(
      JSON.stringify({
        status: 'PASS',
        backupId: id,
        encrypted: true,
        verified: true,
      }),
    );
  } else if (mode === 'verify') {
    guard(
      rest.length === 1 && path.isAbsolute(rest[0]!),
      'ABSOLUTE_BACKUP_DIRECTORY_REQUIRED',
    );
    const { sql, body } = authenticatedSql(
      rest[0]!,
      keyFrom(c.keyFile),
      c.maxBytes,
    );
    sql.fill(0);
    console.log(
      JSON.stringify({
        status: 'PASS',
        backupId: body.id,
        checksumVerified: true,
        authenticationVerified: true,
      }),
    );
  } else if (mode === 'retention-plan') {
    guard(rest.length === 0, 'UNEXPECTED_ARGUMENTS');
    console.log(JSON.stringify(retentionPlan(c), null, 2));
  } else if (mode === 'restore-local') {
    guard(
      rest.length === 4 &&
        path.isAbsolute(rest[0]!) &&
        path.isAbsolute(rest[3]!),
      'RESTORE_ARGUMENTS_INVALID',
    );
    restoreLocal(c, rest[0]!, rest[1]!, rest[2]!, rest[3]!);
    console.log(
      JSON.stringify({ status: 'PASS', restored: true, remoteRestore: false }),
    );
  } else throw Error('MODE_INVALID');
} catch {
  console.error(
    JSON.stringify({
      status: 'FAIL',
      code: 'BACKUP_OPERATION_FAILED',
      detail:
        'Check private configuration, authorization, custody, transport and target guards. Raw errors are intentionally suppressed.',
    }),
  );
  process.exitCode = 1;
}
