import type { ProvisioningInput } from '../modules/seller/seller.provisioning.schema.js';
export class OperatorError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}
// Initial operational allowlist. Expanding this requires code review, not an input flag.
const staging = {
  RAILWAY_PROJECT_ID: 'ab66d155-fe5d-4ef3-811d-06fd423504d0',
  RAILWAY_ENVIRONMENT_ID: '88abb218-3093-43c6-8ee4-87210febdbef',
  RAILWAY_SERVICE_ID: 'c69b74cf-29e7-459f-a58f-896d384f5224',
};
export function verifyOperatorTarget(
  input: ProvisioningInput,
  runtime: NodeJS.ProcessEnv,
  databaseUrl: string,
) {
  const fail = () => {
    throw new OperatorError('TARGET_MISMATCH');
  };
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return fail();
  }
  const t = input.target;
  if (
    url.protocol !== 'mysql:' ||
    url.hostname !== t.databaseHost ||
    Number(url.port || 3306) !== t.databasePort ||
    [...url.searchParams.keys()].some(
      (key) =>
        !['connection_limit', 'pool_timeout', 'connect_timeout'].includes(key),
    ) ||
    decodeURIComponent(url.pathname.slice(1)) !== t.databaseName
  )
    fail();
  if (t.kind === 'local-test') {
    if (
      runtime.NODE_ENV !== 'test' ||
      databaseUrl !== runtime.DATABASE_URL_TEST ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !t.databaseName.endsWith('_test') ||
      Object.keys(staging).some((k) => runtime[k])
    )
      fail();
  } else {
    if (
      runtime.NODE_ENV !== 'production' ||
      !url.hostname.endsWith('.railway.internal')
    )
      fail();
    for (const [key, value] of Object.entries(staging))
      if (runtime[key] !== value) fail();
    if (
      t.projectId !== staging.RAILWAY_PROJECT_ID ||
      t.environmentId !== staging.RAILWAY_ENVIRONMENT_ID ||
      t.serviceId !== staging.RAILWAY_SERVICE_ID ||
      runtime.RAILWAY_GIT_COMMIT_SHA !== t.commitSha
    )
      fail();
  }
}
// Must run before importing config (which loads dotenv). Railway must supply these itself.
export function verifyInheritedConfiguration(
  input: ProvisioningInput,
  runtime: NodeJS.ProcessEnv,
) {
  if (
    input.target.kind === 'railway-staging' &&
    [
      'DATABASE_URL',
      'NODE_ENV',
      'AUTH_ENCRYPTION_KEY',
      ...Object.keys(staging),
      'RAILWAY_GIT_COMMIT_SHA',
    ].some((k) => !runtime[k])
  )
    throw new OperatorError('CONFIGURATION_INVALID');
}
