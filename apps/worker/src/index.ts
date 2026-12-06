import { sql } from 'drizzle-orm';
import { createDb, requireDatabaseUrl } from '@fena/db';

// The worker runs everything that must happen without an incoming API request:
// order expiry, confirmation emails and refund processing (added in Phase 4).
// It is a separate process so it can be scaled and restarted independently of the API.

const { db, close } = createDb(requireDatabaseUrl(), { max: 5 });

await db.execute(sql`select 1`);
console.log('[worker] connected to database, waiting for jobs');

let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[worker] ${signal} received, shutting down`);
    await close();
    process.exit(0);
  });
}

// Keep the process alive until job handlers are registered in Phase 4.
setInterval(() => {}, 60_000);
