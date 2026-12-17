import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand,
  CreateMultipartUploadCommand, UploadPartCommand, ListPartsCommand,
  CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from './config.js';

const { objectStorage: storage } = config;
const directCredentials = config.uploadStorage === 'b2' && storage.directAccessKeyId
  ? { accessKeyId: storage.directAccessKeyId, secretAccessKey: storage.directSecretAccessKey }
  : { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey };
const s3 = config.uploadStorage === 's3' ? new S3Client({
  region: storage.region,
  endpoint: storage.endpoint,
  credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
}) : null;
const directUploadS3 = ['s3', 'b2'].includes(config.uploadStorage) ? new S3Client({
  region: storage.region || storage.endpoint.match(/s3\.([^.]+)\.backblazeb2\.com/i)?.[1] || 'us-east-1',
  endpoint: storage.endpoint,
  forcePathStyle: config.uploadStorage === 'b2',
  credentials: directCredentials,
}) : null;

let b2Authorization;
let b2AuthorizationExpiresAt = 0;
const PREVIEWABLE_CONTENT_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

export const isPreviewableContentType = (contentType) => PREVIEWABLE_CONTENT_TYPES.has(contentType);

export async function createDirectUploadUrl(key, contentType) {
  if (!directUploadS3) throw new Error('Direct uploads are unavailable for local storage.');
  if (config.uploadStorage === 'b2' && !storage.directAccessKeyId) {
    throw new Error('Direct B2 uploads need a separate S3-compatible application key.');
  }
  const command = new PutObjectCommand({ Bucket: storage.bucket, Key: key, ContentType: contentType });
  return getSignedUrl(directUploadS3, command, { expiresIn: 300 });
}

function requireDirectUploadStorage() {
  if (!directUploadS3) throw new Error('Direct uploads are unavailable for local storage.');
  if (config.uploadStorage === 'b2' && !storage.directAccessKeyId) {
    throw new Error('Direct B2 uploads need a separate S3-compatible application key.');
  }
}

export async function createMultipartUpload(key, contentType) {
  requireDirectUploadStorage();
  const result = await directUploadS3.send(new CreateMultipartUploadCommand({
    Bucket: storage.bucket, Key: key, ContentType: contentType,
  }));
  if (!result.UploadId) throw new Error('Object storage did not start the multipart upload.');
  return result.UploadId;
}

export async function createMultipartPartUrls(key, uploadId, partCount) {
  requireDirectUploadStorage();
  return Promise.all(Array.from({ length: partCount }, (_, index) => {
    const partNumber = index + 1;
    return createMultipartPartUrl(key, uploadId, partNumber).then((uploadUrl) => ({ partNumber, uploadUrl }));
  }));
}

export async function createMultipartPartUrl(key, uploadId, partNumber) {
  requireDirectUploadStorage();
  return getSignedUrl(directUploadS3, new UploadPartCommand({
    Bucket: storage.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber,
  }), { expiresIn: 900 });
}

export async function finishMultipartUpload(key, uploadId) {
  requireDirectUploadStorage();
  const parts = [];
  let partMarker;
  do {
    const result = await directUploadS3.send(new ListPartsCommand({
      Bucket: storage.bucket, Key: key, UploadId: uploadId, PartNumberMarker: partMarker,
    }));
    parts.push(...(result.Parts || []).map(({ PartNumber, ETag }) => ({ PartNumber, ETag })));
    partMarker = result.IsTruncated ? result.NextPartNumberMarker : undefined;
  } while (partMarker);
  if (!parts.length || parts.some((part) => !part.ETag)) throw new Error('Multipart upload is missing completed parts.');
  parts.sort((a, b) => a.PartNumber - b.PartNumber);
  await directUploadS3.send(new CompleteMultipartUploadCommand({
    Bucket: storage.bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts },
  }));
}

