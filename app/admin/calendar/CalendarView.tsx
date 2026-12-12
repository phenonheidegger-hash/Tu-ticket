'use client';

import { useCallback, useRef, useState } from 'react';
// FullCalendar v7: plugins, locales and themes ship inside @fullcalendar/react.
import FullCalendar, {
  type CalendarRef,
  type DateSelectInfo,
  type EventClickInfo,
  type EventInput,
  type EventSourceFuncInfo,
} from '@fullcalendar/react';
import dayGridPlugin from '@fullcalendar/react/daygrid';
import timeGridPlugin from '@fullcalendar/react/timegrid';
import interactionPlugin from '@fullcalendar/react/interaction';
import classicTheme from '@fullcalendar/react/themes/classic';
import thLocale from '@fullcalendar/react/locales/th';
import '@fullcalendar/react/skeleton.css';
import '@fullcalendar/react/themes/classic/theme.css';
import '@fullcalendar/react/themes/classic/palette.css';

interface Props {
  canEditShifts: boolean;
  staffOptions: { id: string; name: string }[];
  buildings: string[];
  programs: string[];
}

// Classes and shifts from /api/admin/calendar. Times show in the browser's zone,
// which for the faculty is Bangkok (FullCalendar needs a plugin for named zones).
export default function CalendarView(props: Props) {
  const calendar = useRef<CalendarRef>(null);
  const [showSessions, setShowSessions] = useState(true);
  const [showShifts, setShowShifts] = useState(true);
  const [building, setBuilding] = useState('');
  const [program, setProgram] = useState('');
  const [pending, setPending] = useState<{ start: Date; end: Date } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(
    async (info: EventSourceFuncInfo): Promise<EventInput[]> => {
      const q = new URLSearchParams({ from: info.start.toISOString(), to: info.end.toISOString() });
      if (building) q.set('building', building);
      if (program) q.set('program', program);
      const res = await fetch(`/api/admin/calendar?${q.toString()}`);
      if (!res.ok) throw new Error('โหลดปฏิทินไม่สำเร็จ');
      const data = await res.json();
      const gapIds = new Set<string>(data.gaps.map((g: { sessionId: string }) => g.sessionId));
      const events: EventInput[] = [];
      if (showSessions) {
        for (const s of data.sessions) {
          const gap = gapIds.has(s.id);
          events.push({
            id: `session-${s.id}`,
            title: `${s.roomLabel}${s.title ? ` · ${s.title}` : ''}${s.programCode ? ` · ${s.programCode}` : ''}${s.instructor ? ` · ${s.instructor}` : ''}${gap ? ' · ไม่มีเวรในโซน' : ''}${s.ticketCount ? ` · แจ้ง ${s.ticketCount}` : ''}`,
            start: s.start,
            end: s.end,
            className: gap ? 'ev-gap' : 'ev-session',
          });
        }
      }
      if (showShifts) {
        for (const s of data.shifts) {
          events.push({
            id: `shift-${s.id}`,
            title: `เวร ${s.zone} · ${s.staffName}`,
            start: s.start,
            end: s.end,
            className: 'ev-shift',
            extendedProps: { shiftId: s.id, staffName: s.staffName },
          });
        }
      }
      return events;
    },
    [building, program, showSessions, showShifts],
  );

  async function onEventClick(arg: EventClickInfo) {
    const shiftId = arg.event.extendedProps.shiftId as string | undefined;
    if (!shiftId || !props.canEditShifts) return;
    if (!window.confirm(`ลบเวรของ ${arg.event.extendedProps.staffName} ใช่ไหม`)) return;
    const res = await fetch(`/api/admin/shifts/${shiftId}`, { method: 'DELETE' });
    if (res.ok) calendar.current?.getApi().refetchEvents();
    else setError('ลบเวรไม่สำเร็จ');
  }

  async function saveShift(form: FormData) {
    if (!pending) return;
    const res = await fetch('/api/admin/shifts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        staffId: form.get('staffId'),
        zone: String(form.get('zone') ?? '').trim(),
        startAt: pending.start.toISOString(),
        endAt: pending.end.toISOString(),
      }),
    });
    if (res.ok) {
      setPending(null);
      setError('');
      calendar.current?.getApi().refetchEvents();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? 'เพิ่มเวรไม่สำเร็จ');
    }
  }

  return (
    <div className="cal">
      <form className="inline" onSubmit={(e) => e.preventDefault()}>
        <label>
          <span>
            <input type="checkbox" checked={showSessions} onChange={(e) => setShowSessions(e.target.checked)} /> คาบเรียน
          </span>
        </label>
        <label>
          <span>
            <input type="checkbox" checked={showShifts} onChange={(e) => setShowShifts(e.target.checked)} /> เวร
          </span>
        </label>
        <label>
          อาคาร
          <select value={building} onChange={(e) => setBuilding(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {props.buildings.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
        </label>
        <label>
          หลักสูตร
          <select value={program} onChange={(e) => setProgram(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {props.programs.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <span className="muted">
          <span className="badge warn">สีเหลือง</span> = มีคาบเรียนแต่ไม่มีเวรในโซน
          {props.canEditShifts && ' · ลากช่องว่างเพื่อเพิ่มเวร · คลิกเวรเพื่อลบ'}
        </span>
      </form>

      {pending && (
        <form className="inline notice" action={saveShift}>
          <strong>
            เพิ่มเวร {pending.start.toLocaleString('th-TH')} – {pending.end.toLocaleTimeString('th-TH')}
          </strong>
          <label>
            เจ้าหน้าที่
            <select name="staffId" required>
              {props.staffOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            โซน
            <input name="zone" required />
          </label>
          <button type="submit">บันทึก</button>
          <button type="button" className="secondary" onClick={() => setPending(null)}>
            ยกเลิก
          </button>
        </form>
      )}
      {error && <p className="error">{error}</p>}

      <FullCalendar
        key={`${building}|${program}|${showSessions}|${showShifts}`}
        ref={calendar}
        plugins={[classicTheme, dayGridPlugin, timeGridPlugin, interactionPlugin]}
        initialView="dayGridMonth"
        dayMaxEvents={3}
        locale={thLocale}
        headerToolbar={{ left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay' }}
        slotMinTime="07:00:00"
        slotMaxTime="21:00:00"
        allDaySlot={false}
        nowIndicator
        height="auto"
        selectable={props.canEditShifts}
        select={(arg: DateSelectInfo) => setPending({ start: arg.start, end: arg.end })}
        eventClick={onEventClick}
        events={load}
      />
    </div>
  );
}
