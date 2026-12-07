// Creates all tables. Run with: npm run migrate
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';

const schemaPath = fileURLToPath(new URL('../db/schema.sql', import.meta.url));
const sql = await readFile(schemaPath, 'utf8');

try {
  await pool.query(sql);
  console.log('Database is ready: all tables exist.');
} catch (err) {
  console.error('Migration failed:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
