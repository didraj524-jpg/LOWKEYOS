import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../src/config.js';
import { pool, query } from '../src/db.js';
import { migrateLocalUpload } from '../src/storage.js';

try {
  if (!['s3', 'b2'].includes(config.uploadStorage)) throw new Error('Set UPLOAD_STORAGE=s3 or b2 and configure the object storage credentials first.');
  const files = await query('SELECT stored_name, mime_type, size_bytes FROM resources ORDER BY id');
  let copied = 0;
  const missing = [];
  for (const file of files) {
    const localPath = path.resolve(config.uploadDir, file.stored_name);
    try {
      const info = await fs.stat(localPath);
      await migrateLocalUpload(file.stored_name, localPath, file.mime_type, info.size || file.size_bytes);
      copied += 1;
    } catch (error) {
      if (error.code === 'ENOENT') missing.push(file.stored_name);
      else throw error;
    }
  }
  console.log(`Copied ${copied} of ${files.length} database-referenced uploads to object storage.`);
  if (missing.length) {
    console.error(`Missing local files (${missing.length}): ${missing.join(', ')}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error('Upload migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
