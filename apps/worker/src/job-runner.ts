import type { Logger } from 'pino';
import type { Database, Job, JobType } from '@fena/db';
import { claimJobs, completeJob, failJob, retryDelayMs } from '@fena/orders';
import type { JobHandler } from './handlers';

export interface JobRunnerOptions {
  /** Jobs taken per batch, run in parallel. */
  concurrency: number;
  /** How long a worker owns a claimed job before others may take it over. */
  leaseMs: number;
  /** A handler slower than this counts as failed. Must be shorter than the lease. */
  jobTimeoutMs: number;
  /** First retry delay; doubles each attempt. */
  retryBaseMs: number;
}

/** Claims ready jobs, runs their handlers, and records success, retry or failure. */
export class JobRunner {
  constructor(
    private readonly db: Database,
    private readonly handlers: Record<JobType, JobHandler>,
    private readonly opts: JobRunnerOptions,
    private readonly log: Logger,
  ) {
    if (opts.jobTimeoutMs >= opts.leaseMs) {
      throw new Error('jobTimeoutMs must be shorter than leaseMs, or a slow job could run twice at once');
    }
  }

  /** Processes one batch. Returns how many jobs it took. */
  async runOnce(): Promise<number> {
    const batch = await claimJobs(this.db, { limit: this.opts.concurrency, leaseMs: this.opts.leaseMs });
    await Promise.all(batch.map((job) => this.process(job)));
    return batch.length;
  }

  private async process(job: Job): Promise<void> {
    const log = this.log.child({ jobId: job.id, type: job.type, orderId: job.orderId, attempt: job.attempts });

    // Reclaimed after its worker died on the final attempt: give up rather than loop forever.
    if (job.attempts > job.maxAttempts) {
      await failJob(this.db, job, 'Gave up: worker stopped responding on the last attempt', 0);
      log.error('job dead: no attempts left');
      return;
    }

    try {
      await withTimeout(this.handlers[job.type](job), this.opts.jobTimeoutMs);
      await completeJob(this.db, job);
      log.info('job completed');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const delay = retryDelayMs(job.attempts, this.opts.retryBaseMs);
      const outcome = await failJob(this.db, job, message, delay);
      if (outcome === 'dead') {
        // In production this would page someone / raise an alert.
        log.error({ err: message }, 'job dead: out of attempts, needs manual attention');
      } else {
        log.warn({ err: message, retryInMs: delay }, 'job failed, will retry');
      }
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
