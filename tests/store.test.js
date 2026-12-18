import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { StockAlert } from '../src/modules/catalog/stockAlert.model.js';
import { addMember, app, photo, signedIn } from './helpers/admin.js';

const API = '/api/v1/store';
const DAY = 86_400_000;

const category = (id, label, group, extra = {}) =>
  Category.create({
    _id: id,
    label,
    labelKey: label.toLowerCase(),
    group,
    sizeSet: 'apparel',
    position: 1,
    ...extra,
  });

const product = (slug, extra = {}) =>
  Product.create({
    name: slug.replace(/-/g, ' '),
    slug,
    category: 'sarees',
    status: 'active',
    images: [photo(`${slug}-1`, 'products'), photo(`${slug}-2`, 'products')],
    price: 2000,
    mrp: 2000,
    sizes: [{ size: 'Free Size', stock: 3 }],
    colors: ['Red'],
    description: 'A soft silk saree with a zari border for festive days.',
    specs: [{ label: 'Fabric', value: 'Banarasi silk' }],
    ...extra,
  });

const slugs = (res) => res.body.data.products.map((p) => p.slug);

describe('store catalogue', () => {
  beforeEach(async () => {
    await category('sarees', 'Sarees', 'Ethnic', {
      sizeChart: {
        note: '',
        tables: [{ title: 'Saree', columns: ['Length'], rows: [['Free Size', 5.5]] }],
      },
    });
    await category('dresses', 'Dresses', 'Western', { position: 2, sizeSet: 'apparel' });
    await category('hidden-cat', 'Hidden', 'Western', { visible: false, position: 3 });

    await product('red-silk-saree', { price: 1500, mrp: 3000, bestseller: true });
    await product('blue-cotton-saree', {
      colors: ['Blue'],
      price: 4500,
      createdAt: new Date(Date.now() - 90 * DAY),
    });
    await product('linen-dress', {
      category: 'dresses',
      sizes: [
        { size: 'S', stock: 0 },
        { size: 'M', stock: 2 },
      ],
      colors: ['Black'],
      specs: [{ label: 'Fabric', value: 'Linen' }],
      description: 'An easy linen dress with pockets, for warm days out.',
    });
    await product('draft-saree', { status: 'draft' });
    await product('hidden-cat-dress', { category: 'hidden-cat' });
  });

  it('lists the menu of visible categories', async () => {
    const res = await request(app).get(`${API}/categories`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((c) => [c.slug, c.group])).toEqual([
      ['sarees', 'ethnic'],
      ['dresses', 'western'],
    ]);
  });

  it('shows only live products in visible categories', async () => {
    const res = await request(app).get(`${API}/collections/all/products`);
    expect(res.status).toBe(200);
    expect(slugs(res).sort()).toEqual(['blue-cotton-saree', 'linen-dress', 'red-silk-saree']);
    expect(res.body.meta).toEqual({ page: 1, limit: 12, total: 3, totalPages: 1 });
    const card = res.body.data.products.find((p) => p.slug === 'red-silk-saree');
    expect(card).toMatchObject({
      categoryLabel: 'Sarees',
      group: 'ethnic',
      colors: [{ name: 'Red', hex: '#b8322f' }],
      sizes: ['Free Size'],
      soldOut: false,
      isNew: true,
    });
    expect(card.images).toHaveLength(2);
  });

  it('gathers rule-based collections and category pages', async () => {
    const get = (slug) => request(app).get(`${API}/collections/${slug}/products`);
    expect(slugs(await get('western'))).toEqual(['linen-dress']);
    expect(slugs(await get('sale'))).toEqual(['red-silk-saree']);
    expect(slugs(await get('bestsellers'))).toEqual(['red-silk-saree']);
    expect(slugs(await get('new-arrivals'))).not.toContain('blue-cotton-saree');

    const sarees = await get('sarees');
    expect(sarees.body.data.collection).toMatchObject({
      title: 'Sarees',
      eyebrow: 'Ethnic wear',
      group: 'ethnic',
    });
    expect(sarees.body.data.collection.related.map((r) => r.slug)).toEqual(['sarees']);

    expect((await get('hidden-cat')).status).toBe(404);
    expect((await get('nope')).status).toBe(404);
  });

  it('filters, sorts and counts filter choices', async () => {
    const url = `${API}/collections/all/products`;
    const blue = await request(app).get(url).query({ color: 'Blue' });
    expect(slugs(blue)).toEqual(['blue-cotton-saree']);
    // Size S is sold out, so it does not match and is not offered.
    const small = await request(app).get(url).query({ size: 'S' });
    expect(slugs(small)).toEqual([]);
    expect(small.body.data.facets.sizes.map((s) => s.value)).not.toContain('S');

    const cheap = await request(app).get(url).query({ price: '0-1999', sort: 'price-asc' });
    expect(slugs(cheap)).toEqual(['red-silk-saree']);
    const sorted = await request(app).get(url).query({ sort: 'price-desc', limit: 2 });
    expect(slugs(sorted)).toEqual(['blue-cotton-saree', 'linen-dress']);
    expect(sorted.body.meta.totalPages).toBe(2);

    // A hand-edited link with junk values still works.
    const junk = await request(app).get(url).query({ sort: 'cheapest', price: '5-6', page: 'x' });
    expect(junk.status).toBe(200);
    expect(junk.body.meta.total).toBe(3);
  });

  it('searches names, categories, specs and common spellings', async () => {
    const find = (q) => request(app).get(`${API}/search`).query({ q });
    expect(slugs(await find('sari')).sort()).toEqual(['blue-cotton-saree', 'red-silk-saree']);
    expect(slugs(await find('linen'))).toEqual(['linen-dress']);
    expect(slugs(await find('banarasi blue'))).toEqual(['blue-cotton-saree']);
    expect(slugs(await find(''))).toEqual([]);

    // Hindi words, including ड़ typed as two characters (ड + dot).
    expect(slugs(await find('लाल साड़ी'))).toEqual(['red-silk-saree']);
    expect(slugs(await find('\u0928\u0940\u0932\u0940 \u0938\u093e\u0921\u093c\u0940'))).toEqual([
      'blue-cotton-saree',
    ]);

    const suggest = await request(app).get(`${API}/search/suggest`).query({ q: 'saree' });
    expect(suggest.body.data).toHaveLength(2);
  });

  it('serves a product page with stock per size and its size chart', async () => {
    const res = await request(app).get(`${API}/products/linen-dress`);
    expect(res.status).toBe(200);
    const { product: p, related } = res.body.data;
    expect(p).toMatchObject({
      slug: 'linen-dress',
      specs: { Fabric: 'Linen' },
      sizeOptions: [
        { value: 'S', available: false, low: false },
        { value: 'M', available: true, low: true },
      ],
      sizeChart: null,
      shipsIn: '24 hours',
    });
    expect(p.sku).toMatch(/^VS-DRE-/);
    expect(related.map((r) => r.slug)).not.toContain('linen-dress');

    const saree = await request(app).get(`${API}/products/red-silk-saree`);
    expect(saree.body.data.product.sizeChart.tables[0].title).toBe('Saree');

    expect((await request(app).get(`${API}/products/draft-saree`)).status).toBe(404);
    expect((await request(app).get(`${API}/products/hidden-cat-dress`)).status).toBe(404);
  });

  it('holds new reviews until the team approves them', async () => {
    const url = `${API}/products/red-silk-saree/reviews`;
    const sent = await request(app).post(url).send({
      rating: 5,
      title: 'Lovely',
      body: 'The silk is soft and the colour is exactly as shown.',
      name: 'Asha',
    });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toEqual({ status: 'pending' });

    let list = await request(app).get(url);
    expect(list.body.data.summary.count).toBe(0);

    // The team approves it in the admin: it shows, and counts in the stars.
    const owner = await signedIn(await addMember());
    const queue = (await owner.get('/api/v1/admin/reviews')).body.data;
    expect(queue.counts).toMatchObject({ pending: 1, approved: 0 });
    expect(queue.items[0]).toMatchObject({
      name: 'Asha',
      rating: 5,
      product: { name: expect.any(String), slug: 'red-silk-saree' },
    });
    const bell = (await owner.get('/api/v1/admin/notifications')).body.data;
    expect(bell.items[0].type).toBe('review_pending');
    const approved = await owner
      .put(`/api/v1/admin/reviews/${queue.items[0].id}`)
      .send({ status: 'approved' });
    expect(approved.body.data.status).toBe('approved');
    list = await request(app).get(url);
    expect(list.body.data.summary).toMatchObject({ average: 5, count: 1 });
    expect(list.body.data.reviews[0]).toMatchObject({ name: 'Asha', rating: 5 });
    const card = (
      await request(app).get(`${API}/collections/all/products`)
    ).body.data.products.find((c) => c.slug === 'red-silk-saree');
    expect(card).toMatchObject({ rating: 5, reviewCount: 1 });

    // Rejected later: gone from the page and the stars.
    await owner.put(`/api/v1/admin/reviews/${queue.items[0].id}`).send({ status: 'rejected' });
    expect((await request(app).get(url)).body.data.summary.count).toBe(0);
    expect((await Product.findOne({ slug: 'red-silk-saree' }).lean()).rating).toEqual({
      average: 0,
      count: 0,
    });
    // Staff do not manage products.
    const staff = await signedIn(await addMember({ email: 's@shop.test', role: 'staff' }));
    expect((await staff.get('/api/v1/admin/reviews')).status).toBe(403);

    const short = await request(app).post(url).send({ rating: 4, body: 'ok', name: 'A' });
    expect(short.status).toBe(422);
  });

  it('takes back-in-stock requests only for sold-out sizes, once per phone', async () => {
    const url = `${API}/products/linen-dress/stock-alerts`;
    const ok = await request(app).post(url).send({ size: 'S', phone: '+91 98765 43210' });
    expect(ok.status).toBe(201);
    await request(app).post(url).send({ size: 'S', phone: '9876543210' });
    expect(await StockAlert.countDocuments({ size: 'S', phone: '9876543210' })).toBe(1);

    const inStock = await request(app).post(url).send({ size: 'M', phone: '9876543210' });
    expect(inStock.body.error.code).toBe('SIZE_IN_STOCK');
    const badPhone = await request(app).post(url).send({ size: 'S', phone: '12345' });
    expect(badPhone.status).toBe(422);
  });

  it('gives search engines a sitemap and robots.txt, and link previews a share page', async () => {
    const map = await request(app).get(`${API}/sitemap.xml`);
    expect(map.status).toBe(200);
    expect(map.headers['content-type']).toContain('application/xml');
    expect(map.text).toContain('<loc>http://localhost:5173/products/red-silk-saree</loc>');
    expect(map.text).toContain('<loc>http://localhost:5173/collections/sarees</loc>');
    expect(map.text).toContain('<loc>http://localhost:5173/collections/new-arrivals</loc>');
    expect(map.text).toContain('<loc>http://localhost:5173/pages/privacy</loc>');
    expect(map.text).not.toContain('draft-saree');
    expect(map.text).not.toContain('hidden-cat');

    const robots = await request(app).get(`${API}/robots.txt`);
    expect(robots.text).toContain('Disallow: /checkout');
    expect(robots.text).toContain('Sitemap: http://localhost:5173/sitemap.xml');

    const share = await request(app).get(`${API}/share/products/linen-dress`);
    expect(share.status).toBe(200);
    expect(share.text).toContain(
      '<meta property="og:title" content="linen dress | Vastranchal Studio">',
    );
    expect(share.text).toContain('An easy linen dress with pockets');
    expect(share.text).toContain('og:image');
    expect(share.text).toContain('url=http://localhost:5173/products/linen-dress');
    const gone = await request(app).get(`${API}/share/products/draft-saree`);
    expect(gone.status).toBe(302);
  });
});
