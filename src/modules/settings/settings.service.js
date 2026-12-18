import { DEFAULT_SETTINGS, GST_STATE_CODES } from '../../config/settings.js';
import { AppError } from '../../utils/AppError.js';
import { recordActivity } from '../activity/activity.service.js';
import { SECTION_SCHEMAS } from './settings.schemas.js';
import { Settings } from './settings.model.js';

/** Every section, saved or (until first saved) its starting value. */
export async function getSettings() {
  const doc = await Settings.findById('store').lean();
  const saved = doc?.sections ?? {};
  return Object.fromEntries(
    // A section saved before a setting existed gets that setting's default.
    Object.entries(DEFAULT_SETTINGS).map(([key, value]) => [
      key,
      structuredClone(
        saved[key] && value && typeof value === 'object' && !Array.isArray(value)
          ? { ...value, ...saved[key] }
          : (saved[key] ?? value),
      ),
    ]),
  );
}

/** The GSTIN's first two digits must be the business address's state. */
function checkGstinState(legal) {
  const { gstin, address } = legal;
  const code = GST_STATE_CODES[address.state];
  if (gstin && code && gstin.slice(0, 2) !== code) {
    throw AppError.unprocessable('GSTIN_STATE', 'The GSTIN is from another state', {
      field: 'gstin',
      params: { state: address.state, code },
    });
  }
}

/** Checks and saves one section whole; returns it as saved. */
export async function saveSection(req, section, body) {
  const schema = SECTION_SCHEMAS[section];
  if (!schema) {
    throw AppError.notFound('SETTINGS_SECTION_UNKNOWN', 'No such settings section');
  }
  const clean = schema.parse(body);
  if (section === 'legal') checkGstinState(clean);

  await Settings.updateOne(
    { _id: 'store' },
    { $set: { [`sections.${section}`]: clean } },
    { upsert: true },
  );
  await recordActivity(req, {
    action: 'settings.updated',
    target: { kind: 'settings', id: section },
  });
  return clean;
}
