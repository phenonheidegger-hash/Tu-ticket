import { openTickets } from '../../src/admin/boards.js';
import { ASSIGNMENT_STATUS, TICKET_STATUS } from '../../src/admin/labels.js';
import { getDeps } from '../../src/http/deps.js';
import { bkkTime, requirePage } from '../../src/http/pageUser.js';
import { Forbidden } from './forbidden.js';
import { OverrideForm } from './ui.js';

export const dynamic = 'force-dynamic';

export default async function OpenTicketsPage() {
  const { forbidden } = await requirePage('/admin');
  if (forbidden) return <Forbidden />;
  const db = getDeps().db;
  const rows = await openTickets(db);
  const staff = (
    await db.query(`select id, name from staff where status = 'ACTIVE' and line_user_id is not null order by name`)
  ).rows.map((r) => ({ id: String(r.id), name: r.name as string }));

  return (
    <div>
      <h1>งานที่เปิดอยู่</h1>
      {rows.length === 0 ? (
        <p className="muted">ไม่มีงานค้างตอนนี้</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>ห้อง</th>
              <th>หมวด</th>
              <th>อาการ</th>
              <th>สถานะ</th>
              <th>ผู้รับตอนนี้</th>
              <th>แจ้งเมื่อ</th>
              <th>มอบหมายใหม่</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td>{t.roomLabel}</td>
                <td>
                  {t.categoryLabel} {t.urgency === 'urgent' && <span className="badge urgent">ด่วน</span>}
                </td>
                <td>{t.description ?? '—'}</td>
                <td>
                  {t.status === 'ESCALATED' ? (
                    <span className="badge warn">{TICKET_STATUS[t.status]}</span>
                  ) : (
                    TICKET_STATUS[t.status] ?? t.status
                  )}
                </td>
                <td>
                  {t.assignee ? `${t.assignee} · ${ASSIGNMENT_STATUS[t.assignmentStatus ?? ''] ?? ''}` : '—'}
                </td>
                <td className="num">{bkkTime(t.createdAt)}</td>
                <td>
                  {['NOTIFIED', 'ESCALATED', 'ACCEPTED'].includes(t.status) ? (
                    <OverrideForm ticketId={t.id} staff={staff} />
                  ) : (
                    <span className="muted">อยู่หน้างานแล้ว</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
