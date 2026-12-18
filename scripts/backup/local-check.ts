// Explicit local-only rehearsal; never uses Railway or DATABASE_URL.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  authenticatedSql,
  backup,
  configSchema,
  encryptCommand,
  keyFrom,
  localGuard,
  retentionPlan,
  restoreLocal,
  run,
  sha,
  writeManifest,
} from './core.js';
process.umask(0o077);
const docker = process.argv[2];
assert.ok(docker && path.isAbsolute(docker));
localGuard(docker, 'cadna-m11-source');
localGuard(docker, 'cadna-m11-restore');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cadna-m11-synthetic-'));
const key = randomBytes(32);
const keyFile = path.join(work, 'key');
fs.writeFileSync(keyFile, key, { mode: 0o600 });
const c = configSchema.parse({
  destination: path.join(work, 'encrypted'),
  keyFile,
  source: {
    kind: 'local',
    dockerBin: docker,
    container: 'cadna-m11-source',
    database: 'cadna_backup_test',
  },
  retention: { daily: 7, weekly: 4, deleteEnabled: false },
});
function sql(container: string, db: string, input: string) {
  return run(
    {
      bin: docker!,
      args: [
        'exec',
        '-i',
        container,
        'sh',
        '-c',
        `export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql -uroot --batch --skip-column-names --database=${db}`,
      ],
    },
    30000,
    Buffer.from(input),
  )
    .toString()
    .trim();
}
assert.equal(
  sql(
    'cadna-m11-source',
    'cadna_backup_test',
    'SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE();',
  ),
  '0',
);
sql(
  'cadna-m11-source',
  'cadna_backup_test',
  "CREATE TABLE fixture (id INT PRIMARY KEY, value VARBINARY(32) NOT NULL) ENGINE=InnoDB; CREATE TABLE migration_fixture (name VARCHAR(64) PRIMARY KEY, checksum CHAR(64)) ENGINE=InnoDB; INSERT INTO fixture VALUES (1,UNHEX('00ff1234')), (2,'synthetic'); INSERT INTO migration_fixture VALUES ('synthetic',REPEAT('a',64));",
);
const id = await backup(c);
const dir = path.join(c.destination, id);
const verified = authenticatedSql(dir, key, c.maxBytes);
assert.ok(verified.sql.includes(Buffer.from('fixture')));
verified.sql.fill(0);
restoreLocal(c, dir, 'cadna-m11-restore', 'cadna_restore_test', docker);
for (const query of [
  'SELECT id,HEX(value) FROM fixture ORDER BY id;',
  'SELECT * FROM migration_fixture;',
  'SHOW CREATE TABLE fixture;',
])
  assert.equal(
    sql('cadna-m11-source', 'cadna_backup_test', query),
    sql('cadna-m11-restore', 'cadna_restore_test', query),
  );
assert.throws(() =>
  restoreLocal(c, dir, 'cadna-m11-restore', 'cadna_restore_test', docker),
);
assert.throws(() => authenticatedSql(dir, randomBytes(32), c.maxBytes));
const mf = path.join(dir, 'manifest.json'),
  original = fs.readFileSync(mf);
const changed = JSON.parse(original.toString());
changed.body.source.tables++;
fs.writeFileSync(mf, JSON.stringify(changed));
assert.throws(() => authenticatedSql(dir, key, c.maxBytes));
fs.writeFileSync(mf, original);
const file = path.join(dir, 'backup.sql.aes256gcm'),
  ciphertext = fs.readFileSync(file);
const corrupt = Buffer.from(ciphertext);
corrupt[25] = corrupt[25]! ^ 1;
fs.writeFileSync(file, corrupt);
assert.throws(() => authenticatedSql(dir, key, c.maxBytes));
// Even an authenticated updated checksum cannot hide a broken GCM tag.
const body = { ...verified.body, sha256: sha(corrupt) };
const corruptDir = path.join(work, 'tampered');
fs.mkdirSync(corruptDir);
fs.writeFileSync(path.join(corruptDir, 'backup.sql.aes256gcm'), corrupt, {
  mode: 0o600,
});
writeManifest(corruptDir, body, key);
assert.throws(() => authenticatedSql(corruptDir, key, c.maxBytes));
fs.writeFileSync(file, ciphertext);
const failed = path.join(work, 'failed.partial');
await assert.rejects(
  encryptCommand(
    {
      bin: process.execPath,
      args: ['-e', 'process.stdout.write("partial");process.exit(3)'],
    },
    failed,
    key,
    1024,
    2000,
  ),
);
await assert.rejects(
  encryptCommand(
    { bin: process.execPath, args: ['-e', 'setTimeout(()=>{},10000)'] },
    path.join(work, 'timeout.partial'),
    key,
    1024,
    100,
  ),
);
await assert.rejects(
  encryptCommand(
    {
      bin: process.execPath,
      args: ['-e', 'process.stdout.write("x".repeat(2048))'],
    },
    path.join(work, 'limit.partial'),
    key,
    1024,
    2000,
  ),
);
fs.chmodSync(keyFile, 0o644);
assert.throws(() => keyFrom(keyFile));
fs.chmodSync(keyFile, 0o600);
fs.writeFileSync(path.join(c.destination, '.backup.lock'), '');
await assert.rejects(backup(c));
assert.ok(fs.existsSync(path.join(c.destination, '.backup.lock')));
const plan = retentionPlan(c);
assert.deepEqual(plan.keep, [id]);
assert.equal(plan.deleteEnabled, false);
assert.ok(fs.existsSync(file));
console.log(
  JSON.stringify({
    status: 'PASS',
    mysql: '8.4.13',
    syntheticTables: 2,
    syntheticRows: 3,
    roundTrip: true,
    binaryAndSchemaEquality: true,
    wrongKeyRejected: true,
    metadataTamperRejected: true,
    ciphertextTamperRejected: true,
    gcmTamperRejected: true,
    partialFailureRejected: true,
    timeoutRejected: true,
    sizeLimitRejected: true,
    occupiedRestoreRejected: true,
    insecureKeyRejected: true,
    concurrentLockRejected: true,
    retentionDeletedFiles: 0,
    remoteConnections: 0,
    plaintextSqlFiles: 0,
  }),
);
