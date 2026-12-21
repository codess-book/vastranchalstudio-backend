import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { alertDeveloper } from '../services/alerts.js';
import { AppError } from '../utils/AppError.js';

/** Schemas use error codes as messages: z.string().min(1, 'FIELD_REQUIRED'). */
const CODE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Numbers the client needs to fill in the words, e.g. "under {{max}} letters".
 * A refine can send its own: .refine(fn, { message: 'NUMBER_BETWEEN', params: { min, max } }).
 */
function paramsOf(issue) {
  const params = { ...issue.params };
  if (issue.minimum !== undefined) params.min = Number(issue.minimum);
  if (issue.maximum !== undefined) params.max = Number(issue.maximum);
  return Object.keys(params).length ? params : undefined;
}

function fromZod(err) {
  const details = err.issues.map((issue) => ({
    field: issue.path.join('.'),
    code: CODE.test(issue.message) ? issue.message : 'INVALID_VALUE',
    message: CODE.test(issue.message) ? undefined : issue.message,
    params: paramsOf(issue),
  }));
  // The first problem leads, so a form can put it under the right field.
  const [first] = details;
  return AppError.validation(details, {
    code: first.code,
    field: first.field || undefined,
    params: first.params,
  });
}

/**
 * Converts known library errors into AppErrors so clients always get the
 * same error shape:
 *   { success: false, error: { code, message, field?, params?, details? }, requestId }
 */
function normalize(err) {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) return fromZod(err);

  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      field: e.path,
      code: 'INVALID_VALUE',
      message: e.message,
    }));
    return AppError.validation(details, { field: details[0]?.field });
  }

  if (err instanceof mongoose.Error.CastError) {
    return AppError.badRequest('INVALID_ID', `Invalid value for ${err.path}`, { field: err.path });
  }

  // Unique index violation, e.g. an email that is already registered.
  if (err?.code === 11000) {
    const fields = Object.keys(err.keyValue ?? {});
    return AppError.conflict('DUPLICATE', `${fields.join(', ') || 'Value'} already exists`, {
      field: fields[0],
      details: { fields },
    });
  }

  // Malformed JSON body or body over the size limit (from express.json()).
  if (err?.type === 'entity.parse.failed') {
    return AppError.badRequest('MALFORMED_JSON', 'Malformed JSON body');
  }
  if (err?.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }

  return null;
}

// Express recognises error middleware by its four arguments: keep `_next`.
export function errorHandler(err, req, res, _next) {
  const known = normalize(err);

  if (known) {
    // A service we depend on failed (502): keep its reason for whoever reads the logs.
    const level = known.statusCode >= 500 ? 'error' : 'warn';
    req.log[level](
      { code: known.code, statusCode: known.statusCode, err: known.cause },
      known.message,
    );
  } else {
    req.log.error({ err }, 'Unhandled error');
  }
  // A bug, or a service we need (Razorpay, email) failing: tell the developer.
  if (!known || known.statusCode >= 500) {
    alertDeveloper(
      known ? `Service problem: ${known.code}` : 'Error on the server',
      known?.cause ?? err,
      {
        Request: `${req.method} ${req.originalUrl.split('?')[0]}`,
        'Request id': req.id,
      },
    );
  }

  const error = known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
  const body = {
    success: false,
    error: { code: error.code, message: error.message },
    requestId: req.id,
  };
  if (error.field) body.error.field = error.field;
  if (error.params) body.error.params = error.params;
  if (error.details) body.error.details = error.details;
  // Stack traces help locally but must never reach real users.
  if (!known && !env.isProd) body.error.stack = err?.stack;

  res.status(error.statusCode).json(body);
}
