import { paginate } from '../../utils/pagination.js';
import { Activity } from './activity.model.js';

/** The person behind a request: a team member, a shopper, or the system (webhooks, jobs). */
export function actorFrom(req) {
  if (req?.admin) return { kind: 'admin', id: req.admin.id };
  if (req?.customer) return { kind: 'customer', id: req.customer.id };
  return { kind: 'system' };
}

/**
 * Records one action. Pass the transaction session when the change itself is
 * in a transaction, so the log entry and the change succeed or fail together.
 *
 *   await recordActivity(req, {
 *     action: 'team.role_changed',
 *     target: { kind: 'admin', id: member._id },
 *     data: { from: 'staff', to: 'manager' },
 *   }, { session });
 */
export async function recordActivity(req, { action, target, data }, { session } = {}) {
  const [entry] = await Activity.create(
    [{ actor: actorFrom(req), action, target, data, requestId: req?.id }],
    { session },
  );
  return entry;
}

/** Newest first, for one thing's history (an order, a team member). */
export function listActivity(target, { page, pageSize } = {}) {
  return paginate(
    Activity,
    { 'target.kind': target.kind, 'target.id': target.id },
    { page, pageSize, sort: { createdAt: -1, _id: -1 } },
  );
}
