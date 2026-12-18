import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { StockAlert } from '../src/modules/catalog/stockAlert.model.js';
import { clearOutbox, outbox } from '../src/services/email/index.js';
import { storage } from '../src/services/media/index.js';
import { addMember, photo, signedIn } from './helpers/admin.js';

const URL = '/api/v1/admin/products';

const saree = (extra = {}) => ({
  name: 'Plum Silk Saree',
  slug: '',
  category: 'sarees',
  status: 'active',
  images: [photo('plum-1', 'products')],
  price: 2499,
  mrp: 3299,
  sizes: [{ size: 'Free Size', stock: 4 }],
  colors: ['Purple'],
  badge: 'New',
  bestseller: false,
  description: 'Soft silk saree with a zari border, made for festive days.',
  specs: [{ label: 'Fabric', value: 'Silk' }],
  ...extra,
});

describe('products', () => {
  let manager;
  let destroy;
  beforeEach(async () => {
    await Category.create({
      _id: 'sarees',
      label: 'Sarees',
      labelKey: 'sarees',
      group: 'Ethnic',
      sizeSet: 'free',
      position: 1,
    });
    manager = await signedIn(await addMember({ email: 'riya@shop.test', role: 'manager' }));
    destroy = vi.spyOn(storage, 'destroy').mockResolvedValue({ result: 'ok' });
  });
  afterEach(() => vi.restoreAllMocks());

  it('creates a product with a web address from its name', async () => {
    const res = await manager.post(URL).send(saree());
    expect(res.status).toBe(201);
    expect(res.body.data.product).toMatchObject({
      slug: 'plum-silk-saree',
      status: 'active',
      price: 2499,
    });
    expect(res.body.data.restocked).toEqual([]);
  });

  it('checks the same rules as the admin form', async () => {
    const res = await manager.post(URL).send(
      saree({
        mrp: 100,
        sizes: [
          { size: 'M', stock: 1 },
          { size: 'm', stock: 2 },
        ],
        images: [],
        description: 'short',
      }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d) => [d.field, d.code])).toEqual([
      ['mrp', 'MRP_BELOW_PRICE'],
      ['sizes.1.size', 'SIZE_TWICE'],
      ['images', 'LIVE_NEEDS_PHOTO'],
      ['description', 'LIVE_NEEDS_DESCRIPTION'],
    ]);
    // A draft may be half done.
    const draft = await manager
      .post(URL)
      .send(saree({ status: 'draft', images: [], description: '' }));
    expect(draft.status).toBe(201);
  });

  it('refuses a missing category, a taken address and outside photos', async () => {
    const gone = await manager.post(URL).send(saree({ category: 'nope' }));
    expect(gone.body.error).toMatchObject({ code: 'CATEGORY_REMOVED', field: 'category' });

    await manager.post(URL).send(saree());
    const taken = await manager.post(URL).send(saree({ name: 'Another', slug: 'plum-silk-saree' }));
    expect(taken.body.error).toMatchObject({ code: 'PRODUCT_ADDRESS_TAKEN', field: 'slug' });

    const outside = await manager
      .post(URL)
      .send(saree({ images: [{ ...photo(), url: 'https://x.test/a.jpg' }] }));
    expect(outside.body.error.code).toBe('PHOTO_NOT_UPLOADED');

    const many = await manager
      .post(URL)
      .send(saree({ images: Array.from({ length: 7 }, (_, i) => photo(`p${i}`, 'products')) }));
    expect(many.body.error).toMatchObject({ code: 'PHOTOS_MAX', params: { max: 6 } });
  });

  it('lists with search, tabs, stock filters and category names', async () => {
    await manager.post(URL).send(saree());
    await manager
      .post(URL)
      .send(
        saree({ name: 'Ivory Draft', status: 'draft', sizes: [{ size: 'Free Size', stock: 0 }] }),
      );
    await manager
      .post(URL)
      .send(saree({ name: 'Rose Low', sizes: [{ size: 'Free Size', stock: 1 }] }));

    const all = (await manager.get(URL)).body.data;
    expect(all.counts).toEqual({ all: 3, active: 2, draft: 1, hidden: 0 });
    expect(all.items[0]).toMatchObject({
      name: 'Rose Low',
      categoryLabel: 'Sarees',
      image: photo('plum-1', 'products').url,
    });
    expect(all.pagination).toMatchObject({ page: 1, total: 3 });

    expect((await manager.get(`${URL}?status=draft`)).body.data.items.map((p) => p.name)).toEqual([
      'Ivory Draft',
    ]);
    expect((await manager.get(`${URL}?stock=low`)).body.data.items.map((p) => p.name)).toEqual([
      'Rose Low',
    ]);
    expect((await manager.get(`${URL}?stock=out`)).body.data.items.map((p) => p.name)).toEqual([
      'Ivory Draft',
    ]);
    const search = (await manager.get(`${URL}?q=ROSE`)).body.data;
    expect(search.items.map((p) => p.name)).toEqual(['Rose Low']);
    expect(search.counts.all).toBe(1);
    // A search with regex characters is just text.
    expect((await manager.get(`${URL}?q=.*`)).body.data.items).toEqual([]);
  });

  it('going live needs a photo and a description', async () => {
    const { id } = (await manager.post(URL).send(saree({ status: 'draft', images: [] }))).body.data
      .product;
    const res = await manager.patch(`${URL}/${id}/status`).send({ status: 'active' });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'LIVE_NEEDS_PHOTO', field: 'images' });
    expect(
      (await manager.patch(`${URL}/${id}/status`).send({ status: 'hidden' })).body.data.status,
    ).toBe('hidden');
  });

  it('duplicates as a draft with no stock and shared photos', async () => {
    const { id } = (await manager.post(URL).send(saree())).body.data.product;
    const copy = (await manager.post(`${URL}/${id}/duplicate`)).body.data;
    expect(copy).toMatchObject({
      name: 'Plum Silk Saree (copy)',
      slug: 'plum-silk-saree-copy',
      status: 'draft',
    });
    expect(copy.sizes).toEqual([{ size: 'Free Size', stock: 0 }]);
    const again = (await manager.post(`${URL}/${id}/duplicate`)).body.data;
    expect(again.slug).toBe('plum-silk-saree-copy-2');

    // Deleting the copy keeps the original's photo on Cloudinary.
    await manager.delete(`${URL}/${copy.id}`);
    await manager.delete(`${URL}/${again.id}`);
    expect(destroy).not.toHaveBeenCalled();
    await manager.delete(`${URL}/${id}`);
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/products/plum-1', 'image');
  });

  it('removes photos taken off a product from Cloudinary', async () => {
    const { id } = (
      await manager
        .post(URL)
        .send(saree({ images: [photo('a', 'products'), photo('b', 'products')] }))
    ).body.data.product;
    await manager.put(`${URL}/${id}`).send(saree({ images: [photo('b', 'products')] }));
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledWith('vastranchal/test/products/a', 'image');
  });

  it('tells you which sold-out sizes came back while shoppers wait', async () => {
    const created = (
      await manager.post(URL).send(
        saree({
          sizes: [
            { size: 'S', stock: 0 },
            { size: 'M', stock: 0 },
          ],
        }),
      )
    ).body.data.product;
    await StockAlert.create([
      { product: created.id, size: 'S' },
      { product: created.id, size: 'S' },
      { product: created.id, size: 'M' },
    ]);
    const detail = (await manager.get(`${URL}/${created.id}`)).body.data;
    expect(detail.waiting.map((w) => [w.size, w.waiting]).sort()).toEqual([
      ['M', 1],
      ['S', 2],
    ]);

    const res = await manager.put(`${URL}/${created.id}`).send(
      saree({
        sizes: [
          { size: 'S', stock: 3 },
          { size: 'M', stock: 0 },
        ],
      }),
    );
    expect(res.body.data.restocked.map((r) => [r.size, r.waiting])).toEqual([['S', 2]]);
  });

  it('staff cannot see products; content editors can use the picker', async () => {
    await manager.post(URL).send(saree());
    const staff = await signedIn(await addMember({ email: 'aman@shop.test', role: 'staff' }));
    expect((await staff.get(URL)).status).toBe(403);
    expect((await staff.get(`${URL}/options`)).status).toBe(403);
    const options = (await manager.get(`${URL}/options`)).body.data;
    expect(options).toEqual([
      expect.objectContaining({ name: 'Plum Silk Saree', category: 'Sarees' }),
    ]);
  });

  it('answers unknown products with PRODUCT_NOT_FOUND', async () => {
    const res = await manager.get(`${URL}/65a000000000000000000000`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('PRODUCT_NOT_FOUND');
  });
});

