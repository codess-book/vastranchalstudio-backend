import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { ROLES } from '../../config/permissions.js';
import { AppError } from '../../utils/AppError.js';
import { hashToken, newToken } from '../../utils/crypto.js';
import { withTransaction } from '../../utils/transaction.js';
import { recordActivity } from '../activity/activity.service.js';
import { sendInviteEmail } from './adminEmails.js';
import { endAllSessions } from './adminSession.js';
import { AdminUser } from './adminUser.model.js';

export const INVITE_DAYS = 7;

const STATUS_ORDER = { active: 0, invited: 1, deactivated: 2 };
// Owners first, then managers, then staff.
const ROLE_ORDER = Object.fromEntries([...ROLES].map((role, i) => [role, i]));

const ROLE_NAMES = { super_admin: 'Owner', manager: 'Manager', staff: 'Staff' };
const inviterName = (admin) => `${admin.name.split(' ')[0]} (${ROLE_NAMES[admin.role]})`;

function toMember(doc, meId) {
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    role: doc.role,
    status: doc.status,
    addedAt: doc.createdAt,
    addedBy: doc.invitedBy ? { id: String(doc.invitedBy._id), name: doc.invitedBy.name } : null,
    invitedAt: doc.invite?.sentAt ?? null,
    joinedAt: doc.joinedAt ?? null,
    lastSignInAt: doc.lastSignInAt ?? null,
    isMe: String(doc._id) === meId,
  };
}

const activeOwners = () => AdminUser.countDocuments({ role: 'super_admin', status: 'active' });

async function findMember(id) {
  const member = mongoose.isValidObjectId(id) ? await AdminUser.findById(id) : null;
  if (!member) throw AppError.notFound('MEMBER_NOT_FOUND', 'Team member not found');
  return member;
}

const refuse = (code, message) => AppError.unprocessable(code, message);

const log = (req, action, member, data, session) =>
  recordActivity(req, { action, target: { kind: 'admin', id: member._id }, data }, { session });

export async function listTeam(req) {
  const docs = await AdminUser.find().populate('invitedBy', 'name').lean();
  const members = docs
    .map((doc) => toMember(doc, req.admin.id))
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        a.name.localeCompare(b.name),
    );
  const ownerCount = members.filter((m) => m.role === 'super_admin' && m.status === 'active');
  return { members, ownerCount: ownerCount.length };
}

const newInvite = () => {
  const token = newToken();
  return {
    token,
    invite: {
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
      sentAt: new Date(),
    },
  };
};

/** The link itself, for the owner to share on WhatsApp. Only ever shown to owners. */
const inviteLink = (token) => `${env.adminUrl}/invite#${token}`;

async function emailInvite(req, member, token) {
  try {
    await sendInviteEmail({
      to: member.email,
      name: member.name,
      role: member.role,
      invitedByName: inviterName(req.admin),
      token,
      days: INVITE_DAYS,
    });
  } catch (err) {
    logger.error({ err, memberId: member.id }, 'Invite email failed');
    throw new AppError(502, 'EMAIL_NOT_SENT', 'The invite email could not be sent');
  }
}

function emailTaken(existing) {
  const code = existing.status === 'deactivated' ? 'MEMBER_EMAIL_TURNED_OFF' : 'MEMBER_EMAIL_TAKEN';
  return AppError.conflict(code, 'This email is already on the team', {
    field: 'email',
    params: { name: existing.name },
  });
}

/** Adds someone and emails them a link to choose their password. */
export async function inviteMember(req, { name, email, role }) {
  const existing = await AdminUser.findOne({ email }).lean();
  if (existing) throw emailTaken(existing);

  const { token, invite } = newInvite();
  let member;
  try {
    [member] = await AdminUser.create([
      { name, email, role, status: 'invited', invite, invitedBy: req.admin.id },
    ]);
  } catch (err) {
    // Added by someone else a moment ago.
    if (err?.code === 11000) throw emailTaken(await AdminUser.findOne({ email }).lean());
    throw err;
  }

  try {
    await emailInvite(req, member, token);
  } catch (err) {
    // Nobody can join without the email, so don't keep a half-done invite.
    await member.deleteOne();
    throw err;
  }
  await log(req, 'team.invited', member, { role });
  const saved = await AdminUser.findById(member._id).populate('invitedBy', 'name').lean();
  return { ...toMember(saved, req.admin.id), inviteLink: inviteLink(token) };
}

