import { z } from 'zod';

const rate = z.coerce.number().min(0).max(1);
const ms = z.coerce.number().int().nonnegative();

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  /** How often to look for new jobs when the queue is empty. */
  WORKER_POLL_INTERVAL_MS: ms.default(1000),
  /** How many jobs one worker process runs at the same time. */
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  /** How often to look for unpaid orders past their deadline. */
  EXPIRY_SWEEP_INTERVAL_MS: ms.default(5000),
  /** First retry delay; doubles on each further attempt. */
  JOB_RETRY_BASE_MS: ms.default(5000),

  // Simulation knobs, so failures and retries can be seen locally.
  EMAIL_FAILURE_RATE: rate.default(0.3),
  REFUND_FAILURE_RATE: rate.default(0.2),
  REFUND_DELAY_MS: ms.default(2000),
});

export type WorkerConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
