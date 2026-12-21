import readline from 'node:readline';
import mongoose from 'mongoose';

/* eslint-disable no-console */
const { MongoClient } = mongoose.mongo;

/** Asks in the terminal. hidden: what is typed or pasted is not shown. */
export function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (hidden) {
      const write = rl._writeToOutput.bind(rl);
      let asked = false;
      rl._writeToOutput = (text) => {
        if (!asked) write(text);
        asked = true;
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) console.log('');
      resolve(answer.trim());
    });
  });
}

/**
 * Connects to the database whose address is pasted when asked (or given in
 * TARGET_MONGODB_URI). It is deliberately not read from .env, so a script can
 * never quietly work on a different database than the person thinks, and it is
 * never printed, saved or left in the terminal's history.
 */
export async function openDatabase() {
  const uri =
    process.env.TARGET_MONGODB_URI ||
    (await ask('Paste the MongoDB address (it stays hidden), then Enter: ', { hidden: true }));
  if (!/^mongodb(\+srv)?:\/\/[^/]+\/[^/?]+/.test(uri)) {
    console.error('That is not a MongoDB address with a database name at the end.');
    process.exit(1);
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
  try {
    await client.connect();
  } catch (err) {
    console.error(`Could not connect: ${err.message.replace(/\/\/[^@]*@/g, '//***@')}`);
    process.exit(1);
  }
  const db = client.db();
  const host = client.options.hosts?.[0]?.toString() ?? client.options.srvHost ?? '';
  console.log(`\nDatabase: ${db.databaseName}  (${client.options.srvHost ?? host})\n`);
  return { client, db };
}
