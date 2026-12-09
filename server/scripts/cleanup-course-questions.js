import { cleanupExpiredQuestionImages } from '../src/routes/questions.js';
import { pool } from '../src/db.js';

try {
  await cleanupExpiredQuestionImages();
  console.log('Expired course question images cleaned up.');
} catch (err) {
  console.error('Course question image cleanup failed:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
