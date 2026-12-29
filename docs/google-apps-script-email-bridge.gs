const WEBHOOK_SECRET = 'PASTE_A_LONG_RANDOM_SECRET_HERE';
const SENDER_NAME = 'CampusOS';

function authorizeEmailSending() {
  MailApp.getRemainingDailyQuota();
}

function doPost(event) {
  try {
    const payload = JSON.parse(event?.postData?.contents || '{}');
    if (!WEBHOOK_SECRET || WEBHOOK_SECRET === 'PASTE_A_LONG_RANDOM_SECRET_HERE') {
      return jsonResponse({ ok: false });
    }
    if (payload.secret !== WEBHOOK_SECRET) return jsonResponse({ ok: false });
    if (typeof payload.to !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.to)) {
      return jsonResponse({ ok: false });
    }
    if (typeof payload.code !== 'string' || !/^\d{6}$/.test(payload.code)) {
      return jsonResponse({ ok: false });
    }

    const isPasswordReset = payload.purpose === 'password-reset';
    const subject = isPasswordReset ? 'Reset your CampusOS password' : 'Your CampusOS verification code';
    const heading = isPasswordReset ? 'Reset your password' : 'Verify your email';
    const action = isPasswordReset
      ? 'Enter this code in CampusOS to choose a new password:'
      : 'Enter this code in CampusOS to finish creating your account:';
    const plainText = `${heading}. ${action} ${payload.code}. The code expires in 15 minutes. If you did not request this, you can ignore this message.`;
    const htmlBody = `<div style="font-family:Arial,sans-serif;color:#182033;max-width:520px;margin:auto"><h2>${heading}</h2><p>${action}</p><p style="font-size:30px;font-weight:700;letter-spacing:5px">${payload.code}</p><p>This code expires in 15 minutes. If you did not request it, you can ignore this message.</p></div>`;
    MailApp.sendEmail(payload.to, subject, plainText, {
      name: SENDER_NAME,
      htmlBody,
    });
    return jsonResponse({ ok: true });
  } catch {
    return jsonResponse({ ok: false });
  }
}

function jsonResponse(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
