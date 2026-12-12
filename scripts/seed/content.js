/**
 * Sample website content for development (npm run seed:dev): the storefront's
 * demo home page, lookbook and reels, so every admin screen has something to
 * edit. Photos are names in scripts/sample-photos, videos in
 * scripts/sample-videos; products are referred to by their sample slugs.
 */
import { DEFAULTS } from '../../src/modules/content/defaults/index.js';

export const SLIDES = [
  {
    id: 's1',
    eyebrow: 'Festive Edit 2026',
    lines: ['The Silk', 'Story'],
    cta: 'Shop sarees',
    to: '/collections/sarees',
    photo: 'hero-saree',
    alt: 'Woman in a teal silk saree with temple jewellery',
  },
  {
    id: 's2',
    eyebrow: 'Bridal & Occasion',
    lines: ['Wedding', 'Season'],
    cta: 'Shop lehengas',
    to: '/collections/lehengas',
    photo: 'hero-lehenga',
    alt: 'Woman in a blush pink embroidered lehenga',
  },
  {
    id: 's3',
    eyebrow: 'Western Wear',
    lines: ['New', 'Collection'],
    cta: 'Shop western wear',
    to: '/collections/western',
    photo: 'hero-western',
    alt: 'Woman in an ivory draped gown',
  },
];

/** The two edits and the story keep the default wording, with these photos. */
export const EDIT_PHOTOS = { ethnic: 'edit-ethnic', western: 'edit-western' };
export const STORY_PHOTO = 'story';
export const ABOUT_PHOTO = 'story';

export const LOOKBOOK = {
  eyebrow: 'The Lookbook · Festive ’26',
  heading: ['The art', 'of *drape*'],
  text: 'Six looks, from bridal blush to easy weekend linen. Each one styled head to toe and ready to shop.',
  looks: [
    [
      'Blush Bridal',
      'Lehengas',
      '/collections/lehengas',
      'hero-lehenga',
      'Blush pink bridal lehenga',
    ],
    [
      'Garden Party',
      'Co-ord Sets',
      '/collections/co-ords',
      'cat-co-ords',
      'Floral printed co-ord set',
    ],
    [
      'Temple Gold',
      'Sarees',
      '/collections/sarees',
      'cat-sarees',
      'Silk saree draped in the traditional style',
    ],
    [
      'Ivory Evening',
      'Dresses',
      '/collections/dresses',
      'hero-western',
      'Ivory draped evening gown',
    ],
    [
      'Courtyard Story',
      'Lehengas',
      '/collections/lehengas',
      'cat-lehengas',
      'Embroidered lehenga in a palace doorway',
    ],
    ['Everyday Ease', 'Kurta Sets', '/collections/kurtis', 'p3', 'Block print cotton kurta set'],
  ].map(([title, label, to, photo, alt], i) => ({ id: `l${i + 1}`, title, label, to, photo, alt })),
};

/** [video and cover photo name, caption, product slugs]. */
export const REELS = [
  [
    'hero-saree',
    'Temple-border silk, draped for the festive season',
    ['temple-border-silk-saree-teal', 'purple-zari-silk-saree'],
  ],
  ['hero-lehenga', 'Bridal blush, in motion', ['blush-bridal-lehenga']],
  [
    'p3',
    'Block print, two ways: workday to weekend',
    ['block-print-kurta-set-ivory', 'floral-anarkali-kurta-set-pink'],
  ],
  ['hero-western', 'The ivory gown for evening plans', ['ivory-draped-evening-gown']],
  [
    'p4',
    'Linen co-ords for slow summer days',
    ['printed-co-ord-set-aqua', 'floral-co-ord-set-red'],
  ],
  ['p1', 'Plum Kanjivaram, every zari detail', ['kanjivaram-silk-saree-plum']],
].map(([clip, caption, slugs]) => ({ clip, caption, slugs }));

export const { pages: DEFAULT_PAGES, home: DEFAULT_HOME } = DEFAULTS;
