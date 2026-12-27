import '../loadEnv.js';
import { store } from '../store.js';
import { processNextQueuedJob, startBackgroundWorker } from '../jobs/queue.js';

// Separately deployable worker process for production horizontally-scaled queues.
store.get();
console.log('[worker] Starr Health Claims Copilot background worker started.');
startBackgroundWorker(1000);
void processNextQueuedJob();
