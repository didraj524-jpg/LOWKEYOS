// Reads settings from environment variables (loaded from .env by `node --env-file`).
const required = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing environment variable ${name}. Copy .env.example to .env and fill it in.`);
    process.exit(1);
  }
  return value;
};

export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL'),
  databaseSsl: process.env.DATABASE_SSL === 'true',
  jwtSecret: required('JWT_SECRET'),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  uploadDir: process.env.UPLOAD_DIR || 'uploads',
  uploadStorage: process.env.UPLOAD_STORAGE || 'local',
  r2: {
    endpoint: process.env.R2_ENDPOINT || '',
    bucket: process.env.R2_BUCKET || '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  uploadPin: process.env.UPLOAD_PIN || '',
  adminEmails: (process.env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean),
  maxUploadBytes: 50 * 1024 * 1024, // 50 MB
};

if (!['local', 'r2'].includes(config.uploadStorage)) {
  console.error('UPLOAD_STORAGE must be either local or r2.');
  process.exit(1);
}

if (config.uploadStorage === 'r2') {
  const r2Values = Object.values(config.r2);
  if (r2Values.some((value) => !value)) {
    console.error('R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, and R2_SECRET_ACCESS_KEY are required when UPLOAD_STORAGE=r2.');
    process.exit(1);
  }
  if (!config.r2.endpoint.startsWith('https://')) {
    console.error('R2_ENDPOINT must use HTTPS.');
    process.exit(1);
  }
}
