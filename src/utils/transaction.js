import mongoose from 'mongoose';

/**
 * Runs fn(session) in a MongoDB transaction: every write inside either all
 * happen or none do (an order and its stock, a refund and its return).
 * Mongoose retries the whole function on transient errors, so fn must only
 * write to the database: no emails or payments inside, do those after.
 *
 *   const order = await withTransaction(async (session) => {
 *     await Product.updateOne(..., { session });
 *     return Order.create([...], { session });
 *   });
 */
export function withTransaction(fn) {
  return mongoose.connection.transaction((session) => fn(session));
}