describe('stock and waiting shoppers', () => {
  let manager;
  let product;
  beforeEach(async () => {
    await Category.create({
      _id: 'sarees',
      label: 'Sarees',
      labelKey: 'sarees',
      group: 'Ethnic',
      sizeSet: 'free',
      position: 1,
    });
    manager = await signedIn(await addMember({ email: 'riya@shop.test', role: 'manager' }));
    product = await Product.create({
      ...saree(),
      slug: 'plum',
      sizes: [
        { size: 'S', stock: 0 },
        { size: 'M', stock: 1 },
        { size: 'L', stock: 9 },
      ],
    });
  });

  it('lists waiting, low and out tabs', async () => {
    await StockAlert.create([
      { product: product._id, size: 'S' },
      { product: product._id, size: 'S' },
    ]);
    const data = (await manager.get('/api/v1/admin/stock')).body.data;
    expect(data.counts).toEqual({ waiting: 1, low: 1, out: 1 });
    expect(data.shoppersWaiting).toBe(2);
    expect(data.items[0]).toMatchObject({
      name: 'Plum Silk Saree',
      size: 'S',
      stock: 0,
      waiting: 2,
    });
    const low = (await manager.get('/api/v1/admin/stock?tab=low')).body.data;
    expect(low.items.map((r) => r.size)).toEqual(['M']);
  });

  it('sets one size and says how many shoppers are waiting for it', async () => {
    await StockAlert.create([{ product: product._id, size: 'S' }]);
    const res = await manager
      .put(`/api/v1/admin/products/${product.id}/stock`)
      .send({ size: 'S', stock: 5 });
    expect(res.body.data).toEqual({ waiting: 1 });
    expect((await Product.findById(product.id)).sizes.find((s) => s.size === 'S').stock).toBe(5);

    const bad = await manager
      .put(`/api/v1/admin/products/${product.id}/stock`)
      .send({ size: 'S', stock: -1 });
    expect(bad.body.error).toMatchObject({ code: 'STOCK_NUMBER', field: 'stock' });
    const none = await manager
      .put(`/api/v1/admin/products/${product.id}/stock`)
      .send({ size: 'XXL', stock: 1 });
    expect(none.body.error.code).toBe('SIZE_NOT_FOUND');
  });

  it('marks shoppers as told only once stock is back', async () => {
    await StockAlert.create([
      { product: product._id, size: 'S', phone: '9876543210', email: 'asha@mail.test' },
      { product: product._id, size: 'S', phone: '9123456780' },
    ]);
    clearOutbox();
    const notify = (size) =>
      manager.post('/api/v1/admin/stock-alerts/notify').send({ productId: product.id, size });

    expect((await notify('S')).body.error.code).toBe('STOCK_NEEDED_FIRST');
    await Product.updateOne(
      { _id: product._id, 'sizes.size': 'S' },
      { $set: { 'sizes.$.stock': 2 } },
    );
    const told = (await notify('S')).body.data;
    expect(told).toMatchObject({ notified: 2, emailed: 1 });
    // WhatsApp needs a person to press Send: one ready-made chat per shopper.
    expect(told.whatsapp.map((w) => w.phone).sort()).toEqual(['9123456780', '9876543210']);
    expect(decodeURIComponent(told.whatsapp[0].link)).toContain('is back in stock');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(outbox.map((m) => m.to)).toEqual(['asha@mail.test']);
    expect(outbox[0].subject).toContain('Back in stock');
    expect((await notify('S')).body.error.code).toBe('NO_ONE_WAITING');

    const data = (await manager.get('/api/v1/admin/stock')).body.data;
    expect(data.counts.waiting).toBe(0);
    expect(data.recent).toEqual([
      expect.objectContaining({
        name: 'Plum Silk Saree',
        size: 'S',
        waiting: 2,
        notifiedBy: 'Neha (Manager)',
      }),
    ]);
  });
});
