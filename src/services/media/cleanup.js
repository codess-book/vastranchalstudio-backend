import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { isMediaUsed, storage } from './index.js';
import { MediaUpload } from './upload.model.js';

/**
 * Removes uploads nobody saved: a photo chosen and then the page left, a
 * video replaced before saving. A day's grace covers someone still filling
 * in a form. Files that something uses are kept, and from then on
 * releaseMedia() removes them when they stop being used.
 */
export const GRACE_MS = 24 * 60 * 60 * 1000;
const BATCH = 200;

/** Checks every upload older than the grace period; returns what happened. */
export async function sweepUnusedUploads({ now = Date.now() } = {}) {
  const result = { kept: 0, removed: 0, failed: 0 };
  const due = await MediaUpload.find({
    createdAt: mongoose.trusted({ $lt: new Date(now - GRACE_MS) }),
  })
    .sort({ createdAt: 1 })
    .limit(BATCH)
    .lean();
  for (const upload of due) {
    try {
      if (await isMediaUsed(upload.publicId)) {
        result.kept += 1;
      } else {
        // "not found" is fine: the upload never finished, or was already removed.
        await storage.destroy(upload.publicId, upload.kind);
        result.removed += 1;
      }
      await MediaUpload.deleteOne({ _id: upload._id });
    } catch (err) {
      // Left in place: tried again on the next sweep.
      result.failed += 1;
      logger.warn({ err, publicId: upload.publicId }, 'Could not check an unused upload');
    }
  }
  return result;
}

/** Sweeps every hour while the server runs (not in tests or without Cloudinary). */
export function startUploadCleanup() {
  if (env.isTest || !env.cloudinary.isConfigured) return () => {};
  const run = () =>
    sweepUnusedUploads()
      .then((r) => r.removed && logger.info(r, 'Removed uploads nobody saved'))
      .catch((err) => logger.warn({ err }, 'Upload cleanup failed'));
  const first = setTimeout(run, 60_000);
  const hourly = setInterval(run, 60 * 60 * 1000);
  first.unref();
  hourly.unref();
  return () => {
    clearTimeout(first);
    clearInterval(hourly);
  };
}
