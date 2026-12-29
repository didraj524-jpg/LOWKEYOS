import { config } from './config.js';
import { HttpError } from './utils.js';

export function emailVerificationConfigured() {
  return process.env.NODE_ENV === 'test' || Boolean(config.email.webhookUrl && config.email.webhookSecret);
}

export async function sendEmailCode(email, code, purpose = 'verification') {
  if (process.env.NODE_ENV === 'test') return;
  if (!emailVerificationConfigured()) {
    throw new HttpError(503, 'Email delivery is temporarily unavailable. Please try again later.');
  }

  try {
    const response = await fetch(config.email.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: config.email.webhookSecret,
        to: email,
        code,
        purpose,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Email bridge returned HTTP ${response.status}`);
    const result = await response.json();
    if (!result?.ok) throw new Error('Email bridge did not confirm delivery.');
  } catch {
    throw new HttpError(503, 'CampusOS could not send the email. Please try again later.');
  }
}

export const sendEmailVerificationCode = (email, code) => sendEmailCode(email, code, 'verification');
