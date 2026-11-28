'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  filterRooms,
  isTokenFresh,
  MAX_SYMPTOM,
  saveDraft,
  takeDraft,
  validateForm,
  type RoomOption,
} from '../../../src/liff/form.js';

type Liff = typeof import('@line/liff').default;
type Context =
  | {
      mode: 'internal' | 'presenter';
      rooms: RoomOption[];
      suggestedRoomId: string | null;
      categories: { code: string; label: string }[];
    }
  | { mode: 'blocked'; message: string };

const OUTSIDE_LINE = 'กรุณาเปิดฟอร์มจากเมนูใน LINE';

// The report form inside LINE. It never calls liff.sendMessages: a message in the
// chat would reach the webhook and become a second report.
export function ReportForm({ liffId }: { liffId: string }) {
  const [liff, setLiff] = useState<Liff | null>(null);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!liffId) throw new Error('no LIFF id');
        const sdk = (await import('@line/liff')).default;
        await sdk.init({ liffId });
        if (!sdk.isLoggedIn()) {
          sdk.login({ redirectUri: window.location.href });
          return;
        }
        const idToken = sdk.getIDToken();
        if (!idToken) throw new Error('no ID token');
        const res = await fetch('/api/liff/context', { headers: { authorization: `Bearer ${idToken}` } });
        if (!res.ok) throw new Error(`context ${res.status}`);
        const body = (await res.json()) as Context;
        if (cancelled) return;
        setLiff(sdk);
        setCtx(body);
        if (body.mode !== 'blocked' && body.suggestedRoomId) setRoomId(body.suggestedRoomId);
        // Back from a re-login: put back what was typed.
        const draft = takeDraft(window.sessionStorage);
        if (draft && body.mode !== 'blocked') {
          if (draft.roomId && body.rooms.some((r) => r.id === draft.roomId)) setRoomId(draft.roomId);
          setCategory(draft.category);
          setDescription(draft.description);
          setUrgent(draft.urgent);
        }
      } catch {
        if (!cancelled) setFatal(OUTSIDE_LINE);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [liffId]);

  const rooms = ctx && ctx.mode !== 'blocked' ? ctx.rooms : [];
  const shown = useMemo(() => filterRooms(rooms, query), [rooms, query]);
  const chosen = rooms.find((r) => r.id === roomId) ?? null;

  // LIFF ID tokens expire. Keep the typed text, sign in to LINE again, and come back.
  function relogin() {
    saveDraft(window.sessionStorage, { roomId, category, description, urgent });
    liff!.logout();
    liff!.login({ redirectUri: window.location.href });
  }

  async function submit() {
    const problem = validateForm({ roomId, category, description });
    if (problem) {
      setError(problem);
      return;
    }
    if (!liff) return;
    const token = liff.getIDToken();
    if (!token || !isTokenFresh(liff.getDecodedIDToken()?.exp, Date.now())) {
      relogin();
      return;
    }
    setError(null);
    setSending(true);
    try {
      const res = await fetch('/api/liff/report', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ roomId, category, description: description.trim(), urgent }),
      });
      if (res.status === 401) {
        relogin();
        return;
      }
      const body = (await res.json()) as { message?: string; error?: string };
      if (res.ok && body.message) setDone(body.message);
      else setError(body.error ?? 'ส่งไม่สำเร็จ กรุณาลองใหม่');
    } catch {
      setError('ส่งไม่สำเร็จ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่');
    } finally {
      setSending(false);
    }
  }

  const close = () => (liff?.isInClient() ? liff.closeWindow() : window.history.back());

  if (fatal) return <Notice text={fatal} />;
  if (!ctx) return <Notice text="กำลังโหลด…" muted />;
  if (ctx.mode === 'blocked') return <Notice text={ctx.message} onClose={close} />;
  if (done) return <Notice text={done} onClose={close} />;

  return (
    <main className="liff-form">
      <h1>แจ้งปัญหาห้องเรียน</h1>

      <section>
        <h2>1. ห้อง</h2>
        {chosen ? (
          <div className="chosen">
            <strong>{chosen.code}</strong>
            {rooms.length > 1 && (
              <button type="button" className="link" onClick={() => setRoomId(null)}>
                เปลี่ยนห้อง
              </button>
            )}
          </div>
        ) : (
          <>
            {ctx.mode === 'internal' && (
              <input
                type="search"
                inputMode="search"
                placeholder="ค้นรหัสห้อง เช่น LAW-205"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <div className="choices">
              {shown.map((r) => (
                <button type="button" key={r.id} onClick={() => setRoomId(r.id)}>
                  {r.code}
                </button>
              ))}
              {shown.length === 0 && <p className="muted">ไม่พบห้อง</p>}
            </div>
          </>
        )}
      </section>

      <section>
        <h2>2. หมวดปัญหา</h2>
        <div className="choices">
          {ctx.categories.map((c) => (
            <button
              type="button"
              key={c.code}
              aria-pressed={category === c.code}
              className={category === c.code ? 'on' : undefined}
              onClick={() => setCategory(c.code)}
            >
              {c.label}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2>3. อาการ</h2>
        <textarea
          rows={4}
          maxLength={MAX_SYMPTOM}
          placeholder="เช่น โปรเจกเตอร์ไม่มีภาพ ลองเปลี่ยนสายแล้ว"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="counter">
          {description.length}/{MAX_SYMPTOM}
        </div>
        <label className="urgent">
          <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
          ด่วน (เรียนต่อไม่ได้)
        </label>
      </section>

      {error && <p className="error">{error}</p>}
      <button type="button" className="primary" disabled={sending} onClick={submit}>
        {sending ? 'กำลังส่ง…' : 'ส่งเรื่อง'}
      </button>
    </main>
  );
}

function Notice({ text, muted, onClose }: { text: string; muted?: boolean; onClose?: () => void }) {
  return (
    <main className="liff-notice">
      <p className={muted ? 'muted' : undefined}>{text}</p>
      {onClose && (
        <button type="button" className="primary" onClick={onClose}>
          ปิด
        </button>
      )}
    </main>
  );
}
