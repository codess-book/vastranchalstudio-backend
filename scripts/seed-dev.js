/**
 * Sample data for development only: the demo team the admin's sign-in page
 * offers in development (owner, manager, staff), plus one turned-off and
 * one invited person to show those states. Safe to run again: it resets
 * these accounts and leaves everyone else alone.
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

// The same demo logins as the admin's sign-in page (development only).
const TEAM = [
  {
    name: 'Neha Kapoor',
    email: 'owner@vastranchal.in',
    role: 'super_admin',
    password: 'Owner@1234',
  },
  {
    name: 'Riya Mehta',
    email: 'manager@vastranchal.in',
    role: 'manager',
    password: 'Manager@1234',
  },
  { name: 'Aman Verma', email: 'staff@vastranchal.in', role: 'staff', password: 'Staff@1234' },
  {
    name: 'Karan Joshi',
    email: 'former@vastranchal.in',
    role: 'staff',
    password: 'Former@1234',
    status: 'deactivated',
  },
  { name: 'Pooja Sharma', email: 'pooja.packing@gmail.com', role: 'staff', status: 'invited' },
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
