import { Router } from 'express';
import { streamUpdates } from '../liveUpdates.js';

const router = Router();

router.get('/', streamUpdates);

export default router;
