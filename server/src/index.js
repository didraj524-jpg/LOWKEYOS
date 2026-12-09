import { app } from './app.js';
import { config } from './config.js';
import { cleanupExpiredQuestionImages } from './routes/questions.js';

// Retry cleanup while the service is active; B2 lifecycle rules can be added as a safety net.
const questionCleanupTimer = setInterval(() => {
  cleanupExpiredQuestionImages().catch((err) => console.error('Course question image cleanup failed:', err.message));
}, 15 * 60 * 1000);
questionCleanupTimer.unref();
cleanupExpiredQuestionImages().catch((err) => console.error('Course question image cleanup failed:', err.message));

app.listen(config.port, () => {
  console.log(`CampusOS server running on http://localhost:${config.port}`);
});
