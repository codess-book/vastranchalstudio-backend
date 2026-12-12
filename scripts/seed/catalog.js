/**
 * Sample catalog for development (npm run seed:dev): the same categories,
 * size charts and products as the admin and storefront demos. `photos` name
 * files in scripts/sample-photos (uploaded to Cloudinary's dev folder).
 */
const table = (title, columns, rows) => ({ title, columns, rows });

const TOPWEAR = table(
  'Topwear',
  ['Bust', 'Shoulder', 'Waist', 'Hip', 'Sleeve Length'],
  [
    ['XS', 36, 14, 33, 40, 17],
    ['S', 38, 14.5, 35, 42, 17],
    ['M', 40, 15, 37, 44, 17.5],
    ['L', 42, 15.5, 39, 46, 17.5],
    ['XL', 44, 16, 41, 48, 18],
    ['XXL', 46, 16.5, 43, 50, 18],
  ],
);
const PANT = table(
  'Pant',
  ['All-round Waist', 'Hip', 'Inseam', 'Length'],
  [
    ['XS', 28, 38, 27.5, 39],
    ['S', 30, 40, 27, 39],
    ['M', 32, 42, 26.5, 39],
    ['L', 34, 44, 26.5, 39],
    ['XL', 36, 46, 26, 39],
    ['XXL', 38, 48, 26, 39],
  ],
);
const DRESS = table(
  'Dress',
  ['Bust', 'Shoulder', 'Waist', 'Hip', 'Length'],
  [
    ['XS', 34, 13.5, 28, 37, 48],
    ['S', 36, 14, 30, 39, 48],
    ['M', 38, 14.5, 32, 41, 49],
    ['L', 40, 15, 34, 43, 49],
    ['XL', 42, 15.5, 36, 45, 50],
    ['XXL', 44, 16, 38, 47, 50],
  ],
);
const LEHENGA = table(
  'Lehenga & Blouse',
  ['Blouse Bust (max)', 'Lehenga Waist (max)', 'Hip', 'Lehenga Length'],
  [
    ['S', 36, 30, 40, 42],
    ['M', 38, 32, 42, 42],
    ['L', 40, 34, 44, 43],
    ['XL', 42, 36, 46, 43],
  ],
);
const TROUSER = table(
  'Trousers',
  ['Waist', 'Hip', 'Rise', 'Inseam', 'Length'],
  [
    ['26', 26, 36, 11.5, 29, 40],
    ['28', 28, 38, 12, 29, 40],
    ['30', 30, 40, 12, 29.5, 41],
    ['32', 32, 42, 12.5, 29.5, 41],
    ['34', 34, 44, 13, 30, 41],
  ],
);

const category = (id, label, group, sizeSet, extra = {}) => ({
  id,
  label,
  group,
  sizeSet,
  description: '',
  cover: null,
  visible: true,
  onHome: false,
  sizeChart: { note: '', tables: [] },
  ...extra,
});

export const CATEGORIES = [
  category('sarees', 'Sarees', 'Ethnic', 'free', {
    description: 'Silk, georgette and chiffon drapes for every occasion.',
    cover: 'cat-sarees',
    onHome: true,
    sizeChart: {
      note: 'Sarees are free size: 5.5 m of fabric plus a 0.8 m unstitched blouse piece, so the blouse can be tailored to your exact measurements.',
      tables: [],
    },
  }),
  category('kurtis', 'Kurtis & Kurta Sets', 'Ethnic', 'apparel', {
    description: 'Everyday cotton and festive kurta sets.',
    cover: 'cat-kurta-sets',
    onHome: true,
    sizeChart: { note: '', tables: [TOPWEAR, PANT] },
  }),
  category('suits', 'Suits & Salwar', 'Ethnic', 'apparel', {
    sizeChart: { note: '', tables: [TOPWEAR, PANT] },
  }),
  category('lehengas', 'Lehengas', 'Ethnic', 'lehenga', {
    description: 'Bridal and occasion lehengas, made to be remembered.',
    cover: 'cat-lehengas',
    onHome: true,
    sizeChart: {
      note: 'The blouse is semi-stitched with extra margin, so it can be altered up to the size shown.',
      tables: [LEHENGA],
    },
  }),
  category('dupattas', 'Dupattas', 'Ethnic', 'free'),
  category('tops', 'Tops & Shirts', 'Western', 'apparel', {
    description: 'Easy tops and shirts for work and weekends.',
    cover: 'cat-western',
    onHome: true,
    sizeChart: { note: '', tables: [TOPWEAR] },
  }),
  category('dresses', 'Dresses', 'Western', 'apparel', {
    description: 'From breezy day dresses to evening gowns.',
    cover: 'cat-dresses',
    onHome: true,
    sizeChart: { note: '', tables: [DRESS] },
  }),
  category('co-ords', 'Co-ord Sets', 'Western', 'apparel', {
    description: 'Matching sets that do the styling for you.',
    cover: 'cat-co-ords',
    onHome: true,
    sizeChart: { note: '', tables: [TOPWEAR, PANT] },
  }),
  category('bottoms', 'Jeans & Trousers', 'Western', 'waist', {
    sizeChart: { note: '', tables: [TROUSER] },
  }),
  category('skirts', 'Skirts', 'Western', 'apparel'),
];