export async function changeRole(req, id, role) {
  const member = await findMember(id);
  if (String(member._id) === req.admin.id) {
    throw refuse('ROLE_NOT_SELF', 'You cannot change your own role');
  }
  if (member.role === role) return toMember(member.toObject(), req.admin.id);
  if (member.role === 'super_admin' && member.status === 'active' && (await activeOwners()) <= 1) {
    throw refuse('LAST_OWNER', 'The store needs at least one owner');
  }

  const from = member.role;
  member.role = role;
  await withTransaction(async (session) => {
    await member.save({ session });
    await log(req, 'team.role_changed', member, { from, to: role }, session);
  });
  return toMember(member.toObject(), req.admin.id);
}

/** Turns sign-in off (signing them out everywhere) or back on. History stays. */
export async function setStatus(req, id, status) {
  const member = await findMember(id);
  if (member.status === 'invited') {
    throw refuse('INVITE_NOT_JOINED', 'This person has not joined yet');
  }
  if (member.status === status) return toMember(member.toObject(), req.admin.id);

  const turningOff = status === 'deactivated';
  if (turningOff && String(member._id) === req.admin.id) {
    throw refuse('NOT_SELF_OFF', 'You cannot turn off your own sign-in');
  }
  if (turningOff && member.role === 'super_admin' && (await activeOwners()) <= 1) {
    throw refuse('LAST_OWNER', 'The store needs at least one owner');
  }

  member.status = status;
  if (turningOff) member.passwordReset = undefined;
  await withTransaction(async (session) => {
    await member.save({ session });
    if (turningOff) await endAllSessions(member._id, { session });
    await log(req, turningOff ? 'team.deactivated' : 'team.reactivated', member, null, session);
  });
  return toMember(member.toObject(), req.admin.id);
}

/** A fresh link (the old one stops working), for an invite that got lost. */
export async function resendInvite(req, id) {
  const member = await findMember(id);
  if (member.status !== 'invited') throw refuse('ALREADY_JOINED', 'This person already joined');

  const { token, invite } = newInvite();
  await emailInvite(req, member, token);
  member.invite = invite;
  await member.save();
  await log(req, 'team.invite_resent', member);
  return { ...toMember(member.toObject(), req.admin.id), inviteLink: inviteLink(token) };
}

/**
 * A fresh link without an email, for the owner to send on WhatsApp (someone
 * who rarely checks email). Like resending, the earlier link stops working.
 */
export async function createInviteLink(req, id) {
  const member = await findMember(id);
  if (member.status !== 'invited') throw refuse('ALREADY_JOINED', 'This person already joined');

  const { token, invite } = newInvite();
  member.invite = invite;
  await withTransaction(async (session) => {
    await member.save({ session });
    await log(req, 'team.invite_link_created', member, null, session);
  });
  return { inviteLink: inviteLink(token), expiresAt: invite.expiresAt };
}

/** Only a pending invite can be removed; people who joined are turned off instead. */
export async function cancelInvite(req, id) {
  const member = await findMember(id);
  if (member.status !== 'invited') {
    throw refuse('ALREADY_JOINED_TURN_OFF', 'This person joined: turn off their sign-in instead');
  }
  await withTransaction(async (session) => {
    await member.deleteOne({ session });
    // The person is gone, so the entry keeps who it was.
    await log(
      req,
      'team.invite_cancelled',
      member,
      { name: member.name, email: member.email },
      session,
    );
  });
  return { id: String(member._id) };
}
