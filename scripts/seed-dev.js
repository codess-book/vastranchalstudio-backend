/**
 * Sample data for development only: the store owner's local login, which
 * the admin's sign-in page offers in development. Safe to run again: it
 * resets this account and leaves everyone else alone. Add staff and
 * managers from the Team page (that tests invites too).
 *
 *   npm run seed:dev
 *
 * Refuses to touch production or any Atlas database. Later sections add
 * their sample products, orders and content here.
 */
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { AdminUser } from '../src/modules/admin/adminUser.model.js';
import { hashPassword } from '../src/utils/crypto.js';

/* eslint-disable no-console */
if (!env.isDev || env.mongoUri.startsWith('mongodb+srv://')) {
  console.error('seed:dev only runs with NODE_ENV=development on a local database.');
  process.exit(1);
}

// The store owner's local login (also the admin's dev sign-in button).
// Staff and managers are added from the Team page, to test invites.
const TEAM = [
  {
    name: 'Neeru Bhadoria',
    email: 'owner@vastranchal.in',
    role: 'super_admin',
    password: 'Owner@1234',
  },
];

await connectDatabase();
try {
  let owner;
  for (const { password, status = 'active', ...person } of TEAM) {
    await AdminUser.deleteOne({ email: person.email });
    const member = await AdminUser.create({
      ...person,
      status,
      ...(password && { passwordHash: await hashPassword(password), joinedAt: new Date() }),
      // Its link was never sent, so the invited person just shows as invited.
      ...(status === 'invited' && { invite: { sentAt: new Date() } }),
      invitedBy: owner?._id,
    });
    owner ??= member;
  }
  console.log(
    `Seeded ${TEAM.length} team members into ${new URL(env.mongoUri).pathname.slice(1)}.`,
  );
} finally {
  await disconnectDatabase();
}
