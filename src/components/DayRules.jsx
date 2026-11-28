import BlockList from './BlockList';
import { Stepper, CloseIcon, PlusIcon } from './ui';
import { toDecimal, toISODate, parseISODate } from '../lib/format';
import {
  WEEKDAYS, newShiftRule, newEventRule, describeWhen, describeRule,
} from '../lib/dayRules';

const WHEN_TYPES = [
  { id: 'date', label: 'Una fecha' },
  { id: 'range', label: 'Varias fechas' },
  { id: 'weekdays', label: 'Días de la semana' },
];

export default function DayRules({ rules, shifts, period, onChange }) {
  const startISO = period.error ? toISODate(new Date()) : toISODate(period.start);

  const setRule = (id, patch) => onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const setWhen = (r, patch) => setRule(r.id, { when: { ...r.when, ...patch } });
  const remove = (id) => onChange(rules.filter((r) => r.id !== id));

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

            {r.when.type === 'weekdays' ? (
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

            {r.kind === 'event' ? (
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
                    <span>Personas a la vez</span>
                    <Stepper value={r.need} min={0} max={10} label="personas ese día"
                      onChange={(v) => setRule(r.id, { need: v })} />
                    <span className="field-hint">{r.need === 0 ? 'Ese día no se cubre este turno.' : ''}</span>
                  </div>
                )}
              </>
            )}
          </div>
        </article>
      ))}

      <div className="day-rule-add">
        <button type="button" className="btn btn-ghost" onClick={() => onChange([...rules, newShiftRule(startISO, shifts)])}>
          <PlusIcon /> Cambiar un turno ciertos días
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => onChange([...rules, newEventRule(startISO)])}>
          <PlusIcon /> Actividad para todas
        </button>
      </div>
      {rules.length > 1 && (
        <p className="field-hint">Si dos reglas tocan el mismo día y turno, una fecha concreta manda sobre los días de la semana; entre iguales, gana la de más abajo.</p>
      )}
    </div>
  );
}
