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

export interface TicketSummary {
  categoryLabel: string;
  bring: string[];
  firstNote: string | null;
  extraNotes: number;
}

// What a card or board needs about a ticket's category and what was reported.
export async function ticketSummary(db: Queryable, ticketId: string): Promise<TicketSummary> {
  const row = (
    await db.query(
      `select t.category, c.label, coalesce(c.bring, '{}') as bring,
              (select n.text from ticket_notes n where n.ticket_id = t.id order by n.created_at, n.id limit 1) as first_note,
              (select count(*)::int from ticket_notes n where n.ticket_id = t.id) as notes
         from tickets t left join categories c on c.code = t.category
        where t.id = $1`,
      [ticketId],
    )
  ).rows[0];
  return {
    categoryLabel: row.label ?? row.category,
    bring: row.bring,
    firstNote: row.first_note ?? null,
    extraNotes: Math.max(0, row.notes - 1),
  };
}

// Shortens text for one-line views, marking the cut.
export function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
