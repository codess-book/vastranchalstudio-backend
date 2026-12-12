/**
 * Catalog rules shared by the admin and the store. Keep in step with the
 * admin's src/config/catalog.js (which only explains them).
 */

/** The two halves of the store menu. */
export const CATEGORY_GROUPS = Object.freeze(['Ethnic', 'Western']);

/** "Shop by category" on the home page has room for six arches. */
export const HOME_CATEGORY_LIMIT = 6;

/** Ready-made size lists a category starts its products with. */
export const SIZE_SETS = Object.freeze({
  free: ['Free Size'],
  apparel: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
  lehenga: ['S', 'M', 'L', 'XL'],
  waist: ['26', '28', '30', '32', '34'],
});

/** The colour dots shoppers filter by. */
export const COLORS = Object.freeze([
  'Maroon',
  'Red',
  'Pink',
  'Rose',
  'Purple',
  'Blue',
  'Teal',
  'Green',
  'Mustard',
  'Beige',
  'Ivory',
  'Black',
]);

/** The small label on a product photo's corner ('' for none). */
export const BADGES = Object.freeze(['', 'New', 'Sale', 'Limited']);

export const PRODUCT_STATUSES = Object.freeze(['active', 'draft', 'hidden']);
export const MAX_PRODUCT_PHOTOS = 6;

/** Stock at or under this shows as "running low". */
export const LOW_STOCK = 2;
