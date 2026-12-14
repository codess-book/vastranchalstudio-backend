import { AppError } from './AppError.js';

export const MAX_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

const MINUTE = 60_000;

function lockedError(until) {
  const minutes = Math.max(1, Math.ceil((until - Date.now()) / MINUTE));
  return AppError.tooManyRequests('TOO_MANY_ATTEMPTS', 'Too many sign-in attempts', {
    params: { count: minutes },
  });
}

/**
 * Wrong-password lockout per email: 5 tries, then 15 minutes. Model is a
 * collection of { email, count, lockedUntil, expireAt } (see
 * admin/loginAttempt.model.js); the team and shoppers each have their own,
 * so a shopper typing wrong passwords never locks a team member out.
 *
 *   const lockout = createLockout(LoginAttempt);
 *   const attempts = await lockout.check(email);   // throws while locked
 *   if (!ok) await lockout.fail(email, attempts);  // always throws
 *   await lockout.clear(email);
 */
export function createLockout(Model) {
  async function active(email) {
    const record = await Model.findOne({ email }).lean();
    return record && record.expireAt > new Date() ? record : null;
  }

  return {
    /** The current record (or null); throws TOO_MANY_ATTEMPTS while locked. */
    async check(email) {
      const attempts = await active(email);
      if (attempts?.lockedUntil > new Date()) throw lockedError(attempts.lockedUntil);
      return attempts;
    },

    /** Counts a wrong password and throws the answer: tries left, or locked. */
    async fail(email, previous) {
      const window = new Date(Date.now() + LOCK_MINUTES * MINUTE);
      // After a lock ends, or a quiet 15 minutes, counting starts again.
      const update =
        previous && !previous.lockedUntil
          ? { $inc: { count: 1 }, $set: { expireAt: window } }
          : { $set: { count: 1, lockedUntil: null, expireAt: window } };

      let record;
      try {
        record = await Model.findOneAndUpdate({ email }, update, {
          upsert: true,
          returnDocument: 'after',
        });
      } catch (err) {
        // Two wrong tries at the same moment both tried to create the record.
        if (err?.code !== 11000) throw err;
        record = await Model.findOneAndUpdate(
          { email },
          { $inc: { count: 1 }, $set: { expireAt: window } },
          { returnDocument: 'after' },
        );
      }

      if (record.count >= MAX_ATTEMPTS) {
        await Model.updateOne({ email }, { lockedUntil: window, expireAt: window });
        throw lockedError(window);
      }
      throw AppError.unauthorized('WRONG_PASSWORD', 'Email or password is incorrect', {
        params: { attemptsLeft: MAX_ATTEMPTS - record.count },
      });
    },

    clear: (email, options) => Model.deleteOne({ email }, options),
  };
}
