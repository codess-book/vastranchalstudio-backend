/**
 * Store settings: their starting values and the facts the rules need.
 * The admin's Settings page changes them; the storefront, checkout, policy
 * pages ({fill-ins}) and packing slips all read them.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  store: {
    name: 'Vastranchal Studio',
    website: 'vastranchalstudio.com',
    phone: '9131198203',
    whatsapp: '9131198203',
    email: '',
    instagram: 'vastranchal.stodio',
    supportHours: 'Mon to Sat, 10 am to 7 pm',
  },
  legal: {
    businessName: 'Vastranchal Studio',
    gstin: '',
    address: { line1: '', line2: '', city: '', state: '', pincode: '' },
    grievanceName: '',
    grievanceEmail: '',
  },
  shipping: {
    freeShippingMin: 999,
    shippingFee: 79,
    codEnabled: true,
    // Added to Cash on Delivery orders only: COD costs the store more
    // (courier COD fee, parcels refused at the door). 0 = no charge.
    codFee: 49,
    codLimit: 10_000,
    dispatchHours: 24,
    deliveryDays: '3–7',
  },
  // Size exchanges are not offered yet: a return and a new order instead.
  returns: { returnDays: 7, exchanges: false, refundDays: '5–7' },
  topBar: { messages: ['Cash on Delivery available', '100% secure payments'] },
  customers: { topSpend: 30_000 },
  // The price helper on the product page (admin only, never sent to the shop):
  // what one order costs the store, so a price leaves the amount it wants.
  //   gatewayPercent  Razorpay's fee with its GST (2% + 18% = 2.36)
  //   shipCost        what Shiprocket charges for one parcel, roughly
  //   packCost        box, bag, tag and tape
  //   roundTo         '49' → ₹1,649 / ₹1,699; '99' → ₹1,699; 'none' → exact
  pricing: { gatewayPercent: 2.36, shipCost: 70, packCost: 20, roundTo: '49' },
});

export const SETTINGS_SECTIONS = Object.freeze(Object.keys(DEFAULT_SETTINGS));

/** States and union territories, with their GST code (the first two digits of a GSTIN). */
export const GST_STATE_CODES = Object.freeze({
  'Jammu and Kashmir': '01',
  'Himachal Pradesh': '02',
  Punjab: '03',
  Chandigarh: '04',
  Uttarakhand: '05',
  Haryana: '06',
  Delhi: '07',
  Rajasthan: '08',
  'Uttar Pradesh': '09',
  Bihar: '10',
  Sikkim: '11',
  'Arunachal Pradesh': '12',
  Nagaland: '13',
  Manipur: '14',
  Mizoram: '15',
  Tripura: '16',
  Meghalaya: '17',
  Assam: '18',
  'West Bengal': '19',
  Jharkhand: '20',
  Odisha: '21',
  Chhattisgarh: '22',
  'Madhya Pradesh': '23',
  Gujarat: '24',
  'Dadra and Nagar Haveli and Daman and Diu': '26',
  Maharashtra: '27',
  Karnataka: '29',
  Goa: '30',
  Lakshadweep: '31',
  Kerala: '32',
  'Tamil Nadu': '33',
  Puducherry: '34',
  'Andaman and Nicobar Islands': '35',
  Telangana: '36',
  'Andhra Pradesh': '37',
  Ladakh: '38',
});

export const INDIAN_STATES = Object.freeze(Object.keys(GST_STATE_CODES).sort());
