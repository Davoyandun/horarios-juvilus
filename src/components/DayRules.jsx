import BlockList from './BlockList';
import { Stepper, CloseIcon, PlusIcon } from './ui';
import { toDecimal, toISODate, parseISODate } from '../lib/format';
import { useState } from 'react';
import {
  WEEKDAYS, newShiftRule, newEventRule, newDayRule, describeWhen, describeRule,
} from '../lib/dayRules';
import { holidaysInPeriod } from '../lib/holidays';

const WHEN_TYPES = [
  { id: 'date', label: 'Una fecha' },
  { id: 'range', label: 'Del… al…' },
  { id: 'list', label: 'Fechas sueltas' },
  { id: 'weekdays', label: 'Días de la semana' },
];

const chipDate = new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

export default function DayRules({ rules, shifts, period, onChange }) {
  const startISO = period.error ? toISODate(new Date()) : toISODate(period.start);

  const setRule = (id, patch) => onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const setWhen = (r, patch) => setRule(r.id, { when: { ...r.when, ...patch } });
  const remove = (id) => onChange(rules.filter((r) => r.id !== id));
  const holidays = holidaysInPeriod(period);
  const [notice, setNotice] = useState('');

  function addHolidays() {
    const taken = new Set(rules.filter((r) => r.kind === 'day' && r.when.type === 'list').flatMap((r) => r.when.dates || []));
    const fresh = holidays.filter((h) => !taken.has(h.date));
    if (!fresh.length) {
      setNotice(holidays.length ? 'Los feriados de este periodo ya están agregados.' : 'No hay feriados nacionales en este periodo.');
      return;
    }
    onChange([...rules, newDayRule(startISO, shifts, fresh, 'Feriados')]);
    setNotice(`${fresh.length === 1 ? 'Agregado 1 feriado' : `Agregados ${fresh.length} feriados`}: ${fresh.map((h) => h.name).join(', ')}. Revisa si este año alguno se trasladó y ajusta su horario abajo.`);
  }

  const blockHandlers = (r) => ({
    onBlock: (bi, field, timeStr) => {
      const dec = toDecimal(timeStr);
      if (dec == null) return;
      setRule(r.id, { blocks: r.blocks.map((b, j) => (j === bi ? { ...b, [field]: dec } : b)) });
    },
    onAdd: () => {
      const last = r.blocks[r.blocks.length - 1];
      const start = last ? (last.end + 1) % 24 : 8;
      setRule(r.id, { blocks: [...r.blocks, { start, end: (start + 2) % 24 }] });
    },
    onRemove: (bi) => {
      if (r.blocks.length > 1) setRule(r.id, { blocks: r.blocks.filter((_, j) => j !== bi) });
    },
  });

  return (
    <div className="rules-days">
      {rules.length === 0 && (
        <p className="empty">Ningún día especial. Todos los días siguen el horario normal de los turnos.</p>
      )}

      {rules.map((r, idx) => (
        <article key={r.id} className={`day-rule kind-${r.kind}`}>
          <header className="day-rule-head">
            <div>
              <strong>{describeWhen(r.when)}</strong>
              <span>{describeRule(r, shifts)}</span>
            </div>
            <button type="button" className="icon-btn" onClick={() => remove(r.id)}
              aria-label={`Quitar el día especial ${idx + 1}`} title="Quitar">
              <CloseIcon />
            </button>
          </header>

          <div className="day-rule-body">
            <div className="field">
              <span className="field-label">Cuándo</span>
              <div className="segmented small" role="radiogroup" aria-label="Cuándo se aplica">
                {WHEN_TYPES.map((t) => (
                  <label key={t.id} className="segment">
                    <input type="radio" name={`when-${r.id}`} checked={r.when.type === t.id}
                      onChange={() => setWhen(r, { type: t.id })} />
                    <span>{t.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {r.when.type === 'list' ? (
              <DateList when={r.when} onChange={(patch) => setWhen(r, patch)} />
            ) : r.when.type === 'weekdays' ? (
              <div className="weekday-chips" role="group" aria-label="Días de la semana">
                {WEEKDAYS.map((d, di) => {
                  const on = r.when.weekdays.includes(di);
                  return (
                    <button key={di} type="button" className={`chip${on ? ' is-on' : ''}`} aria-pressed={on}
                      onClick={() => setWhen(r, {
                        weekdays: on ? r.when.weekdays.filter((x) => x !== di) : [...r.when.weekdays, di].sort(),
                      })}>
                      {d}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="field-row">
                <label className="field">
                  <span className="field-label">{r.when.type === 'range' ? 'Desde' : 'Fecha'}</span>
                  <input type="date" value={r.when.date}
                    onChange={(e) => {
                      if (!parseISODate(e.target.value)) return;
                      const patch = { date: e.target.value };
                      if (r.when.endDate < e.target.value) patch.endDate = e.target.value;
                      setWhen(r, patch);
                    }} />
                </label>
                {r.when.type === 'range' && (
                  <label className="field">
                    <span className="field-label">Hasta</span>
                    <input type="date" value={r.when.endDate} min={r.when.date}
                      onChange={(e) => { if (parseISODate(e.target.value)) setWhen(r, { endDate: e.target.value }); }} />
                  </label>
                )}
              </div>
            )}

            {r.kind === 'day' ? (
              <>
                <label className="field">
                  <span className="field-label">Nombre</span>
                  <input type="text" value={r.name} placeholder="Feriado"
                    onChange={(e) => setRule(r.id, { name: e.target.value })} />
                </label>
                <p className="field-hint">Esos días cada turno usa solo lo que pongas aquí. Para que ese día haya una sola tutora, deja un turno con 1 persona y ponle el horario completo (puede terminar al día siguiente, por ejemplo de 07:00 a 07:00).</p>
                <div className="day-shifts">
                  {shifts.map((s, si) => {
                    const x = r.shifts[si] || { on: false, blocks: s.blocks, need: s.workersNeeded };
                    const setX = (patch) => {
                      const next = shifts.map((sh, i) => r.shifts[i] || { on: false, blocks: sh.blocks.map((b) => ({ ...b })), need: sh.workersNeeded });
                      next[si] = { ...x, ...patch };
                      setRule(r.id, { shifts: next });
                    };
                    return (
                      <div key={si} className={`day-shift${x.on ? '' : ' is-off'}`}>
                        <div className="day-shift-head">
                          <label className="switch">
                            <input type="checkbox" checked={x.on} onChange={() => setX({ on: !x.on })} />
                            <span className="switch-track" aria-hidden="true"><span /></span>
                            <span><strong>{s.name}</strong> {x.on ? '' : '(no se cubre)'}</span>
                          </label>
                          {x.on && (
                            <span className="inline-field">
                              <span>Tutoras a la vez</span>
                              <Stepper value={x.need} min={1} max={10} label={`tutoras a la vez en ${s.name}`}
                                onChange={(v) => setX({ need: v })} />
                            </span>
                          )}
                        </div>
                        {x.on && (
                          <BlockList title="Horario" {...blockHandlersFor(x.blocks, (blocks) => setX({ blocks }))} />
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : r.kind === 'event' ? (
              <>
                <label className="field">
                  <span className="field-label">Qué es</span>
                  <input type="text" value={r.name} placeholder="Celebración de Navidad"
                    onChange={(e) => setRule(r.id, { name: e.target.value })} />
                </label>
                <BlockList title="Todas las tutoras, de" blocks={r.blocks} {...blockHandlers(r)} />
                <p className="field-hint">Cada tutora suma estas horas, salvo las que ya caen dentro de su turno. No cambia quién hace cada turno.</p>
              </>
            ) : (
              <>
                <label className="field">
                  <span className="field-label">Turno</span>
                  <select value={r.shift} onChange={(e) => setRule(r.id, { shift: Number(e.target.value) })}>
                    {shifts.map((s, si) => <option key={si} value={si}>{s.name}</option>)}
                  </select>
                </label>

                <label className="switch">
                  <input type="checkbox" checked={r.changeHours}
                    onChange={() => setRule(r.id, {
                      changeHours: !r.changeHours,
                      ...(!r.changeHours && shifts[r.shift] ? { blocks: shifts[r.shift].blocks.map((b) => ({ ...b })) } : {}),
                    })} />
                  <span className="switch-track" aria-hidden="true"><span /></span>
                  <span>Otro horario ese día</span>
                </label>
                {r.changeHours && <BlockList title="Horario ese día" blocks={r.blocks} {...blockHandlers(r)} />}

                <label className="switch">
                  <input type="checkbox" checked={r.changeNeed}
                    onChange={() => setRule(r.id, { changeNeed: !r.changeNeed })} />
                  <span className="switch-track" aria-hidden="true"><span /></span>
                  <span>Otra cantidad de personas</span>
                </label>
                {r.changeNeed && (
                  <div className="inline-field">
                    <span>Tutoras a la vez</span>
                    <Stepper value={r.need} min={0} max={10} label="tutoras a la vez ese día"
                      onChange={(v) => setRule(r.id, { need: v })} />
                    <span className="field-hint">{r.need === 0 ? 'Ese día no se cubre este turno.' : ''}</span>
                  </div>
                )}
              </>
            )}
          </div>
        </article>
      ))}

      <div className="add-options" role="group" aria-label="Agregar un día especial">
        <button type="button" className="add-option" onClick={() => onChange([...rules, newDayRule(startISO, shifts)])}>
          <strong><PlusIcon /> Feriado o día distinto</strong>
          <span>Cambia todos los turnos esos días. Ej.: un feriado con una sola tutora de 07:00 a 07:00.</span>
        </button>
        <button type="button" className="add-option" onClick={() => onChange([...rules, newShiftRule(startISO, shifts)])}>
          <strong><PlusIcon /> Cambiar un turno</strong>
          <span>Otro horario u otra cantidad de personas en un turno. Ej.: todos los viernes, 1 tutora.</span>
        </button>
        <button type="button" className="add-option" onClick={() => onChange([...rules, newEventRule(startISO)])}>
          <strong><PlusIcon /> Actividad para todas</strong>
          <span>Todas van un rato y se les suman las horas. Ej.: celebración el 23 de 15:00 a 18:00.</span>
        </button>
      </div>
      <div>
        <button type="button" className="btn btn-link" onClick={addHolidays} disabled={!!period.error}>
          Cargar los feriados nacionales de Ecuador de este periodo
        </button>
      </div>
      {notice && <p className="field-hint" role="status">{notice}</p>}
      {rules.length > 1 && (
        <p className="field-hint">Si dos reglas tocan el mismo día y turno, una fecha concreta manda sobre los días de la semana; entre iguales, gana la de más abajo.</p>
      )}
    </div>
  );
}

function blockHandlersFor(blocks, set) {
  return {
    blocks,
    onBlock: (bi, field, timeStr) => {
      const dec = toDecimal(timeStr);
      if (dec == null) return;
      set(blocks.map((b, j) => (j === bi ? { ...b, [field]: dec } : b)));
    },
    onAdd: () => {
      const last = blocks[blocks.length - 1];
      const start = last ? (last.end + 1) % 24 : 8;
      set([...blocks, { start, end: (start + 2) % 24 }]);
    },
    onRemove: (bi) => { if (blocks.length > 1) set(blocks.filter((_, j) => j !== bi)); },
  };
}

// Fechas sueltas: lista de chips con nombre opcional (ej. el feriado)
function DateList({ when, onChange }) {
  const [draft, setDraft] = useState('');
  const all = when.dates || [];
  const dates = [...all].sort();
  return (
    <div className="date-list">
      <ul>
        {dates.map((d) => (
          <li key={d} className="date-chip">
            <span>{chipDate.format(parseISODate(d))}{when.names?.[d] ? ` · ${when.names[d]}` : ''}</span>
            <button type="button" className="icon-btn small" aria-label={`Quitar ${d}`}
              onClick={() => onChange({ dates: all.filter((x) => x !== d) })}>
              <CloseIcon />
            </button>
          </li>
        ))}
        {dates.length === 0 && <li className="field-hint">Todavía no hay fechas.</li>}
      </ul>
      <div className="date-list-add">
        <input type="date" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Fecha para agregar" />
        <button type="button" className="btn btn-ghost" disabled={!parseISODate(draft) || all.includes(draft)}
          onClick={() => { onChange({ dates: [...all, draft] }); setDraft(''); }}>
          <PlusIcon /> Agregar fecha
        </button>
      </div>
    </div>
  );
}
