/**
 * Today in India, as "2026-12-25". Dates the team picks (slide and coupon
 * start/end days) are Indian calendar days, whatever the server's timezone.
 */
export const todayInIndia = (now = Date.now()) =>
  new Date(now + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
