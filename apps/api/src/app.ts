import Fastify, { type FastifyServerOptions } from 'fastify';
import type { Database } from '@fena/db';
import { healthRoutes } from './routes/health';
import { productRoutes } from './routes/products';

export interface AppDeps {
  db: Database;
}

/**
 * Builds the HTTP app without starting it, so tests can call `app.inject()`
 * against a real database without opening a port.
 */
export function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  app.register(healthRoutes, deps);
  app.register(productRoutes, { ...deps, prefix: '/api' });

  return app;
}
