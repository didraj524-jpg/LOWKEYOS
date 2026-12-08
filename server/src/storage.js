import { createReadStream } from 'node:fs';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { config } from './config.js';

const s3 = config.uploadStorage === 'r2' ? new S3Client({
  region: 'auto',
  endpoint: config.r2.endpoint,
  credentials: { accessKeyId: config.r2.accessKeyId, secretAccessKey: config.r2.secretAccessKey },
}) : null;

export async function storeUpload(key, filePath, contentType, size) {
  if (!s3) return;
  await s3.send(new PutObjectCommand({
    Bucket: config.r2.bucket,
    Key: key,
    Body: createReadStream(filePath),
    ContentType: contentType,
    ContentLength: size,
  }));
}

export async function sendUpload(res, key, downloadName) {
  if (!s3) return false;
  const object = await s3.send(new GetObjectCommand({ Bucket: config.r2.bucket, Key: key }));
  res.attachment(downloadName);
  if (object.ContentType) res.type(object.ContentType);
  if (object.ContentLength != null) res.set('Content-Length', String(object.ContentLength));
  object.Body.on('error', (error) => {
    console.error('Could not stream shared upload:', error.message);
    if (!res.headersSent) res.status(500).end();
    else res.destroy(error);
  });
  object.Body.pipe(res);
  return true;
}

export async function deleteUpload(key) {
  if (!s3) return;
  await s3.send(new DeleteObjectCommand({ Bucket: config.r2.bucket, Key: key }));
}

export async function migrateLocalUpload(key, filePath, contentType, size) {
  if (!s3) throw new Error('Set UPLOAD_STORAGE=r2 before migrating shared files.');
  await storeUpload(key, filePath, contentType, size);
}