export async function abortMultipartUpload(key, uploadId) {
  requireDirectUploadStorage();
  await directUploadS3.send(new AbortMultipartUploadCommand({
    Bucket: storage.bucket, Key: key, UploadId: uploadId,
  }));
}

export async function inspectDirectUpload(key) {
  if (!directUploadS3) throw new Error('Direct uploads are unavailable for local storage.');
  if (config.uploadStorage === 'b2' && !storage.directAccessKeyId) {
    throw new Error('Direct B2 uploads need a separate S3-compatible application key.');
  }
  const head = await directUploadS3.send(new HeadObjectCommand({ Bucket: storage.bucket, Key: key }));
  const firstBytes = await directUploadS3.send(new GetObjectCommand({
    Bucket: storage.bucket, Key: key, Range: 'bytes=0-11',
  }));
  const chunks = [];
  for await (const chunk of firstBytes.Body) chunks.push(chunk);
  return {
    size: Number(head.ContentLength) || 0,
    contentType: head.ContentType || '',
    signature: Buffer.concat(chunks).subarray(0, 12),
  };
}

export async function createDirectDownloadUrl(key, downloadName, { inline = false, contentType, expiresIn = 300 } = {}) {
  // B2's S3-compatible API needs an application key. The separate direct
  // storage key is already proven to have object read rights by inspectDirectUpload.
  const client = s3 || (storage.directAccessKeyId ? directUploadS3 : null);
  if (!client) return null;
  const { fallback, encoded } = encodedFileName(downloadName);
  const disposition = `${inline ? 'inline' : 'attachment'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
  const command = new GetObjectCommand({
    Bucket: storage.bucket,
    Key: key,
    ResponseContentDisposition: disposition,
    ...(contentType ? { ResponseContentType: contentType } : {}),
  });
  return getSignedUrl(client, command, { expiresIn });
}

function encodedFileName(value) {
  const original = String(value || 'download').replace(/["\\/\r\n]/g, '_').slice(0, 180);
  const fallback = original.replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(original).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return { fallback, encoded };
}

function setFileResponseHeaders(res, downloadName, { inline, contentType }) {
  if (inline) res.set('Content-Disposition', 'inline');
  else res.attachment(downloadName);
  if (contentType) res.set('Content-Type', contentType);
  res.set('X-Content-Type-Options', 'nosniff');
}

async function authorizeB2(force = false) {
  if (!force && b2Authorization && Date.now() < b2AuthorizationExpiresAt) return b2Authorization;
  const basic = Buffer.from(`${storage.accessKeyId}:${storage.secretAccessKey}`).toString('base64');
  const response = await fetch('https://api.backblazeb2.com/b2api/v4/b2_authorize_account', {
    headers: { Authorization: `Basic ${basic}` },
  });
  if (!response.ok) throw new Error(`Backblaze authorization failed (${response.status}). Check the B2 application key.`);
  const authorization = await response.json();
  const storageApi = authorization.apiInfo?.storageApi;
  // B2 Native API v4 nests storage endpoints under apiInfo.storageApi.
  // Keep the top-level fallback for older authorization responses.
  b2Authorization = {
    ...authorization,
    apiUrl: storageApi?.apiUrl || authorization.apiUrl,
    downloadUrl: storageApi?.downloadUrl || authorization.downloadUrl,
  };
  if (!b2Authorization.apiUrl || !b2Authorization.downloadUrl) {
    throw new Error('Backblaze authorization response is missing storage API URLs.');
  }
  b2AuthorizationExpiresAt = Date.now() + (60 * 60 - 60) * 1000;
  return b2Authorization;
}

async function b2Api(path, body) {
  let auth = await authorizeB2();
  let response = await fetch(`${auth.apiUrl}${path}`, {
    method: 'POST',
    headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 401) {
    auth = await authorizeB2(true);
    response = await fetch(`${auth.apiUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(`Backblaze request failed (${response.status}, ${detail.code || 'unknown'}).`);
  }
  return response;
}

