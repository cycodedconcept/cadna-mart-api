import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { z } from 'zod';

export const selectedApproval = z.strictObject({
  jobId: z.string().uuid(),
  recipient: z.string().email(),
  category: z.literal('welcome'),
  payloadSha256: z.string().regex(/^[a-f0-9]{64}$/),
  databaseHost: z.string().min(1),
  databaseName: z.string().min(1),
  databasePort: z.string().regex(/^\d+$/),
  releaseSha: z.string().regex(/^[a-f0-9]{40}$/),
  expiresAt: z.string().datetime(),
  maximumAttempts: z.literal(1),
});
export type SelectedApproval = z.infer<typeof selectedApproval>;
export function parseSelectedArguments(args: string[]) {
  if (
    args.length !== 3 ||
    args.filter((v) => v === '--single-attempt').length !== 1
  )
    throw new Error('CONTROLLED_ARGUMENTS_INVALID');
  const id = args.filter((v) => v.startsWith('--job-id='));
  const approval = args.filter((v) => v.startsWith('--approval-file='));
  if (id.length !== 1 || approval.length !== 1)
    throw new Error('CONTROLLED_ARGUMENTS_INVALID');
  const jobId = z.string().uuid().parse(id[0]!.slice(9));
  const path = approval[0]!.slice(16);
  if (!path.startsWith('/')) throw new Error('CONTROLLED_ARGUMENTS_INVALID');
  return { jobId, path };
}
// Operator-owned 0600 file is the local administrative authorization boundary.
// Neither HTTP callers nor queue contents can create an approval.
export async function readSelectedApproval(path: string) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.size > 4096 ||
      (info.mode & 0o777) !== 0o600 ||
      info.uid !== process.getuid?.()
    )
      throw new Error('CONTROLLED_APPROVAL_INVALID');
    return selectedApproval.parse(JSON.parse(await file.readFile('utf8')));
  } finally {
    await file.close();
  }
}
