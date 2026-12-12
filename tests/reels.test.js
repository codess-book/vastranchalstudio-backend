import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Product } from '../src/modules/catalog/product.model.js';
import { storage } from '../src/services/media/index.js';
import { addMember, photo, signedIn } from './helpers/admin.js';

const URL = '/api/v1/admin/reels';

const video = (name = 'clip') => ({
  url: `https://res.cloudinary.com/test-cloud/video/upload/v1/vastranchal/test/reels/${name}.mp4`,
  publicId: `vastranchal/test/reels/${name}`,
  width: 1080,
  height: 1920,
  duration: 12,
  size: 4_000_000,
});

const product = (slug, status = 'active') =>
  Product.create({ name: slug, slug, category: 'sarees', price: 100, mrp: 100, status });

describe('reels', () => {
  let owner;
  let saree;
  let destroy;
  const reel = (overrides = {}) => ({
    video: video(),
    poster: photo('cover', 'reels'),
    caption: 'Temple silk, in motion',
    instagramUrl: '',
    productIds: [String(saree._id)],
    visible: true,
    ...overrides,
  });

  beforeEach(async () => {
    owner = await signedIn(await addMember());
    saree = await product('plum-saree');
    destroy = vi.spyOn(storage, 'destroy').mockResolvedValue({ result: 'ok' });
  });
  afterEach(() => vi.restoreAllMocks());

  it('adds a reel and lists it with its products, flagging hidden and deleted ones', async () => {
    const hidden = await product('old-kurta', 'hidden');
    const gone = await product('gone-dress');
    const res = await owner
      .post(URL)
      .send(reel({ productIds: [String(saree._id), String(hidden._id), String(gone._id)] }));
    expect(res.status).toBe(201);
    await Product.deleteOne({ _id: gone._id });

    const [listed] = (await owner.get(URL)).body.data;
    expect(listed.video.publicId).toBe('vastranchal/test/reels/clip');
    expect(listed.products).toEqual([
      expect.objectContaining({ name: 'plum-saree', hidden: false }),
      expect.objectContaining({ name: 'old-kurta', hidden: true }),
      { id: String(gone._id), missing: true, name: 'Deleted product' },
    ]);
  });

  it('checks the video, words and tags', async () => {
    const cases = [
      [{ video: null }, 'VIDEO_REQUIRED', 'video'],
      [{ video: { ...video(), publicId: 'someone-else/clip' } }, 'VIDEO_NOT_UPLOADED', 'video'],
      [{ video: { ...video(), duration: 75 } }, 'VIDEO_TOO_LONG', 'video'],
      [{ video: { ...video(), size: 200 * 1024 * 1024 } }, 'VIDEO_TOO_BIG', 'video'],
      [{ caption: '' }, 'REEL_LINE_REQUIRED', 'caption'],
      [{ instagramUrl: 'https://example.com/x' }, 'INSTAGRAM_LINK', 'instagramUrl'],
      [{ productIds: [] }, 'REEL_TAG_REQUIRED', 'productIds'],
      [{ productIds: ['64b000000000000000000000'] }, 'REEL_TAG_DELETED', 'productIds'],
    ];
    for (const [change, code, field] of cases) {
      const res = await owner.post(URL).send(reel(change));
      expect(res.status, code).toBe(422);
      expect(res.body.error).toMatchObject({ code, field });
    }
    const long = await owner.post(URL).send(reel({ video: { ...video(), duration: 75 } }));
    expect(long.body.error.params).toEqual({ max: 60 });
  });

  it('allows twelve reels at most, and moves them', async () => {
    const ids = [];
    for (let i = 0; i < 12; i += 1) {
      ids.push((await owner.post(URL).send(reel({ caption: `Reel ${i}` }))).body.data.id);
    }
    const full = await owner.post(URL).send(reel());
    expect(full.body.error).toMatchObject({ code: 'REELS_FULL', params: { max: 12 } });

    await owner.post(`${URL}/${ids[1]}/move`).send({ by: -1 });
    const order = (await owner.get(URL)).body.data.map((r) => r.caption);
    expect(order.slice(0, 3)).toEqual(['Reel 1', 'Reel 0', 'Reel 2']);
  });

  it('removes a replaced video and cover from Cloudinary, and all files on delete', async () => {
    const { body } = await owner.post(URL).send(reel());
    await owner.put(`${URL}/${body.data.id}`).send(reel({ video: video('new') }));
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/reels/clip', 'video');
    expect(destroy).toHaveBeenCalledTimes(1);

    await owner.delete(`${URL}/${body.data.id}`);
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/reels/new', 'video');
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/reels/cover', 'image');
    expect((await owner.get(URL)).body.data).toEqual([]);
  });

  it('signs video uploads with the phone-sized copy made on arrival', async () => {
    const res = await owner
      .post('/api/v1/admin/media/sign')
      .send({ kind: 'video', purpose: 'reels' });
    expect(res.status).toBe(200);
    expect(res.body.data.uploadUrl).toContain('/video/upload');
    expect(res.body.data.fields).toMatchObject({
      folder: 'vastranchal/test/reels',
      eager: 'c_limit,h_1280,q_auto,vc_auto,w_720/mp4',
      eager_async: true,
    });
  });
});
