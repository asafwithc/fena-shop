import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createOrder, getOrder, listOrderEmails, listOrders, payOrder, quoteOrder, requestRefund } from '@fena/orders';
import type { AppDeps } from '../app';
import { parse } from '../http';

// Request shapes are validated here; business rules (stock, coupons, currency...) live in @fena/orders.
const orderInput = z.object({
  email: z.string().trim().min(1, 'Email is required').pipe(z.email('Enter a valid email address')),
  items: z
    .array(z.object({ productId: z.string().min(1).max(100), quantity: z.number() }))
    .min(1, 'Add at least one product')
    .max(100),
  couponCode: z.string().max(50).nullish(),
});

const listQuery = z.object({
  email: z.string().max(320).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.coerce.number().int().positive().optional(),
});

const idParams = z.object({ id: z.string() });

const paymentBody = z.object({ outcome: z.enum(['succeeded', 'failed']) });
const idempotencyHeader = z.string().min(8).max(100).optional();

export const orderRoutes: FastifyPluginAsync<AppDeps> = async (app, { db }) => {
  /** Prices a basket without creating an order (checkout preview). */
  app.post('/orders/quote', async (req) => quoteOrder(db, parse(orderInput, req.body)));

  app.post('/orders', async (req, reply) => {
    const order = await createOrder(db, parse(orderInput, req.body));
    return reply.code(201).header('location', `/api/orders/${order.id}`).send(order);
  });

  app.get('/orders', async (req) => listOrders(db, parse(listQuery, req.query)));

  app.get('/orders/:id', async (req) => getOrder(db, parse(idParams, req.params).id));

  /** Emails sent for the order by the simulated mailer, so they can be viewed in the app. */
  app.get('/orders/:id/emails', async (req) => {
    const { id } = parse(idParams, req.params);
    await getOrder(db, id); // 404 for unknown orders
    return listOrderEmails(db, id);
  });

  /** Simulates a payment attempt. Send an Idempotency-Key header to make retries safe. */
  app.post('/orders/:id/payments', async (req) => {
    const { id } = parse(idParams, req.params);
    const { outcome } = parse(paymentBody, req.body);
    const idempotencyKey = parse(idempotencyHeader, req.headers['idempotency-key']);
    return payOrder(db, id, { outcome, idempotencyKey });
  });

  app.post('/orders/:id/refund', async (req, reply) => {
    const order = await requestRefund(db, parse(idParams, req.params).id);
    return reply.code(202).send(order); // accepted: the worker completes it
  });
};
