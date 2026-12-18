import mongoose from 'mongoose';
import { MIN_LOOKS, POLICY_SLUGS } from '../../config/content.js';
import { REEL_VIDEO } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { Category } from '../catalog/category.model.js';
import { Product } from '../catalog/product.model.js';
import { readSection, slideIsLive } from '../content/content.service.js';
import { Reel } from '../content/reel.model.js';
import { getSettings } from '../settings/settings.service.js';
import { newestCards } from './catalog.service.js';

/*
 * The website parts the team edits in the admin (home banners, lookbook,
 * reels, pages), as the shop shows them: only what is live today, photos as
 * plain addresses, and {fill-ins} in page text replaced with the settings.
 */

const url = (image) => image?.url ?? null;

/** The phone-sized MP4 Cloudinary made when the reel was uploaded. */
export function reelVideoUrl(videoUrl) {
  if (!videoUrl?.includes('/video/upload/')) return videoUrl;
  return videoUrl.replace('/upload/', `/upload/${REEL_VIDEO}/`).replace(/\.\w+$/, '.mp4');
}

/* ---------- Home page ---------- */

/** GET /store/home. With no live slide the shop shows a plain brand banner. */
export async function storeHome() {
  const [home, lookbook, newArrivals] = await Promise.all([
    readSection('home'),
    readSection('lookbook'),
    newestCards(),
  ]);
  const looks = lookbook.looks.filter((look) => look.image);
  return {
    slides: home.slides
      .filter((slide) => slideIsLive(slide) && slide.image)
      .map((s) => ({
        id: s.id,
        eyebrow: s.eyebrow,
        lines: s.lines.filter(Boolean),
        cta: s.cta,
        to: s.to,
        image: url(s.image),
        mobileImage: url(s.mobileImage),
        alt: s.image.alt ?? '',
      })),
    brandLine: home.brandLine,
    // Parts still waiting for a photo stay off the page.
    edits: home.edits
      .filter((edit) => edit.image)
      .map((edit) => ({ ...edit, image: url(edit.image), alt: edit.image.alt ?? '' })),
    story: home.story.image
      ? { ...home.story, image: url(home.story.image), alt: home.story.image.alt ?? '' }
      : null,
    lookbook:
      lookbook.visible && looks.length >= MIN_LOOKS
        ? {
            eyebrow: lookbook.eyebrow,
            heading: lookbook.heading,
            text: lookbook.text,
            looks: looks.map((look) => ({
              id: look.id,
              title: look.title,
              category: look.label,
              to: look.to,
              image: url(look.image),
              alt: look.image.alt ?? '',
            })),
          }
        : null,
    newArrivals,
  };
}

/* ---------- Reels ---------- */

/** GET /store/reels: visible reels; tagged products that are not live are left out. */
export async function storeReels() {
  const reels = await Reel.find({ visible: true }).sort({ position: 1 }).lean();
  const ids = [...new Set(reels.flatMap((r) => r.products.map(String)))];
  const [products, categories] = await Promise.all([
    ids.length
      ? Product.find(
          { _id: mongoose.trusted({ $in: ids }), status: 'active' },
          'name slug category images price mrp',
        ).lean()
      : [],
    Category.find({ visible: true }, 'label').lean(),
  ]);
  const labels = new Map(categories.map((c) => [c._id, c.label]));
  const byId = new Map(
    products.filter((p) => labels.has(p.category)).map((p) => [String(p._id), p]),
  );

  return reels.map((reel) => ({
    id: String(reel._id),
    video: reelVideoUrl(reel.video.url),
    poster: url(reel.poster),
    width: reel.video.width ?? null,
    height: reel.video.height ?? null,
    caption: reel.caption,
    instagramUrl: reel.instagramUrl || null,
    products: reel.products
      .map((id) => byId.get(String(id)))
      .filter(Boolean)
      .map((p) => ({
        slug: p.slug,
        name: p.name,
        categoryLabel: labels.get(p.category),
        image: url(p.images[0]),
        price: p.price,
        mrp: p.mrp,
      })),
  }));
}

/* ---------- Pages ---------- */

const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;

/** {fill-in} -> its value from settings (the admin's pageText.js lists the same). */
const FILL_INS = {
  returnDays: (s) => String(s.returns.returnDays),
  refundDays: (s) => s.returns.refundDays,
  freeShippingMin: (s) => rupees(s.shipping.freeShippingMin),
  shippingFee: (s) => rupees(s.shipping.shippingFee),
  codLimit: (s) => rupees(s.shipping.codLimit),
  codFee: (s) => rupees(s.shipping.codFee),
  dispatchHours: (s) => String(s.shipping.dispatchHours),
  deliveryDays: (s) => s.shipping.deliveryDays,
  businessName: (s) => s.legal.businessName,
};

export const fillIn = (text, settings) =>
  String(text ?? '').replace(/\{(\w+)\}/g, (match, key) => FILL_INS[key]?.(settings) ?? match);

/**
 * Page text -> blocks the shop lays out:
 *   'paragraph' | { list: [...] } | { note } | { table: { head, rows } }
 * A blank line starts a new block; "- " bullets, "! " a note, " | " table rows.
 */
export function parseBody(text) {
  return text
    .split(/\n\s*\n/)
    .map((chunk) =>
      chunk
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    )
    .filter((lines) => lines.length)
    .map((lines) => {
      if (lines.every((l) => l.startsWith('- '))) return { list: lines.map((l) => l.slice(2)) };
      if (lines.length === 1 && lines[0].startsWith('! ')) return { note: lines[0].slice(2) };
      if (lines.length > 1 && lines.every((l) => l.includes(' | '))) {
        const [head, ...rows] = lines.map((l) => l.split(' | ').map((cell) => cell.trim()));
        return { table: { head, rows } };
      }
      return lines.join(' ');
    });
}

/** GET /store/pages/:slug: about, faq, or one of the policies. */
export async function storePage(slug) {
  const [pages, settings] = await Promise.all([readSection('pages'), getSettings()]);
  const fill = (text) => fillIn(text, settings);

  if (slug === 'about') {
    const { image, ...about } = pages.about;
    return { kind: 'about', about: { ...about, image: url(image), alt: image?.alt ?? '' } };
  }
  if (slug === 'faq') {
    return {
      kind: 'faq',
      faq: pages.faq.map((topic) => ({
        topic: topic.topic,
        items: topic.items.map((item) => ({ q: fill(item.q), a: fill(item.a) })),
      })),
    };
  }
  const policy = POLICY_SLUGS.includes(slug) && pages.policies[slug];
  if (!policy) throw AppError.notFound('PAGE_NOT_FOUND', 'Page not found');
  return {
    kind: 'policy',
    policy: {
      title: policy.title,
      emphasis: policy.emphasis,
      intro: fill(policy.intro),
      updated: policy.updated,
      sections: policy.sections.map((section) => ({
        id: section.id,
        title: section.title,
        body: parseBody(fill(section.text)),
      })),
    },
  };
}
