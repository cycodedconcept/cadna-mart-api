import {
  parseSelectedArguments,
  readSelectedApproval,
} from './mail.selected-policy.js';

// Parse/authorize before importing the application (which creates a DB client).
try {
  const args = parseSelectedArguments(process.argv.slice(2));
  const approval = await readSelectedApproval(args.path);
  const { executeSelectedJob } = await import('./mail.selected.js');
  const { prisma } = await import('@/lib/prisma.js');
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  try {
    const summary = await executeSelectedJob(
      args.jobId,
      approval,
      process.env.RAILWAY_GIT_COMMIT_SHA,
      undefined,
      { shouldStop: () => stopping },
    );
    process.stdout.write(JSON.stringify(summary) + '\n');
    process.exitCode = summary.accepted
      ? 0
      : summary.reconciliationRequired
        ? 3
        : 2;
  } finally {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
    await prisma.$disconnect();
  }
} catch {
  // Never print a validation error, raw provider exception or approval contents.
  process.stderr.write(
    '{"status":"STOP","code":"CONTROLLED_EXECUTION_STOPPED","retry":false}\n',
  );
  process.exitCode = 3;
}
