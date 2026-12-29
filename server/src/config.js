// Reads settings from environment variables (loaded from .env by `node --env-file`).
const required = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
  return value;
};

const configuredUploadStorage = process.env.UPLOAD_STORAGE || 'local';
const configuredObjectStorageEndpoint = process.env.OBJECT_STORAGE_ENDPOINT || '';
// Automatically switch old Backblaze S3 settings to B2 Native API. Backblaze
// does not accept account Master Application Keys through its S3 API.
const uploadStorage = configuredUploadStorage === 's3' && /backblazeb2\.com$/i.test(new URL(configuredObjectStorageEndpoint || 'https://invalid').hostname)
  ? 'b2'
  : configuredUploadStorage;

export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL'),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  jwtSecret: required('JWT_SECRET'),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  uploadStorage,
  objectStorage: {
    endpoint: configuredObjectStorageEndpoint,
    region: process.env.OBJECT_STORAGE_REGION || '',
    bucket: process.env.OBJECT_STORAGE_BUCKET || '',
    bucketId: process.env.OBJECT_STORAGE_BUCKET_ID || '',
    accessKeyId: process.env.OBJECT_STORAGE_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY || '',
    directAccessKeyId: process.env.OBJECT_STORAGE_S3_ACCESS_KEY_ID || '',
    directSecretAccessKey: process.env.OBJECT_STORAGE_S3_SECRET_ACCESS_KEY || '',
  },
  uploadPin: process.env.UPLOAD_PIN || '',
  adminEmails: (process.env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
  email: {
    smtpHost: process.env.EMAIL_SMTP_HOST || 'smtp.gmail.com',
    smtpPort: Number(process.env.EMAIL_SMTP_PORT || 465),
    smtpUser: process.env.EMAIL_SMTP_USER || '',
    smtpPassword: process.env.EMAIL_SMTP_PASSWORD || '',
    from: process.env.EMAIL_FROM || process.env.EMAIL_SMTP_USER || '',
  },
  maxUploadBytes: 50 * 1024 * 1024, // 50 MB
};

if (!['local', 's3', 'b2'].includes(config.uploadStorage)) {
  console.error('UPLOAD_STORAGE must be local, s3, or b2.');
  process.exit(1);
}

if (config.uploadStorage === 's3') {
  const storageValues = Object.values(config.objectStorage);
  if (storageValues.some((value) => !value)) {
    console.error('OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_REGION, OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ACCESS_KEY_ID, and OBJECT_STORAGE_SECRET_ACCESS_KEY are required when UPLOAD_STORAGE=s3.');
    process.exit(1);
  }
  if (!config.objectStorage.endpoint.startsWith('https://')) {
    console.error('OBJECT_STORAGE_ENDPOINT must use HTTPS.');
    process.exit(1);
  }
}

if (config.uploadStorage === 'b2') {
  const requiredB2 = [config.objectStorage.bucket, config.objectStorage.accessKeyId, config.objectStorage.secretAccessKey];
  if (requiredB2.some((value) => !value)) {
    console.error('OBJECT_STORAGE_BUCKET, OBJECT_STORAGE_ACCESS_KEY_ID, and OBJECT_STORAGE_SECRET_ACCESS_KEY are required when UPLOAD_STORAGE=b2.');
    process.exit(1);
  }
  if (Boolean(config.objectStorage.directAccessKeyId) !== Boolean(config.objectStorage.directSecretAccessKey)) {
    console.error('Set both OBJECT_STORAGE_S3_ACCESS_KEY_ID and OBJECT_STORAGE_S3_SECRET_ACCESS_KEY, or leave both empty.');
    process.exit(1);
  }
}
