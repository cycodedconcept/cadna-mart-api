// Reuses M10B's STGBKP01 envelope: magic(8), nonce(12), ciphertext, GCM tag(16).
import fs from 'node:fs';
import path from 'node:path';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { z } from 'zod';

export function guard(ok: unknown, code: string): asserts ok {
  if (!ok) throw new Error(code);
}
const absolute = z.string().refine(path.isAbsolute);
const uuid = z.string().uuid();
const database = z
  .string()
  .regex(/^[a-zA-Z0-9_]+$/)
  .max(64);
export const configSchema = z
  .object({
    destination: absolute,
    keyFile: absolute,
    maxBytes: z
      .number()
      .int()
      .min(1024)
      .max(512 * 1024 * 1024)
      .default(256 * 1024 * 1024),
    timeoutMs: z.number().int().min(1000).max(3600000).default(600000),
    source: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('railway-staging'),
          railwayBin: absolute,
          identityFile: absolute,
          expectedServerUuid: uuid,
          database,
          project: z.literal('ab66d155-fe5d-4ef3-811d-06fd423504d0'),
          environment: z.literal('88abb218-3093-43c6-8ee4-87210febdbef'),
          service: z.literal('468f950e-7736-470b-b88d-cababb911fe5'),
        })
        .strict(),
      z
        .object({
          kind: z.literal('local'),
          dockerBin: absolute,
          container: z.string().regex(/^cadna-m11-[a-z0-9-]+$/),
          database: database.refine((s) => s.endsWith('_test')),
        })
        .strict(),
    ]),
    retention: z
      .object({
        daily: z.literal(7),
        weekly: z.literal(4),
        deleteEnabled: z.literal(false),
      })
      .strict(),
  })
  .strict();
export type Config = z.infer<typeof configSchema>;
export type Command = { bin: string; args: string[]; input?: string };
const magic = Buffer.from('STGBKP01');
export const sha = (b: Buffer | string) =>
  createHash('sha256').update(b).digest('hex');
