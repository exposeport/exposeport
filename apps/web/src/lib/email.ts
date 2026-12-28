import { Resend } from 'resend';
import { env } from '@/env';

interface Mail {
  to: string;
  subject: string;
  /** One or two plain sentences. */
  intro: string;
  actionLabel: string;
  actionUrl: string;
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Sends a transactional email through Resend. Without RESEND_API_KEY the link is printed to the
 * server log in development, and sending throws in production: a sign-up must never look successful
 * when no email can go out.
 */
export async function sendMail(mail: Mail): Promise<void> {
  const apiKey = env.resendApiKey;
  if (!apiKey) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('RESEND_API_KEY is not set: cannot send email');
    }
    console.log(`[dev email] to=${mail.to} subject="${mail.subject}"\n  ${mail.actionUrl}`);
    return;
  }
  const { error } = await new Resend(apiKey).emails.send({
    from: env.emailFrom,
    to: mail.to,
    subject: mail.subject,
    text: `${mail.intro}\n\n${mail.actionLabel}: ${mail.actionUrl}\n\nIf you did not ask for this, you can ignore this email.\n\nExposePort - free developer tunnels by Fasthotspot`,
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:32rem;line-height:1.5">
<p><img src="${escapeHtml(env.appOrigin)}/logo.png" width="84" height="48" alt="ExposePort" style="display:block;border:0"></p>
<p>${escapeHtml(mail.intro)}</p>
<p><a href="${escapeHtml(mail.actionUrl)}" style="display:inline-block;padding:.6rem 1rem;border-radius:.4rem;background:#111;color:#fff;text-decoration:none">${escapeHtml(mail.actionLabel)}</a></p>
<p style="color:#666;font-size:.85rem">If you did not ask for this, you can ignore this email.</p>
<p style="color:#666;font-size:.85rem">ExposePort &middot; free developer tunnels by Fasthotspot</p></div>`,
  });
  if (error) throw new Error(`email send failed: ${error.message}`);
}
