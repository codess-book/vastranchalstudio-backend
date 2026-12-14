/**
 * Sample discount codes for development (npm run seed:dev): the storefront's
 * demo codes, plus one that has ended and one that starts later, so every
 * tab on the Coupons page has something. Dates are days from today.
 */
export const COUPONS = [
  {
    code: 'WELCOME10',
    type: 'percent',
    value: 10,
    maxDiscount: 500,
    minOrder: 1499,
    firstOrderOnly: true,
  },
  {
    code: 'FESTIVE500',
    type: 'flat',
    value: 500,
    minOrder: 4999,
    starts: -10,
    ends: 20,
    usageLimit: 200,
  },
  { code: 'FREESHIP', type: 'shipping' },
  {
    code: 'MONSOON15',
    type: 'percent',
    value: 15,
    maxDiscount: 750,
    minOrder: 1999,
    starts: -100,
    ends: -40,
    showInBag: false,
  },
  {
    code: 'WEDDING20',
    type: 'percent',
    value: 20,
    maxDiscount: 2000,
    minOrder: 9999,
    starts: 15,
    ends: 75,
  },
];
