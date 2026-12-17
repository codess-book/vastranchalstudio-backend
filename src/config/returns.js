/**
 * Return rules shared by the shop, the admin and the server. Keep the codes
 * in step with the shop's src/features/checkout/orderStatus.js and the
 * admin's src/features/returns/returnStatus.js.
 *
 * One return is one order line (like the big Indian stores): each piece has
 * its own status and its own refund, even when the shopper sends several
 * back in one go.
 */

/**
 * The life of a return:
 *   requested         the shopper asked; the team reviews it
 *   pickup_scheduled  approved; the courier collects it from the shopper
 *   picked_up         at the studio: the team checks the piece
 *   completed         the piece is fine: refund sent (online) or paid by UPI (COD)
 *   rejected          turned down, at review or at the check (the piece goes back)
 *   cancelled         the shopper withdrew it before the pickup
 */
export const RETURN_STATUSES = Object.freeze([
  'requested',
  'pickup_scheduled',
  'picked_up',
  'completed',
  'rejected',
  'cancelled',
]);

/** Still being handled: the bell, the dashboard and the "needs you" tabs. */
export const OPEN_RETURN_STATUSES = Object.freeze(['requested', 'pickup_scheduled', 'picked_up']);

/** The team's path; rejecting and cancelling are their own actions. */
export const RETURN_FLOW = Object.freeze([
  'requested',
  'pickup_scheduled',
  'picked_up',
  'completed',
]);

/** The team may turn a return down at review, or after the check at the studio. */
export const REJECTABLE = Object.freeze(['requested', 'picked_up']);

/** The shopper may withdraw a return until the courier comes. */
export const SHOPPER_WITHDRAWABLE = Object.freeze(['requested']);

/** Why the shopper sends it back (the shop shows the words; saved as the code). */
export const RETURN_REASONS = Object.freeze([
  'size-small',
  'size-large',
  'not-as-pictured',
  'quality',
  'damaged',
  'wrong-item',
  'changed-mind',
]);

/** These need a photo as proof (the issue and the label). */
export const PHOTO_REASONS = Object.freeze(['damaged', 'wrong-item']);

/** Why the team turns a return down (the admin shows the words; saved as the code). */
export const RETURN_REJECT_REASONS = Object.freeze([
  'worn',
  'late',
  'wrong_item',
  'damaged_after',
  'other',
]);

export const MAX_RETURN_PHOTOS = 4;
export const RETURN_COMMENT_MAX = 500;
export const REJECT_MESSAGE_MAX = 500;

/** A UPI ID: name@bank. COD refunds go there, sent by the team. */
export const UPI_PATTERN = /^[\w.-]{2,256}@[a-z][a-z0-9]{1,63}$/i;