const FREE = ['Free Size'];
const APPAREL = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const LEHENGA_SIZES = ['S', 'M', 'L', 'XL'];
const WAIST = ['26', '28', '30', '32', '34'];
const SAREE_CARE = 'Dry clean only';
const COTTON_CARE = 'Gentle hand wash in cold water, dry in shade';
const spec = (label, value) => ({ label, value });

const p = (slug, name, category, photos, price, mrp, sizes, extra = {}) => ({
  slug,
  name,
  category,
  photos,
  price,
  mrp,
  sizes,
  colors: extra.colors ?? [],
  badge: extra.badge ?? '',
  bestseller: extra.bestseller ?? false,
  daysAgo: extra.daysAgo ?? 40,
  description:
    extra.description ??
    `${name}, made in small batches by our team. Easy to style and comfortable to wear all day.`,
  specs: extra.specs ?? [],
});

export const PRODUCTS = [
  p(
    'kanjivaram-silk-saree-plum',
    'Plum Kanjivaram Silk Saree',
    'sarees',
    ['p1', 'edit-ethnic'],
    4299,
    6499,
    FREE,
    {
      colors: ['Purple', 'Maroon'],
      badge: 'New',
      bestseller: true,
      daysAgo: 3,
      description:
        'A deep plum Kanjivaram woven with a broad antique-gold zari border and a rich, heavy pallu. Comes with an unstitched blouse piece in matching silk.',
      specs: [
        spec('Saree Fabric', 'Kanjivaram Silk'),
        spec('Saree Length', '5.5 m'),
        spec('Blouse Piece', '0.8 m, unstitched'),
        spec('Occasion', 'Wedding, Festive'),
        spec('Wash Care', SAREE_CARE),
      ],
    },
  ),
  p(
    'banarasi-tissue-saree-rose',
    'Rose Gold Banarasi Tissue Saree',
    'sarees',
    ['p2'],
    3799,
    4999,
    FREE,
    {
      colors: ['Rose'],
      daysAgo: 12,
      specs: [spec('Saree Fabric', 'Banarasi Tissue'), spec('Wash Care', SAREE_CARE)],
    },
  ),
  p(
    'temple-border-silk-saree-teal',
    'Teal Temple Border Silk Saree',
    'sarees',
    ['hero-saree'],
    5499,
    7999,
    FREE,
    {
      colors: ['Teal'],
      bestseller: true,
      specs: [spec('Saree Fabric', 'Art Silk'), spec('Wash Care', SAREE_CARE)],
    },
  ),
  p('tie-dye-chiffon-saree', 'Tie-Dye Chiffon Saree', 'sarees', ['p7'], 2499, 3299, FREE, {
    colors: ['Pink', 'Mustard'],
    badge: 'Sale',
    specs: [spec('Saree Fabric', 'Chiffon')],
  }),
  p('printed-georgette-saree', 'Printed Georgette Saree', 'sarees', ['p8'], 1999, 2799, FREE, {
    colors: ['Blue'],
    specs: [spec('Saree Fabric', 'Georgette')],
  }),
  p(
    'bandhani-silk-saree-red',
    'Red Bandhani Silk Saree',
    'sarees',
    ['cat-sarees'],
    3299,
    4699,
    FREE,
    {
      colors: ['Red'],
      daysAgo: 20,
    },
  ),
  p(
    'purple-zari-silk-saree',
    'Purple Zari Weave Silk Saree',
    'sarees',
    ['edit-ethnic'],
    6299,
    8999,
    FREE,
    {
      colors: ['Purple'],
    },
  ),
  p(
    'ivory-organza-saree',
    'Ivory Embroidered Organza Saree',
    'sarees',
    ['story'],
    4599,
    5999,
    FREE,
    {
      colors: ['Ivory'],
      badge: 'New',
      daysAgo: 6,
    },
  ),
  p(
    'block-print-kurta-set-ivory',
    'Ivory Block Print Kurta Pant Set',
    'kurtis',
    ['p3'],
    1899,
    2599,
    APPAREL,
    {
      colors: ['Ivory', 'Blue'],
      bestseller: true,
      specs: [spec('Fabric', 'Cotton'), spec('Wash Care', COTTON_CARE)],
    },
  ),
  p(
    'floral-anarkali-kurta-set-pink',
    'Pink Floral Kurta Pant Dupatta Set',
    'kurtis',
    ['cat-kurta-sets'],
    2299,
    3199,
    APPAREL,
    {
      colors: ['Pink'],
      daysAgo: 9,
      specs: [spec('Fabric', 'Rayon')],
    },
  ),
  p(
    'mul-cotton-straight-kurta',
    'Mul Cotton Straight Kurta',
    'kurtis',
    ['p3'],
    999,
    1499,
    APPAREL,
    {
      colors: ['Ivory'],
      specs: [spec('Fabric', 'Mul Cotton'), spec('Wash Care', COTTON_CARE)],
    },
  ),
  p(
    'embroidered-lehenga-marigold',
    'Marigold Embroidered Lehenga Set',
    'lehengas',
    ['p5'],
    8999,
    12999,
    LEHENGA_SIZES,
    {
      colors: ['Mustard'],
      daysAgo: 15,
    },
  ),
  p(
    'blush-bridal-lehenga',
    'Blush Sequin Bridal Lehenga',
    'lehengas',
    ['hero-lehenga', 'cat-lehengas'],
    18999,
    24999,
    LEHENGA_SIZES,
    {
      colors: ['Rose'],
      badge: 'New',
      daysAgo: 2,
    },
  ),
  p(
    'courtyard-velvet-lehenga',
    'Velvet Mirror-Work Lehenga Set',
    'lehengas',
    ['cat-lehengas'],
    14499,
    18999,
    LEHENGA_SIZES,
    {
      colors: ['Maroon'],
    },
  ),
  p(
    'printed-co-ord-set-aqua',
    'Aqua Printed Linen Co-ord Set',
    'co-ords',
    ['p4'],
    2199,
    2199,
    APPAREL,
    {
      colors: ['Teal'],
      bestseller: true,
      specs: [spec('Fabric', 'Linen blend')],
    },
  ),
  p(
    'floral-co-ord-set-red',
    'Red Floral Resort Co-ord Set',
    'co-ords',
    ['cat-co-ords'],
    2499,
    3299,
    APPAREL,
    {
      colors: ['Red'],
      daysAgo: 25,
    },
  ),
  p('boxy-linen-dress-black', 'Black Boxy Linen Dress', 'dresses', ['p6'], 1699, 2299, APPAREL, {
    colors: ['Black'],
  }),
  p(
    'ruffle-maxi-dress-black',
    'Black Ruffle Maxi Dress',
    'dresses',
    ['cat-dresses'],
    2799,
    3799,
    APPAREL,
    {
      colors: ['Black'],
      daysAgo: 18,
    },
  ),
  p(
    'ivory-draped-evening-gown',
    'Ivory Draped Evening Gown',
    'dresses',
    ['hero-western'],
    5999,
    7499,
    APPAREL,
    {
      colors: ['Ivory'],
      badge: 'New',
      daysAgo: 4,
    },
  ),
  p(
    'oversized-trench-blazer',
    'Camel Oversized Blazer',
    'tops',
    ['cat-western'],
    3499,
    4499,
    APPAREL,
    {
      colors: ['Beige'],
    },
  ),
  p(
    'feather-trim-tuxedo-blazer',
    'Feather Trim Tuxedo Blazer',
    'tops',
    ['edit-western'],
    4299,
    5499,
    APPAREL,
    {
      colors: ['Black'],
    },
  ),
  p(
    'relaxed-wide-leg-trousers',
    'Relaxed Wide-Leg Trousers',
    'bottoms',
    ['cat-western'],
    1599,
    1999,
    WAIST,
    {
      colors: ['Beige', 'Black'],
    },
  ),
];

/** Stock per size: a mix of plenty, low (≤ 2) and sold out, so every Stock tab has rows. */
const PATTERN = [6, 2, 0, 9, 1, 5, 12, 3];
export const stockFor = (productIndex, sizeIndex) =>
  PATTERN[(productIndex * 3 + sizeIndex) % PATTERN.length];