export function privateFile(file: string): Buffer {
  const st = fs.lstatSync(file);
  guard(
    st.isFile() &&
      !st.isSymbolicLink() &&
      (st.mode & 0o077) === 0 &&
      st.uid === process.getuid?.(),
    'PRIVATE_FILE_REQUIRED',
  );
  return fs.readFileSync(file);
}
export function outsideRepository(file: string) {
  let parent = path.resolve(file);
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    guard(next !== parent, 'PATH_INVALID');
    parent = next;
  }
  parent = fs.realpathSync(parent);
  while (true) {
    guard(
      !fs.existsSync(path.join(parent, '.git')),
      'BACKUP_PATH_INSIDE_REPOSITORY',
    );
    const next = path.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
}
export function configFrom(file: string): Config {
  outsideRepository(file);
  return configSchema.parse(JSON.parse(privateFile(file).toString()));
}
export function keyFrom(file: string): Buffer {
  outsideRepository(file);
  const key = privateFile(file);
  guard(key.length === 32, 'KEY_MUST_BE_32_BYTES');
  return key;
}
export function run(command: Command, timeout = 30000, input?: Buffer): Buffer {
  const r = spawnSync(command.bin, command.args, {
    input: input ?? command.input,
    timeout,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  guard(!r.error && r.status === 0, 'COMMAND_FAILED');
  return r.stdout;
}
const identitySchema = z
  .object({
    database,
    serverUuid: uuid,
    version: z.string().regex(/^8\.4\./),
    tables: z.number().int().nonnegative(),
    nonInnoDB: z.number().int().nonnegative(),
  })
  .strict();
export type Identity = z.infer<typeof identitySchema>;
const identitySql =
  "SELECT JSON_OBJECT('database',DATABASE(),'serverUuid',@@server_uuid,'version',VERSION(),'tables',(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()),'nonInnoDB',(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND (TABLE_TYPE <> 'BASE TABLE' OR ENGINE <> 'InnoDB')));";
// No passwords in argv or printed output. MYSQL_PWD exists only in this short-lived remote process.
const shellPrefix =
  'set -eu\nset +x\n: "${MYSQL_ROOT_PASSWORD:?}"\nexport MYSQL_PWD="$MYSQL_ROOT_PASSWORD"\n';
const dumpFlags =
  '--single-transaction --quick --hex-blob --no-tablespaces --set-gtid-purged=OFF --routines --events --triggers --skip-comments --skip-add-locks';
export function remoteScript(db: string, mode: 'identity' | 'dump'): string {
  database.parse(db);
  return (
    shellPrefix +
    (mode === 'identity'
      ? `exec mysql --connect-timeout=10 -uroot --batch --skip-column-names --database=${db} -e "${identitySql}"\n`
      : `exec mysqldump -uroot ${dumpFlags} ${db}\n`)
  );
}
export function localGuard(bin: string, container: string) {
  guard(
    run({
      bin,
      args: ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'],
    })
      .toString()
      .trim()
      .startsWith('unix://'),
    'LOCAL_DOCKER_REQUIRED',
  );
  const rows = JSON.parse(
    run({ bin, args: ['inspect', container] }).toString(),
  );
  const c = rows[0];
  guard(
    c?.Config?.Image === 'mysql:8.4.13' &&
      c?.Config?.Labels?.['cadna.backup.disposable'] === 'true' &&
      c?.State?.Running === true,
    'DISPOSABLE_CONTAINER_REQUIRED',
  );
  guard(c?.HostConfig?.NetworkMode === 'none', 'NETWORK_ISOLATION_REQUIRED');
}
export function sourceCommands(c: Config): {
  identity: Command;
  dump: Command;
  gate: string;
} {
  const s = c.source;
  if (s.kind === 'local') {
    localGuard(s.dockerBin, s.container);
    const command = (mode: 'identity' | 'dump'): Command => ({
      bin: s.dockerBin,
      args: ['exec', '-i', s.container, 'sh', '-s'],
      input: remoteScript(s.database, mode),
    });
    return {
      identity: command('identity'),
      dump: command('dump'),
      gate: s.container,
    };
  }
  privateFile(s.identityFile); // Only checks custody; no key value leaves the process.
  const status = JSON.parse(
    run({
      bin: s.railwayBin,
      args: [
        'status',
        '--project',
        s.project,
        '--environment',
        s.environment,
        '--json',
      ],
    }).toString(),
  );
  guard(
    status.id === s.project && status.name === 'cadna-mart-staging',
    'PROJECT_MISMATCH',
  );
  const env = status.environments?.edges
    ?.map((e: { node: unknown }) => e.node)
    .find((e: { id: string }) => e.id === s.environment);
  guard(env?.name === 'production', 'ENVIRONMENT_MISMATCH');
  const service = env.serviceInstances?.edges
    ?.map((e: { node: unknown }) => e.node)
    .find((i: { serviceId: string }) => i.serviceId === s.service);
  guard(
    service?.serviceName === 'MySQL' && service.activeDeployments?.length === 1,
    'DATABASE_SERVICE_MISMATCH',
  );
  const d = service.activeDeployments[0];
  const instances = d.instances?.filter(
    (i: { status: string }) => i.status === 'RUNNING',
  );
  guard(
    d.status === 'SUCCESS' &&
      d.id === service.latestDeployment?.id &&
      instances?.length === 1,
    'DEPLOYMENT_NOT_STABLE',
  );
  uuid.parse(instances[0].id);
  const command = (mode: 'identity' | 'dump'): Command => ({
    bin: s.railwayBin,
    args: [
      'ssh',
      '--project',
      s.project,
      '--environment',
      s.environment,
      '--service',
      s.service,
      '--deployment-instance',
      instances[0].id,
      '--identity-file',
      s.identityFile,
      'sh -s',
    ],
    input: remoteScript(s.database, mode),
  });
  return {
    identity: command('identity'),
    dump: command('dump'),
    gate: d.id + ':' + instances[0].id,
  };
}
export function identity(command: Command, c: Config): Identity {
  const i = identitySchema.parse(JSON.parse(run(command).toString()));
  guard(
    i.database === c.source.database && i.nonInnoDB === 0,
    'DATABASE_IDENTITY_OR_ENGINE_MISMATCH',
  );
  if (c.source.kind === 'railway-staging')
    guard(i.serverUuid === c.source.expectedServerUuid, 'SERVER_UUID_MISMATCH');
  return i;
}
const bodySchema = z
  .object({
    format: z.literal('STGBKP01'),
    manifestVersion: z.literal(2),
    createdAt: z.string().datetime(),
    id: z.string().regex(/^[a-zA-Z0-9-]+$/),
    ciphertextFile: z.literal('backup.sql.aes256gcm'),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    encryptedBytes: z.number().int().positive(),
    sqlBytes: z.number().int().positive(),
    source: identitySchema,
    sourceKind: z.enum(['local', 'railway-staging']),
    deploymentGate: z.string(),
    keyId: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type ManifestBody = z.infer<typeof bodySchema>;
const manifestSchema = z
  .object({ body: bodySchema, hmacSha256: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
const mac = (key: Buffer, body: ManifestBody) =>
  createHmac(
    'sha256',
    Buffer.from(
      hkdfSync('sha256', key, Buffer.alloc(0), 'CADNA-M11-manifest-v2', 32),
    ),
  )
    .update(JSON.stringify(body))
    .digest('hex');
export function writeManifest(dir: string, body: ManifestBody, key: Buffer) {
  bodySchema.parse(body);
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({ body, hmacSha256: mac(key, body) }, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
}
export function authenticatedSql(
  dir: string,
  key: Buffer,
  maxBytes: number,
): { sql: Buffer; body: ManifestBody } {
  const manifest = manifestSchema.parse(
    JSON.parse(privateFile(path.join(dir, 'manifest.json')).toString()),
  );
  const { body } = manifest;
  guard(
    timingSafeEqual(
      Buffer.from(mac(key, body), 'hex'),
      Buffer.from(manifest.hmacSha256, 'hex'),
    ),
    'MANIFEST_AUTHENTICATION_FAILED',
  );
  const file = path.join(dir, body.ciphertextFile);
  const st = fs.lstatSync(file);
  guard(
    st.size <= maxBytes + 36 && st.size === body.encryptedBytes,
    'BACKUP_SIZE_INVALID',
  );
  const bytes = privateFile(file);
  guard(
    sha(bytes) === body.sha256 &&
      bytes.subarray(0, 8).equals(magic) &&
      bytes.length > 36,
    'BACKUP_INTEGRITY_FAILED',
  );
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(8, 20));
  decipher.setAAD(magic);
  decipher.setAuthTag(bytes.subarray(-16));
  const sql = Buffer.concat([
    decipher.update(bytes.subarray(20, -16)),
    decipher.final(),
  ]);
  guard(sql.length === body.sqlBytes, 'SQL_SIZE_MISMATCH');
  return { sql, body };
}
export async function encryptCommand(
  command: Command,
  file: string,
  key: Buffer,
  maxBytes: number,
  timeoutMs: number,
): Promise<number> {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(magic);
  const output = fs.createWriteStream(file, { flags: 'wx', mode: 0o600 });
  output.write(Buffer.concat([magic, nonce]));
  const child = spawn(command.bin, command.args, {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let size = 0;
  let failed = false;
  child.stderr.on('data', () => {}); // Never surface remote output, which may contain credentials or SQL.
  const closed = new Promise<boolean>((resolve) => {
    child.on('error', () => {
      failed = true;
      resolve(false);
    });
    child.on('close', (code) => resolve(code === 0 && !failed));
  });
  child.stdin.on('error', () => {});
  child.stdin.end(command.input);
  const timer = setTimeout(() => {
    failed = true;
    child.kill('SIGKILL');
  }, timeoutMs);
  const limit = new Transform({
    transform(chunk, encoding, cb) {
      size += chunk.length;
      if (size > maxBytes) cb(new Error('BACKUP_SIZE_LIMIT'));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(child.stdout, limit, cipher, output);
    guard(await closed, 'DUMP_FAILED');
    guard(size > 0, 'EMPTY_DUMP');
    fs.appendFileSync(file, cipher.getAuthTag());
    return size;
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
    await closed;
  }
}
export async function backup(c: Config): Promise<string> {
  outsideRepository(c.destination);
  outsideRepository(c.keyFile);
  guard(
    !path.resolve(c.keyFile).startsWith(path.resolve(c.destination) + path.sep),
    'KEY_MUST_BE_SEPARATE',
  );
  fs.mkdirSync(c.destination, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(c.destination);
  guard(
    st.isDirectory() && !st.isSymbolicLink() && (st.mode & 0o077) === 0,
    'PRIVATE_DESTINATION_REQUIRED',
  );
  const lock = path.join(c.destination, '.backup.lock');
  const fd = fs.openSync(lock, 'wx', 0o600);
  fs.closeSync(fd);
  try {
    const key = keyFrom(c.keyFile);
    const commands = sourceCommands(c);
    const before = identity(commands.identity, c);
    guard(before.tables > 0, 'EMPTY_SOURCE');
    const createdAt = new Date().toISOString();
    const id =
      createdAt.replace(/[^0-9]/g, '') + '-' + randomBytes(6).toString('hex');
    const dir = path.join(c.destination, id);
    fs.mkdirSync(dir, { mode: 0o700 });
    const partial = path.join(dir, 'backup.partial');
    const sqlBytes = await encryptCommand(
      commands.dump,
      partial,
      key,
      c.maxBytes,
      c.timeoutMs,
    );
    const afterCommands = sourceCommands(c);
    guard(afterCommands.gate === commands.gate, 'DEPLOYMENT_CHANGED');
    const after = identity(afterCommands.identity, c);
    guard(
      JSON.stringify(before) === JSON.stringify(after),
      'SOURCE_IDENTITY_CHANGED',
    );
    const body: ManifestBody = {
      format: 'STGBKP01',
      manifestVersion: 2,
      createdAt,
      id,
      ciphertextFile: 'backup.sql.aes256gcm',
      sha256: sha(fs.readFileSync(partial)),
      encryptedBytes: fs.statSync(partial).size,
      sqlBytes,
      source: before,
      sourceKind: c.source.kind,
      deploymentGate: commands.gate,
      keyId: sha(key),
    };
    fs.renameSync(partial, path.join(dir, body.ciphertextFile));
    writeManifest(dir, body, key);
    const verified = authenticatedSql(dir, key, c.maxBytes);
    verified.sql.fill(0);
    return id;
  } finally {
    fs.unlinkSync(lock);
  } // Only our transient lock is removed; backups/partials are never deleted.
}
export function restoreLocal(
  c: Config,
  dir: string,
  container: string,
  db: string,
  dockerBin: string,
) {
  guard(
    /^cadna-m11-[a-z0-9-]+$/.test(container),
    'LOCAL_CONTAINER_NAME_REQUIRED',
  );
  database.parse(db);
  guard(db.endsWith('_test'), 'TEST_DATABASE_REQUIRED');
  const { sql, body } = authenticatedSql(dir, keyFrom(c.keyFile), c.maxBytes);
  try {
    guard(
      !/^\s*(?:CREATE\s+DATABASE|USE\s)/im.test(sql.toString()),
      'DATABASE_SELECTION_IN_DUMP',
    );
    localGuard(dockerBin, container);
    const cmd: Command = {
      bin: dockerBin,
      args: ['exec', '-i', container, 'sh', '-s'],
      input: remoteScript(db, 'identity'),
    };
    const target = identitySchema.parse(JSON.parse(run(cmd).toString()));
    guard(
      target.database === db &&
        target.tables === 0 &&
        target.version === '8.4.13' &&
        target.serverUuid !== body.source.serverUuid,
      'RESTORE_REQUIRES_EMPTY_ISOLATED_DATABASE',
    );
    // mysql receives authenticated SQL on stdin only after every guard has passed.
    const command = {
      bin: dockerBin,
      args: [
        'exec',
        '-i',
        container,
        'sh',
        '-c',
        `export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"; exec mysql --connect-timeout=10 --binary-mode -uroot --database=${db}`,
      ],
    };
    run(command, c.timeoutMs, sql);
    const after = identitySchema.parse(JSON.parse(run(cmd).toString()));
    guard(after.tables === body.source.tables, 'RESTORED_TABLE_COUNT_MISMATCH');
  } finally {
    sql.fill(0);
  }
}
export function retentionPlan(c: Config) {
  const key = keyFrom(c.keyFile);
  const good: ManifestBody[] = [];
  const preserveUnknown: string[] = [];
  for (const name of fs
    .readdirSync(c.destination)
    .filter((n) => !n.startsWith('.'))) {
    try {
      const { sql, body } = authenticatedSql(
        path.join(c.destination, name),
        key,
        c.maxBytes,
      );
      sql.fill(0);
      guard(body.id === name, 'ID_MISMATCH');
      good.push(body);
    } catch {
      preserveUnknown.push(name);
    }
  }
  good.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const daily = new Set<string>(),
    weekly = new Set<string>(),
    keep = new Set<string>();
  for (const b of good) {
    const dt = new Date(b.createdAt);
    const day = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
    const lagos = new Date(dt.getTime() + 3600000);
    const monday = new Date(
      Date.UTC(
        lagos.getUTCFullYear(),
        lagos.getUTCMonth(),
        lagos.getUTCDate() - ((lagos.getUTCDay() + 6) % 7),
      ),
    )
      .toISOString()
      .slice(0, 10);
    if (daily.size < c.retention.daily && !daily.has(day)) {
      daily.add(day);
      keep.add(b.id);
    }
    if (weekly.size < c.retention.weekly && !weekly.has(monday)) {
      weekly.add(monday);
      keep.add(b.id);
    }
  }
  return {
    deleteEnabled: false,
    keep: [...keep],
    candidatesForOwnerReview: good
      .filter((b) => !keep.has(b.id))
      .map((b) => b.id),
    preserveUnknown,
  };
}
