import { doneByCategory, staffKpi } from '../../../src/kpi/metrics.js';
import { currentBangkokMonth, monthRange } from '../../../src/http/admin/me.js';
import { getDeps } from '../../../src/http/deps.js';
import { requirePage } from '../../../src/http/pageUser.js';

export const dynamic = 'force-dynamic';

const minutes = (sec: number | null) => (sec === null ? '—' : `${Math.round(sec / 60)} นาที`);

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

export default async function MyKpiPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { user } = await requirePage('/admin/me');
  const asked = (await searchParams).month;
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : currentBangkokMonth(new Date());
  const { from, to } = monthRange(month);
  const k = await staffKpi(getDeps().db, user.id, from, to);
  const byCategory = await doneByCategory(getDeps().db, user.id, from, to);
  const monthLabel = new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }).format(from);

  const cards: [string, string | number][] = [
    ['งานที่รับ', k.accepted],
    ['งานที่ปิดแล้ว', k.done],
    ['เวลาตอบรับ (มัธยฐาน)', minutes(k.medianResponseSec)],
    ['เวลาเดินทาง (มัธยฐาน)', minutes(k.medianTravelSec)],
    ['ไม่ว่าง — ดูห้องอื่น', k.declinedOtherRoom],
    ['ไม่ว่าง — อื่นๆ', k.declinedOther],
    ['ไม่ได้ตอบภายในเวลา', k.timedOut],
    ['ถูกมอบหมายใหม่', k.timesReplaced],
    ['รับงานแทนคนอื่น', k.repliedForOthers],
    ['ไม่ได้กดปิดงาน', k.unclosedCount],
  ];
  return (
    <div>
      <h1>KPI ของฉัน · {monthLabel}</h1>
      <p>
        <a href={`/admin/me?month=${shiftMonth(month, -1)}`}>‹ เดือนก่อน</a> ·{' '}
        <a href={`/admin/me?month=${shiftMonth(month, 1)}`}>เดือนถัดไป ›</a>
      </p>
      <p className="muted">
        การกด &ldquo;ไม่ว่าง — ดูห้องอื่น&rdquo; และการส่งการ์ดไม่สำเร็จ ไม่นับเป็นความบกพร่อง · งานที่ไม่ได้กดปิดไม่นำเวลามาคำนวณ
      </p>
      <div className="kpi">
        {cards.map(([label, value]) => (
          <div key={label}>
            <strong>{value}</strong>
            {label}
          </div>
        ))}
      </div>
      <h2>งานที่ปิดได้ตามหมวด</h2>
      {byCategory.length === 0 ? (
        <p className="muted">ยังไม่มีงานที่ปิดในเดือนนี้</p>
      ) : (
        <table>
          <tbody>
            {byCategory.map((c) => (
              <tr key={c.label}>
                <td>{c.label}</td>
                <td className="num">{c.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h2>เวลาที่อยู่หน้างานแยกตามห้อง</h2>
      {Object.keys(k.onSiteSecByRoom).length === 0 ? (
        <p className="muted">ยังไม่มีข้อมูลในเดือนนี้</p>
      ) : (
        <table>
          <tbody>
            {Object.entries(k.onSiteSecByRoom).map(([room, sec]) => (
              <tr key={room}>
                <td>ห้อง {room}</td>
                <td className="num">{minutes(sec)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
