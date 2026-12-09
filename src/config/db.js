import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

// Strips query operators ($gt, $ne...) from filter objects built from user
// input, which blocks NoSQL-injection attacks such as { password: { $ne: '' } }.
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);

/** host/database only: never log credentials. */
function describe(uri) {
  try {
    const { host, pathname } = new URL(uri);
    return `${host}${pathname || '/'}`;
  } catch {
    return '[unparseable URI]';
  }
}

export async function connectDatabase() {
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
  mongoose.connection.on('error', (err) => logger.error({ err }, 'MongoDB connection error'));

  await mongoose.connect(env.mongoUri, {
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 20,
  });

  logger.info(`MongoDB connected -> ${describe(env.mongoUri)}`);

  // Orders, stock and payments need multi-document transactions, which only
  // work on a replica set. Atlas always is one; local MongoDB must be set up.
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName) {
    const message =
      'MongoDB is not a replica set: transactions (orders, stock, payments) will fail. ' +
      'Enable replication (replSetName: rs0) and add ?replicaSet=rs0 to MONGODB_URI.';
    if (env.isProd) throw new Error(message);
    logger.warn(message);
  }
}

export async function disconnectDatabase() {
  await mongoose.connection.close();
  logger.info('MongoDB connection closed');
}

export function isDatabaseReady() {
  return mongoose.connection.readyState === 1;
}
