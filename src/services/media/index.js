import { randomBytes } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

/**
 * Photos and videos live on Cloudinary. The browser uploads straight to
 * Cloudinary with a short-lived signature from us (signUpload), so files
 * never pass through this server. We store { url, publicId, width, height }
 * and the store asks Cloudinary for the right size and format per screen.
 *
 * Everything goes under CLOUDINARY_FOLDER (vastranchal/dev or
 * vastranchal/prod), one sub-folder per use, so dev and prod never mix.
 */
export const MEDIA_PURPOSES = Object.freeze([
  'products',
  'categories',
  'banners',
  'reels',
  'lookbook',
  'pages',
  // Shoppers' photos of a piece they send back (damaged, wrong item).
  'returns',
]);

/** The size and quality reels play at: up to 720 px wide, compressed, MP4. */
export const REEL_VIDEO = 'c_limit,h_1280,q_auto,vc_auto,w_720';

const KINDS = {
  // Very large originals are scaled down on arrival: sharp enough for zoom,
  // without wasting free-plan storage.
  image: { formats: 'jpg,jpeg,png,webp', transformation: 'c_limit,w_2400,h_2400' },
  // Reels: Cloudinary makes the phone-sized copy right after upload, so the
  // first shopper never waits for it (REEL_VIDEO is what the store plays).
  video: { formats: 'mp4,mov,webm', eager: `${REEL_VIDEO}/mp4`, eager_async: true },
};

/** Signatures expire quickly on Cloudinary's side (about an hour); ours are per upload. */
let configured = false;
function client() {
  if (!env.cloudinary.isConfigured) {
    throw new Error('Cloudinary is not configured (CLOUDINARY_* in .env)');
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true,
    });
    configured = true;
  }
  return cloudinary;
}

export const folderFor = (purpose) => `${env.cloudinary.folder}/${purpose}`;

/**
 * What the browser needs to upload one file to Cloudinary itself:
 *   POST uploadUrl as multipart form: fields + file.
 * We name the file, so we know its publicId before it arrives (and can
 * remove it later if it's never saved).
 */
export function signUpload({ kind, purpose }) {
  const { formats, transformation, eager, eager_async } = KINDS[kind];
  const folder = folderFor(purpose);
  const name = randomBytes(10).toString('hex');
  const params = {
    timestamp: Math.round(Date.now() / 1000),
    folder,
    public_id: name,
    allowed_formats: formats,
    ...(transformation && { transformation }),
    ...(eager && { eager, eager_async }),
  };
  const signature = client().utils.api_sign_request(params, env.cloudinary.apiSecret);
  return {
    publicId: `${folder}/${name}`,
    uploadUrl: `https://api.cloudinary.com/v1_1/${env.cloudinary.cloudName}/${kind}/upload`,
    fields: { ...params, api_key: env.cloudinary.apiKey, signature },
  };
}

/** Only files in our own Cloudinary folder may be saved on products and pages. */
export function isOurMedia({ url, publicId }) {
  const base = `https://res.cloudinary.com/${env.cloudinary.cloudName}/`;
  return (
    typeof url === 'string' &&
    typeof publicId === 'string' &&
    url.startsWith(base) &&
    publicId.startsWith(`${env.cloudinary.folder}/`) &&
    url.includes(`/${publicId}.`)
  );
}

/* ---------- Removing files nobody uses ---------- */

// Each feature that stores media registers how to tell whether a file is
// still used (a duplicated product shares its photos with the original).
const users = [];
export function registerMediaUser(isUsing) {
  users.push(isUsing);
}

/** The Cloudinary call, replaceable in tests. */
export const storage = {
  destroy: (publicId, resourceType) =>
    client().uploader.destroy(publicId, { resource_type: resourceType, invalidate: true }),
};

/**
 * Deletes files from Cloudinary once nothing uses them any more, to keep
 * the free plan's storage for real photos. Runs after the change is saved;
 * a failure is logged and never fails the request.
 */
/** Whether anything saved (a product, a page, a reel...) uses this file. */
export async function isMediaUsed(publicId) {
  return (await Promise.all(users.map((isUsing) => isUsing(publicId)))).some(Boolean);
}

export async function releaseMedia(items) {
  for (const { publicId, kind = 'image' } of items) {
    if (!publicId) continue;
    try {
      if (!(await isMediaUsed(publicId))) await storage.destroy(publicId, kind);
    } catch (err) {
      logger.warn({ err, publicId }, 'Could not remove an unused file from Cloudinary');
    }
  }
}
