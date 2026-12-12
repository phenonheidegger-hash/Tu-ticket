import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';
import { Forbidden } from '../forbidden.js';
import CalendarView from './CalendarView.js';

export const dynamic = 'force-dynamic';

export default async function CalendarPage() {
  const { user, forbidden } = await requirePage('/admin/calendar');
  if (forbidden) return <Forbidden />;
  const db = getDeps().db;
  const canEditShifts = user.role === 'admin' || user.role === 'shift_supervisor';
  const staffOptions = canEditShifts
    ? (await db.query(`select id, name from staff where status = 'ACTIVE' order by name`)).rows.map((r) => ({
        id: String(r.id),
        name: r.name as string,
      }))
    : [];
  const buildings = (await db.query(`select distinct building from rooms where building <> '' order by building`)).rows.map((r) => r.building as string);
  const programs = (await db.query(`select code from programs order by code`)).rows.map((r) => r.code as string);
  return (
    <div>
      <h1>ปฏิทิน</h1>
      {user.role === 'staff' && <p className="muted">แสดงเฉพาะเวรของคุณ</p>}
      <CalendarView canEditShifts={canEditShifts} staffOptions={staffOptions} buildings={buildings} programs={programs} />
    </div>
  );
}
