# Email verification

New sign-ups remain pending until the student enters a six-digit code sent to their email. Codes expire after 15 minutes, allow up to five incorrect attempts, and can be resent after one minute. Existing accounts are not changed.

## Gmail sender setup

CampusOS is configured to send from `campusos560@gmail.com` using Gmail SMTP. Create a Gmail App Password for that account, then add it to the Render service as the secret `EMAIL_SMTP_PASSWORD`. Do not put the App Password in this repository or send it in chat.

The other Render settings are:

| Key | Value |
| --- | --- |
| `EMAIL_SMTP_HOST` | `smtp.gmail.com` |
| `EMAIL_SMTP_PORT` | `465` |
| `EMAIL_SMTP_USER` | `campusos560@gmail.com` |
| `EMAIL_SMTP_PASSWORD` | Gmail App Password, stored as a secret |
| `EMAIL_FROM` | `campusos560@gmail.com` |

Registration verification will return an unavailable message until the SMTP user and password are configured. The database migration for pending verification requests runs automatically when the Render service starts.
