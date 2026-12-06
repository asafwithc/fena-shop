import Fastify, { type FastifyServerOptions } from 'fastify';
import type { Database } from '@fena/db';
import { registerErrorHandler } from './http';
import { customerRoutes } from './routes/customers';
import { healthRoutes } from './routes/health';
import { orderRoutes } from './routes/orders';
import { productRoutes } from './routes/products';

export interface AppDeps {
  db: Database;
}

/**
 * Builds the HTTP app without starting it, so tests can call `app.inject()`
 * against a real database without opening a port.
 */
export function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify({ bodyLimit: 100 * 1024, ...opts });

  registerErrorHandler(app);
  app.register(healthRoutes, deps);
  app.register(productRoutes, { ...deps, prefix: '/api' });
  app.register(orderRoutes, { ...deps, prefix: '/api' });
  app.register(customerRoutes, { ...deps, prefix: '/api' });

  return app;
}
