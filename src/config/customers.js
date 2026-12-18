/**
 * Customer rules shared by the admin's Customers page and the server. Keep
 * them in step with the admin's src/features/customers/customerRules.js.
 */
export const NEW_WITHIN_DAYS = 30;
export const QUIET_AFTER_DAYS = 90;

/** Tabs on the Customers page. money: only for people who may see sales (REPORTS). */
export const CUSTOMER_TABS = Object.freeze([
  { id: '' },
  { id: 'new' },
  { id: 'repeat' },
  { id: 'top', money: true },
  { id: 'quiet' },
]);

export const CUSTOMER_SORTS = Object.freeze([
  { id: 'recent' },
  { id: 'joined' },
  { id: 'orders' },
  { id: 'spent', money: true },
]);

/** Why the team turned cash on delivery off for someone (saved as the code). */
export const COD_OFF_REASONS = Object.freeze(['refused', 'wrong_details', 'fake', 'other']);

export const CUSTOMER_NOTE_MAX = 500;
export const MAX_CUSTOMER_NOTES = 100;
