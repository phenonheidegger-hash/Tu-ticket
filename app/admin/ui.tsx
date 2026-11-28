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
  method?: 'POST' | 'DELETE';
  label: string;
  confirm?: string;
  secondary?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    if (props.confirm && !window.confirm(props.confirm)) return;
    setBusy(true);
    const r = await send(props.url, props.method ?? 'POST');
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
  type?: 'text' | 'number' | 'datetime-local' | 'select' | 'list';
  options?: { value: string; label: string }[];
  required?: boolean;
  // Pre-filled value for edit forms. Fields left empty are not sent, so an edit
  // form changes only what was filled in.
  defaultValue?: string;
};

// Posts the fields as JSON. "list" fields are comma-separated into arrays;
// datetime-local values are sent as Bangkok time (+07:00).
export function JsonForm(props: { url: string; method?: 'POST' | 'PATCH'; fields: Field[]; submit: string }) {
  const [error, setError] = useState('');
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body: Record<string, unknown> = {};
    for (const f of props.fields) {
      const raw = String(fd.get(f.name) ?? '').trim();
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

export function LinkCodeButton({ staffId }: { staffId: string }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  async function create() {
    const r = await send(`/api/admin/staff/${staffId}/link-code`, 'POST');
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
          ไฟล์ CSV
          <input name="file" type="file" accept=".csv,text/csv" required />
        </label>
        <button type="submit">นำเข้า</button>
      </form>
      {error && <p className="error">{error}</p>}
      {result && (
        <div className="notice">
          เพิ่มแล้ว {result.created} คาบ · ซ้ำ (ข้าม) {result.skipped} · เวลาชนกัน {result.conflicts.length} · ข้อมูลผิด{' '}
          {result.errors.length}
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
