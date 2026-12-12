import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Product } from '../src/modules/catalog/product.model.js';
import { storage } from '../src/services/media/index.js';
import { addMember, photo, signedIn } from './helpers/admin.js';

const URL = '/api/v1/admin/categories';

const sarees = {
  label: 'Sarees',
  group: 'Ethnic',
  sizeSet: 'free',
  description: 'Silk drapes',
  cover: photo('sarees'),
  visible: true,
  onHome: true,
  sizeChart: { note: 'Free size', tables: [] },
};

describe('categories', () => {
  let owner;
  let destroy;
  beforeEach(async () => {
    owner = await signedIn(await addMember());
    destroy = vi.spyOn(storage, 'destroy').mockResolvedValue({ result: 'ok' });
  });
  afterEach(() => vi.restoreAllMocks());

  it('creates one with its web address, and lists it with product counts', async () => {
    const res = await owner.post(URL).send(sarees);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      id: 'sarees',
      label: 'Sarees',
      onHome: true,
      products: { all: 0, live: 0 },
    });
    expect(res.body.data.labelKey).toBeUndefined();

    await Product.create({
      name: 'Plum Saree',
      slug: 'plum',
      category: 'sarees',
      price: 100,
      mrp: 100,
      status: 'active',
    });
    await Product.create({
      name: 'Draft Saree',
      slug: 'draft',
      category: 'sarees',
      price: 100,
      mrp: 100,
    });
    const list = await owner.get(URL);
    expect(list.body.data[0].products).toEqual({ all: 2, live: 1 });
  });

  it('keeps the menu grouped and in order, and moves within a group', async () => {
    await owner.post(URL).send({ ...sarees, onHome: false });
    await owner
      .post(URL)
      .send({ ...sarees, label: 'Dresses', group: 'Western', sizeSet: 'apparel', onHome: false });
    await owner.post(URL).send({ ...sarees, label: 'Lehengas', sizeSet: 'lehenga', onHome: false });
    const ids = async () => (await owner.get(URL)).body.data.map((c) => c.id);
    expect(await ids()).toEqual(['sarees', 'lehengas', 'dresses']);

    await owner.post(`${URL}/lehengas/move`).send({ by: -1 });
    expect(await ids()).toEqual(['lehengas', 'sarees', 'dresses']);
    // Already first in its group: nothing changes.
    await owner.post(`${URL}/lehengas/move`).send({ by: -1 });
    await owner.post(`${URL}/dresses/move`).send({ by: -1 });
    expect(await ids()).toEqual(['lehengas', 'sarees', 'dresses']);
  });

  it('refuses names and addresses already used, whatever the case', async () => {
    await owner.post(URL).send(sarees);
    const name = await owner.post(URL).send({ ...sarees, label: 'SAREES', id: 'other' });
    expect(name.status).toBe(409);
    expect(name.body.error).toMatchObject({
      code: 'CATEGORY_NAME_TAKEN',
      field: 'label',
      params: { name: 'SAREES' },
    });

    const address = await owner.post(URL).send({ ...sarees, label: 'Saree Two', id: 'Sarees' });
    expect(address.body.error).toMatchObject({
      code: 'CATEGORY_ADDRESS_TAKEN',
      params: { slug: 'sarees' },
    });
  });

  it('checks the input with field codes', async () => {
    const res = await owner.post(URL).send({ label: '', group: 'Indo', sizeSet: 'giant' });
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d) => d.code)).toEqual([
      'CATEGORY_NAME_REQUIRED',
      'CATEGORY_GROUP_REQUIRED',
      'CATEGORY_SIZES_REQUIRED',
    ]);
  });

  it('only accepts photos uploaded to our Cloudinary folder', async () => {
    const res = await owner.post(URL).send({
      ...sarees,
      cover: { ...photo(), url: 'https://evil.example/x.webp' },
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'PHOTO_NOT_UPLOADED', field: 'cover' });
  });

  it('home page: needs a cover, has room for six, and hidden ones never show', async () => {
    const noCover = await owner.post(URL).send({ ...sarees, cover: null });
    expect(noCover.body.error.code).toBe('CATEGORY_COVER_REQUIRED');

    for (let i = 1; i <= 6; i += 1) {
      expect((await owner.post(URL).send({ ...sarees, label: `Cat ${i}` })).status).toBe(201);
    }
    const seventh = await owner.post(URL).send({ ...sarees, label: 'Cat 7' });
    expect(seventh.body.error).toMatchObject({ code: 'CATEGORY_HOME_FULL', params: { max: 6 } });

    const hidden = await owner.post(URL).send({ ...sarees, label: 'Cat 8', visible: false });
    expect(hidden.body.data.onHome).toBe(false);
    // Editing one of the six keeps its place.
    expect((await owner.put(`${URL}/cat-1`).send({ ...sarees, label: 'Cat One' })).status).toBe(
      200,
    );
  });

  it('cleans the size chart: numbers stay numbers, blank rows go', async () => {
    const res = await owner.post(URL).send({
      ...sarees,
      sizeChart: {
        note: '',
        tables: [
          {
            title: '',
            columns: ['Size', 'Bust'],
            rows: [
              ['S', 34],
              ['M', ''],
              ['', 1],
            ],
          },
        ],
      },
    });
    expect(res.body.data.sizeChart.tables).toEqual([
      {
        title: 'Size chart',
        columns: ['Size', 'Bust'],
        rows: [
          ['S', 34],
          ['M', ''],
        ],
      },
    ]);
  });

  it('removes the old cover from Cloudinary when it is replaced', async () => {
    await owner.post(URL).send(sarees);
    await owner.put(`${URL}/sarees`).send({ ...sarees, cover: photo('new-cover') });
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/categories/sarees', 'image');
  });

  it('keeps a cover still used by a product', async () => {
    await owner.post(URL).send(sarees);
    await Product.create({
      name: 'Uses it',
      slug: 'uses',
      category: 'sarees',
      price: 1,
      mrp: 1,
      images: [photo('sarees')],
    });
    await owner.put(`${URL}/sarees`).send({ ...sarees, cover: photo('new-cover') });
    expect(destroy).not.toHaveBeenCalled();
  });

  it('deletes only an empty category', async () => {
    await owner.post(URL).send(sarees);
    await Product.create({ name: 'A', slug: 'a', category: 'sarees', price: 1, mrp: 1 });
    const used = await owner.delete(`${URL}/sarees`);
    expect(used.status).toBe(409);
    expect(used.body.error).toMatchObject({ code: 'CATEGORY_HAS_PRODUCTS', params: { count: 1 } });

    await Product.deleteMany({});
    expect((await owner.delete(`${URL}/sarees`)).status).toBe(200);
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/categories/sarees', 'image');
    expect((await owner.get(`${URL}/sarees`)).body.error.code).toBe('CATEGORY_NOT_FOUND');
  });

  it('staff can read names but not change categories', async () => {
    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    await owner.post(URL).send(sarees);
    expect((await staff.get(URL)).status).toBe(200);
    expect((await staff.post(URL).send({ ...sarees, label: 'X' })).status).toBe(403);
  });
});

describe('upload signatures', () => {
  it('signs an upload into the right folder, by permission', async () => {
    const owner = await signedIn(await addMember());
    const res = await owner
      .post('/api/v1/admin/media/sign')
      .send({ kind: 'image', purpose: 'products' });
    expect(res.status).toBe(200);
    expect(res.body.data.uploadUrl).toBe('https://api.cloudinary.com/v1_1/test-cloud/image/upload');
    expect(res.body.data.fields).toMatchObject({
      folder: 'vastranchal/test/products',
      api_key: '123456789',
      allowed_formats: 'jpg,jpeg,png,webp',
    });
    expect(res.body.data.fields.signature).toMatch(/^[a-f0-9]{40}$/);
    expect(JSON.stringify(res.body)).not.toContain('test-secret');

    const staff = await signedIn(await addMember({ email: 'staff@shop.test', role: 'staff' }));
    const refused = await staff
      .post('/api/v1/admin/media/sign')
      .send({ kind: 'image', purpose: 'products' });
    expect(refused.status).toBe(403);
  });
});
