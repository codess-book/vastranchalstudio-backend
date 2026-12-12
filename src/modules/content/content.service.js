import { randomBytes } from 'node:crypto';
import {
  FILL_IN_KEYS,
  MAX_LOOKS,
  MAX_SLIDES,
  MIN_LOOKS,
  POLICY_SLUGS,
} from '../../config/content.js';
import { releaseMedia } from '../../services/media/index.js';
import { AppError } from '../../utils/AppError.js';
import { recordActivity } from '../activity/activity.service.js';
import { DEFAULTS } from './defaults/index.js';
import { mediaIn, SiteContent } from './siteContent.model.js';

/*
 * Home banners, the lookbook and the pages: each is one document, read and
 * saved whole. Only a few people edit the website, and rarely at the same
 * moment, so the last save wins.
 */

/** The part as saved, or its starting wording if nobody has saved it yet. */
export async function readSection(key) {
  const doc = await SiteContent.findById(key).lean();
  return doc?.data ?? structuredClone(DEFAULTS[key]);
}

/** Saves a part whole, then removes photos it no longer uses from Cloudinary. */
async function writeSection(req, key, data, action, extra) {
  const before = await SiteContent.findById(key, 'media').lean();
  const media = [...mediaIn(data)];
  await SiteContent.updateOne({ _id: key }, { $set: { data, media } }, { upsert: true });
  await recordActivity(req, { action, target: { kind: 'content', id: key }, data: extra });
  const kept = new Set(media);
  const gone = (before?.media ?? []).filter((id) => !kept.has(id));
  if (gone.length) await releaseMedia(gone.map((publicId) => ({ publicId })));
  return data;
}

const newId = (prefix) => `${prefix}${randomBytes(4).toString('hex')}`;

