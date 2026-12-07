import pg from 'pg';
import { config } from './config.js';

// Return DATE columns as plain 'YYYY-MM-DD' strings instead of JS Date objects,
// so a due date never shifts by a day because of time zones.
pg.types.setTypeParser(1082, (value) => value);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
});

// Small helper: run a query and return the rows.
export const query = async (text, params) => (await pool.query(text, params)).rows;
