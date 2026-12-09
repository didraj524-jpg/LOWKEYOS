# Google Drive backup setup

The scheduled GitHub Actions job backs up the Neon database and every uploaded B2 file version to a private `LOWKEYOS Backups` folder in Google Drive. Files are encrypted with AES-256-GCM before upload. Database snapshots are retained for 30 days; archived B2 versions are retained until manually removed. The workflow is separate from the live Render app.

## Required GitHub Actions secrets

Add these under **LOWKEYOS → Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `BACKUP_DATABASE_URL` | Neon connection string for a read-only backup role |
| `BACKUP_B2_KEY_ID` | Backblaze application key ID with `listFiles` and `readFiles` only, restricted to the LOWKEYOS bucket |
| `BACKUP_B2_APPLICATION_KEY` | The restricted Backblaze key value |
| `BACKUP_GOOGLE_CLIENT_ID` | OAuth client ID for the dedicated Google account |
| `BACKUP_GOOGLE_CLIENT_SECRET` | OAuth client secret |
| `BACKUP_GOOGLE_REFRESH_TOKEN` | Refresh token created by `server/scripts/authorize-google-drive.js` |
| `BACKUP_ENCRYPTION_KEY` | A private 64-character hexadecimal key (32 random bytes) |

Create the encryption key with `openssl rand -hex 32`, save a copy in a password manager or other secure offline location, and add the same value as the GitHub secret. If this key is lost, the encrypted backups cannot be restored. Do not put it in this repository or send it in chat.

To create a read-only Neon role, run SQL like this in the Neon SQL Editor, replacing the password locally with a long random value. Use this role's connection string for `BACKUP_DATABASE_URL`, not the app's owner connection string:

```sql
CREATE ROLE lowkeyos_backup LOGIN PASSWORD 'replace-with-a-long-random-password';
DO $$ BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO lowkeyos_backup', current_database());
END $$;
GRANT USAGE ON SCHEMA public TO lowkeyos_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO lowkeyos_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO lowkeyos_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO lowkeyos_backup;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO lowkeyos_backup;
```

For Google OAuth, enable the Google Drive API in a Cloud project and create a desktop OAuth client. Use a personal-use audience if Google offers that option. If the project is in external Testing mode, refresh tokens expire after seven days; switch to a suitable long-lived publishing mode before relying on scheduled backups.

For the OAuth step, create a Desktop OAuth client and download its JSON file. Keep that file outside the repository. Update the `BACKUP_GOOGLE_CLIENT_ID` and `BACKUP_GOOGLE_CLIENT_SECRET` GitHub secrets with the matching values from this client JSON. Then run the authorization helper with the downloaded file path (use the actual filename):

```sh
node server/scripts/authorize-google-drive.js ~/Downloads/client_secret_....json
```

The helper starts a local callback listener and prints a Google authorization URL. Open that URL in your normal browser, sign into the dedicated account, and approve the requested Drive access. The refresh token is saved to the ignored local file `server/.backup-refresh-token`; copy it directly into the `BACKUP_GOOGLE_REFRESH_TOKEN` GitHub secret without putting it in chat or the repository. Delete the downloaded client JSON and refresh-token file after the secrets are saved. Alternatively, the helper still accepts credentials from the ignored `server/.backup-oauth.env` file.

The current B2 bucket ID is set in the workflow from `render.yaml`; update that value if the live bucket changes. Add the Actions variable `BACKUP_ENABLED` with value `true` only after all seven secrets are set. Until then the scheduled job is skipped. The backup job runs every 12 hours, at 03:00 and 15:00 India time. Because this repository is public, GitHub can automatically disable scheduled workflows after 60 days without repository activity. Check the Actions page occasionally; a paid Render Cron Job is another scheduler option if you need backups to continue without repository activity.

## Restore

Download a `.enc` file from the Drive backup folder and decrypt it with the saved encryption key:

```sh
BACKUP_ENCRYPTION_KEY='<saved-key>' node server/scripts/decrypt-backup.js <backup.enc> <decrypted-file>
```

Restore a decrypted Neon database dump with `pg_restore` to a separate database first. Decrypted B2 files preserve their original B2 file ID in the Drive filename; restore them to B2 before restoring the database dump if you are rebuilding the app's file bucket.
