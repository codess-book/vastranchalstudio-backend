import { DEFAULT_ABOUT, DEFAULT_FAQ, DEFAULT_POLICIES } from './pages.js';

/**
 * What each part of the website holds before the team first saves it: the
 * wording is ready, photos are empty (the admin asks for them before saving),
 * and anything that needs photos stays off. Sample photos are only ever
 * added on a developer's machine (npm run seed:dev), never on the live store.
 */
const HOME = {
  // The storefront shows a plain brand banner until a slide is added.
  slides: [],
  brandLine: {
    eyebrow: 'A silhouette for every story',
    text: 'From the first light of a festive morning to quiet everyday moments, dressed in *tradition* and *ease*.',
  },
  edits: [
    {
      id: 'ethnic',
      eyebrow: 'The Ethnic Edit',
      title: 'Heritage,',
      emphasis: 'reimagined',
      text: 'Silks, zari and rich jewel tones for festivals, weddings and every celebration in between.',
      to: '/collections/ethnic',
      image: null,
    },
    {
      id: 'western',
      eyebrow: 'The Western Edit',
      title: 'Effortless',
      emphasis: 'modern',
      text: 'Clean lines and easy silhouettes that move from workdays to weekends.',
      to: '/collections/western',
      image: null,
    },
  ],
  story: {
    eyebrow: 'Our story',
    heading: 'Woven with *intention*, worn with grace.',
    text: 'Vastranchal brings together the drape of tradition and the ease of modern dressing. From occasion-ready sarees and lehengas to everyday kurtis and effortless western wear, every piece is chosen by hand for its fabric, fit and finish.',
    cta: 'Discover our story',
    to: '/pages/about',
    image: null,
  },
};

const LOOKBOOK = {
  // Off until it has at least three looks.
  visible: false,
  eyebrow: 'The Lookbook',
  heading: ['The art', 'of *drape*'],
  text: 'Our favourite looks, each one styled head to toe and ready to shop.',
  looks: [],
};

const PAGES = { about: DEFAULT_ABOUT, faq: DEFAULT_FAQ, policies: DEFAULT_POLICIES };

export const DEFAULTS = Object.freeze({ home: HOME, lookbook: LOOKBOOK, pages: PAGES });
