import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';
import { OrderError } from '@fena/orders';

/** Every error response has this shape: { error: { code, message, details? } }. */
export class ValidationError extends Error {
  constructor(readonly issues: { path: string; message: string }[]) {
    super('Invalid request');
  }
}

/** Parses untrusted input with a zod schema, throwing a 400 on failure. */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ValidationError(
      result.error.issues.map((i) => ({ path: i.path.join('.') || '(root)', message: i.message })),
    );
  }
  return result.data;
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof OrderError) {
      return reply.code(err.httpStatus).send({
        error: { code: err.code, message: err.message, ...(err.details && { details: err.details }) },
      });
    }
    if (err instanceof ValidationError) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: err.message, details: err.issues } });
    }
    // Malformed JSON and similar errors raised by Fastify itself.
    if ('statusCode' in err && err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: { code: 'INVALID_REQUEST', message: err.message } });
    }
    // Anything else is a bug or an outage: log the details, return a generic message.
    req.log.error({ err }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' } });
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }),
  );
}
