/**
 * Sample data for development only:
 *  - the store owner's local login, if missing (an existing one keeps its
 *    password; add staff from the Team page);
 *  - the sample catalog: categories with size charts, and products whose
 *    photos are uploaded once to Cloudinary's dev folder (re-runs reuse them);
 *  - a few shoppers waiting for sold-out sizes, for the Stock alerts page;
 *  - the website content: home banners, lookbook, pages and reels (sample
 *    videos uploaded once, like the photos);
 *  - sample discount codes (store settings keep their defaults until saved).
 * Safe to run again: it resets the sample catalog records and leaves products
 * and categories you added yourself alone. Website content and reels are
 * reset to the samples.
 *
 *   npm run seed:dev
 *
 * Refuses to touch production or any Atlas database. Later sections add
 * their sample products, orders and content here.
 */
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { env } from '../src/config/env.js';
import { AdminUser } from '../src/modules/admin/adminUser.model.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { v2 as cloudinary } from 'cloudinary';
import { Category } from '../src/modules/catalog/category.model.js';
import { Product } from '../src/modules/catalog/product.model.js';
import { StockAlert } from '../src/modules/catalog/stockAlert.model.js';
import { Reel } from '../src/modules/content/reel.model.js';
import { Coupon } from '../src/modules/coupons/coupon.model.js';
import { todayInIndia } from '../src/utils/dates.js';
import { mediaIn, SiteContent } from '../src/modules/content/siteContent.model.js';
import { REEL_VIDEO } from '../src/services/media/index.js';
import { hashPassword } from '../src/utils/crypto.js';
import { CATEGORIES, PRODUCTS, stockFor } from './seed/catalog.js';
import * as content from './seed/content.js';
import { COUPONS } from './seed/coupons.js';

/* eslint-disable no-console */
if (!env.isDev || env.mongoUri.startsWith('mongodb+srv://')) {
  console.error('seed:dev only runs with NODE_ENV=development on a local database.');
  process.exit(1);
}

// The store owner's local login (also the admin's dev sign-in button).
// Staff and managers are added from the Team page, to test invites.
const TEAM = [
  {
    name: 'Neeru Bhadoria',
    email: 'owner@vastranchal.in',
    role: 'super_admin',
    password: 'Owner@1234',
  },
];

if (!env.cloudinary.isConfigured) {
  console.error('seed:dev uploads sample photos: set the CLOUDINARY_* keys in .env first.');
  process.exit(1);
}
cloudinary.config({
  cloud_name: env.cloudinary.cloudName,
  api_key: env.cloudinary.apiKey,
  api_secret: env.cloudinary.apiSecret,
  secure: true,
});

const photoDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sample-photos');
const uploaded = new Map();

/** Uploads a sample photo once; later runs get the existing one back (no extra storage). */
async function samplePhoto(name, alt = '') {
  if (!uploaded.has(name)) {
    const res = await cloudinary.uploader.upload(path.join(photoDir, `${name}.webp`), {
      public_id: `${env.cloudinary.folder}/sample/${name}`,
      overwrite: false,
      resource_type: 'image',
    });
    uploaded.set(name, {
      url: res.secure_url,
      publicId: res.public_id,
      width: res.width,
      height: res.height,
    });
  }
  return { ...uploaded.get(name), alt };
}

const videoDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sample-videos');
let videoCount = 0;

/** Uploads a sample reel video once, with its phone-sized copy, like the team's uploads. */
async function sampleVideo(name) {
  const res = await cloudinary.uploader.upload(path.join(videoDir, `${name}.mp4`), {
    public_id: `${env.cloudinary.folder}/sample/reels/${name}`,
    overwrite: false,
    resource_type: 'video',
    eager: [{ raw_transformation: REEL_VIDEO, format: 'mp4' }],
    eager_async: true,
  });
  videoCount += 1;
  return {
    url: res.secure_url,
    publicId: res.public_id,
    width: res.width,
    height: res.height,
    duration: Math.round(res.duration ?? 0),
    size: res.bytes,
  };
}

/** Creates the owner login if it isn't there; an existing one (and its password) is left alone. */
async function seedTeam() {
  for (const { password, ...person } of TEAM) {
    if (await AdminUser.exists({ email: person.email })) continue;
    await AdminUser.create({
      ...person,
      status: 'active',
      passwordHash: await hashPassword(password),
      joinedAt: new Date(),
    });
  }
}

