import { mailBrand as b } from './mail.brand.js';
export const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

export function renderLayout(input: {
  subject: string;
  lines: string[];
  action: string;
  url: string;
  security: string;
  status: string;
  icon: string;
  customerOrigin: string;
}) {
  const { subject, lines, action, url, security, status, icon } = input;
  const logo = new URL(b.logoPath, input.customerOrigin);
  const logoHtml =
    logo.protocol === 'https:'
      ? `<img src="${escapeHtml(logo.toString())}" alt="${b.logoAlt}" width="200" style="display:block;border:0;max-width:100%;height:auto">`
      : '<strong>CADNA MART</strong>';
  const panel = lines
    .map(
      (line) =>
        `<p style="margin:0 0 12px;overflow-wrap:anywhere">${escapeHtml(line)}</p>`,
    )
    .join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head><body style="margin:0;background:${b.lavender};color:${b.ink};font-family:${b.font};font-size:16px;line-height:1.6"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 8px"><!--[if mso]><table role="presentation" width="600"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;table-layout:fixed;background:${b.white};border-radius:${b.radius}"><tr><td style="padding:24px;background:${b.white}">${logoHtml}<p style="margin:8px 0 0;color:${b.muted};font-size:12px">CADNA MART</p></td></tr><tr><td style="padding:28px 24px;background:${b.deep};color:${b.white}"><span aria-hidden="true" style="font-size:24px">${icon}</span><p style="margin:8px 0;font-size:13px">${status}</p><h1 style="margin:0;font-size:26px;line-height:1.3">${escapeHtml(subject)}</h1></td></tr><tr><td style="padding:24px"><table role="presentation" width="100%"><tr><td style="padding:20px;background:${b.lavender};border-radius:12px">${panel}</td></tr></table><table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td bgcolor="${b.primary}" style="border-radius:8px;padding:14px 22px"><a href="${escapeHtml(url)}" style="color:${b.white};text-decoration:none;font-weight:bold;display:inline-block">${action}</a></td></tr></table><p style="font-size:14px;color:${b.muted}">${security}</p><p style="font-size:14px">Need help? Open the official application and use its support options.</p></td></tr><tr><td style="padding:20px 24px;color:${b.muted};font-size:12px;background:${b.lavender}">CADNA MART · Transactional account notification<br>This message contains no promotions. Please do not send passwords or security codes by email.</td></tr><tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td width="75%" height="4" bgcolor="${b.violet}"></td><td width="25%" height="4" bgcolor="${b.pink}"></td></tr></table></td></tr></table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
  return html;
}
