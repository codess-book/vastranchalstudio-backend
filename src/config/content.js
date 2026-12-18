/**
 * Rules for the website's content (home banners, reels, lookbook, pages).
 * Mirrors the admin's features/home, reels, lookbook and pages modules,
 * which show these limits; this copy is the one that is enforced.
 */
export const MAX_SLIDES = 6;
export const MAX_REELS = 12;
export const MAX_REEL_TAGS = 4;
export const MIN_LOOKS = 3;
export const MAX_LOOKS = 8;
export const MAX_FAQ_TOPICS = 12;
export const MAX_FAQ_ITEMS = 20;
export const MAX_POLICY_PARTS = 20;
export const MAX_ABOUT_VALUES = 6;

/** Reel videos: what Cloudinary's free plan and a phone screen need. */
export const VIDEO_RULES = Object.freeze({
  maxSeconds: 60,
  maxBytes: 100 * 1024 * 1024,
});

/** The policy pages, in the order the storefront lists them. */
export const POLICY_SLUGS = Object.freeze([
  'shipping',
  'returns',
  'cancellation',
  'privacy',
  'terms',
]);

/**
 * {fill-ins} that page text may use; the storefront replaces them with the
 * store's settings (admin src/features/pages/pageText.js lists the same).
 */
export const FILL_IN_KEYS = Object.freeze([
  'returnDays',
  'refundDays',
  'freeShippingMin',
  'shippingFee',
  'codLimit',
  'codFee',
  'dispatchHours',
  'deliveryDays',
  'businessName',
]);
