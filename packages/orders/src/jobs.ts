import { and, asc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { type Database, type Job, type JobType, type Transaction, jobs } from '@fena/db';

/*
 * A small job queue on top of Postgres (the "transactional outbox" pattern).
 *
 *  enqueue  - INSERT inside the business transaction. If the payment commits, the
 *             job exists; if it rolls back, the job never existed.
 *  claim    - a worker takes ready jobs with FOR UPDATE SKIP LOCKED, so several
 *             workers never take the same job, and leases them for a while.
 *  complete - marks the job done.
 *  fail     - schedules a retry with exponential backoff, or gives up ("dead")
 *             after maxAttempts so the problem is visible instead of retried forever.
 *
 * Delivery is at-least-once: if a worker dies after doing the work but before
 * marking the job done, the lease expires and another worker repeats it.
 * Handlers are written to be safe to repeat.
 */

export const MAX_ATTEMPTS: Record<JobType, number> = {
  send_order_confirmation: 6,
  process_refund: 10,
};

/** Adds a job in the caller's transaction. A second job of the same type for the same order is ignored. */
export async function enqueueJob(tx: Transaction, type: JobType, orderId: string): Promise<void> {
  await tx
    .insert(jobs)
    .values({ type, orderId, maxAttempts: MAX_ATTEMPTS[type] })
    .onConflictDoNothing({ target: [jobs.orderId, jobs.type] });
}

/**
 * Claims up to `limit` ready jobs: pending ones whose time has come, plus running
 * ones whose lease ran out (their worker crashed or hung). Each claim counts as an attempt.
 */
export async function claimJobs(db: Database, opts: { limit: number; leaseMs: number }): Promise<Job[]> {
  const ready = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      or(
        and(eq(jobs.status, 'pending'), lte(jobs.runAt, sql`now()`)),
        and(eq(jobs.status, 'running'), lt(jobs.lockedUntil, sql`now()`)),
      ),
    )
    .orderBy(asc(jobs.runAt))
    .limit(opts.limit)
    .for('update', { skipLocked: true });

  return db
    .update(jobs)
    .set({
      status: 'running',
      attempts: sql`${jobs.attempts} + 1`,
      lockedUntil: sql`now() + make_interval(secs => ${opts.leaseMs / 1000})`,
    })
    .where(inArray(jobs.id, ready))
    .returning();
}

/** Marks a claimed job as done. Guarded by attempts, so a worker whose lease expired can't overwrite a newer run. */
export async function completeJob(db: Database, job: Pick<Job, 'id' | 'attempts'>): Promise<void> {
  await db
    .update(jobs)
    .set({ status: 'completed', completedAt: sql`now()`, lockedUntil: null, lastError: null })
    .where(and(eq(jobs.id, job.id), eq(jobs.attempts, job.attempts), eq(jobs.status, 'running')));
}

/** Records a failure, then schedules a retry or gives up. Returns what happened. */
export async function failJob(
  db: Database,
  job: Pick<Job, 'id' | 'attempts' | 'maxAttempts'>,
  error: string,
  retryDelayMs: number,
): Promise<'retry' | 'dead'> {
  const outcome = job.attempts >= job.maxAttempts ? 'dead' : 'retry';
  await db
    .update(jobs)
    .set({
      status: outcome === 'dead' ? 'dead' : 'pending',
      lastError: error.slice(0, 1000),
      lockedUntil: null,
      runAt: sql`now() + make_interval(secs => ${retryDelayMs / 1000})`,
    })
    .where(and(eq(jobs.id, job.id), eq(jobs.attempts, job.attempts), eq(jobs.status, 'running')));
  return outcome;
}

/**
 * Exponential backoff with jitter: base, 2×base, 4×base... capped, ±20% random spread
 * so many failed jobs don't all retry at the same moment.
 */
export function retryDelayMs(attempt: number, baseMs: number, capMs = 5 * 60_000, random = Math.random): number {
  const exponential = Math.min(baseMs * 2 ** Math.max(attempt - 1, 0), capMs);
  return Math.round(exponential * (0.8 + random() * 0.4));
}