async function b2BucketId() {
  if (storage.bucketId) return storage.bucketId;
  const auth = await authorizeB2();
  const response = await b2Api('/b2api/v4/b2_list_buckets', {
    accountId: auth.accountId,
    bucketName: storage.bucket,
  });
  const { buckets = [] } = await response.json();
  const bucket = buckets.find((item) => item.bucketName === storage.bucket);
  if (!bucket) throw new Error(`Backblaze bucket "${storage.bucket}" was not found for this key.`);
  return bucket.bucketId;
}

async function storeInB2(key, filePath, contentType) {
  const uploadInfo = await (await b2Api('/b2api/v4/b2_get_upload_url', { bucketId: await b2BucketId() })).json();
  const bytes = await readFile(filePath);
  const sha1 = createHash('sha1').update(bytes).digest('hex');
  const response = await fetch(uploadInfo.uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: uploadInfo.authorizationToken,
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'X-Bz-File-Name': encodeURIComponent(key),
      'X-Bz-Content-Sha1': sha1,
    },
    body: bytes,
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(`Backblaze upload failed (${response.status}, ${detail.code || 'unknown'}).`);
  }
  return response.json();
}

export async function storeUpload(key, filePath, contentType, size) {
  if (s3) {
    await s3.send(new PutObjectCommand({ Bucket: storage.bucket, Key: key, Body: createReadStream(filePath), ContentType: contentType, ContentLength: size }));
    return;
  }
  if (config.uploadStorage === 'b2') await storeInB2(key, filePath, contentType, size);
}

export async function sendUpload(res, key, downloadName, { inline = false, contentType } = {}) {
  if (s3) {
    const object = await s3.send(new GetObjectCommand({ Bucket: storage.bucket, Key: key }));
    setFileResponseHeaders(res, downloadName, { inline, contentType: contentType || object.ContentType });
    if (object.ContentLength != null) res.set('Content-Length', String(object.ContentLength));
    object.Body.on('error', (error) => {
      console.error('Could not stream shared upload:', error.message);
      if (!res.headersSent) res.status(500).end();
      else res.destroy(error);
    });
    object.Body.pipe(res);
    return true;
  }
  if (config.uploadStorage !== 'b2') return false;

  const auth = await authorizeB2();
  const filePath = `${auth.downloadUrl}/file/${encodeURIComponent(storage.bucket)}/${encodeURIComponent(key)}`;
  const response = await fetch(filePath, { headers: { Authorization: auth.authorizationToken } });
  if (!response.ok) throw new Error(`Backblaze download failed (${response.status}).`);
  setFileResponseHeaders(res, downloadName, {
    inline,
    contentType: contentType || response.headers.get('content-type') || 'application/octet-stream',
  });
  const length = response.headers.get('content-length');
  if (length) res.set('Content-Length', length);
  Readable.fromWeb(response.body).on('error', (error) => {
    console.error('Could not stream shared upload:', error.message);
    if (!res.headersSent) res.status(500).end();
    else res.destroy(error);
  }).pipe(res);
  return true;
}

export async function deleteUpload(key) {
  if (s3) {
    await s3.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key }));
    return;
  }
  if (config.uploadStorage !== 'b2') return;
  const auth = await authorizeB2();
  const listResponse = await b2Api('/b2api/v4/b2_list_file_names', {
    bucketId: await b2BucketId(),
    startFileName: key,
    maxFileCount: 1,
  });
  const { files = [] } = await listResponse.json();
  const file = files.find((item) => item.fileName === key);
  if (!file) return;
  await b2Api('/b2api/v4/b2_delete_file_version', { fileId: file.fileId, fileName: file.fileName });
}

export async function migrateLocalUpload(key, filePath, contentType, size) {
  if (!['s3', 'b2'].includes(config.uploadStorage)) throw new Error('Configure remote object storage before migrating shared files.');
  await storeUpload(key, filePath, contentType, size);
}
