import { beforeEach, describe, expect, it } from 'vitest';
import { Activity } from '../src/modules/activity/activity.model.js';
import { AdminSession } from '../src/modules/admin/adminSession.model.js';
import { AdminUser } from '../src/modules/admin/adminUser.model.js';
import { outbox } from '../src/services/email/index.js';
import * as team from '../src/modules/admin/team.service.js';
import { addMember, signedIn, tokenFrom } from './helpers/admin.js';

const TEAM = '/api/v1/admin/team';

describe('team (owners only)', () => {
  let owner;
  let ownerBrowser;
  beforeEach(async () => {
    owner = await addMember();
    ownerBrowser = await signedIn(owner);
  });

  it('lists everyone: active first, owners first, and marks you', async () => {
    await addMember({
      name: 'Zoya Off',
      email: 'off@shop.test',
      role: 'staff',
      status: 'deactivated',
    });
    await addMember({ name: 'Aman Verma', email: 'aman@shop.test', role: 'staff' });
    await addMember({ name: 'Riya Mehta', email: 'riya@shop.test', role: 'manager' });
    const res = await ownerBrowser.get(TEAM);
    expect(res.status).toBe(200);
    expect(res.body.data.members.map((m) => m.name)).toEqual([
      'Neha Kapoor',
      'Riya Mehta',
      'Aman Verma',
      'Zoya Off',
    ]);
    expect(res.body.data.ownerCount).toBe(1);
    expect(res.body.data.members[0]).toMatchObject({ isMe: true, status: 'active' });
    // Secrets never leave the server.
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenHash/);
  });

  it('managers and staff may not open it', async () => {
    const manager = await addMember({ email: 'riya@shop.test', role: 'manager' });
    const res = await (await signedIn(manager)).get(TEAM);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('TEAM_OWNER_ONLY');
  });

  it('invites: emails a link and records who added them', async () => {
    const res = await ownerBrowser
      .post(TEAM)
      .send({ name: '  Aman   Verma ', email: 'Aman@Shop.test', role: 'staff' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      name: 'Aman Verma',
      email: 'aman@shop.test',
      role: 'staff',
      status: 'invited',
      addedBy: { id: owner.id, name: 'Neha Kapoor' },
      isMe: false,
    });
    expect(res.body.data.invitedAt).toBeTruthy();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe('aman@shop.test');
    expect(await Activity.countDocuments({ action: 'team.invited' })).toBe(1);
  });

  it('keeps names as plain text in the email', async () => {
    await ownerBrowser
      .post(TEAM)
      .send({ name: 'Aman <b>Bold</b>', email: 'aman@shop.test', role: 'manager' });
    expect(outbox[0].html).toContain('Aman &lt;b&gt;Bold&lt;/b&gt;'.split(' ')[0]);
    expect(outbox[0].html).not.toContain('<b>Bold</b>');
    expect(outbox[0].text).toContain('as Manager');
  });

  it('refuses a bad invite with field codes', async () => {
    const res = await ownerBrowser.post(TEAM).send({ name: 'A', email: 'nope', role: 'boss' });
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d) => [d.field, d.code])).toEqual([
      ['name', 'MEMBER_NAME_REQUIRED'],
      ['email', 'EMAIL_FORMAT'],
      ['role', 'ROLE_REQUIRED'],
    ]);
  });

  it('refuses an email already on the team, saying who has it', async () => {
    await addMember({
      name: 'Karan Joshi',
      email: 'karan@shop.test',
      role: 'staff',
      status: 'deactivated',
    });
    const off = await ownerBrowser
      .post(TEAM)
      .send({ name: 'K J', email: 'karan@shop.test', role: 'staff' });
    expect(off.status).toBe(409);
    expect(off.body.error).toMatchObject({
      code: 'MEMBER_EMAIL_TURNED_OFF',
      field: 'email',
      params: { name: 'Karan Joshi' },
    });
    const taken = await ownerBrowser
      .post(TEAM)
      .send({ name: 'Me', email: owner.email, role: 'staff' });
    expect(taken.body.error.code).toBe('MEMBER_EMAIL_TAKEN');
  });

  it('changes a role, which applies from their next click', async () => {
    const riya = await addMember({ email: 'riya@shop.test', role: 'manager' });
    const riyaBrowser = await signedIn(riya);
    const res = await ownerBrowser.patch(`${TEAM}/${riya.id}`).send({ role: 'super_admin' });
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe('super_admin');
    expect((await riyaBrowser.get(TEAM)).status).toBe(200);
    const entry = await Activity.findOne({ action: 'team.role_changed' }).lean();
    expect(entry.data).toEqual({ from: 'manager', to: 'super_admin' });
    expect(String(entry.actor.id)).toBe(owner.id);
  });

  it('you cannot change your own role', async () => {
    const res = await ownerBrowser.patch(`${TEAM}/${owner.id}`).send({ role: 'staff' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ROLE_NOT_SELF');
  });

  it('one owner may demote or turn off another while two remain', async () => {
    const second = await addMember({ email: 'second@shop.test', role: 'super_admin' });
    const res = await ownerBrowser.patch(`${TEAM}/${second.id}`).send({ role: 'manager' });
    expect(res.body.data.role).toBe('manager');
    expect((await ownerBrowser.get(TEAM)).body.data.ownerCount).toBe(1);
  });

  it('never leaves the store without an active owner', async () => {
    // Reached when two owners act at the same moment; the API blocks the
    // simple cases (yourself) earlier, so call the rule directly.
    const someoneElse = {
      id: 'request-1',
      admin: { id: '65a000000000000000000001', name: 'X Y', role: 'super_admin' },
    };
    await expect(team.changeRole(someoneElse, owner.id, 'staff')).rejects.toMatchObject({
      code: 'LAST_OWNER',
    });
    await expect(team.setStatus(someoneElse, owner.id, 'deactivated')).rejects.toMatchObject({
      code: 'LAST_OWNER',
    });
  });

  it('turning sign-in off signs them out everywhere; back on lets them in again', async () => {
    const aman = await addMember({ email: 'aman@shop.test', role: 'staff' });
    const amanBrowser = await signedIn(aman);
    await signedIn(aman);
    expect(await AdminSession.countDocuments({ admin: aman._id })).toBe(2);

    const off = await ownerBrowser.patch(`${TEAM}/${aman.id}`).send({ status: 'deactivated' });
    expect(off.body.data.status).toBe('deactivated');
    expect(await AdminSession.countDocuments({ admin: aman._id })).toBe(0);
    expect((await amanBrowser.get('/api/v1/admin/auth/me')).status).toBe(401);

    const on = await ownerBrowser.patch(`${TEAM}/${aman.id}`).send({ status: 'active' });
    expect(on.body.data.status).toBe('active');
    await signedIn(aman);
  });

  it('refuses status changes that make no sense', async () => {
    const self = await ownerBrowser.patch(`${TEAM}/${owner.id}`).send({ status: 'deactivated' });
    expect(self.body.error.code).toBe('NOT_SELF_OFF');

    const invited = await addMember({
      email: 'new@shop.test',
      role: 'staff',
      status: 'invited',
      password: null,
    });
    const res = await ownerBrowser.patch(`${TEAM}/${invited.id}`).send({ status: 'deactivated' });
    expect(res.body.error.code).toBe('INVITE_NOT_JOINED');

    const both = await ownerBrowser
      .patch(`${TEAM}/${invited.id}`)
      .send({ role: 'staff', status: 'active' });
    expect(both.status).toBe(422);
  });

  it('resends an invite with a new link (the old one stops working)', async () => {
    await ownerBrowser
      .post(TEAM)
      .send({ name: 'Aman Verma', email: 'aman@shop.test', role: 'staff' });
    const first = tokenFrom(outbox[0]);
    const { id } = (await AdminUser.findOne({ email: 'aman@shop.test' })).toObject({
      virtuals: true,
    });

    const res = await ownerBrowser.post(`${TEAM}/${id}/resend`);
    expect(res.status).toBe(200);
    expect(outbox).toHaveLength(2);
    const second = tokenFrom(outbox[1]);
    expect(second).not.toBe(first);

    const old = await ownerBrowser.post('/api/v1/admin/auth/invite').send({ token: first });
    expect(old.body.error.code).toBe('INVITE_LINK_INVALID');

    const joined = await ownerBrowser.post(`${TEAM}/${owner.id}/resend`);
    expect(joined.body.error.code).toBe('ALREADY_JOINED');
  });

  it('gives the owner the link to share, and a fresh one without an email', async () => {
    const invited = await ownerBrowser
      .post(TEAM)
      .send({ name: 'Aman Verma', email: 'aman@shop.test', role: 'staff' });
    expect(invited.body.data.inviteLink).toBe(
      `http://localhost:5174/invite#${tokenFrom(outbox[0])}`,
    );

    const res = await ownerBrowser.post(`${TEAM}/${invited.body.data.id}/link`);
    expect(res.status).toBe(200);
    expect(outbox).toHaveLength(1); // no second email
    const token = res.body.data.inviteLink.split('#')[1];
    expect(token).not.toBe(tokenFrom(outbox[0]));

    const fresh = await ownerBrowser.post('/api/v1/admin/auth/invite').send({ token });
    expect(fresh.body.data.email).toBe('aman@shop.test');
    const emailed = await ownerBrowser
      .post('/api/v1/admin/auth/invite')
      .send({ token: tokenFrom(outbox[0]) });
    expect(emailed.body.error.code).toBe('INVITE_LINK_INVALID');

    const joined = await ownerBrowser.post(`${TEAM}/${owner.id}/link`);
    expect(joined.body.error.code).toBe('ALREADY_JOINED');
    // The list never shows links.
    expect(JSON.stringify((await ownerBrowser.get(TEAM)).body)).not.toContain('invite#');
  });

  it('cancels a pending invite only', async () => {
    const invited = await addMember({
      email: 'new@shop.test',
      role: 'staff',
      status: 'invited',
      password: null,
    });
    const res = await ownerBrowser.delete(`${TEAM}/${invited.id}`);
    expect(res.status).toBe(200);
    expect(await AdminUser.exists({ email: 'new@shop.test' })).toBeNull();
    const entry = await Activity.findOne({ action: 'team.invite_cancelled' }).lean();
    expect(entry.data).toEqual({ name: 'Neha Kapoor', email: 'new@shop.test' });

    const joined = await ownerBrowser.delete(`${TEAM}/${owner.id}`);
    expect(joined.body.error.code).toBe('ALREADY_JOINED_TURN_OFF');
  });

  it('answers an unknown member with MEMBER_NOT_FOUND', async () => {
    const res = await ownerBrowser
      .patch(`${TEAM}/65a000000000000000000000`)
      .send({ role: 'staff' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('MEMBER_NOT_FOUND');
  });
});
