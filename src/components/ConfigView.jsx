import { useState } from 'react';
import {
  SHIFT_PALETTE, MAX_WORKERS, paletteFor, toDecimal, formatDuration, hoursOf, blocksLabel,
  shiftHoursForDay, isDayShift, scheduleMode, needForDay, blocksForDay, DAY_NAMES,
} from '../lib/format';
import {
  NumberField, Stepper, ShiftIcon, CloseIcon, PlusIcon, AlertIcon,
} from './ui';
import PeriodEditor from './PeriodEditor';
import BlockList from './BlockList';
import DayRules from './DayRules';
import ManualList from './ManualList';

const PRIORITY_OPTIONS = [
  { value: 0, label: 'No' },
  { value: 1, label: 'Baja' },
  { value: 2, label: 'Media' },
  { value: 3, label: 'Alta' },
];

export default function ConfigView({
  settings, update, period, onManualCell, onClearManual,
  status, error, onGenerate, onCancel, onReset, hasResult, isStale, onShowSchedule,
}) {
  const {
    workerCount, workerNames, shifts,
    minRestHours, targetWeeklyHours, maxWeeklyHours, weekendPriority, maxConsecutiveDays,
  } = settings;

  // ─── Edición de turnos ──────────────────────────────────────────
  const setShift = (si, patch) => update((prev) => ({
    shifts: prev.shifts.map((s, i) => (i === si ? { ...s, ...patch } : s)),
  }));

  const addShift = () => update((prev) => {
    const used = new Set(prev.shifts.map((s, i) => paletteFor(s, i).id));
    const color = (SHIFT_PALETTE.find((p) => !used.has(p.id)) || SHIFT_PALETTE[prev.shifts.length % SHIFT_PALETTE.length]).id;
    return {
      shifts: [...prev.shifts, { name: `Turno ${prev.shifts.length + 1}`, color, blocks: [{ start: 8, end: 16 }], workersNeeded: 1 }],
    };
  });

  const removeShift = (si) => {
    if (shifts.length <= 1) return;
    const linked = settings.manual.pins.filter((p) => p.shift === si).length
      + settings.dayRules.filter((r) => r.kind === 'shift' && r.shift === si).length;
    const extra = linked ? ` También se quitan ${linked} ${linked === 1 ? 'cambio o regla que lo usa' : 'cambios o reglas que lo usan'}.` : '';
    if (!window.confirm(`¿Quitar "${shifts[si].name}"?${extra}`)) return;
    // Los cambios por tutora y los días especiales guardan el turno por su
    // posición: al quitar uno hay que correr los de después.
    const shiftIdx = (i) => (i > si ? i - 1 : i);
    update((prev) => ({
      shifts: prev.shifts.filter((_, i) => i !== si),
      manual: {
        pins: prev.manual.pins.filter((p) => p.shift !== si).map((p) => ({ ...p, shift: shiftIdx(p.shift) })),
        off: prev.manual.off,
      },
      dayRules: prev.dayRules
        .filter((r) => !(r.kind === 'shift' && r.shift === si))
        .map((r) => {
          if (r.kind === 'shift') return { ...r, shift: shiftIdx(r.shift) };
          if (r.kind === 'day') return { ...r, shifts: (r.shifts || []).filter((_, i) => i !== si) };
          return r;
        }),
    }));
  };

  const setName = (i, name) => update((prev) => {
    const next = [...prev.workerNames];
    next[i] = name;
    return { workerNames: next };
  });

  // ─── Fechas ─────────────────────────────────────────────────────
  // ─── Resumen y avisos ───────────────────────────────────────────
  // Personas y horas de cuidado en una semana normal (sin días especiales)
  const slotsByDow = [0, 1, 2, 3, 4, 5, 6].map((d) => shifts.reduce((s, sh) => s + needForDay(sh, d), 0));
  const slotsPerDay = Math.max(...slotsByDow);
  const coverageWeek = [0, 1, 2, 3, 4, 5, 6].reduce(
    (sum, d) => sum + shifts.reduce((acc, s) => acc + shiftHoursForDay(s, d) * needForDay(s, d), 0), 0,
  );
  const perPerson = workerCount > 0 ? coverageWeek / workerCount : 0;

  const issues = [];
  if (slotsPerDay > workerCount) {
    issues.push(`Cada día hacen falta ${slotsPerDay} personas y solo hay ${workerCount} tutoras.`);
  }
  if (perPerson > maxWeeklyHours) {
    issues.push(`Con ${workerCount} tutoras, cada una tendría ${formatDuration(perPerson)} por semana, más que el tope de ${maxWeeklyHours} h. Quedarán turnos sin cubrir: agrega tutoras o sube el tope.`);
  }
  if (targetWeeklyHours > maxWeeklyHours) {
    issues.push(`El objetivo (${targetWeeklyHours} h) es mayor que el tope semanal (${maxWeeklyHours} h).`);
  }
  shifts.forEach((s) => {
    const all = [...s.blocks, ...(s.weekendBlocks || []), ...((s.weekly || []).flatMap((d) => d.blocks || []))];
    if (all.some((b) => b.start === b.end)) {
      issues.push(`"${s.name}" tiene un bloque que empieza y termina a la misma hora (cuenta como 24 h).`);
    }
    if (!s.name.trim()) issues.push('Hay un turno sin nombre.');
  });
  const names = workerNames.slice(0, workerCount).map((n) => n.trim().toLowerCase()).filter(Boolean);
  if (new Set(names).size !== names.length) issues.push('Hay dos tutoras con el mismo nombre; en el horario no se podrán distinguir.');

  const meterMax = Math.max(maxWeeklyHours, perPerson, targetWeeklyHours) * 1.15;
  const pct = (v) => `${Math.min(100, (v / meterMax) * 100)}%`;
  const perPersonState = perPerson > maxWeeklyHours ? 'bad' : Math.abs(perPerson - targetWeeklyHours) <= 4 ? 'good' : 'warn';

  const working = status === 'working';

  // Guía de uso: se muestra hasta que la persona la oculta (en este navegador)
  const [showGuide, setShowGuide] = useState(() => {
    try { return window.localStorage.getItem('horarios-juvilus:guia') !== 'oculta'; } catch { return true; }
  });
  const hideGuide = () => {
    setShowGuide(false);
    try { window.localStorage.setItem('horarios-juvilus:guia', 'oculta'); } catch { /* sin almacenamiento */ }
  };

  return (
    <div className="prepare">
      <div className="prepare-main">
        {showGuide && (
          <aside className="guide" aria-label="Cómo se usa">
            <ol>
              <li><strong>Elige el periodo</strong> y escribe los nombres de las tutoras.</li>
              <li><strong>Revisa los turnos, los días especiales y las reglas.</strong> Vienen con valores de ejemplo que puedes cambiar.</li>
              <li><strong>Pulsa «Generar horario».</strong> Después puedes tocar cualquier celda para cambiarla, e imprimir o guardar en PDF.</li>
            </ol>
            <button type="button" className="btn btn-link" onClick={hideGuide}>Entendido, ocultar</button>
          </aside>
        )}

        {/* ── Periodo ── */}
        <section className="section" aria-labelledby="sec-periodo">
          <header className="section-head">
            <h2 id="sec-periodo">Periodo</h2>
            <p>El horario empieza exactamente el día que elijas.</p>
          </header>
          <PeriodEditor value={settings.period} resolved={period}
            onChange={(patch) => update((prev) => ({ period: { ...prev.period, ...patch } }))} />
        </section>

        {/* ── Tutoras ── */}
        <section className="section" aria-labelledby="sec-tutoras">
          <header className="section-head with-action">
            <div>
              <h2 id="sec-tutoras">Tutoras</h2>
              <p>Los nombres se guardan solo en este navegador.</p>
            </div>
            <Stepper value={workerCount} min={1} max={MAX_WORKERS} label="tutoras"
              onChange={(v) => update({ workerCount: v })} />
          </header>
          <ol className="people">
            {Array.from({ length: workerCount }, (_, i) => (
              <li key={i} className="person">
                <span className="person-initial" aria-hidden="true">
                  {initialFor(workerNames[i], i)}
                </span>
                <input type="text" value={workerNames[i] ?? ''} placeholder={`Tutora ${i + 1}`}
                  aria-label={`Nombre de la tutora ${i + 1}`}
                  onChange={(e) => setName(i, e.target.value)} />
              </li>
            ))}
          </ol>
        </section>

        {/* ── Turnos ── */}
        <section className="section" aria-labelledby="sec-turnos">
          <header className="section-head">
            <h2 id="sec-turnos">Turnos</h2>
            <p>Un turno puede tener varios bloques con descansos en medio y puede terminar al día siguiente (por ejemplo, de 15:00 a 07:00). El horario y las personas pueden ser iguales todos los días, distintos el fin de semana o distintos cada día.</p>
          </header>
          <div className="shifts">
            {shifts.map((shift, si) => (
              <ShiftEditor
                key={si}
                shift={shift}
                index={si}
                canRemove={shifts.length > 1}
                onChange={(patch) => setShift(si, patch)}
                onRemove={() => removeShift(si)}
              />
            ))}
          </div>
          <button type="button" className="btn btn-ghost" onClick={addShift}>
            <PlusIcon /> Agregar turno
          </button>
        </section>

        {/* ── Días especiales ── */}
        <section className="section" aria-labelledby="sec-especiales">
          <header className="section-head">
            <h2 id="sec-especiales">Días especiales</h2>
            <p>Para todo el equipo: días en que los turnos son distintos a lo normal, como feriados, los viernes o una celebración.</p>
          </header>
          <DayRules
            rules={settings.dayRules}
            shifts={shifts}
            period={period}
            onChange={(dayRules) => update({ dayRules })}
          />
        </section>

        {/* ── Reglas ── */}
        <section className="section" aria-labelledby="sec-reglas">
          <header className="section-head">
            <h2 id="sec-reglas">Reglas de descanso y horas</h2>
            <p>El generador nunca rompe el tope semanal, el descanso mínimo ni el máximo de días seguidos.</p>
          </header>
          <div className="rules">
            <label className="field">
              <span className="field-label">Horas objetivo por semana</span>
              <NumberField value={targetWeeklyHours} min={10} max={80} suffix="h"
                onChange={(v) => update({ targetWeeklyHours: v })} />
            </label>
            <label className="field">
              <span className="field-label">Tope de horas por semana</span>
              <NumberField value={maxWeeklyHours} min={10} max={84} suffix="h"
                onChange={(v) => update({ maxWeeklyHours: v })} />
            </label>
            <label className="field">
              <span className="field-label">Descanso mínimo entre turnos</span>
              <NumberField value={minRestHours} min={0} max={24} step={0.5} suffix="h"
                onChange={(v) => update({ minRestHours: v })} />
              <span className="field-hint">Se recomiendan al menos 11 h.</span>
            </label>
            <label className="field">
              <span className="field-label">Máximo de días seguidos</span>
              <NumberField value={maxConsecutiveDays} min={1} max={14} suffix="días"
                onChange={(v) => update({ maxConsecutiveDays: v })} />
              <span className="field-hint">Después siempre hay un día libre. Lo habitual es 5 o 6.</span>
            </label>
            <fieldset className="field field-wide">
              <legend className="field-label">Dar fines de semana libres completos</legend>
              <div className="segmented">
                {PRIORITY_OPTIONS.map((o) => (
                  <label key={o.value} className="segment">
                    <input type="radio" name="weekend" value={o.value}
                      checked={weekendPriority === o.value}
                      onChange={() => update({ weekendPriority: o.value })} />
                    <span>{o.label}</span>
                  </label>
                ))}
              </div>
              <span className="field-hint">Los fines de semana y feriados siempre se reparten por igual entre todas. Esta opción además intenta que cada una libre sábado y domingo juntos.</span>
            </fieldset>
          </div>
        </section>

        {/* ── Cambios por tutora ── */}
        <section className="section" aria-labelledby="sec-manual">
          <header className="section-head">
            <h2 id="sec-manual">Cambios por tutora</h2>
            <p>Para una tutora concreta: fija qué turno hace en una fecha, o marca los días en que no puede trabajar (vacaciones, permisos). El generador lo respeta y reparte lo demás con todas las reglas. También puedes hacerlo tocando una celda del horario.</p>
          </header>
          <ManualList
            manual={settings.manual}
            shifts={shifts}
            workerNames={workerNames}
            workerCount={workerCount}
            period={period}
            onSet={onManualCell}
            onClear={onClearManual}
          />
        </section>

        <div className="reset-row">
          <button type="button" className="btn btn-link" onClick={onReset}>Volver a la configuración inicial</button>
        </div>
      </div>

      {/* ── Resumen fijo ── */}
      <aside className="summary" aria-label="Resumen">
        <nav className="jump" aria-label="Ir a una sección">
          {[
            ['sec-periodo', 'Periodo'],
            ['sec-tutoras', `Tutoras (${workerCount})`],
            ['sec-turnos', `Turnos (${shifts.length})`],
            ['sec-especiales', `Días especiales${settings.dayRules.length ? ` (${settings.dayRules.length})` : ''}`],
            ['sec-reglas', 'Reglas'],
            ['sec-manual', `Cambios por tutora${settings.manual.pins.length + settings.manual.off.length ? ` (${settings.manual.pins.length + settings.manual.off.length})` : ''}`],
          ].map(([id, label]) => (
            <a key={id} href={`#${id}`} onClick={(e) => {
              e.preventDefault();
              document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}>{label}</a>
          ))}
        </nav>
        <h2>Resumen</h2>
        {period.error
          ? <p className="error" role="alert">{period.error}</p>
          : <p className="summary-line"><strong>{period.summary}</strong></p>}
        <p className="summary-line">
          {Math.min(...slotsByDow) === slotsPerDay
            ? `${slotsPerDay} ${slotsPerDay === 1 ? 'persona' : 'personas'} en turno cada día`
            : `De ${Math.min(...slotsByDow)} a ${slotsPerDay} personas en turno según el día`}, {formatDuration(coverageWeek)} de cuidado por semana.
        </p>

        <div className={`meter meter-${perPersonState}`}>
          <div className="meter-head">
            <span>Cada tutora, por semana</span>
            <strong>{formatDuration(perPerson)}</strong>
          </div>
          <div className="meter-track" role="img"
            aria-label={`${formatDuration(perPerson)} por tutora; objetivo ${targetWeeklyHours} h; tope ${maxWeeklyHours} h`}>
            <span className="meter-fill" style={{ width: pct(perPerson) }} />
            <span className="meter-mark mark-target" style={{ left: pct(targetWeeklyHours) }} />
            <span className="meter-mark mark-max" style={{ left: pct(maxWeeklyHours) }} />
          </div>
          <div className="meter-legend">
            <span><i className="key key-target" /> Objetivo {targetWeeklyHours} h</span>
            <span><i className="key key-max" /> Tope {maxWeeklyHours} h</span>
          </div>
        </div>

        {issues.length > 0 && (
          <ul className="issues">
            {issues.map((t, i) => (
              <li key={i}><AlertIcon /> <span>{t}</span></li>
            ))}
          </ul>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        {working ? (
          <div className="working" role="status">
            <span className="loom" aria-hidden="true"><i /><i /><i /></span>
            <span>Buscando el reparto más justo…</span>
            <button type="button" className="btn btn-link" onClick={onCancel}>Cancelar</button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary btn-block" onClick={onGenerate} disabled={!!period.error}>
            {hasResult ? 'Generar de nuevo' : 'Generar horario'}
          </button>
        )}
        {hasResult && !working && (
          <button type="button" className="btn btn-link btn-block" onClick={onShowSchedule}>
            {isStale ? 'Ver el horario anterior' : 'Ver el horario'}
          </button>
        )}
      </aside>
    </div>
  );
}

// Inicial del nombre; con los nombres genéricos ("Tutora 3") muestra el número.
function initialFor(name, i) {
  const n = (name || '').trim();
  const generic = n.match(/^tutora\s+(\d+)$/i);
  if (!n || generic) return generic ? generic[1] : i + 1;
  return n.charAt(0).toUpperCase();
}

// ─── Editor de un turno ──────────────────────────────────────────

const SCHEDULE_MODES = [
  { id: 'same', label: 'Igual todos los días' },
  { id: 'weekend', label: 'Distinto el fin de semana' },
  { id: 'weekly', label: 'Distinto cada día' },
];

const DAY_NAMES_FULL = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

function ShiftEditor({ shift, index, canRemove, onChange, onRemove }) {
  const p = paletteFor(shift, index);
  const mode = scheduleMode(shift);
  const nameId = `shift-name-${index}`;
  const [openDay, setOpenDay] = useState(null);

  const copy = (bs) => bs.map((b) => ({ ...b }));

  function setMode(m) {
    if (m === mode) return;
    const { weekendBlocks: _w, weekly: _k, ...base } = shift;
    if (m === 'same') onChange({ ...base, weekendBlocks: undefined, weekly: undefined });
    if (m === 'weekend') onChange({ ...base, weekly: undefined, weekendBlocks: copy(blocksForDay(shift, 5)) });
    if (m === 'weekly') {
      onChange({
        ...base,
        weekendBlocks: undefined,
        weekly: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ blocks: copy(blocksForDay(shift, d)), need: needForDay(shift, d) })),
      });
      setOpenDay(null);
    }
  }

  const setDay = (d, patch) => onChange({ weekly: shift.weekly.map((x, i) => (i === d ? { ...x, ...patch } : x)) });

  return (
    <article className="shift" style={{ '--shift': p.bg, '--shift-fg': p.fg }}>
      <div className="shift-head">
        <span className="shift-chip" aria-hidden="true"><ShiftIcon day={isDayShift(shift)} /></span>
        <label htmlFor={nameId} className="sr-only">Nombre del turno</label>
        <input id={nameId} className="shift-name" type="text" value={shift.name}
          onChange={(e) => onChange({ name: e.target.value })} />
        <button type="button" className="icon-btn" onClick={onRemove} disabled={!canRemove}
          aria-label={`Quitar ${shift.name}`} title="Quitar turno">
          <CloseIcon />
        </button>
      </div>

      <div className="shift-meta">
        {mode !== 'weekly' ? (
          <label className="inline-field">
            <span>Tutoras a la vez</span>
            <Stepper value={shift.workersNeeded} min={1} max={10} label={`tutoras a la vez en ${shift.name}`}
              onChange={(v) => onChange({ workersNeeded: v })} />
          </label>
        ) : <span className="inline-field">Horario y tutoras de cada día</span>}
        <div className="swatches" role="radiogroup" aria-label={`Color de ${shift.name}`}>
          {SHIFT_PALETTE.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={p.id === c.id}
              className="swatch" style={{ background: c.bg }} title={c.name} aria-label={c.name}
              onClick={() => onChange({ color: c.id })} />
          ))}
        </div>
      </div>

      <div className="segmented small shift-modes" role="radiogroup" aria-label={`Horario de ${shift.name}`}>
        {SCHEDULE_MODES.map((m) => (
          <label key={m.id} className="segment">
            <input type="radio" name={`mode-${index}`} checked={mode === m.id} onChange={() => setMode(m.id)} />
            <span>{m.label}</span>
          </label>
        ))}
      </div>

      {mode !== 'weekly' && (
        <BlockList
          title={mode === 'weekend' ? 'Lunes a viernes' : 'Todos los días'}
          {...blockProps(shift.blocks, (blocks) => onChange({ blocks }))}
        />
      )}
      {mode === 'weekend' && (
        <BlockList
          title="Sábado y domingo"
          {...blockProps(shift.weekendBlocks, (weekendBlocks) => onChange({ weekendBlocks }))}
        />
      )}

      {mode === 'weekly' && (
        <ul className="week-days">
          <li className="week-days-head" aria-hidden="true">
            <span>Día y horario <em>(toca un día para cambiar su horario)</em></span>
            <span>Tutoras a la vez</span>
          </li>
          {shift.weekly.map((d, di) => {
            const isOpen = openDay === di;
            const off = d.need === 0;
            return (
              <li key={di} className={`week-day${isOpen ? ' is-open' : ''}${off ? ' is-off' : ''}`}>
                <div className="week-day-row">
                  <button type="button" className="week-day-toggle" aria-expanded={isOpen}
                    onClick={() => setOpenDay(isOpen ? null : di)}>
                    <span className="week-day-name">{DAY_NAMES[di]}</span>
                    <span className="week-day-hours">
                      {off ? 'No se cubre' : `${blocksLabel(d.blocks)} (${formatDuration(hoursOf(d.blocks))})`}
                    </span>
                  </button>
                  <Stepper value={d.need} min={0} max={10} label={`tutoras a la vez el ${DAY_NAMES_FULL[di].toLowerCase()}`}
                    onChange={(v) => setDay(di, { need: v })} />
                </div>
                {isOpen && (
                  <div className="week-day-body">
                    <BlockList
                      title={`Horario del ${DAY_NAMES_FULL[di].toLowerCase()}`}
                      {...blockProps(d.blocks, (blocks) => setDay(di, { blocks }))}
                    />
                    <button type="button" className="btn btn-link small"
                      onClick={() => onChange({ weekly: shift.weekly.map((x) => ({ ...x, blocks: copy(d.blocks) })) })}>
                      Copiar este horario a todos los días
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

// Manejadores de BlockList para una lista de bloques cualquiera
function blockProps(blocks, set) {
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
