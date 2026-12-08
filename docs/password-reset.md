# Password reset

CampusOS adds a **Forgot password?** link to the sign-in screen. Reset links are single use, expire after 30 minutes, and are stored in Neon only as SHA-256 hashes. A successful reset invalidates the user's existing login sessions. Reset requests use the same response for registered and unregistered email addresses.

## Configure email delivery

The password reset UI is available, but sending is disabled until SMTP is configured in the Render service. Add these environment variables in Render:

| Variable | Value |
| --- | --- |
| `SMTP_HOST` | SMTP server hostname from your email provider |
| `SMTP_PORT` | Usually `465` for implicit TLS or `587` for STARTTLS |
| `SMTP_SECURE` | `true` for port 465; `false` for port 587 |
| `SMTP_USER` | SMTP username |
| `SMTP_PASSWORD` | SMTP password or provider app password/API credential |
| `EMAIL_FROM` | Sender address accepted by the provider; may default to `SMTP_USER` |
| `APP_BASE_URL` | `https://lowkeyos.onrender.com` (already set in `render.yaml`) |

Keep SMTP credentials in Render environment settings, not in this repository or in client-side code. If using Gmail, create an app password for an account you choose as CampusOS's sender; do not use the account's normal password. A provider may require sender verification or impose sending limits. The configured provider receives the recipient email address and the reset message.

After saving the environment variables, redeploy the Render service. The database schema migration runs at startup. Then use **Forgot password?** and check the inbox (and spam folder) for the email.
