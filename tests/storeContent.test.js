import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { DEFAULTS } from '../src/modules/content/defaults/index.js';
import { Reel } from '../src/modules/content/reel.model.js';
import { SiteContent } from '../src/modules/content/siteContent.model.js';
import { DEFAULT_SETTINGS } from '../src/config/settings.js';
import { Settings } from '../src/modules/settings/settings.model.js';
import { parseBody } from '../src/modules/store/content.service.js';
import { app, photo } from './helpers/admin.js';

const API = '/api/v1/store';

const slide = (id, extra = {}) => ({
  id,
  eyebrow: 'Festive',
  lines: ['The Silk', ''],
  cta: 'Shop sarees',
  to: '/collections/sarees',
  image: photo(`slide-${id}`, 'content'),
  mobileImage: null,
  visible: true,
  startsOn: null,
  endsOn: null,
  ...extra,
});

const look = (id) => ({
  id,
  title: `Look ${id}`,
  label: 'Sarees',
  to: '/collections/sarees',
  image: photo(`look-${id}`, 'content'),
});

const saveSection = (key, data) => SiteContent.create({ _id: key, data, media: [] });

describe('store website content', () => {
  beforeEach(async () => {
    await Category.create({
      _id: 'sarees',
      label: 'Sarees',
      labelKey: 'sarees',
      group: 'Ethnic',
      sizeSet: 'free',
      position: 1,
    });
  });

  it('starts with no slides, no photo-less parts and the lookbook off', async () => {
    const res = await request(app).get(`${API}/home`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      slides: [],
      edits: [],
      story: null,
      lookbook: null,
      newArrivals: [],
    });
    expect(res.body.data.brandLine.text).toContain('*tradition*');
  });

  it('shows only slides live today, and the lookbook with three or more looks', async () => {
    await saveSection('home', {
      ...structuredClone(DEFAULTS.home),
      slides: [
        slide('a'),
        slide('b', { visible: false }),
        slide('c', { endsOn: '2020-01-01' }),
        slide('d', { startsOn: '2999-01-01' }),
      ],
    });
    await saveSection('lookbook', {
      ...structuredClone(DEFAULTS.lookbook),
      visible: true,
      looks: [look('1'), look('2')],
    });
    let res = await request(app).get(`${API}/home`);
    expect(res.body.data.slides.map((s) => s.id)).toEqual(['a']);
    expect(res.body.data.slides[0]).toMatchObject({ lines: ['The Silk'], mobileImage: null });
    expect(res.body.data.lookbook).toBeNull();

    await SiteContent.updateOne({ _id: 'lookbook' }, { $push: { 'data.looks': look('3') } });
    res = await request(app).get(`${API}/home`);
    expect(res.body.data.lookbook.looks.map((l) => l.category)).toEqual([
      'Sarees',
      'Sarees',
      'Sarees',
    ]);
  });

  it('lists visible reels with their live products and the phone-sized video', async () => {
    const live = await Product.create({
      name: 'Plum Saree',
      slug: 'plum-saree',
      category: 'sarees',
      price: 100,
      mrp: 120,
      status: 'active',
      images: [photo('plum', 'products')],
    });
    const draft = await Product.create({
      name: 'Draft',
      slug: 'draft',
      category: 'sarees',
      price: 100,
      mrp: 100,
    });
    const video = {
      url: 'https://res.cloudinary.com/test-cloud/video/upload/v1/vastranchal/test/reels/clip.mov',
      publicId: 'vastranchal/test/reels/clip',
      width: 1080,
      height: 1920,
      duration: 12,
      size: 4_000_000,
    };
    await Reel.create([
      { video, caption: 'One', products: [live._id, draft._id], position: 1 },
      { video, caption: 'Hidden', products: [], visible: false, position: 2 },
    ]);
    const res = await request(app).get(`${API}/reels`);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].video).toBe(
      'https://res.cloudinary.com/test-cloud/video/upload/c_limit,h_1280,q_auto,vc_auto,w_720/v1/vastranchal/test/reels/clip.mp4',
    );
    expect(res.body.data[0].products).toEqual([
      expect.objectContaining({ slug: 'plum-saree', categoryLabel: 'Sarees', mrp: 120 }),
    ]);
  });

  it('fills page text in from settings and lays it out in blocks', async () => {
    await Settings.create({
      _id: 'store',
      sections: {
        shipping: { ...structuredClone(DEFAULT_SETTINGS.shipping), freeShippingMin: 1499 },
      },
    });
    const res = await request(app).get(`${API}/pages/shipping`);
    expect(res.status).toBe(200);
    const charges = res.body.data.policy.sections[0].body;
    expect(charges[0].table.rows[0][0]).toBe('₹1,499 and above');
    expect(charges[1]).toBe(
      'Cash on Delivery orders have a ₹49 COD charge. Pay online to skip it.',
    );

    const faq = await request(app).get(`${API}/pages/faq`);
    expect(faq.body.data.faq[0].items[0]).toHaveProperty('q');
    const about = await request(app).get(`${API}/pages/about`);
    expect(about.body.data.about.image).toBeNull();
    expect((await request(app).get(`${API}/pages/nope`)).status).toBe(404);
  });

  it('parses page text: paragraphs, bullets, notes and tables', () => {
    expect(parseBody('One\ntwo\n\n- a\n- b\n\n! Careful\n\nA | B\n1 | 2')).toEqual([
      'One two',
      { list: ['a', 'b'] },
      { note: 'Careful' },
      { table: { head: ['A', 'B'], rows: [['1', '2']] } },
    ]);
  });
});
