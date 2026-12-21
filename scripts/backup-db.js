/**
 * Saves the whole database into one folder on this computer:
 *
 *   npm run backup
 *
 * It asks for the database address (hidden while pasted). The folder holds one
 * compressed file per collection and manifest.json with the counts, and is
 * read back and counted before the script says it worked. Everything is read
 * as it was at one moment, so orders and stock always match.
 *
 * The files hold customers' names, phones and addresses: keep them private,
 * never in Git, WhatsApp or a shared folder. Nothing in the database changes.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import mongoose from 'mongoose';
import { openDatabase } from './lib/database.js';

/* eslint-disable no-console */
const { EJSON } = mongoose.mongo.BSON;
const { client, db } = await openDatabase();

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const root = process.env.BACKUP_DIR || join(homedir(), 'vastranchal-backups');
const dir = join(root, `${db.databaseName}-${stamp}`);
await mkdir(dir, { recursive: true });

async function countLines(file) {
  let n = 0;
  const lines = createInterface({ input: createReadStream(file).pipe(createGunzip()) });
  for await (const line of lines) if (line) n += 1;
  return n;
}

const session = client.startSession({ snapshot: true });
try {
  const names = (await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((name) => !name.startsWith('system.'))
    .sort();
  const collections = {};
  for (const name of names) {
    const file = join(dir, `${name}.jsonl.gz`);
    let saved = 0;
    const lines = async function* lines() {
      for await (const doc of db.collection(name).find({}, { session })) {
        saved += 1;
        yield `${EJSON.stringify(doc, { relaxed: false })}\n`;
      }
    };
    await pipeline(Readable.from(lines()), createGzip(), createWriteStream(file));
    const inFile = await countLines(file);
    if (inFile !== saved) throw new Error(`${name}: ${saved} read but ${inFile} in the file`);
    collections[name] = saved;
    console.log(`${String(saved).padStart(7)}  ${name}`);
  }
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({ database: db.databaseName, at: new Date(), collections }, null, 2),
  );
  console.log(`\nBackup done and checked: ${dir}`);
} catch (err) {
  console.error(`\nBACKUP FAILED, do not rely on ${dir}\n${err.message}`);
  process.exitCode = 1;
} finally {
  await session.endSession();
  await client.close();
}
