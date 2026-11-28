import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { requireRole } from './auth.js';

// Ruling (Task 10): the two admin screens are server-rendered HTML, not React.
// The spec named web/src/pages/*.tsx, but no web build exists yet; plain HTML
// keeps the screens testable with no extra toolchain. Cost: no client-side
// interactivity in this version.

export function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function page(title: string, body: string): string {
  return `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title></head>` +
    `<body><h1>${esc(title)}</h1>${body}</body></html>`;
}

export function registerAdminPages(app: FastifyInstance, db: Pool): void {
  // Open tickets (not CLOSED or CANCELLED) with the current assignee, if any.
  app.get('/admin/live', { preHandler: requireRole('shift_supervisor', 'coordinator', 'admin') }, async (_req, reply) => {
    const res = await db.query(
      `select t.id, t.status, t.category, t.urgency, t.created_at,
              r.building, r.room_no,
              cur.staff_name, cur.assignment_status
         from tickets t
         join rooms r on r.id = t.room_id
         left join lateral (
           select s.name as staff_name, a.status as assignment_status
             from assignments a join staff s on s.id = a.staff_id
            where a.ticket_id = t.id and a.status in ('SENT', 'ACCEPTED', 'ARRIVED')
            order by a.created_at desc limit 1
         ) cur on true
        where t.status not in ('CLOSED', 'CANCELLED')
        order by t.created_at`,
    );
    const rows = res.rows
      .map(
        (r) => `<tr><td>${esc(r.building)} ${esc(r.room_no)}</td><td>${esc(r.category)}</td>` +
          `<td>${esc(r.urgency)}</td><td>${esc(r.status)}</td>` +
          `<td>${esc(r.staff_name ?? '-')} (${esc(r.assignment_status ?? '-')})</td></tr>`,
      )
      .join('');
    reply.type('text/html; charset=utf-8');
    return page(
      'งานที่เปิดอยู่',
      `<table><thead><tr><th>ห้อง</th><th>ประเภท</th><th>ความเร่งด่วน</th><th>สถานะ</th><th>ผู้รับปัจจุบัน</th></tr></thead>` +
        `<tbody>${rows}</tbody></table>`,
    );
  });

  // Staff whose shift covers now, with a link to reveal the phone (logged).
  app.get('/admin/on-duty', { preHandler: requireRole('shift_supervisor', 'coordinator', 'admin') }, async (_req, reply) => {
    const res = await db.query(
      `select distinct s.id, s.name, sh.zone
         from shifts sh join staff s on s.id = sh.staff_id
        where sh.start_at <= now() and sh.end_at > now()
        order by sh.zone, s.name`,
    );
    const rows = res.rows
      .map(
        (r) => `<tr><td>${esc(r.zone)}</td><td>${esc(r.name)}</td>` +
          `<td><a href="/api/staff/${esc(r.id)}/phone">เปิดดูเบอร์</a></td></tr>`,
      )
      .join('');
    reply.type('text/html; charset=utf-8');
    return page('เจ้าหน้าที่เวรตอนนี้', `<table><tbody>${rows}</tbody></table>`);
  });
}
