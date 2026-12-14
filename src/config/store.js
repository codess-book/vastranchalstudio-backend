/**
 * Rules of the shop website (the storefront), kept here so the shop and the
 * API agree on them.
 */

/** The colour dots shoppers see, for each colour name in catalog.js. */
export const COLOR_HEX = Object.freeze({
  Maroon: '#7b1e2b',
  Red: '#b8322f',
  Pink: '#d9668f',
  Rose: '#d8a1a8',
  Purple: '#6b3b78',
  Blue: '#2f4f86',
  Teal: '#1f6f6b',
  Green: '#4c6b3c',
  Mustard: '#cf9b2e',
  Beige: '#cdb79e',
  Ivory: '#efe5d2',
  Black: '#1d1a1a',
});

/** A product counts as "new" (badge, New arrivals) for this many days after it is added. */
export const NEW_WITHIN_DAYS = 30;

/** The Sale page shows products at least this much off. */
export const SALE_MIN_DISCOUNT = 20;

/**
 * Pages that gather products by a rule rather than by category. Category
 * pages use the category's own name and description.
 */
export const COLLECTIONS = Object.freeze({
  all: {
    title: 'All',
    emphasis: 'styles',
    eyebrow: 'The full wardrobe',
    description: 'Every saree, kurta, lehenga and western piece, in one place.',
  },
  ethnic: {
    title: 'Ethnic',
    emphasis: 'wear',
    eyebrow: 'Heritage, reimagined',
    description: 'Silks, zari and hand-block prints for festivals, weddings and every day.',
  },
  western: {
    title: 'Western',
    emphasis: 'wear',
    eyebrow: 'Effortless, modern',
    description: 'Clean lines and easy silhouettes from workdays to weekends.',
  },
  'new-arrivals': {
    title: 'New',
    emphasis: 'arrivals',
    eyebrow: 'Just in',
    description: 'The latest pieces, added this season.',
  },
  bestsellers: {
    title: 'Best',
    emphasis: 'sellers',
    eyebrow: 'Most loved',
    description: 'The styles our customers come back for.',
  },
  sale: {
    title: 'The',
    emphasis: 'sale',
    eyebrow: 'Limited time',
    description: 'Favourite styles at special prices, while stocks last.',
  },
});

/** Price filter choices: "min-max" in rupees, open-ended at the top. */
export const PRICE_RANGES = Object.freeze({
  '0-1999': [0, 1999],
  '2000-3999': [2000, 3999],
  '4000-7999': [4000, 7999],
  '8000-': [8000, Infinity],
});

export const DISCOUNT_STEPS = Object.freeze(['10', '20', '30']);

export const SORTS = Object.freeze([
  'recommended',
  'newest',
  'price-asc',
  'price-desc',
  'discount',
  'rating',
]);

/** Words shoppers use for the same thing (search). */
export const SEARCH_SYNONYMS = Object.freeze({
  sari: 'saree',
  saris: 'saree',
  kurti: 'kurta',
  kurtis: 'kurta',
  kurtas: 'kurta',
  lehnga: 'lehenga',
  lehanga: 'lehenga',
  coord: 'co-ord',
  coords: 'co-ord',
  'co-ords': 'co-ord',
  salwar: 'suit',
  frock: 'dress',
  gown: 'dress',
  blouse: 'top',
  // Hindi words a shopper may type, mapped to the English words in the catalog.
  साड़ी: 'saree',
  साडी: 'saree',
  साड़ियाँ: 'saree',
  कुर्ता: 'kurta',
  कुर्ती: 'kurta',
  कुर्ते: 'kurta',
  लहंगा: 'lehenga',
  लहँगा: 'lehenga',
  सूट: 'suit',
  सलवार: 'suit',
  ड्रेस: 'dress',
  फ्रॉक: 'dress',
  गाउन: 'dress',
  टॉप: 'top',
  ब्लाउज़: 'top',
  दुपट्टा: 'dupatta',
  लाल: 'red',
  नीला: 'blue',
  नीली: 'blue',
  हरा: 'green',
  हरी: 'green',
  पीला: 'yellow',
  पीली: 'yellow',
  काला: 'black',
  काली: 'black',
  सफ़ेद: 'white',
  सफेद: 'white',
  गुलाबी: 'pink',
  मैरून: 'maroon',
  सुनहरा: 'gold',
  सुनहरी: 'gold',
  बैंगनी: 'purple',
  नारंगी: 'orange',
  भूरा: 'brown',
  क्रीम: 'cream',
  सिल्क: 'silk',
  रेशम: 'silk',
  रेशमी: 'silk',
  सूती: 'cotton',
  कॉटन: 'cotton',
  लिनन: 'linen',
});

export const STORE_PAGE_SIZE = 12;
export const MAX_STORE_PAGE_SIZE = 48;
export const SUGGEST_LIMIT = 5;
export const RELATED_LIMIT = 8;
