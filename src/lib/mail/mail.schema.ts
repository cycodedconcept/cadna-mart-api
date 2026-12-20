import { z } from 'zod';
// Text remains required for compatibility with existing encrypted reset jobs.
export const mailSchema = z.strictObject({
  to: z.string().email(),
  subject: z.string(),
  text: z.string(),
  html: z.string().optional(),
});
export type Mail = z.infer<typeof mailSchema>;
export type SubmissionReceipt = {
  provider: 'resend' | 'smtp' | 'file';
  messageId?: string;
};
// Void remains accepted for existing injected test transports; production adapters return receipts.
export type Deliver = (
  mail: Mail,
  id: string,
) => Promise<void | SubmissionReceipt>;
