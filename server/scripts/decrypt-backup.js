import { createDecipheriv } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const [inputPath, outputPath] = process.argv.slice(2);
if (!inputPath || !outputPath) {
  console.error('Usage: node server/scripts/decrypt-backup.js <backup.enc> <output-file>');
  process.exit(2);
}

const key = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY || '', 'hex');
if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY must be 64 hex characters.');

const magic = Buffer.from('LOWKEYOS-BACKUP-V1\n');
const size = (await stat(inputPath)).size;
const headerSize = magic.length + 12;
if (size < headerSize + 16) throw new Error('Backup file is too small or truncated.');

const handle = await open(inputPath, 'r');
try {
  const header = Buffer.alloc(headerSize);
  const tag = Buffer.alloc(16);
  await handle.read(header, 0, header.length, 0);
  await handle.read(tag, 0, tag.length, size - tag.length);
  if (!header.subarray(0, magic.length).equals(magic)) throw new Error('Unsupported backup file format.');
  const iv = header.subarray(magic.length);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  await pipeline(
    createReadStream(inputPath, { start: headerSize, end: size - tag.length - 1 }),
    decipher,
    createWriteStream(outputPath, { flags: 'wx' }),
  );
} finally {
  await handle.close();
}
console.log('Backup decrypted successfully.');
