'use client';

// Small client pieces for the admin pages. Every write goes to the admin API with
// fetch (same origin, so the browser sends Origin and the session cookie).
import { useState, type FormEvent } from 'react';

async function send(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data: any }> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export function ActionButton(props: {
  url: string;
  method?: 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  label: string;
  confirm?: string;
  secondary?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    if (props.confirm && !window.confirm(props.confirm)) return;
    setBusy(true);
    const r = await send(props.url, props.method ?? 'POST', props.body);
    setBusy(false);
    if (r.ok) window.location.reload();
    else setError(r.data.error ?? 'ทำรายการไม่สำเร็จ');
  }
  return (
    <span>
      <button type="button" className={props.secondary ? 'secondary' : undefined} disabled={busy} onClick={run}>
        {props.label}
      </button>
      {error && <span className="error"> {error}</span>}
    </span>
  );
}

type Field = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'datetime-local' | 'select' | 'list' | 'lines';
  options?: { value: string; label: string }[];
  required?: boolean;
  // Pre-filled value for edit forms. Fields left empty are not sent, so an edit
  // form changes only what was filled in.
  defaultValue?: string;
};

// Posts the fields as JSON. "list" fields are comma-separated into arrays and
// "lines" fields (a textarea) give one item per line; an emptied "lines" field is
// sent as an empty list. datetime-local values are sent as Bangkok time (+07:00).
export function JsonForm(props: { url: string; method?: 'POST' | 'PATCH'; fields: Field[]; submit: string }) {
  const [error, setError] = useState('');
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {};
    for (const f of props.fields) {
      const raw = String(fd.get(f.name) ?? '').trim();
      if (f.type === 'lines') {
        body[f.name] = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        continue;
      }
      if (!raw) continue;
      if (f.type === 'number') body[f.name] = Number(raw);
      else if (f.type === 'list') body[f.name] = raw.split(',').map((s) => s.trim()).filter(Boolean);
      else if (f.type === 'datetime-local') body[f.name] = `${raw}:00+07:00`;
      else body[f.name] = raw;
    }
    const r = await send(props.url, props.method ?? 'POST', body);
    if (r.ok) window.location.reload();
    else setError(r.data.error ?? 'บันทึกไม่สำเร็จ');
  }
  return (
    <form className="inline" onSubmit={onSubmit}>
      {props.fields.map((f) => (
        <label key={f.name}>
          {f.label}
          {f.type === 'select' ? (
            <select name={f.name} required={f.required} defaultValue={f.defaultValue}>
              {f.options!.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : f.type === 'lines' ? (
            <textarea name={f.name} rows={4} defaultValue={f.defaultValue} placeholder="บรรทัดละหนึ่งรายการ" />
          ) : (
            <input
              name={f.name}
              type={f.type === 'list' ? 'text' : (f.type ?? 'text')}
              required={f.required}
              defaultValue={f.defaultValue}
              placeholder={f.type === 'list' ? 'คั่นด้วยจุลภาค' : undefined}
            />
          )}
        </label>
      ))}
      <button type="submit">{props.submit}</button>
      {error && <span className="error">{error}</span>}
    </form>
  );
}

// Reveals one phone number on request; each reveal is logged on the server.
export function PhoneButton({ staffId }: { staffId: string }) {
  const [phone, setPhone] = useState<string | null>(null);
  const [error, setError] = useState('');
  async function reveal() {
    const res = await fetch(`/api/admin/staff/${staffId}/phone`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setPhone(data.phone ?? 'ไม่มีเบอร์ในระบบ');
    else setError(data.error ?? 'เปิดดูไม่ได้');
  }
  if (phone) return <a href={`tel:${phone}`}>{phone}</a>;
  return (
    <span>
      <button type="button" className="secondary" onClick={reveal}>
        เปิดดูเบอร์
      </button>
      {error && <span className="error"> {error}</span>}
    </span>
  );
}

export function LinkCodeButton({ staffId, apiUrl }: { staffId?: string; apiUrl?: string }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  async function create() {
    const r = await send(apiUrl ?? `/api/admin/staff/${staffId}/link-code`, 'POST');
    if (r.ok) setUrl(r.data.url);
    else setError(r.data.error ?? 'สร้างลิงก์ไม่สำเร็จ');
  }
  if (url) {
    return (
      <span>
        <input readOnly value={url} size={46} onFocus={(e) => e.currentTarget.select()} />{' '}
        <span className="muted">ใช้ได้ครั้งเดียว ภายใน 7 วัน</span>
      </span>
    );
  }
  return (
    <span>
      <button type="button" className="secondary" onClick={create}>
        สร้างลิงก์ผูกบัญชี
      </button>
      {error && <span className="error"> {error}</span>}
    </span>
  );
}

export function OverrideForm(props: { ticketId: string; staff: { id: string; name: string }[] }) {
  const [error, setError] = useState('');
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const staffId = String(new FormData(e.currentTarget).get('staffId'));
    const r = await send(`/api/admin/tickets/${props.ticketId}/override`, 'POST', { staffId });
    if (r.ok) window.location.reload();
    else setError(r.data.error ?? 'มอบหมายไม่สำเร็จ');
  }
  return (
    <form className="inline" style={{ margin: 0 }} onSubmit={onSubmit}>
      <select name="staffId" required>
        {props.staff.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <button type="submit" className="secondary">
        มอบหมาย
      </button>
      {error && <span className="error">{error}</span>}
    </form>
  );
}

export function ImportForm() {
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/admin/import', { method: 'POST', body: new FormData(e.currentTarget) });
    const data = await res.json().catch(() => ({}));
    if (res.ok) setResult(data);
    else setError(data.error ?? 'นำเข้าไม่สำเร็จ');
  }
  return (
    <div>
      <form className="inline" onSubmit={onSubmit}>
        <label>
          ชื่อชุดข้อมูล
          <input name="batchName" required placeholder="เช่น ภาคเรียนที่ 2/2569" />
        </label>
        <label>
          ไฟล์ตารางจองห้อง (.xlsx) หรือ CSV
          <input name="file" type="file" accept=".xlsx,.csv,text/csv" required />
        </label>
        <button type="submit">นำเข้า</button>
      </form>
      {error && <p className="error">{error}</p>}
      {result && (
        <div className="notice">
          เพิ่มแล้ว {result.created} คาบ · ซ้ำ (ข้าม) {result.skipped} · เวลาชนกัน {result.conflicts.length} · ข้อมูลผิด{' '}
          {result.errors.length}
          {result.roomsCreated?.length > 0 && <p>เพิ่มห้องใหม่ {result.roomsCreated.length} ห้อง: {result.roomsCreated.join(', ')} · ตรวจโซนได้ที่หน้าห้องเรียน</p>}
          {result.conflicts.length > 0 && (
            <ul>
              {result.conflicts.map((c: any) => (
                <li key={c.row}>แถว {c.row}: ชนกับคาบที่มีอยู่แล้วในห้องเดียวกัน</li>
              ))}
            </ul>
          )}
          {result.errors.length > 0 && (
            <ul>
              {result.errors.map((x: any) => (
                <li key={x.row}>
                  แถว {x.row}: {x.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

type ClassRow = {
  id: string;
  startAt: string;
  endAt: string;
  room: string;
  program: string | null;
  instructor: string | null;
  presenterId: string | null;
};

const bkk = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', ...opts });

// Classes in a date range (Bangkok dates), each with a button to give it to this
// presenter or take it back. Default range: today and the next 14 days.
export function PresenterClasses({ presenterId, presenterNames }: { presenterId: string; presenterNames: Record<string, string> }) {
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const plus14 = new Date(Date.now() + (7 * 3600 + 14 * 86400) * 1000).toISOString().slice(0, 10);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(plus14);
  const [rows, setRows] = useState<ClassRow[] | null>(null);
  const [error, setError] = useState('');

  async function load() {
    setError('');
    const q = new URLSearchParams({ from: `${from}T00:00:00+07:00`, to: `${to}T23:59:59+07:00` });
    const res = await fetch(`/api/admin/presenters/${presenterId}/sessions?${q}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok) setRows(data as ClassRow[]);
    else setError(data.error ?? 'โหลดคาบไม่สำเร็จ');
  }

  async function change(sessionId: string, method: 'POST' | 'DELETE') {
    const r = await send(`/api/admin/presenters/${presenterId}/sessions`, method, { sessionId });
    if (r.ok) await load();
    else setError(r.data.error ?? 'บันทึกไม่สำเร็จ');
  }

  return (
    <div className="classes">
      <div className="inline">
        <label>
          ตั้งแต่ <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          ถึง <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="button" className="secondary" onClick={load}>
          แสดงคาบ
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {rows && rows.length === 0 && <p className="muted">ไม่มีคาบในช่วงนี้</p>}
      {rows && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>วันที่</th>
              <th>เวลา</th>
              <th>ห้อง</th>
              <th>หลักสูตร / ผู้สอน</th>
              <th>วิทยากร</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{bkk(r.startAt, { day: 'numeric', month: 'short' })}</td>
                <td>
                  {bkk(r.startAt, { hour: '2-digit', minute: '2-digit' })}–{bkk(r.endAt, { hour: '2-digit', minute: '2-digit' })}
                </td>
                <td>{r.room}</td>
                <td>{[r.program, r.instructor].filter(Boolean).join(' · ') || '—'}</td>
                <td>{r.presenterId ? (presenterNames[r.presenterId] ?? 'วิทยากรอื่น') : '—'}</td>
                <td>
                  {r.presenterId === presenterId ? (
                    <button type="button" className="secondary" onClick={() => change(r.id, 'DELETE')}>
                      เอาออก
                    </button>
                  ) : (
                    <button type="button" onClick={() => change(r.id, 'POST')}>
                      มอบให้วิทยากรนี้
                    </button>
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
