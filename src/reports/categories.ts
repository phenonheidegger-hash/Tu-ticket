import type { Queryable } from '../events/writeEvent.js';

export const OTHER_CATEGORY = 'other';

export interface Category {
  code: string;
  label: string;
  bring: string[];
  sortOrder: number;
  active: boolean;
}

export async function listCategories(db: Queryable, opts: { activeOnly?: boolean } = {}): Promise<Category[]> {
  const res = await db.query(
    `select code, label, bring, sort_order, active from categories
      ${opts.activeOnly ? 'where active' : ''}
      order by sort_order, code`,
  );
  return res.rows.map((r) => ({
    code: r.code,
    label: r.label,
    bring: r.bring ?? [],
    sortOrder: r.sort_order,
    active: r.active,
  }));
}

// The code of the active category whose code or label equals word (ignoring case).
export function matchCategory(categories: Category[], word: string): string | null {
  const w = word.trim().toLocaleLowerCase('th');
  if (!w) return null;
  const hit = categories.find(
    (c) => c.active && (c.code.toLocaleLowerCase('th') === w || c.label.toLocaleLowerCase('th') === w),
  );
  return hit ? hit.code : null;
}

// Display name; tickets from before round 2 keep their free-text category as-is.
export function categoryLabel(categories: Category[], code: string): string {
  return categories.find((c) => c.code === code)?.label ?? code;
}
