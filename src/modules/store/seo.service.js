import mongoose from 'mongoose';
import { COLLECTIONS } from '../../config/store.js';
import { env } from '../../config/env.js';
import { Category } from '../catalog/category.model.js';
import { Product } from '../catalog/product.model.js';
import { getSettings } from '../settings/settings.service.js';

/**
 * What search engines and link previews read without running the shop's
 * JavaScript:
 *   - sitemap.xml: every page worth finding (home, collections, live
 *     products with their photo, information pages), with when it changed.
 *   - robots.txt: what not to crawl (account, checkout, bag) and where the
 *     sitemap is.
 *   - share pages: a product's title, description and photo as Open Graph
 *     tags, for WhatsApp, Instagram and Facebook link previews (they never
 *     run JavaScript). People who open one are sent on to the product.
 * Every address is built from CLIENT_URL, the shop's public address.
 */
const INFO_PAGES = [
  'about',
  'faq',
  'contact',
  'shipping',
  'returns',
  'cancellation',
  'privacy',
  'terms',
];

const xml = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

const day = (d) => new Date(d).toISOString().slice(0, 10);

export async function sitemap() {
  const base = env.clientUrl;
  const categories = await Category.find({ visible: true }, '_id updatedAt').lean();
  const [products] = await Promise.all([
    Product.find(
      { status: 'active', category: mongoose.trusted({ $in: categories.map((c) => c._id) }) },
      'slug name updatedAt images',
    )
      .sort({ updatedAt: -1 })
      .limit(45_000)
      .lean(),
  ]);
  const newest = products[0]?.updatedAt ?? new Date();
  const url = ({ loc, lastmod, priority, image }) =>
    [
      '  <url>',
      `    <loc>${xml(loc)}</loc>`,
      lastmod && `    <lastmod>${day(lastmod)}</lastmod>`,
      priority && `    <priority>${priority}</priority>`,
      image &&
        `    <image:image><image:loc>${xml(image.url)}</image:loc><image:title>${xml(image.title)}</image:title></image:image>`,
      '  </url>',
    ]
      .filter(Boolean)
      .join('\n');
  const entries = [
    url({ loc: `${base}/`, lastmod: newest, priority: '1.0' }),
    ...Object.keys(COLLECTIONS).map((slug) =>
      url({ loc: `${base}/collections/${slug}`, lastmod: newest, priority: '0.8' }),
    ),
    ...categories.map((c) =>
      url({ loc: `${base}/collections/${c._id}`, lastmod: c.updatedAt, priority: '0.8' }),
    ),
    ...products.map((p) =>
      url({
        loc: `${base}/products/${p.slug}`,
        lastmod: p.updatedAt,
        priority: '0.7',
        image: p.images[0] && { url: p.images[0].url, title: p.name },
      }),
    ),
    ...INFO_PAGES.map((slug) => url({ loc: `${base}/pages/${slug}`, priority: '0.3' })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries.join('\n')}
</urlset>
`;
}

export function robots() {
  const base = env.clientUrl;
  return `User-agent: *
Allow: /
Disallow: /account
Disallow: /checkout
Disallow: /cart
Disallow: /order/
Disallow: /wishlist
Disallow: /search
Disallow: /login
Disallow: /register
Disallow: /forgot-password
Disallow: /reset-password
Disallow: /verify-email

Sitemap: ${base}/sitemap.xml
`;
}

/** A small Cloudinary copy for previews: 1200 px wide, JPEG (every app shows it). */
const previewImage = (url) =>
  url?.includes('/upload/') ? url.replace('/upload/', '/upload/c_limit,w_1200,f_jpg,q_auto/') : url;

const shorten = (text, max = 180) => {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

/** GET /store/share/products/:slug: Open Graph tags, then on to the product page. */
export async function productShare(slug) {
  const p = await Product.findOne(
    { slug, status: 'active' },
    'name slug description price images',
  ).lean();
  if (!p) return null;
  const { store } = await getSettings();
  const link = `${env.clientUrl}/products/${p.slug}`;
  const title = `${p.name} | ${store.name}`;
  const description = shorten(
    p.description ||
      `${p.name}, ₹${p.price.toLocaleString('en-IN')}. Shop women's ethnic and western wear at ${store.name}.`,
  );
  const image = previewImage(p.images[0]?.url);
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<title>${xml(title)}</title>
<meta name="description" content="${xml(description)}">
<link rel="canonical" href="${xml(link)}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="${xml(store.name)}">
<meta property="og:title" content="${xml(title)}">
<meta property="og:description" content="${xml(description)}">
<meta property="og:url" content="${xml(link)}">
${image ? `<meta property="og:image" content="${xml(image)}">\n<meta name="twitter:image" content="${xml(image)}">` : ''}
<meta property="product:price:amount" content="${p.price}">
<meta property="product:price:currency" content="INR">
<meta name="twitter:card" content="summary_large_image">
<meta http-equiv="refresh" content="0; url=${xml(link)}">
</head><body><a href="${xml(link)}">${xml(p.name)}</a></body></html>
`;
}
