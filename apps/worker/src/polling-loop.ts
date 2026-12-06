import type { Logger } from 'pino';

/**
 * Runs `tick` repeatedly. When a tick reports it did work, the next one starts at
 * once (to drain a backlog); otherwise it waits `intervalMs`. `stop()` wakes it
 * from the wait and resolves once the current tick has finished.
 */
export class PollingLoop {
  private running = false;
  private done: Promise<void> = Promise.resolve();
  private wake: (() => void) | null = null;

  constructor(
    private readonly name: string,
    private readonly tick: () => Promise<boolean>,
    private readonly intervalMs: number,
    private readonly log: Logger,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.done = this.loop();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.done;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      let didWork = false;
      try {
        didWork = await this.tick();
      } catch (err) {
        // e.g. the database is briefly unreachable: log, wait, try again.
        this.log.error({ err, loop: this.name }, 'loop iteration failed');
      }
      if (!didWork && this.running) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, this.intervalMs);
          this.wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        this.wake = null;
      }
    }
  }
}
