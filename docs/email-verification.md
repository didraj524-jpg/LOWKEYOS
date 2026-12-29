# Email verification

New sign-ups remain pending until the student enters a six-digit code sent to their email. Codes expire after 15 minutes, allow up to five incorrect attempts, and can be resent after one minute. Existing accounts are not changed.

## Why the app uses an HTTPS mail bridge

Render Free blocks outbound SMTP ports, so Gmail SMTP/App Password settings cannot send from the service. CampusOS instead POSTs a verification code over HTTPS to a Google Apps Script web app. The script sends through the authorized Gmail account. This needs no paid Render plan and no Gmail App Password. Gmail sending quotas still apply.

## Configure the bridge

1. Sign in to [Google Apps Script](https://script.google.com/) as `campusos560@gmail.com` and create a project.
2. Paste the contents of [`google-apps-script-email-bridge.gs`](google-apps-script-email-bridge.gs) into the editor.
3. Make a long random secret locally, for example with `openssl rand -hex 32`. Do not put it in this repository or send it in chat. Replace `PASTE_A_LONG_RANDOM_SECRET_HERE` in the script with that value.
4. Run `authorizeEmailSending` once in Apps Script and approve Gmail sending for the sender account.
5. Choose **Deploy → New deployment → Web app**. Set **Execute as** to yourself and **Who has access** to **Anyone**, then deploy and copy the `/exec` URL. The endpoint is public, so the random secret is required to reject unauthorized requests.
6. In the Render service environment, set:

| Key | Value |
| --- | --- |
| `EMAIL_WEBHOOK_URL` | The Apps Script `/exec` URL |
| `EMAIL_WEBHOOK_SECRET` | The same random secret entered in the script |

7. Save the Render environment changes and redeploy the service. Then try a new sign-up with an email address you can access.

The previous `EMAIL_SMTP_*` settings are no longer read by the app. They can be removed from Render after the HTTPS bridge is working. Never paste the random secret into chat or commit it.
