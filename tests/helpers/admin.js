import request from 'supertest';
import { createApp } from '../../src/app.js';
import { AdminUser } from '../../src/modules/admin/adminUser.model.js';
import { hashPassword } from '../../src/utils/crypto.js';

export const app = createApp();
export const ADMIN_ORIGIN = 'http://localhost:5174';
export const PASSWORD = 'correct horse saree';

/** A team member straight in the database (active, with PASSWORD, unless told otherwise). */
export async function addMember({
  name = 'Neha Kapoor',
  email = 'owner@shop.test',
  role = 'super_admin',
  status = 'active',
  password = PASSWORD,
} = {}) {
  return AdminUser.create({
    name,
    email,
    role,
    status,
    ...(password && { passwordHash: await hashPassword(password) }),
  });
}

/** A browser on the admin site: keeps cookies and sends the admin Origin. */
export const browser = () => request.agent(app).set('Origin', ADMIN_ORIGIN);

/** A signed-in browser for this member. */
export async function signedIn(member, password = PASSWORD) {
  const agent = browser();
  const res = await agent.post('/api/v1/admin/auth/login').send({ email: member.email, password });
  if (res.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(res.body)}`);
  return agent;
}

/** The token from the newest emailed link (after the #). */
export const tokenFrom = (email) => email.text.match(/#([\w-]+)/)[1];

/** A photo as if uploaded to the test Cloudinary folder. */
export const photo = (name = 'one', folder = 'categories') => ({
  url: `https://res.cloudinary.com/test-cloud/image/upload/v1/vastranchal/test/${folder}/${name}.webp`,
  publicId: `vastranchal/test/${folder}/${name}`,
  alt: '',
  width: 1200,
  height: 1600,
});
