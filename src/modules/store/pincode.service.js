import { logger } from '../../config/logger.js';
import { INDIAN_STATES } from '../../config/settings.js';
import { getSettings } from '../settings/settings.service.js';
import { Pincode } from './pincode.model.js';

/**
 * Pincode → city and state, to fill in the address form. In this order:
 *   1. our own copy (Pincode), so most answers need no outside call;
 *   2. India Post's public list (api.postalpincode.in: free, no key). Only
 *      the pincode is sent, nothing about the shopper;
 *   3. India Post not answering: the state from the first digits, where
 *      those are certain. The shopper types the rest.
 * It only helps with typing: an address is never refused because of it.
 */
const API = 'https://api.postalpincode.in/pincode';
/** India Post usually answers in 1 to 5 seconds. */
const TIMEOUT_MS = 8000;
const DAY = 86_400_000;
const KEEP_FOUND = 180 * DAY;
const KEEP_NOT_FOUND = DAY;

/** India Post's older spellings → ours. */
const STATE_NAMES = {
  orissa: 'Odisha',
  pondicherry: 'Puducherry',
  chattisgarh: 'Chhattisgarh',
  uttaranchal: 'Uttarakhand',
  'dadra and nagar haveli': 'Dadra and Nagar Haveli and Daman and Diu',
  'daman and diu': 'Dadra and Nagar Haveli and Daman and Diu',
};
const byLowerName = new Map(INDIAN_STATES.map((s) => [s.toLowerCase(), s]));
const toState = (name) => {
  const key = String(name ?? '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\s+/g, ' ')
    .trim();
  return byLowerName.get(key) ?? STATE_NAMES[key] ?? null;
};

/**
 * The state by first digits: three digits first, then two. null = shared by
 * two states (a wrong state would put the wrong GST on the invoice).
 */
const STATE_BY_THREE = {
  160: 'Chandigarh',
  194: 'Ladakh',
  244: null,
  246: null,
  247: null,
  248: 'Uttarakhand',
  249: 'Uttarakhand',
  262: null,
  263: 'Uttarakhand',
  362: null,
  396: null,
  403: 'Goa',
  533: null,
  605: null,
  607: null,
  609: null,
  673: null,
  682: null,
  737: 'Sikkim',
  744: 'Andaman and Nicobar Islands',
  790: 'Arunachal Pradesh',
  791: 'Arunachal Pradesh',
  792: 'Arunachal Pradesh',
  793: 'Meghalaya',
  794: 'Meghalaya',
  795: 'Manipur',
  796: 'Mizoram',
  797: 'Nagaland',
  798: 'Nagaland',
  799: 'Tripura',
};
const STATE_BY_TWO = [
  [[11], 'Delhi'],
  [[12, 13], 'Haryana'],
  [[14, 15], 'Punjab'],
  [[17], 'Himachal Pradesh'],
  [[18, 19], 'Jammu and Kashmir'],
  [[20, 21, 22, 23, 24, 25, 26, 27, 28], 'Uttar Pradesh'],
  [[30, 31, 32, 33, 34], 'Rajasthan'],
  [[36, 37, 38, 39], 'Gujarat'],
  [[40, 41, 42, 43, 44], 'Maharashtra'],
  [[45, 46, 47, 48], 'Madhya Pradesh'],
  [[49], 'Chhattisgarh'],
  [[50], 'Telangana'],
  [[51, 52, 53], 'Andhra Pradesh'],
  [[56, 57, 58, 59], 'Karnataka'],
  [[60, 61, 62, 63, 64], 'Tamil Nadu'],
  [[67, 68, 69], 'Kerala'],
  [[70, 71, 72, 73, 74], 'West Bengal'],
  [[75, 76, 77], 'Odisha'],
  [[78], 'Assam'],
  // 81–83 are shared by Bihar and Jharkhand.
  [[80, 84, 85], 'Bihar'],
];
function stateByDigits(pincode) {
  const three = STATE_BY_THREE[pincode.slice(0, 3)];
  if (three !== undefined) return three;
  const two = Number(pincode.slice(0, 2));
  return STATE_BY_TWO.find(([list]) => list.includes(two))?.[1] ?? null;
}

/** The value most post offices of a pincode share. */
function mostCommon(values) {
  const counts = new Map();
  for (const v of values.filter(Boolean)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** { found, city, state } from India Post; throws when it gives no clear answer. */
async function askIndiaPost(pincode) {
  const res = await fetch(`${API}/${pincode}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`India Post answered ${res.status}`);
  const [answer] = await res.json();
  if (answer?.Status === 'Success' && Array.isArray(answer.PostOffice)) {
    const offices = answer.PostOffice;
    return {
      found: true,
      city: String(mostCommon(offices.map((o) => o.District)) ?? '').slice(0, 60),
      state: toState(mostCommon(offices.map((o) => o.State))),
    };
  }
  // "Error" with "No records found" is a real answer; anything else is a fault.
  if (/no records/i.test(answer?.Message ?? '')) return { found: false, city: '', state: null };
  throw new Error('India Post gave an answer we do not understand');
}

/** GET /store/pincodes/:pincode → { pincode, found, city, state, cod }. found null = not sure. */
export async function pincodeInfo(pincode) {
  const { shipping } = await getSettings();
  const answer = ({ found, city, state }) => ({
    pincode,
    found,
    city,
    state,
    cod: shipping.codEnabled,
  });

  const saved = await Pincode.findById(pincode).lean();
  if (saved && saved.expireAt > new Date()) return answer(saved);

  try {
    const fresh = await askIndiaPost(pincode);
    await Pincode.updateOne(
      { _id: pincode },
      { ...fresh, expireAt: new Date(Date.now() + (fresh.found ? KEEP_FOUND : KEEP_NOT_FOUND)) },
      { upsert: true },
    ).catch((err) => logger.warn({ err }, 'Pincode not saved'));
    return answer(fresh);
  } catch (err) {
    logger.warn({ err, pincode }, 'India Post lookup failed');
    return answer({ found: null, city: '', state: stateByDigits(pincode) });
  }
}
