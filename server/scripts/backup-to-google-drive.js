import { spawn } from 'node:child_process';
import { appendFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const B2_API_VERSION = 'v4';
const RETENTION_DAYS = 30;
const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required setting: ${name}`);
  return value;
};

const b2Settings = {
  keyId: required('B2_APPLICATION_KEY_ID'),
  applicationKey: required('B2_APPLICATION_KEY'),
  bucketId: required('B2_BUCKET_ID'),
};
const encryptionKey = Buffer.from(required('BACKUP_ENCRYPTION_KEY'), 'hex');
if (encryptionKey.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hex characters.');

let googleToken;
let googleTokenExpiresAt = 0;
let b2;

async function checkedFetch(url, options, label) {
  const response = await fetch(url, options);
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`${label} failed (HTTP ${response.status}).`);
  }
  return response;
}

async function getGoogleToken() {
  const body = new URLSearchParams({
    client_id: required('GOOGLE_OAUTH_CLIENT_ID'),
    client_secret: required('GOOGLE_OAUTH_CLIENT_SECRET'),
    refresh_token: required('GOOGLE_REFRESH_TOKEN'),
    grant_type: 'refresh_token',
  });
  const response = await checkedFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  }, 'Google authorization');
  const data = await response.json();
  if (!data.access_token) throw new Error('Google authorization returned no access token.');
  googleToken = data.access_token;
  googleTokenExpiresAt = Date.now() + (Number(data.expires_in || 3600) - 60) * 1000;
}

async function ensureGoogleToken() {
  if (!googleToken || Date.now() >= googleTokenExpiresAt) await getGoogleToken();
}

async function driveRequest(url, options = {}, label = 'Google Drive request') {
  await ensureGoogleToken();
  const response = await checkedFetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${googleToken}`, ...options.headers },
  }, label);
  if (response.status === 204) return null;
  const type = response.headers.get('content-type') || '';
  return type.includes('application/json') ? response.json() : response;
}

async function listDriveFiles(folderId) {
  const files = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      pageSize: '1000',
      fields: 'nextPageToken,files(id,name,size,mimeType,appProperties)',
      spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const result = await driveRequest(`${DRIVE_API}/files?${params}`, {}, 'Google Drive file listing');
    files.push(...(result.files || []));
    pageToken = result.nextPageToken;
  } while (pageToken);
  return files;
}

async function ensureFolder(name, parentId) {
  const params = new URLSearchParams({
    q: `name = '${name.replaceAll("'", "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentId ? ` and '${parentId}' in parents` : ''}`,
    pageSize: '10',
    fields: 'files(id,name)',
    spaces: 'drive',
  });
  const result = await driveRequest(`${DRIVE_API}/files?${params}`, {}, 'Google Drive folder lookup');
  if (result.files?.[0]) return result.files[0].id;
  const metadata = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parentId) metadata.parents = [parentId];
  const created = await driveRequest(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  }, 'Google Drive folder creation');
  return created.id;
}

async function driveUsage() {
  const result = await driveRequest(`${DRIVE_API}/about?fields=storageQuota`, {}, 'Google Drive quota check');
  const quota = result.storageQuota || {};
  const limit = Number(quota.limit);
  const used = Number(quota.usage);
  if (!Number.isFinite(limit) || !Number.isFinite(used)) return null;
  return { limit, used };
}

async function startResumableUpload({ fileId, name, parentId, appProperties, mimeType, size }) {
  await ensureGoogleToken();
  const endpoint = fileId
    ? `${DRIVE_UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=resumable&fields=id,name,size`
    : `${DRIVE_UPLOAD}/files?uploadType=resumable&fields=id,name,size`;
  const metadata = {};
  if (name) metadata.name = name;
  if (parentId && !fileId) metadata.parents = [parentId];
  if (appProperties) metadata.appProperties = appProperties;
  const response = await checkedFetch(endpoint, {
    method: fileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${googleToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(size),
    },
    body: JSON.stringify(metadata),
  }, 'Google Drive upload initialization');
  const location = response.headers.get('location');
  if (!location) throw new Error('Google Drive did not return an upload session.');
  return location;
}

async function uploadEncryptedFile({ filePath, name, parentId, appProperties, mimeType, fileId }) {
  const size = (await stat(filePath)).size;
  const location = await startResumableUpload({ fileId, name, parentId, appProperties, mimeType, size });
  const stream = createReadStream(filePath);
  await ensureGoogleToken();
  await checkedFetch(location, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${googleToken}`,
      'Content-Type': mimeType,
      'Content-Length': String(size),
    },
    body: stream,
    duplex: 'half',
  }, 'Google Drive file upload');
}

async function authorizeB2() {
  const basic = Buffer.from(`${b2Settings.keyId}:${b2Settings.applicationKey}`).toString('base64');
  const response = await checkedFetch(`https://api.backblazeb2.com/b2api/${B2_API_VERSION}/b2_authorize_account`, {
    headers: { Authorization: `Basic ${basic}` },
  }, 'Backblaze authorization');
  const authorization = await response.json();
  const storageApi = authorization.apiInfo?.storageApi;
  b2 = {
    ...authorization,
    apiUrl: storageApi?.apiUrl || authorization.apiUrl,
    downloadUrl: storageApi?.downloadUrl || authorization.downloadUrl,
  };
  if (!b2.apiUrl || !b2.downloadUrl || !b2.authorizationToken) {
    throw new Error('Backblaze authorization response is missing required fields.');
  }
}

