import { z } from 'zod';
import {
  MAX_ABOUT_VALUES,
  MAX_FAQ_ITEMS,
  MAX_FAQ_TOPICS,
  MAX_POLICY_PARTS,
  MAX_REEL_TAGS,
} from '../../config/content.js';
import { mediaImage, mediaVideo, objectId, optionalText, text } from '../../utils/schemas.js';

/**
 * What the admin sends for each part of the website. Messages are error
 * codes the admin translates (its errors.json). Rules that need numbers or
 * names in the message (too many slides, a misspelled {fill-in}) are checked
 * in the services instead, which can send those along.
 */

/** "/collections/sarees" (a page of the store) or "https://..." (another site). */
const link = (required = 'LINK_REQUIRED') =>
  text(300, { required }).refine((to) => to.startsWith('/') || /^https:\/\//.test(to), {
    message: 'LINK_FORMAT',
  });

/** A photo the part can't show without. */
const photo = (required = 'PHOTO_REQUIRED') =>
  mediaImage.nullish().refine((image) => Boolean(image), { message: required });

/** "2026-12-25", or empty for "no date". */
const day = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'INVALID_VALUE'), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

/** Two lines of a big heading: the first is needed. */
const twoLines = z.tuple([text(24, { required: 'HEADING_REQUIRED' }), optionalText(24)]);

const contentId = z.string().trim().max(40).optional();

/* ---------- Home banners ---------- */

export const slideBody = z
  .object({
    eyebrow: optionalText(40),
    lines: twoLines,
    cta: text(28, { required: 'BUTTON_TEXT_REQUIRED' }),
    to: link(),
    image: photo('DESKTOP_PHOTO_REQUIRED'),
    mobileImage: mediaImage.nullable().default(null),
    visible: z.boolean().default(true),
    startsOn: day,
    endsOn: day,
  })
  .refine((s) => !s.startsOn || !s.endsOn || s.endsOn >= s.startsOn, {
    message: 'END_BEFORE_START',
    path: ['endsOn'],
  });

export const brandLineBody = z.object({
  eyebrow: optionalText(50),
  text: text(180, { required: 'SENTENCE_REQUIRED' }),
});

export const editsBody = z
  .array(
    z.object({
      id: contentId,
      eyebrow: optionalText(40),
      title: text(30, { required: 'HEADING_REQUIRED' }),
      emphasis: optionalText(30),
      text: optionalText(160),
      to: link(),
      image: photo(),
    }),
  )
  .min(1)
  .max(4);

export const storyBody = z.object({
  eyebrow: optionalText(40),
  heading: text(80, { required: 'HEADING_REQUIRED' }),
  text: text(500, { required: 'STORY_TEXT_REQUIRED' }),
  cta: optionalText(28).transform((cta) => cta || 'Discover our story'),
  to: link(),
  image: photo(),
});

/* ---------- Lookbook ---------- */

export const lookbookIntroBody = z.object({
  visible: z.boolean().default(true),
  eyebrow: optionalText(40),
  heading: twoLines,
  text: optionalText(200),
});

export const lookBody = z.object({
  title: text(24, { required: 'LOOK_NAME_REQUIRED' }),
  label: optionalText(24),
  to: link('LOOK_LINK_REQUIRED'),
  image: photo(),
});

/* ---------- Pages ---------- */

export const aboutBody = z.object({
  eyebrow: optionalText(40),
  heading: text(80),
  text: text(1500),
  image: photo(),
  values: z
    .array(z.object({ title: text(40), text: text(160) }))
    .max(MAX_ABOUT_VALUES)
    .default([]),
  closing: z.object({ heading: text(60), text: optionalText(160) }),
});

export const faqBody = z
  .array(
    z.object({
      id: contentId,
      topic: text(40),
      items: z
        .array(z.object({ id: contentId, q: text(160), a: text(800) }))
        .max(MAX_FAQ_ITEMS)
        .default([]),
    }),
  )
  .min(1, 'FAQ_TOPIC_REQUIRED')
  .max(MAX_FAQ_TOPICS);

export const policyBody = z.object({
  title: text(30),
  emphasis: optionalText(30),
  intro: optionalText(240),
  sections: z
    .array(z.object({ id: contentId, title: text(80), text: text(3000) }))
    .min(1, 'POLICY_PART_REQUIRED')
    .max(MAX_POLICY_PARTS),
});

/* ---------- Reels ---------- */

const INSTAGRAM = /^https:\/\/(www\.)?instagram\.com\/\S+$/;

export const reelBody = z.object({
  video: mediaVideo.nullish().refine((video) => Boolean(video), { message: 'VIDEO_REQUIRED' }),
  poster: mediaImage.nullable().default(null),
  caption: text(80, { required: 'REEL_LINE_REQUIRED' }),
  instagramUrl: optionalText(300).refine((url) => !url || INSTAGRAM.test(url), {
    message: 'INSTAGRAM_LINK',
  }),
  productIds: z
    .array(objectId)
    .transform((ids) => [...new Set(ids)])
    .pipe(z.array(z.string()).min(1, 'REEL_TAG_REQUIRED').max(MAX_REEL_TAGS, 'REEL_TAGS_MAX')),
  visible: z.boolean().default(true),
});

/* ---------- Shared ---------- */

export const itemParams = z.object({ id: z.string().trim().min(1).max(40) });
export const reelParams = z.object({ id: objectId });
export const policyParams = z.object({ slug: z.string().trim().max(40) });
export const moveBody = z.object({ by: z.union([z.literal(-1), z.literal(1)]) });
