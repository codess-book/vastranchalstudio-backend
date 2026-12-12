/**
 * Adds the store owner (super admin) and prints a link where they choose
 * their own password, so no password is ever typed into a terminal or saved
 * in shell history. Use it once for the first owner, or to send a fresh link
 * to someone invited who lost theirs.
 *
 *   npm run create-owner -- --name "Neha Kapoor" --email neha@example.com
 *
 * In production run it from the hosting platform's shell: it uses the same
 * environment variables as the API.
 */
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { AdminUser } from '../src/modules/admin/adminUser.model.js';
import { INVITE_DAYS } from '../src/modules/admin/team.service.js';
import { hashToken, newToken } from '../src/utils/crypto.js';
import { email as emailSchema } from '../src/utils/schemas.js';

/* eslint-disable no-console */
const { values } = parseArgs({
  options: { name: { type: 'string' }, email: { type: 'string' } },
});

const input = z
  .object({ name: z.string().trim().min(2, 'name is required'), email: emailSchema })
  .safeParse(values);
if (!input.success) {
  console.error('Usage: npm run create-owner -- --name "Full Name" --email owner@example.com');
  process.exit(1);
}
const { name, email } = input.data;

await connectDatabase();
try {
  const existing = await AdminUser.findOne({ email });
  if (existing && existing.status !== 'invited') {
    console.error(
      `${email} has already joined (${existing.status}). To change a password, use ` +
        '"Forgot password" on the admin sign-in page.',
    );
    process.exitCode = 1;
  } else {
    const token = newToken();
    const invite = {
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
      sentAt: new Date(),
    };
    if (existing) {
      Object.assign(existing, { name, role: 'super_admin', invite });
      await existing.save();
    } else {
      await AdminUser.create({ name, email, role: 'super_admin', status: 'invited', invite });
    }
    console.log(`\nOwner ${name} <${email}> is ready.`);
    console.log(`Open this link to choose the password (valid ${INVITE_DAYS} days, works once):\n`);
    console.log(`  ${env.adminUrl}/invite#${token}\n`);
  }
} finally {
  await disconnectDatabase();
}
