import { NumberField } from './ui';
import { PERIOD_MODES, MAX_DAYS, monthISO, parseMonth } from '../lib/period';
import { parseISODate, toISODate } from '../lib/format';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];

const weekdayFmt = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' });
const weekdayYearFmt = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export default function PeriodEditor({ value, resolved, onChange }) {
  const { mode } = value;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monthDate = parseMonth(value.month) || new Date(today.getFullYear(), today.getMonth(), 1);
  const years = [];
  for (let y = today.getFullYear() - 1; y <= today.getFullYear() + 3; y++) years.push(y);
  if (!years.includes(monthDate.getFullYear())) years.push(monthDate.getFullYear());

  const setMonth = (y, m) => onChange({ month: monthISO(new Date(y, m, 1)) });
  const thisMonth = monthISO(today);
  const nextMonth = monthISO(new Date(today.getFullYear(), today.getMonth() + 1, 1));

  const setStart = (iso) => {
    if (!parseISODate(iso)) return;
    const patch = { startDate: iso };
    // Si la fecha de fin queda antes, se mueve con el inicio conservando el largo
    if (mode === 'range' && value.endDate < iso) {
      const len = Math.max(0, Math.round((parseISODate(value.endDate) - parseISODate(value.startDate)) / 86400000));
      const end = parseISODate(iso);
      end.setDate(end.getDate() + len);
      patch.endDate = toISODate(end);
    }
    onChange(patch);
  };

  return (
    <div className="period">
      <div className="segmented period-modes" role="radiogroup" aria-label="Cómo eliges el periodo">
        {PERIOD_MODES.map((m) => (
          <label key={m.id} className="segment">
            <input type="radio" name="period-mode" value={m.id} checked={mode === m.id}
              onChange={() => onChange({ mode: m.id })} />
            <span>{m.label}</span>
          </label>
        ))}
      </div>

      {mode === 'month' && (
        <div className="field-row">
          <div className="field">
            <span className="field-label" id="month-label">Mes</span>
            <div className="month-pick" role="group" aria-labelledby="month-label">
              <select value={monthDate.getMonth()} aria-label="Mes"
                onChange={(e) => setMonth(monthDate.getFullYear(), Number(e.target.value))}>
                {MONTHS.map((n, i) => <option key={i} value={i}>{n[0].toUpperCase() + n.slice(1)}</option>)}
              </select>
              <select value={monthDate.getFullYear()} aria-label="Año"
                onChange={(e) => setMonth(Number(e.target.value), monthDate.getMonth())}>
                {years.sort().map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <span className="field-label" aria-hidden="true">&nbsp;</span>
            <div className="chips" role="group" aria-label="Atajos">
              <button type="button" className={`chip${value.month === thisMonth ? ' is-on' : ''}`}
                onClick={() => onChange({ month: thisMonth })}>Este mes</button>
              <button type="button" className={`chip${value.month === nextMonth ? ' is-on' : ''}`}
                onClick={() => onChange({ month: nextMonth })}>El próximo mes</button>
            </div>
          </div>
        </div>
      )}

      {mode !== 'month' && (
        <div className="field-row">
          <label className="field">
            <span className="field-label">Fecha de inicio</span>
            <input type="date" value={value.startDate} onChange={(e) => setStart(e.target.value)} />
          </label>

          {mode === 'range' && (
            <label className="field">
              <span className="field-label">Fecha de fin</span>
              <input type="date" value={value.endDate} min={value.startDate}
                onChange={(e) => { if (parseISODate(e.target.value)) onChange({ endDate: e.target.value }); }} />
            </label>
          )}
          {mode === 'weeks' && (
            <label className="field">
              <span className="field-label">Semanas</span>
              <NumberField value={value.weeks} min={1} max={26} onChange={(v) => onChange({ weeks: v })} />
            </label>
          )}
          {mode === 'days' && (
            <label className="field">
              <span className="field-label">Días</span>
              <NumberField value={value.days} min={1} max={MAX_DAYS} onChange={(v) => onChange({ days: v })} />
            </label>
          )}
        </div>
      )}

      {resolved.error ? (
        <p className="period-summary is-error" role="alert">{resolved.error}</p>
      ) : (
        <p className="period-summary">
          Empieza el <strong>{weekdayFmt.format(resolved.start)}</strong> y termina el{' '}
          <strong>{weekdayYearFmt.format(resolved.end)}</strong>: {resolved.totalDays} {resolved.totalDays === 1 ? 'día' : 'días'}.
        </p>
      )}
    </div>
  );
}
