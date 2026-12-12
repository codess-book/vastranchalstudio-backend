import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, inject } from 'vitest';

// A database of its own per test file, so files can run in parallel.
// Set before anything imports src/config/env.js.
const base = inject('mongoUri');
const dbName = `test_${randomUUID().slice(0, 8)}`;
process.env.MONGODB_URI = base.replace(/\/(\?|$)/, `/${dbName}$1`);

beforeAll(async () => {
  const { connectDatabase } = await import('../../src/config/db.js');
  await connectDatabase();
  // Unique indexes must exist before tests rely on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
});

afterEach(async () => {
  const { clearOutbox } = await import('../../src/services/email/index.js');
  clearOutbox();
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
