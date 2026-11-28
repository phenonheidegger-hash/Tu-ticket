import type { Queryable } from '../events/writeEvent.js';
import { shorten } from '../reports/categories.js';

export interface OpenTicketRow {
  id: string;
  roomLabel: string;
  category: string;
  categoryLabel: string;
  // First symptom, shortened to 80 characters; null for tickets from before round 2.
  description: string | null;
  urgency: 'normal' | 'urgent';
  status: string;
  createdAt: Date;
  assignee: string | null;
  assignmentStatus: string | null;
}

// Tickets not CLOSED or CANCELLED, oldest first, with the current assignee if any.
export async function openTickets(db: Queryable): Promise<OpenTicketRow[]> {
  const rows = (
    await db.query(
      `select t.id, t.status, t.category, t.urgency, t.created_at, r.building, r.room_no,
              cur.staff_name, cur.assignment_status, c.label as category_label,
              (select n.text from ticket_notes n where n.ticket_id = t.id order by n.created_at, n.id limit 1) as first_note
         from tickets t
         join rooms r on r.id = t.room_id
         left join categories c on c.code = t.category
         left join lateral (
           select s.name as staff_name, a.status as assignment_status
             from assignments a join staff s on s.id = a.staff_id
            where a.ticket_id = t.id and a.status in ('SENT', 'ACCEPTED', 'ARRIVED')
            order by a.created_at desc limit 1
         ) cur on true
        where t.status not in ('CLOSED', 'CANCELLED')
        order by t.created_at`,
    )
  ).rows;
  return rows.map((r) => ({
    id: String(r.id),
    roomLabel: `${r.building} ${r.room_no}`,
    category: r.category,
    categoryLabel: r.category_label ?? r.category,
    description: r.first_note ? shorten(r.first_note, 80) : null,
    urgency: r.urgency,
    status: r.status,
    createdAt: r.created_at,
    assignee: r.staff_name ?? null,
    assignmentStatus: r.assignment_status ?? null,
  }));
}

export interface OnDutyRow {
  staffId: string;
  name: string;
  zone: string;
  until: Date;
}

// Staff whose shift covers `now`. No phone numbers: those are read one at a time
// through the logged phone endpoint.
export async function onDutyNow(db: Queryable, now: Date): Promise<OnDutyRow[]> {
  const rows = (
    await db.query(
      `select s.id, s.name, sh.zone, sh.end_at
         from shifts sh join staff s on s.id = sh.staff_id
        where sh.start_at <= $1 and sh.end_at > $1 and s.status = 'ACTIVE'
        order by sh.zone, s.name`,
      [now],
    )
  ).rows;
  return rows.map((r) => ({ staffId: String(r.id), name: r.name, zone: r.zone, until: r.end_at }));
}
