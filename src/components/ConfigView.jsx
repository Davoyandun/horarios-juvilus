import {
  SHIFT_PALETTE, MAX_WORKERS, paletteFor, toDecimal, toTimeStr, formatDuration, blockDuration,
  hoursOf, shiftHoursForDay, isDayShift,
} from '../lib/format';
import {
  NumberField, Stepper, ShiftIcon, CloseIcon, PlusIcon, AlertIcon,
} from './ui';
import PeriodEditor from './PeriodEditor';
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

  const setBlock = (si, bi, field, timeStr, weekend) => {
    const dec = toDecimal(timeStr);
    if (dec == null) return; // campo vacío a medio escribir: no tocar
    const key = weekend ? 'weekendBlocks' : 'blocks';
    update((prev) => ({
      shifts: prev.shifts.map((s, i) => {
        if (i !== si) return s;
        const blocks = s[key].map((b, j) => (j === bi ? { ...b, [field]: dec } : b));
        return { ...s, [key]: blocks };
      }),
    }));
  };

  const addBlock = (si, weekend) => {
    const key = weekend ? 'weekendBlocks' : 'blocks';
    update((prev) => ({
      shifts: prev.shifts.map((s, i) => {
        if (i !== si) return s;
        const last = s[key][s[key].length - 1];
        const start = last ? (last.end + 1) % 24 : 8;
        return { ...s, [key]: [...s[key], { start, end: (start + 2) % 24 }] };
      }),
    }));
  };

  const removeBlock = (si, bi, weekend) => {
    const key = weekend ? 'weekendBlocks' : 'blocks';
    update((prev) => ({
      shifts: prev.shifts.map((s, i) => {
        if (i !== si || s[key].length <= 1) return s;
        return { ...s, [key]: s[key].filter((_, j) => j !== bi) };
      }),
    }));
  };

  const toggleWeekend = (si) => update((prev) => ({
    shifts: prev.shifts.map((s, i) => {
      if (i !== si) return s;
      if (s.weekendBlocks && s.weekendBlocks.length) {
        const { weekendBlocks: _omit, ...rest } = s;
        return rest;
      }
      return { ...s, weekendBlocks: s.blocks.map((b) => ({ ...b })) };
    }),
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
    if (!window.confirm(`¿Quitar "${shifts[si].name}"?`)) return;
    update((prev) => ({ shifts: prev.shifts.filter((_, i) => i !== si) }));
  };

  const setName = (i, name) => update((prev) => {
    const next = [...prev.workerNames];
    next[i] = name;
    return { workerNames: next };
  });

  // ─── Fechas ─────────────────────────────────────────────────────
  // ─── Resumen y avisos ───────────────────────────────────────────
  const slotsPerDay = shifts.reduce((s, sh) => s + sh.workersNeeded, 0);
  const coverageWeek = shifts.reduce(
    (sum, s) => sum + (shiftHoursForDay(s, 0) * 5 + shiftHoursForDay(s, 5) * 2) * s.workersNeeded, 0,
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
    const all = [...s.blocks, ...(s.weekendBlocks || [])];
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

  return (
    <div className="prepare">
      <div className="prepare-main">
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
            <p>Un turno puede tener varios bloques con descansos en medio. Los que cruzan la medianoche se cuentan solos.</p>
          </header>
          <div className="shifts">
            {shifts.map((shift, si) => (
              <ShiftEditor
                key={si}
                shift={shift}
                index={si}
                canRemove={shifts.length > 1}
                onChange={(patch) => setShift(si, patch)}
                onBlock={(bi, field, v, weekend) => setBlock(si, bi, field, v, weekend)}
                onAddBlock={(weekend) => addBlock(si, weekend)}
                onRemoveBlock={(bi, weekend) => removeBlock(si, bi, weekend)}
                onToggleWeekend={() => toggleWeekend(si)}
                onRemove={() => removeShift(si)}
              />
            ))}
          </div>
          <button type="button" className="btn btn-ghost" onClick={addShift}>
            <PlusIcon /> Agregar turno
          </button>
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
              <span className="field-hint">Intenta que cada una libre sábado y domingo juntos y que el fin de semana de trabajo vaya rotando, sin descuadrar las horas.</span>
            </fieldset>
          </div>
        </section>

        {/* ── Cambios a mano ── */}
        <section className="section" aria-labelledby="sec-manual">
          <header className="section-head">
            <h2 id="sec-manual">Cambios a mano</h2>
            <p>Fija un turno a una tutora en una fecha, o marca los días en que no puede trabajar. El generador respeta esto y reparte lo demás con todas las reglas. También puedes hacerlo tocando una celda del horario.</p>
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
        <h2>Resumen</h2>
        {period.error
          ? <p className="error" role="alert">{period.error}</p>
          : <p className="summary-line"><strong>{period.summary}</strong></p>}
        <p className="summary-line">
          {slotsPerDay} {slotsPerDay === 1 ? 'turno' : 'turnos'} al día, {formatDuration(coverageWeek)} de cuidado por semana.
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

function ShiftEditor({ shift, index, canRemove, onChange, onBlock, onAddBlock, onRemoveBlock, onToggleWeekend, onRemove }) {
  const p = paletteFor(shift, index);
  const hasWeekend = !!(shift.weekendBlocks && shift.weekendBlocks.length);
  const nameId = `shift-name-${index}`;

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
        <label className="inline-field">
          <span>Personas a la vez</span>
          <Stepper value={shift.workersNeeded} min={1} max={10} label={`personas en ${shift.name}`}
            onChange={(v) => onChange({ workersNeeded: v })} />
        </label>
        <div className="swatches" role="radiogroup" aria-label={`Color de ${shift.name}`}>
          {SHIFT_PALETTE.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={p.id === c.id}
              className="swatch" style={{ background: c.bg }} title={c.name} aria-label={c.name}
              onClick={() => onChange({ color: c.id })} />
          ))}
        </div>
      </div>

      <BlockList
        title={hasWeekend ? 'Lunes a viernes' : 'Todos los días'}
        blocks={shift.blocks}
        onBlock={(bi, f, v) => onBlock(bi, f, v, false)}
        onAdd={() => onAddBlock(false)}
        onRemove={(bi) => onRemoveBlock(bi, false)}
      />

      <label className="switch">
        <input type="checkbox" checked={hasWeekend} onChange={onToggleWeekend} />
        <span className="switch-track" aria-hidden="true"><span /></span>
        <span>Otro horario el sábado y domingo</span>
      </label>

      {hasWeekend && (
        <BlockList
          title="Sábado y domingo"
          blocks={shift.weekendBlocks}
          onBlock={(bi, f, v) => onBlock(bi, f, v, true)}
          onAdd={() => onAddBlock(true)}
          onRemove={(bi) => onRemoveBlock(bi, true)}
        />
      )}
    </article>
  );
}

function BlockList({ title, blocks, onBlock, onAdd, onRemove }) {
  // Igual que el generador: cada bloque va después del anterior, así que
  // los que quedan "antes" en el reloj caen al día siguiente.
  const nextDay = [];
  let cursor = blocks[0]?.start ?? 0;
  for (const b of blocks) {
    let start = b.start;
    while (start < cursor) start += 24;
    const end = start + blockDuration(b.start, b.end);
    nextDay.push(start >= 24 ? 'madrugada' : end > 24 ? 'pasa la medianoche' : null);
    cursor = end;
  }

  return (
    <div className="blocks">
      <div className="blocks-head">
        <span>{title}</span>
        <strong>{formatDuration(hoursOf(blocks))}</strong>
      </div>
      <ul>
        {blocks.map((b, bi) => (
          <li key={bi} className="block">
            <input type="time" value={toTimeStr(b.start)} aria-label={`Bloque ${bi + 1}, entrada`}
              onChange={(e) => onBlock(bi, 'start', e.target.value)} />
            <span className="block-sep" aria-hidden="true">a</span>
            <input type="time" value={toTimeStr(b.end)} aria-label={`Bloque ${bi + 1}, salida`}
              onChange={(e) => onBlock(bi, 'end', e.target.value)} />
            <span className="block-dur">
              {formatDuration(blockDuration(b.start, b.end))}
              {nextDay[bi] && <em> ({nextDay[bi]})</em>}
            </span>
            {blocks.length > 1 && (
              <button type="button" className="icon-btn small" onClick={() => onRemove(bi)}
                aria-label={`Quitar bloque ${bi + 1}`} title="Quitar bloque">
                <CloseIcon />
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-link small" onClick={onAdd}><PlusIcon /> Agregar bloque</button>
    </div>
  );
}
