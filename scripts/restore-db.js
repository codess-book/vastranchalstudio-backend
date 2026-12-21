/**
 * Puts a backup (npm run backup) into an EMPTY database:
 *
 *   npm run backup:restore -- "C:\Users\you\vastranchal-backups\<folder>"
 *
 * It refuses a database that already holds anything, so it can never write
 * over live orders. To recover: make a new database, restore into it, look at
 * it, then point the API's MONGODB_URI there. Indexes are made by the API when
 * it starts.
 */
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import mongoose from 'mongoose';
import { openDatabase } from './lib/database.js';

/* eslint-disable no-console */
const { EJSON } = mongoose.mongo.BSON;
const dir = process.argv[2];
if (!dir) {
  console.error('Usage: npm run backup:restore -- "<backup folder>"');
  process.exit(1);
}
const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
const { client, db } = await openDatabase();
try {
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (!name.startsWith('system.') && (await db.collection(name).findOne())) {
      throw new Error(`"${db.databaseName}" already holds data (${name}). Use an empty database.`);
    }
  }
  for (const [name, expected] of Object.entries(manifest.collections)) {
    const lines = createInterface({
      input: createReadStream(join(dir, `${name}.jsonl.gz`)).pipe(createGunzip()),
    });
    let batch = [];
    const save = async () => {
      if (batch.length) await db.collection(name).insertMany(batch);
      batch = [];
    };
    for await (const line of lines) {
      if (line) batch.push(EJSON.parse(line, { relaxed: false }));
      if (batch.length === 500) await save();
    }
    await save();
    const now = await db.collection(name).countDocuments();
    if (now !== expected) throw new Error(`${name}: ${expected} in the backup, ${now} restored`);
    console.log(`${String(now).padStart(7)}  ${name}`);
  }
  console.log('\nRestored and counted.');
} catch (err) {
  console.error(`\nRESTORE FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.close();
}