async function b2Request(operation, payload) {
  const response = await checkedFetch(`${b2.apiUrl}/b2api/${B2_API_VERSION}/${operation}`, {
    method: 'POST',
    headers: { Authorization: b2.authorizationToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, `Backblaze ${operation}`);
  return response.json();
}

async function listB2Versions() {
  const versions = [];
  let startFileName;
  let startFileId;
  do {
    const page = await b2Request('b2_list_file_versions', {
      bucketId: b2Settings.bucketId,
      maxFileCount: 1000,
      ...(startFileName ? { startFileName, startFileId } : {}),
    });
    versions.push(...(page.files || []).filter((file) => file.action === 'upload'));
    startFileName = page.nextFileName;
    startFileId = page.nextFileId;
  } while (startFileName && startFileId);
  return versions;
}

async function downloadB2File(fileId) {
  const params = new URLSearchParams({ fileId });
  return checkedFetch(`${b2.downloadUrl}/b2api/${B2_API_VERSION}/b2_download_file_by_id?${params}`, {
    headers: { Authorization: b2.authorizationToken },
  }, 'Backblaze file download');
}

async function encryptStreamToTemp(source, destination) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
  const header = Buffer.concat([Buffer.from('LOWKEYOS-BACKUP-V1\n'), iv]);
  await writeFile(destination, header);
  await pipeline(source, cipher, createWriteStream(destination, { flags: 'a' }));
  const authTag = cipher.getAuthTag();
  // File layout: magic, IV, encrypted payload, then the GCM authentication tag.
  await appendFile(destination, authTag);
  return { filePath: destination, size: (await stat(destination)).size };
}

async function makeDatabaseDump(directory) {
  const outputPath = path.join(directory, 'lowkeyos-database.dump');
  await new Promise((resolve, reject) => {
    const child = spawn('pg_dump', [required('DATABASE_URL'), '--format=custom', '--no-owner', '--no-acl', '--file', outputPath], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    child.once('error', () => reject(new Error('Could not start pg_dump.')));
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`pg_dump failed (exit code ${code}).`)));
  });
  return outputPath;
}

function driveNameForB2(file) {
  const baseName = path.posix.basename(file.fileName).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'file';
  return `${baseName}-${file.fileId}.enc`;
}

async function uploadB2Version(file, folderId, directory) {
  const response = await downloadB2File(file.fileId);
  const size = Number(file.contentLength ?? file.size);
  if (!Number.isSafeInteger(size) || size < 0) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Backblaze returned an invalid file size.');
  }
  const tempPath = path.join(directory, `b2-${randomBytes(8).toString('hex')}`);
  const encrypted = await encryptStreamToTemp(response.body, tempPath);
  try {
    await uploadEncryptedFile({
      filePath: encrypted.filePath,
      name: driveNameForB2(file),
      parentId: folderId,
      appProperties: { b2FileId: file.fileId, source: 'backblaze-b2' },
      mimeType: 'application/octet-stream',
    });
  } finally {
    await rm(encrypted.filePath, { force: true });
  }
}

async function removeOldDatabaseBackups(databaseFolderId, today) {
  const files = (await listDriveFiles(databaseFolderId)).filter((file) => /^lowkeyos-db-\d{4}-\d{2}-\d{2}\.enc$/.test(file.name));
  const cutoff = today - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  for (const file of files) {
    const date = Date.parse(`${file.name.slice(12, 22)}T00:00:00Z`);
    if (Number.isFinite(date) && date < cutoff) {
      await driveRequest(`${DRIVE_API}/files/${encodeURIComponent(file.id)}`, { method: 'DELETE' }, 'Old database backup cleanup');
    }
  }
}

async function main() {
  await getGoogleToken();
  await authorizeB2();
  const [versions, quota] = await Promise.all([listB2Versions(), driveUsage()]);
  const rootFolderId = await ensureFolder('LOWKEYOS Backups');
  const databaseFolderId = await ensureFolder('Database', rootFolderId);
  const filesFolderId = await ensureFolder('B2 Files', rootFolderId);
  const storedB2 = await listDriveFiles(filesFolderId);
  const storedIds = new Set(storedB2.map((file) => file.appProperties?.b2FileId).filter(Boolean));
  const pending = versions.filter((file) => !storedIds.has(file.fileId));
  const workingDirectory = await mkdtemp(path.join(tmpdir(), 'lowkeyos-backup-'));
  try {
    const dumpPath = await makeDatabaseDump(workingDirectory);
    const encryptedDump = await encryptStreamToTemp(createReadStream(dumpPath), `${dumpPath}.enc`);
    const estimatedBytes = pending.reduce((total, file) => total + Number(file.contentLength ?? file.size ?? 0) + 64, 0) + encryptedDump.size;
    if (quota && estimatedBytes > quota.limit - quota.used) {
      throw new Error(`Google Drive has insufficient free space for this backup (${pending.length} B2 files plus the database snapshot).`);
    }
    try {
      const databaseName = `lowkeyos-db-${new Date().toISOString().slice(0, 10)}.enc`;
      const existingDatabaseFile = (await listDriveFiles(databaseFolderId)).find((file) => file.name === databaseName);
      await uploadEncryptedFile({
        filePath: encryptedDump.filePath,
        fileId: existingDatabaseFile?.id,
        name: databaseName,
        parentId: databaseFolderId,
        mimeType: 'application/octet-stream',
      });
    } finally {
      await rm(encryptedDump.filePath, { force: true });
    }

    for (const file of pending) await uploadB2Version(file, filesFolderId, workingDirectory);
    await removeOldDatabaseBackups(databaseFolderId, Date.now());
    console.log(`Backup completed: database snapshot created; ${versions.length} B2 versions found; ${pending.length} new B2 files archived.`);
  } finally {
    await rm(workingDirectory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`Backup failed: ${error.message}`);
  process.exitCode = 1;
});
