import { type Database, emails } from '@fena/db';

export interface OutgoingEmail {
  /** Lets a retried job be recognised, like an idempotency key at a real provider. */
  jobId: string;
  orderId: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(email: OutgoingEmail): Promise<void>;
}

/**
 * Stands in for an email provider (SES, Postmark...). It fails a configurable share
 * of sends with a temporary error to show the retry logic working. Delivered emails
 * are stored in the `emails` table so they can be viewed in the app.
 */
export class SimulatedMailer implements Mailer {
  constructor(
    private readonly db: Database,
    private readonly failureRate: number,
    private readonly random: () => number = Math.random,
  ) {}

  async send(email: OutgoingEmail): Promise<void> {
    if (this.random() < this.failureRate) {
      throw new Error('Simulated mail server error: 421 Service temporarily unavailable');
    }
    // Same job sent twice (e.g. worker crashed before recording success): store it once.
    await this.db.insert(emails).values(email).onConflictDoNothing({ target: emails.jobId });
  }
}
