// Invoke every five minutes; actual backup is gated to 02:00–02:59 Africa/Lagos.
// Never installed/enabled by this repository. Owner must approve unattended access.
import fs from 'node:fs';
import path from 'node:path';
import { backup, configFrom, guard, outsideRepository } from './core.js';
process.umask(0o077);
try {
  guard(process.argv.length === 3, 'CONFIG_REQUIRED');
  const c = configFrom(process.argv[2]!);
  guard(
    process.env.CADNA_BACKUP_AUTHORIZED === 'yes',
    'SCHEDULE_NOT_AUTHORIZED',
  );
  // A timer cannot attest that DDL/deployments are excluded during a dump.
  // Fail before any Railway call until an approved coordination mechanism exists.
  guard(
    c.source.kind !== 'railway-staging',
    'UNATTENDED_QUIET_WINDOW_UNVERIFIED',
  );
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
  if (parts.hour === '02') {
    // Never retries an uncertain daily attempt automatically. This marker is not a backup.
    const day = [parts.year, parts.month, parts.day].join('-');
    outsideRepository(c.destination);
    const st = fs.lstatSync(c.destination);
    guard(
      st.isDirectory() && !st.isSymbolicLink() && (st.mode & 0o077) === 0,
      'PRIVATE_DESTINATION_REQUIRED',
    );
    const marker = path.join(c.destination, `.scheduled-attempt-${day}`);
    guard(fs.existsSync(c.destination), 'DESTINATION_NOT_PREPARED');
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(
        marker,
        JSON.stringify({ startedAt: new Date().toISOString() }),
        { flag: 'wx', mode: 0o600 },
      );
      const id = await backup(c);
      fs.writeFileSync(
        marker,
        JSON.stringify({
          status: 'PASS',
          backupId: id,
          completedAt: new Date().toISOString(),
        }),
        { mode: 0o600 },
      );
      console.log(JSON.stringify({ status: 'PASS', backupId: id }));
    }
  }
} catch {
  console.error(
    JSON.stringify({
      status: 'FAIL',
      code: 'SCHEDULED_BACKUP_STOPPED_REVIEW_REQUIRED',
    }),
  );
  process.exitCode = 1;
}
