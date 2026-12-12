import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

/**
 * Uses the MongoDB already installed on a Windows laptop when there is one
 * (the Windows download is nearly 900 MB); elsewhere, like CI, the package
 * downloads its own. MONGOMS_SYSTEM_BINARY overrides both.
 */
function localMongod() {
  if (process.env.MONGOMS_SYSTEM_BINARY) return process.env.MONGOMS_SYSTEM_BINARY;
  if (process.platform !== 'win32') return undefined;
  const root = 'C:/Program Files/MongoDB/Server';
  if (!existsSync(root)) return undefined;
  const newest = readdirSync(root)
    .filter((version) => existsSync(path.join(root, version, 'bin/mongod.exe')))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  return newest ? path.join(root, newest, 'bin/mongod.exe') : undefined;
}

/** One in-memory replica set for the whole run; its address goes to every test file. */
export default async function setup(project) {
  const systemBinary = localMongod();
  if (systemBinary) process.env.MONGOMS_SYSTEM_BINARY_VERSION_CHECK ??= '0';
  const replSet = await MongoMemoryReplSet.create({
    binary: systemBinary ? { systemBinary } : undefined,
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  project.provide('mongoUri', replSet.getUri());
  return () => replSet.stop();
}
