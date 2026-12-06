import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { lookupCustomer } from '@fena/orders';
import type { AppDeps } from '../app';
import { parse } from '../http';

const lookupBody = z.object({
  email: z.string().trim().min(1, 'Email is required').pipe(z.email('Enter a valid email address')),
});

export const customerRoutes: FastifyPluginAsync<AppDeps> = async (app, { db }) => {
  /**
   * POST rather than GET so the email isn't written to URLs, proxies and access logs.
   * Returns 422 CUSTOMER_NOT_FOUND for unknown emails, the same error as order creation.
   */
  app.post('/customers/lookup', async (req) => lookupCustomer(db, parse(lookupBody, req.body).email));
};
