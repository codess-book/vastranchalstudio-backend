import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Category } from '../src/modules/catalog/category.model.js';
import { GRACE_MS, sweepUnusedUploads } from '../src/services/media/cleanup.js';
import { storage } from '../src/services/media/index.js';
import { MediaUpload } from '../src/services/media/upload.model.js';
import { addMember, signedIn } from './helpers/admin.js';

describe('uploads nobody saved', () => {
  let owner;
  let destroy;
  beforeEach(async () => {
    owner = await signedIn(await addMember());
    destroy = vi.spyOn(storage, 'destroy').mockResolvedValue({ result: 'ok' });
  });
  afterEach(() => vi.restoreAllMocks());

  const sign = async (kind, purpose) => {
    const res = await owner.post('/api/v1/admin/media/sign').send({ kind, purpose });
    expect(res.status).toBe(200);
    return res.body.data.fields;
  };

  it('names each upload and remembers it', async () => {
    const fields = await sign('image', 'categories');
    expect(fields.public_id).toMatch(/^[a-f0-9]{20}$/);
    const record = await MediaUpload.findOne().lean();
    expect(record).toMatchObject({
      publicId: `vastranchal/test/categories/${fields.public_id}`,
      kind: 'image',
    });
  });

  it('after a day, removes unsaved files and keeps used ones', async () => {
    const used = await sign('image', 'categories');
    const unused = await sign('video', 'reels');
    const usedId = `vastranchal/test/categories/${used.public_id}`;
    await Category.create({
      _id: 'sarees',
      label: 'Sarees',
      labelKey: 'sarees',
      group: 'Ethnic',
      sizeSet: 'free',
      position: 1,
      cover: {
        url: `https://res.cloudinary.com/test-cloud/image/upload/v1/${usedId}.webp`,
        publicId: usedId,
      },
    });

    // Too soon: nothing happens.
    expect(await sweepUnusedUploads()).toEqual({ kept: 0, removed: 0, failed: 0 });

    const later = Date.now() + GRACE_MS + 1000;
    expect(await sweepUnusedUploads({ now: later })).toEqual({ kept: 1, removed: 1, failed: 0 });
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledWith(`vastranchal/test/reels/${unused.public_id}`, 'video');
    expect(await MediaUpload.countDocuments()).toBe(0);
  });

  it('tries again later when Cloudinary fails', async () => {
    await sign('image', 'pages');
    destroy.mockRejectedValueOnce(new Error('timeout'));
    const later = Date.now() + GRACE_MS + 1000;
    expect(await sweepUnusedUploads({ now: later })).toMatchObject({ failed: 1 });
    expect(await MediaUpload.countDocuments()).toBe(1);
    expect(await sweepUnusedUploads({ now: later })).toMatchObject({ removed: 1 });
  });
});
