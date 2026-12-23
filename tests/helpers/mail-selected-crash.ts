// Local test child only. Never a production execution interface.
import { readFile } from 'node:fs/promises';
import { selectedApproval } from '../../src/modules/mail/mail.selected-policy.js';
import { executeSelectedJob } from '../../src/modules/mail/mail.selected.js';
import { databaseNow } from '../../src/modules/mail/mail.repository.js';
const url = new URL(process.env.DATABASE_URL_TEST!);
if (url.hostname !== '127.0.0.1' || !url.pathname.endsWith('_test'))
  throw new Error('LOCAL_TEST_ONLY');
const approval = selectedApproval.parse(
  JSON.parse(await readFile(process.argv[2]!, 'utf8')),
);
let clocks = 0;
await executeSelectedJob(
  approval.jobId,
  approval,
  approval.releaseSha,
  async () => {
    // A provider call may have left the process. No receipt is persisted.
    process.exit(91);
  },
  {
    clock: async () => {
      clocks++;
      if (process.argv[3] === 'before-dispatch' && clocks === 2)
        process.exit(90);
      return databaseNow();
    },
  },
);
