import { sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { AppDeps } from '../app';

/**
 * /health/live  - the process is up (for restarts).
 * /health/ready - the process can serve traffic, i.e. the database answers (for load balancers).
 */
export const healthRoutes: FastifyPluginAsync<AppDeps> = async (app, { db }) => {
  app.get('/health/live', async () => ({ status: 'ok' }));

  app.get('/health/ready', async (_req, reply) => {
    try {
      await db.execute(sql`select 1`);
      return { status: 'ok' };
    } catch (err) {
      app.log.error({ err }, 'readiness check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
};
