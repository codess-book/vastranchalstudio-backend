/**
 * Clears test orders and test shoppers before the shop opens:
 *
 *   npm run launch:clean                                   only shows the list
 *   npm run launch:clean -- --delete                       deletes, after asking
 *   npm run launch:clean -- --delete --keep a@x.com,b@y.com   keeps these shoppers
 *                                                          and everything of theirs
 *
 * Removed: orders, returns, shopper accounts and sign-ins, contact messages,
 * reviews, back-in-stock requests and the admin bell. Pieces those orders held
 * go back to stock (not those a return already put back). Products still
 * wearing a sample photo become drafts, so nobody can buy them. Invoice numbers
 * restart from 1 only when no order is left.
 * Never touched: the team, settings, categories, website content, coupons.
 *
 * Run npm run backup first: this cannot be undone.
 */
import { parseArgs } from 'node:util';
import { ask, openDatabase } from './lib/database.js';

/* eslint-disable no-console */
const { values } = parseArgs({
  options: { delete: { type: 'boolean', default: false }, keep: { type: 'string', default: '' } },
});
const keep = values.keep
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);

const { client, db } = await openDatabase();
const col = (name) => db.collection(name);
try {
  const kept = await col('customers')
    .find({ email: { $in: keep } }, { projection: { email: 1 } })
    .toArray();
  const missing = keep.filter((email) => !kept.some((c) => c.email === email));
  if (missing.length) throw new Error(`No shopper with this email: ${missing.join(', ')}`);
  const keptIds = kept.map((c) => c._id);

  const orders = await col('orders')
    .find({ customer: { $nin: keptIds } })
    .sort({ createdAt: 1 })
    .toArray();
  const customers = await col('customers')
    .find({ _id: { $nin: keptIds } }, { projection: { name: 1, email: 1, createdAt: 1 } })
    .toArray();
  const samples = await col('products')
    .find({ status: 'active', 'images.publicId': /\/sample\// }, { projection: { name: 1 } })
    .toArray();

  const restocked = new Set(
    (await col('returns').find({ restocked: true }).toArray()).map((r) => String(r.item.line)),
  );

  const date = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '-');
  console.log(`ORDERS TO DELETE (${orders.length})`);
  for (const o of orders)
    console.log(
      `  ${o.number}  ${date(o.createdAt)}  ${o.contact?.name}  ₹${o.totals?.total}  ` +
        `${o.payment?.method}/${o.payment?.status}  ${o.status}`,
    );
  console.log(`\nSHOPPERS TO DELETE (${customers.length})`);
  for (const c of customers) console.log(`  ${c.email}  ${c.name}  since ${date(c.createdAt)}`);
  if (kept.length) console.log(`\nKEPT: ${kept.map((c) => c.email).join(', ')}`);

  // Everything else that goes with them. A kept shopper's own rows stay.
  const others = {
    returns: { customer: { $nin: keptIds } },
    customersessions: { customer: { $nin: keptIds } },
    customerloginattempts: {},
    contactmessages: { customer: { $nin: keptIds } },
    reviews: {}, // They carry only a name, so all of them go.
    stockalerts: { customer: { $nin: keptIds } },
    notifications: {},
  };
  console.log('\nALSO DELETED');
  for (const [name, filter] of Object.entries(others))
    console.log(`  ${String(await col(name).countDocuments(filter)).padStart(5)}  ${name}`);
  console.log(`\nPRODUCTS WITH A SAMPLE PHOTO → DRAFT (${samples.length})`);
  for (const p of samples) console.log(`  ${p.name}`);

  if (!values.delete) {
    console.log('\nNothing was changed. To really do this: npm run launch:clean -- --delete');
  } else {
    const phrase = `DELETE ${orders.length} ORDERS`;
    const typed = await ask(`\nBackup taken? This cannot be undone. Type "${phrase}" to go on: `);
    if (typed !== phrase) {
      console.log('Stopped. Nothing was changed.');
    } else {
      const session = client.startSession();
      await session.withTransaction(async () => {
        // Cancelled orders and finished returns already gave their pieces back.
        for (const o of orders.filter((x) => !x.stockReturned)) {
          for (const line of o.items) {
            if (restocked.has(String(line._id))) continue;
            await col('products').updateOne(
              { _id: line.product, 'sizes.size': line.size },
              { $inc: { 'sizes.$.stock': line.quantity } },
              { session },
            );
          }
        }
        await col('orders').deleteMany({ _id: { $in: orders.map((o) => o._id) } }, { session });
        await col('customers').deleteMany(
          { _id: { $in: customers.map((c) => c._id) } },
          { session },
        );
        for (const [name, filter] of Object.entries(others))
          await col(name).deleteMany(filter, { session });
        await col('products').updateMany(
          {},
          { $set: { rating: { average: 0, count: 0 } } },
          { session },
        );
        await col('products').updateMany(
          { _id: { $in: samples.map((p) => p._id) } },
          { $set: { status: 'draft' } },
          { session },
        );
        if (!(await col('orders').findOne({}, { session })))
          await col('counters').deleteMany({ _id: /^invoice-/ }, { session });
      });
      await session.endSession();
      console.log('\nDone. Open the admin and check the dashboard shows 0 orders.');
    }
  }
} catch (err) {
  console.error(`\nSTOPPED, nothing was changed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await client.close();
}
