import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Customer } from '../src/modules/account/customer.model.js';
import { CustomerSession } from '../src/modules/account/customerSession.model.js';
import { outbox } from '../src/services/email/index.js';
import { AppError } from '../src/utils/AppError.js';
import { app } from './helpers/admin.js';

// Google's signature check is Google's library's job; here we decide what it answers.
vi.mock('../src/services/google/index.js', () => ({
  googleEnabled: () => true,
  verifyGoogleCredential: vi.fn(),
}));
const { verifyGoogleCredential } = await import('../src/services/google/index.js');

const URL = '/api/v1/account';
const shop = () => request.agent(app).set('Origin', 'http://localhost:5173');
const CREDENTIAL = 'eyJhbGciOiJSUzI1NiJ9.a-google-id-token.signature';

const googleSays = (extra = {}) =>
  verifyGoogleCredential.mockResolvedValue({
    googleId: '1170000000000000001',
    email: 'priya@gmail.test',
    emailVerified: true,
    name: 'Priya Verma',
    ...extra,
  });

const continueWithGoogle = (agent = shop()) =>
  agent.post(`${URL}/google`).send({ credential: CREDENTIAL });

describe('continue with Google', () => {
  beforeEach(() => {
    verifyGoogleCredential.mockReset();
    googleSays();
  });

  it('makes a new account the first time and signs in the same one after', async () => {
    const agent = shop();
    const first = await continueWithGoogle(agent);
    expect(first.status).toBe(200);
    expect(first.body.data.user).toMatchObject({
      name: 'Priya Verma',
      email: 'priya@gmail.test',
      hasPassword: false,
      hasGoogle: true,
    });
    expect(first.headers['set-cookie'][0]).toMatch(/^vs_session=/);
    expect(verifyGoogleCredential).toHaveBeenCalledWith(CREDENTIAL);
    expect((await agent.get(`${URL}/me`)).body.data.user.email).toBe('priya@gmail.test');

    // Google changed the email: still the same account, found by Google's id.
    googleSays({ email: 'priya.new@gmail.test' });
    const again = await continueWithGoogle();
    expect(again.body.data.user.id).toBe(first.body.data.user.id);
    expect(await Customer.countDocuments()).toBe(1);
  });

  it('links an account whose email was confirmed and keeps its password', async () => {
    const agent = shop();
    await agent
      .post(`${URL}/register`)
      .send({ name: 'Priya', email: 'priya@gmail.test', password: 'her own password' });
    // She clicked the "confirm your email" link.
    const token = outbox[0].text.match(/#([\w-]+)/)[1];
    await shop().post(`${URL}/email/verify`).send({ token });

    const res = await continueWithGoogle();
    expect(res.body.data.user).toMatchObject({ hasPassword: true, hasGoogle: true });
    expect((await agent.get(`${URL}/me`)).body.data.user).not.toBeNull();
    const login = await shop()
      .post(`${URL}/login`)
      .send({ email: 'priya@gmail.test', password: 'her own password' });
    expect(login.status).toBe(200);
  });

  it('takes over an account someone made with her email: their password stops working', async () => {
    const squatter = shop();
    await squatter
      .post(`${URL}/register`)
      .send({ name: 'Not Priya', email: 'priya@gmail.test', password: 'the squatter password' });

    const res = await continueWithGoogle();
    expect(res.body.data.user).toMatchObject({ hasPassword: false, hasGoogle: true });
    expect((await squatter.get(`${URL}/me`)).body.data.user).toBeNull();
    expect(await CustomerSession.countDocuments()).toBe(1); // only Priya's
    const login = await shop()
      .post(`${URL}/login`)
      .send({ email: 'priya@gmail.test', password: 'the squatter password' });
    expect(login.status).toBe(401);
  });

  it('refuses an unverified Google email, a bad token and a blocked account', async () => {
    googleSays({ emailVerified: false });
    const unverified = await continueWithGoogle();
    expect(unverified.status).toBe(401);
    expect(unverified.body.error.code).toBe('GOOGLE_EMAIL_UNVERIFIED');

    verifyGoogleCredential.mockRejectedValue(
      AppError.unauthorized('GOOGLE_SIGN_IN_FAILED', 'Google sign-in did not work'),
    );
    const bad = await continueWithGoogle();
    expect(bad.body.error.code).toBe('GOOGLE_SIGN_IN_FAILED');

    const empty = await shop().post(`${URL}/google`).send({});
    expect(empty.status).toBe(422);

    googleSays();
    await continueWithGoogle();
    await Customer.updateOne({}, { status: 'blocked' });
    const blocked = await continueWithGoogle();
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_BLOCKED');
  });

  it('lets a Google account set a password and then sign in with it too', async () => {
    const agent = shop();
    await continueWithGoogle(agent);
    await agent.post(`${URL}/me/password`).send({ password: 'now with a password' });
    const login = await shop()
      .post(`${URL}/login`)
      .send({ email: 'priya@gmail.test', password: 'now with a password' });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toMatchObject({ hasPassword: true, hasGoogle: true });
  });
});
