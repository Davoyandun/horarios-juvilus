import { useState } from 'react';
import { paletteFor, shiftCode, isDayShift, parseISODate, toISODate, addDays } from '../lib/format';
import { dayIndexOf } from '../lib/period';
import { ShiftIcon, CloseIcon, PlusIcon } from './ui';

const rowDate = new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export default function ManualList({ manual, shifts, workerNames, workerCount, period, onSet, onClear }) {
  const defaultDate = period.error ? toISODate(new Date()) : toISODate(period.start);
  const [date, setDate] = useState(defaultDate);
  const [until, setUntil] = useState('');
  const [worker, setWorker] = useState(0);
  const [what, setWhat] = useState('off'); // 'off' o índice de turno

  const nameOf = (w) => (workerNames[w] || '').trim() || `Tutora ${w + 1}`;

  const entries = [
    ...manual.pins.map((x) => ({ ...x, type: 'pin' })),
    ...manual.off.map((x) => ({ ...x, type: 'off' })),
  ].sort((a, b) => (a.date === b.date ? a.worker - b.worker : a.date < b.date ? -1 : 1));

  function add() {
    const from = parseISODate(date);
    if (!from) return;
    const to = what === 'off' && until ? parseISODate(until) : null;
    const last = to && to >= from ? to : from;
    for (let d = from; d <= last; d = addDays(d, 1)) {
      onSet(toISODate(d), worker, what === 'off' ? { type: 'off' } : { type: 'pin', shift: Number(what) });
    }
    setUntil('');
  }

  return (
    <div className="manual">
      <div className="manual-form">
        <label className="field">
          <span className="field-label">Fecha</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Tutora</span>
          <select value={worker} onChange={(e) => setWorker(Number(e.target.value))}>
            {Array.from({ length: workerCount }, (_, i) => <option key={i} value={i}>{nameOf(i)}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Qué</span>
          <select value={what} onChange={(e) => setWhat(e.target.value)}>
            <option value="off">No puede trabajar</option>
            {shifts.map((s, i) => <option key={i} value={i}>Hace {s.name}</option>)}
          </select>
        </label>
        {what === 'off' && (
          <label className="field">
            <span className="field-label">Hasta (opcional)</span>
            <input type="date" value={until} min={date} onChange={(e) => setUntil(e.target.value)} />
          </label>
        )}
        <button type="button" className="btn btn-ghost manual-add" onClick={add} disabled={!parseISODate(date)}>
          <PlusIcon /> Agregar
        </button>
      </div>

      {entries.length === 0 ? (
        <p className="empty">Todavía no hay cambios por tutora. El generador decide todos los turnos.</p>
      ) : (
        <>
          <ul className="manual-list">
            {entries.map((e) => {
              const d = parseISODate(e.date);
              const outside = period.error || dayIndexOf(e.date, period.start, period.totalDays) == null;
              const ignored = e.worker >= workerCount || (e.type === 'pin' && e.shift >= shifts.length);
              const s = e.type === 'pin' ? shifts[e.shift] : null;
              const p = s ? paletteFor(s, e.shift) : null;
              return (
                <li key={`${e.type}-${e.date}-${e.worker}`} className={outside || ignored ? 'is-muted' : ''}>
                  <span className="manual-date">{rowDate.format(d)}</span>
                  <span className="manual-who">{nameOf(e.worker)}</span>
                  <span className="manual-what">
                    {s ? (
                      <><span className="cell-shift mini" style={{ background: p.bg, color: p.fg }}>
                        <ShiftIcon day={isDayShift(s)} /> {shiftCode(s, e.shift)}
                      </span> {s.name}, fijo</>
                    ) : e.type === 'pin' ? 'Turno que ya no existe' : 'No puede trabajar'}
                    {ignored ? ' (no se usa)' : outside ? ' (fuera del periodo)' : ''}
                  </span>
                  <button type="button" className="icon-btn small"
                    onClick={() => onSet(e.date, e.worker, { type: 'clear' })}
                    aria-label={`Quitar el cambio del ${rowDate.format(d)} para ${nameOf(e.worker)}`}>
                    <CloseIcon />
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn btn-link" onClick={() => {
            if (window.confirm('¿Quitar todos los cambios por tutora?')) onClear();
          }}>Quitar todos los cambios por tutora</button>
        </>
      )}
    </div>
  );
}
