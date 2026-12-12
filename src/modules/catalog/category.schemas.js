import { z } from 'zod';
import { CATEGORY_GROUPS, SIZE_SETS } from '../../config/catalog.js';
import { mediaImage, optionalText } from '../../utils/schemas.js';

const label = z
  .string({ error: 'CATEGORY_NAME_REQUIRED' })
  .trim()
  .min(1, 'CATEGORY_NAME_REQUIRED')
  .max(40, 'TEXT_TOO_LONG');

/** A measurement box: a number, or empty. */
const cell = z.union([z.number().min(0).max(1000), z.literal('')]);

const sizeChart = z
  .object({
    note: optionalText(500),
    tables: z
      .array(
        z.object({
          title: z.string().trim().max(40, 'TEXT_TOO_LONG').default(''),
          columns: z.array(z.string().trim().max(24, 'TEXT_TOO_LONG')).min(1).max(12),
          rows: z.array(z.tuple([z.string().trim().max(20, 'TEXT_TOO_LONG')], cell)).max(30),
        }),
      )
      .max(4),
  })
  .default({ note: '', tables: [] })
  .transform((chart) => ({
    note: chart.note,
    tables: chart.tables.map((t) => ({
      title: t.title || 'Size chart',
      columns: t.columns,
      // Rows without a size name are blank rows: dropped.
      rows: t.rows.filter((row) => row[0]),
    })),
  }));

export const categoryBody = z.object({
  label,
  group: z.enum(CATEGORY_GROUPS, { error: 'CATEGORY_GROUP_REQUIRED' }),
  sizeSet: z.enum(Object.keys(SIZE_SETS), { error: 'CATEGORY_SIZES_REQUIRED' }),
  description: optionalText(300),
  cover: mediaImage.nullable().default(null),
  visible: z.boolean().default(true),
  onHome: z.boolean().default(false),
  sizeChart,
});

/** A new category may choose its web address; it can't change later. */
export const newCategoryBody = categoryBody.extend({
  id: z.string().trim().max(80, 'TEXT_TOO_LONG').optional().default(''),
});

export const categoryParams = z.object({ id: z.string().max(80) });

export const moveBody = z.object({ by: z.union([z.literal(-1), z.literal(1)]) });
