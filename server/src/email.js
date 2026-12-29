import nodemailer from 'nodemailer';
import { config } from './config.js';
import { HttpError } from './utils.js';

export function emailVerificationConfigured() {
  return process.env.NODE_ENV === 'test' || Boolean(config.email.smtpUser && config.email.smtpPassword && config.email.from);
}

export async function sendEmailVerificationCode(email, code) {
  if (process.env.NODE_ENV === 'test') return;
  if (!emailVerificationConfigured()) {
    throw new HttpError(503, 'Email verification is temporarily unavailable. Please try again later.');
  }
  const transporter = nodemailer.createTransport({
    host: config.email.smtpHost,
    port: config.email.smtpPort,
    secure: config.email.smtpPort === 465,
    auth: { user: config.email.smtpUser, pass: config.email.smtpPassword },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  try {
    await transporter.sendMail({
      from: `CampusOS <${config.email.from}>`,
      to: email,
      subject: 'Your CampusOS verification code',
      text: `Your CampusOS verification code is ${code}. It expires in 15 minutes. If you did not request this, you can ignore this message.`,
      html: `<div style="font-family:Arial,sans-serif;color:#182033;max-width:520px;margin:auto"><h2>Verify your email</h2><p>Enter this code in CampusOS to finish creating your account:</p><p style="font-size:30px;font-weight:700;letter-spacing:5px">${code}</p><p>This code expires in 15 minutes. If you did not request it, you can ignore this message.</p></div>`,
    });
  } catch {
    throw new HttpError(503, 'CampusOS could not send the verification email. Please try again later.');
  } finally {
    transporter.close();
  }
}