async function seedCatalog() {
  for (const [i, { id, cover, ...rest }] of CATEGORIES.entries()) {
    await Category.findOneAndReplace(
      { _id: id },
      {
        _id: id,
        ...rest,
        labelKey: rest.label.toLowerCase(),
        cover: cover ? await samplePhoto(cover, rest.label) : null,
        position: i + 1,
      },
      { upsert: true },
    );
  }

  const day = 86_400_000;
  for (const [i, { photos, sizes, daysAgo, ...rest }] of PRODUCTS.entries()) {
    await Product.deleteOne({ slug: rest.slug });
    const product = await Product.create({
      ...rest,
      status: 'active',
      images: await Promise.all(photos.map((name) => samplePhoto(name, rest.name))),
      sizes: sizes.map((size, j) => ({ size, stock: stockFor(i, j) })),
    });
    const when = new Date(Date.now() - daysAgo * day);
    await Product.updateOne(
      { _id: product._id },
      { $set: { createdAt: when, updatedAt: when } },
      { timestamps: false },
    );
    await StockAlert.deleteMany({ product: product._id });
    // Shoppers waiting for the first sold-out size of every third product.
    const soldOut = product.sizes.find((s) => s.stock === 0);
    if (soldOut && i % 3 === 0) {
      await StockAlert.create(
        Array.from({ length: 1 + (i % 4) }, () => ({ product: product._id, size: soldOut.size })),
      );
    }
  }
}

async function saveSection(key, data) {
  await SiteContent.updateOne(
    { _id: key },
    { $set: { data, media: [...mediaIn(data)] } },
    { upsert: true },
  );
}

async function seedContent() {
  const { DEFAULT_HOME, DEFAULT_PAGES } = content;
  await saveSection('home', {
    ...DEFAULT_HOME,
    slides: await Promise.all(
      content.SLIDES.map(async ({ photo, alt, ...slide }) => ({
        ...slide,
        image: await samplePhoto(photo, alt),
        mobileImage: null,
        visible: true,
        startsOn: null,
        endsOn: null,
      })),
    ),
    edits: await Promise.all(
      DEFAULT_HOME.edits.map(async (edit) => ({
        ...edit,
        image: await samplePhoto(content.EDIT_PHOTOS[edit.id], edit.eyebrow),
      })),
    ),
    story: {
      ...DEFAULT_HOME.story,
      image: await samplePhoto(content.STORY_PHOTO, 'Vastranchal studio'),
    },
  });

  const { looks, ...intro } = content.LOOKBOOK;
  await saveSection('lookbook', {
    visible: true,
    ...intro,
    looks: await Promise.all(
      looks.map(async ({ photo, alt, ...look }) => ({
        ...look,
        image: await samplePhoto(photo, alt),
      })),
    ),
  });

  await saveSection('pages', {
    ...DEFAULT_PAGES,
    about: {
      ...DEFAULT_PAGES.about,
      image: await samplePhoto(content.ABOUT_PHOTO, 'A Vastranchal Studio saree'),
    },
  });

  const ids = new Map((await Product.find({}, 'slug').lean()).map((p) => [p.slug, p._id]));
  await Reel.deleteMany({});
  for (const [i, { clip, caption, slugs }] of content.REELS.entries()) {
    await Reel.create({
      video: await sampleVideo(clip),
      poster: await samplePhoto(clip, ''),
      caption,
      products: slugs.map((slug) => ids.get(slug)).filter(Boolean),
      visible: true,
      position: i + 1,
    });
  }
}

/** The sample codes are reset; codes you added yourself are left alone. */
async function seedCoupons() {
  const day = (offset) =>
    offset === undefined ? null : todayInIndia(Date.now() + offset * 86_400_000);
  for (const { starts, ends, ...c } of COUPONS) {
    await Coupon.findOneAndReplace(
      { code: c.code },
      { value: 0, maxDiscount: null, minOrder: 0, ...c, startsOn: day(starts), endsOn: day(ends) },
      { upsert: true },
    );
  }
}

await connectDatabase();
try {
  await seedTeam();
  await seedCatalog();
  await seedContent();
  await seedCoupons();
  console.log(
    `Seeded into ${new URL(env.mongoUri).pathname.slice(1)}: ${TEAM.length} team member, ` +
      `${CATEGORIES.length} categories, ${PRODUCTS.length} products, website content and ` +
      `${content.REELS.length} reels, ${COUPONS.length} coupons ` +
      `(${uploaded.size} photos, ${videoCount} videos on Cloudinary).`,
  );
} finally {
  await disconnectDatabase();
}