/** Moves an item one place up (-1) or down (1) in a list; no change at either end. */
function moved(list, id, by) {
  const from = list.findIndex((item) => item.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/* ---------- Home banners ---------- */

/** Today in India, as "2026-12-25": slide dates are Indian calendar days. */
export const todayInIndia = (now = Date.now()) =>
  new Date(now + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Whether a slide shows on the store today. */
export function slideIsLive(slide, today = todayInIndia()) {
  return (
    slide.visible &&
    (!slide.startsOn || today >= slide.startsOn) &&
    (!slide.endsOn || today <= slide.endsOn)
  );
}

const slideNotFound = () => AppError.notFound('SLIDE_NOT_FOUND', 'Slide not found');

/** The home page must always have something to show. */
function needOneLive(slides, code) {
  if (!slides.some((s) => slideIsLive(s))) {
    throw AppError.conflict(code, 'At least one slide must show today', {
      ...(code === 'SLIDE_NEED_ONE_LIVE' && { field: 'visible' }),
    });
  }
}

export const getHome = () => readSection('home');

export async function createSlide(req, body) {
  const home = await readSection('home');
  if (home.slides.length >= MAX_SLIDES) {
    throw AppError.conflict('SLIDES_FULL', 'The slideshow is full', {
      params: { max: MAX_SLIDES },
    });
  }
  const slide = { id: newId('s'), ...body };
  const slides = [...home.slides, slide];
  needOneLive(slides, 'SLIDE_NEED_ONE_LIVE');
  await writeSection(req, 'home', { ...home, slides }, 'content.slide_added');
  return slide;
}

export async function updateSlide(req, id, body) {
  const home = await readSection('home');
  if (!home.slides.some((s) => s.id === id)) throw slideNotFound();
  const slides = home.slides.map((s) => (s.id === id ? { id, ...body } : s));
  needOneLive(slides, 'SLIDE_NEED_ONE_LIVE');
  await writeSection(req, 'home', { ...home, slides }, 'content.slide_updated', { id });
  return slides.find((s) => s.id === id);
}

export async function moveSlide(req, id, by) {
  const home = await readSection('home');
  if (!home.slides.some((s) => s.id === id)) throw slideNotFound();
  const slides = moved(home.slides, id, by);
  return writeSection(req, 'home', { ...home, slides }, 'content.slide_moved', { id });
}

export async function deleteSlide(req, id) {
  const home = await readSection('home');
  if (!home.slides.some((s) => s.id === id)) throw slideNotFound();
  const slides = home.slides.filter((s) => s.id !== id);
  needOneLive(slides, 'SLIDE_LAST_LIVE');
  await writeSection(req, 'home', { ...home, slides }, 'content.slide_deleted', { id });
  return { id };
}

export async function saveBrandLine(req, brandLine) {
  const home = await readSection('home');
  await writeSection(req, 'home', { ...home, brandLine }, 'content.brand_line_updated');
  return brandLine;
}

export async function saveEdits(req, list) {
  const home = await readSection('home');
  const edits = list.map((edit) => ({ ...edit, id: edit.id || newId('e') }));
  await writeSection(req, 'home', { ...home, edits }, 'content.edits_updated');
  return edits;
}

export async function saveStory(req, story) {
  const home = await readSection('home');
  await writeSection(req, 'home', { ...home, story }, 'content.story_updated');
  return story;
}

/* ---------- Lookbook ---------- */

const lookNotFound = () => AppError.notFound('LOOK_NOT_FOUND', 'Look not found');

export const getLookbook = () => readSection('lookbook');

export async function saveLookbookIntro(req, intro) {
  const lookbook = await readSection('lookbook');
  if (intro.visible && lookbook.looks.length < MIN_LOOKS) {
    throw AppError.conflict('LOOKBOOK_NEEDS_LOOKS', 'Add at least three looks first', {
      field: 'visible',
      params: { min: MIN_LOOKS },
    });
  }
  const next = { ...lookbook, ...intro };
  await writeSection(req, 'lookbook', next, 'content.lookbook_updated');
  return next;
}

export async function createLook(req, body) {
  const lookbook = await readSection('lookbook');
  if (lookbook.looks.length >= MAX_LOOKS) {
    throw AppError.conflict('LOOKS_FULL', 'The lookbook is full', { params: { max: MAX_LOOKS } });
  }
  const look = { id: newId('l'), ...body };
  const looks = [...lookbook.looks, look];
  await writeSection(req, 'lookbook', { ...lookbook, looks }, 'content.look_added');
  return look;
}

export async function updateLook(req, id, body) {
  const lookbook = await readSection('lookbook');
  if (!lookbook.looks.some((l) => l.id === id)) throw lookNotFound();
  const looks = lookbook.looks.map((l) => (l.id === id ? { id, ...body } : l));
  await writeSection(req, 'lookbook', { ...lookbook, looks }, 'content.look_updated', { id });
  return looks.find((l) => l.id === id);
}

export async function moveLook(req, id, by) {
  const lookbook = await readSection('lookbook');
  if (!lookbook.looks.some((l) => l.id === id)) throw lookNotFound();
  const looks = moved(lookbook.looks, id, by);
  return writeSection(req, 'lookbook', { ...lookbook, looks }, 'content.look_moved', { id });
}

/** A showing lookbook keeps at least three looks; a hidden one may have fewer. */
export async function deleteLook(req, id) {
  const lookbook = await readSection('lookbook');
  if (!lookbook.looks.some((l) => l.id === id)) throw lookNotFound();
  if (lookbook.visible && lookbook.looks.length <= MIN_LOOKS) {
    throw AppError.conflict('LOOKS_MIN', 'The lookbook needs at least three looks', {
      params: { min: MIN_LOOKS },
    });
  }
  const looks = lookbook.looks.filter((l) => l.id !== id);
  await writeSection(req, 'lookbook', { ...lookbook, looks }, 'content.look_deleted', { id });
  return { id };
}

/* ---------- Pages ---------- */

const KNOWN_FILL_INS = new Set(FILL_IN_KEYS);

/** Refuses {misspelled} fill-ins, which shoppers would see as typed. */
function checkFillIns(value, field) {
  for (const [, name] of value.matchAll(/\{(\w+)\}/g)) {
    if (!KNOWN_FILL_INS.has(name)) {
      throw AppError.unprocessable('FILL_IN_UNKNOWN', 'Unknown fill-in', {
        field,
        params: { name },
      });
    }
  }
}

export const getPages = () => readSection('pages');

export async function saveAbout(req, about) {
  const pages = await readSection('pages');
  await writeSection(req, 'pages', { ...pages, about }, 'content.page_updated', { page: 'about' });
  return about;
}

export async function saveFaq(req, topics) {
  const faq = topics.map((t, i) => {
    if (!t.items.length) {
      throw AppError.unprocessable('FAQ_TOPIC_EMPTY', 'A topic needs a question', {
        field: `${i}.topic`,
        params: { topic: t.topic },
      });
    }
    return {
      id: t.id || newId('t'),
      topic: t.topic,
      items: t.items.map((item, k) => {
        checkFillIns(item.a, `${i}.items.${k}.a`);
        return { id: item.id || newId('q'), q: item.q, a: item.a };
      }),
    };
  });
  const pages = await readSection('pages');
  await writeSection(req, 'pages', { ...pages, faq }, 'content.page_updated', { page: 'faq' });
  return faq;
}

export async function savePolicy(req, slug, body) {
  if (!POLICY_SLUGS.includes(slug)) throw AppError.notFound('PAGE_NOT_FOUND', 'No such page');
  checkFillIns(body.intro, 'intro');
  body.sections.forEach((s, i) => {
    checkFillIns(s.title, `sections.${i}.title`);
    checkFillIns(s.text, `sections.${i}.text`);
  });
  const policy = {
    ...body,
    // Shoppers see it as "Last updated": set by every save.
    updated: todayInIndia(),
    sections: body.sections.map((s) => ({ ...s, id: s.id || newId('s') })),
  };
  const pages = await readSection('pages');
  const policies = { ...pages.policies, [slug]: policy };
  await writeSection(req, 'pages', { ...pages, policies }, 'content.page_updated', { page: slug });
  return policy;
}
