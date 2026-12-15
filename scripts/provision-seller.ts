// Explicit trusted-operator entry point. No server, seed or workers are imported.
import {
  provisioningInput,
  type ProvisioningMode,
} from '../src/modules/seller/seller.provisioning.schema.js';
import {
  OperatorError,
  verifyInheritedConfiguration,
} from '../src/lib/operator-target.js';
let disconnect: (() => Promise<void>) | undefined;
try {
  const args = process.argv.slice(2);
  if (
    args.length > 1 ||
    (args.length &&
      !['--dry-run', '--execute', '--reconcile'].includes(args[0]!))
  )
    throw new OperatorError('INPUT_INVALID');
  const mode = (args[0]?.slice(2) ?? 'dry-run') as ProvisioningMode;
  const chunks: Buffer[] = [];
  let bytes = 0;
  const timer = setTimeout(
    () => process.stdin.destroy(new OperatorError('INPUT_TIMEOUT')),
    30000,
  );
  try {
    for await (const chunk of process.stdin) {
      const buffer = Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > 32768) throw new OperatorError('INPUT_TOO_LARGE');
      chunks.push(buffer);
    }
  } finally {
    clearTimeout(timer);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new OperatorError('INPUT_INVALID');
  }
  const parsed = provisioningInput.safeParse(raw);
  if (!parsed.success) throw new OperatorError('INPUT_INVALID');
  const inherited = { ...process.env };
  verifyInheritedConfiguration(parsed.data, inherited);
  let config;
  try {
    config = await import('../src/config/env.js');
  } catch {
    throw new OperatorError('CONFIGURATION_INVALID');
  }
  const { prisma } = await import('../src/lib/prisma.js');
  disconnect = () => prisma.$disconnect();
  const { provisionSeller } =
    await import('../src/modules/seller/seller.provisioning.service.js');
  const databaseUrl =
    config.env.NODE_ENV === 'test'
      ? config.env.DATABASE_URL_TEST!
      : config.env.DATABASE_URL;
  const result = await provisionSeller(
    prisma,
    parsed.data,
    mode,
    inherited,
    databaseUrl,
  );
  process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
  process.stderr.write(
    JSON.stringify({
      error:
        error instanceof OperatorError ? error.code : 'PROVISIONING_FAILED',
    }) + '\n',
  );
  process.exitCode = 1;
} finally {
  try {
    await disconnect?.();
  } catch {
    process.stderr.write('{"error":"DISCONNECT_FAILED"}\n');
    process.exitCode = 1;
  }
}
