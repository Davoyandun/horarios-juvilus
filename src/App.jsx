import { useState } from 'react';
import { generateSchedule } from './scheduler';
import './App.css';

// --- Utilidades de tiempo ---
// Internamente: horas decimales (15.5 = 15:30)
// Para <input type="time">: string "HH:MM"

function toDecimal(timeStr) {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map(Number);
  return h + (m || 0) / 60;
}

function toTimeStr(dec) {
  if (dec == null || isNaN(dec)) return '00:00';
  const d = ((dec % 24) + 24) % 24;
  const h = Math.floor(d);
  const m = Math.round((d - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDuration(hours) {
  if (isNaN(hours)) return '0h';
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function blockDuration(start, end) {
  if (end > start) return end - start;
  return 24 - start + end;
}

function blocksForDay(shift, dayInWeek) {
  const isWeekend = dayInWeek >= 5;
  if (isWeekend && shift.weekendBlocks && shift.weekendBlocks.length > 0) {
    return shift.weekendBlocks;
  }
  return shift.blocks;
}

function calcShiftHours(shift) {
  return shift.blocks.reduce((sum, b) => sum + blockDuration(b.start, b.end), 0);
}

function calcShiftHoursForDay(shift, dayInWeek) {
  return blocksForDay(shift, dayInWeek).reduce((sum, b) => sum + blockDuration(b.start, b.end), 0);
}

// --- Datos por defecto ---

const DEFAULT_SHIFTS = [
  {
    name: 'Turno Tarde',
    blocks: [
      { start: 14, end: 20 },     // 14:00 - 20:00 (6h)
      { start: 20.5, end: 21 },   // 20:30 - 21:00 (0h 30m)
      { start: 23, end: 1 },      // 23:00 - 01:00 (2h)
      { start: 4, end: 7 },       // 04:00 - 07:00 (3h)
    ],
    workersNeeded: 1,
  },
  {
    name: 'Turno Mañana',
    blocks: [
      { start: 6.5, end: 8 },     // 06:30 - 08:00 (1h 30m)
      { start: 8.5, end: 13 },    // 08:30 - 13:00 (4h 30m)
      { start: 13.5, end: 19 },   // 13:30 - 19:00 (5h 30m)
    ],
    workersNeeded: 1,
  },
];

const SHIFT_COLORS = [
  '#3b82f6', '#f59e0b', '#6366f1', '#10b981',
  '#ef4444', '#8b5cf6', '#ec4899',
];

const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

// --- App ---

function App() {
  const [workerCount, setWorkerCount] = useState(4);
  const [workerNames, setWorkerNames] = useState(
    Array.from({ length: 20 }, (_, i) => `Tutora ${i + 1}`)
  );
  const [shifts, setShifts] = useState(DEFAULT_SHIFTS);
  const [weeks, setWeeks] = useState(4);
  const [minRestHours, setMinRestHours] = useState(11);
  const [targetWeeklyHours, setTargetWeeklyHours] = useState(40);
  const [maxWeeklyHours, setMaxWeeklyHours] = useState(48);
  const [weekendPriority, setWeekendPriority] = useState(2);
  const [maxConsecutiveDays, setMaxConsecutiveDays] = useState(6);
  const [result, setResult] = useState(null);
  const [activeTab, setActiveTab] = useState('config');

  function handleWorkerCountChange(count) {
    setWorkerCount(Math.max(1, Math.min(50, count)));
  }

  function handleWorkerNameChange(index, name) {
    setWorkerNames((prev) => {
      const next = [...prev];
      next[index] = name;
      return next;
    });
  }

  function updateShift(index, field, value) {
    setShifts((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  }

  function updateBlockTime(shiftIndex, blockIndex, field, timeStr, isWeekend = false) {
    const key = isWeekend ? 'weekendBlocks' : 'blocks';
    setShifts((prev) => {
      const next = [...prev];
      const blocks = [...(next[shiftIndex][key] || [])];
      blocks[blockIndex] = { ...blocks[blockIndex], [field]: toDecimal(timeStr) };
      next[shiftIndex] = { ...next[shiftIndex], [key]: blocks };
      return next;
    });
  }

  function addBlock(shiftIndex, isWeekend = false) {
    const key = isWeekend ? 'weekendBlocks' : 'blocks';
    setShifts((prev) => {
      const next = [...prev];
      const blocks = [...(next[shiftIndex][key] || []), { start: 8, end: 12 }];
      next[shiftIndex] = { ...next[shiftIndex], [key]: blocks };
      return next;
    });
  }

  function removeBlock(shiftIndex, blockIndex, isWeekend = false) {
    const key = isWeekend ? 'weekendBlocks' : 'blocks';
    setShifts((prev) => {
      const next = [...prev];
      const current = next[shiftIndex][key] || [];
      if (current.length <= 1) return prev;
      const blocks = current.filter((_, i) => i !== blockIndex);
      next[shiftIndex] = { ...next[shiftIndex], [key]: blocks };
      return next;
    });
  }

  function toggleWeekendBlocks(shiftIndex) {
    setShifts((prev) => {
      const next = [...prev];
      const shift = next[shiftIndex];
      if (shift.weekendBlocks && shift.weekendBlocks.length > 0) {
        // desactivar: eliminar weekendBlocks (se usará el horario entre semana también en finde)
        const { weekendBlocks: _ignored, ...rest } = shift;
        next[shiftIndex] = rest;
      } else {
        // activar: copiar blocks como punto de partida
        next[shiftIndex] = {
          ...shift,
          weekendBlocks: shift.blocks.map((b) => ({ ...b })),
        };
      }
      return next;
    });
  }

  function addShift() {
    setShifts((prev) => [
      ...prev,
      { name: `Turno ${prev.length + 1}`, blocks: [{ start: 8, end: 16 }], workersNeeded: 1 },
    ]);
  }

  function removeShift(index) {
    if (shifts.length <= 1) return;
    setShifts((prev) => prev.filter((_, i) => i !== index));
  }

  function generate() {
    const r = generateSchedule({
      workerNames: workerNames.slice(0, workerCount),
      shifts,
      weeks,
      minRestHours,
      targetWeeklyHours,
      maxWeeklyHours,
      weekendPriority,
      maxConsecutiveDays,
    });
    setResult(r);
    setActiveTab('schedule');
  }

  const totalHoursPerWeek = shifts.reduce((sum, s) => {
    const weekday = calcShiftHoursForDay(s, 0) * s.workersNeeded * 5;
    const weekend = calcShiftHoursForDay(s, 5) * s.workersNeeded * 2;
    return sum + weekday + weekend;
  }, 0);
  const hoursPerWorkerPerWeek = workerCount > 0 ? (totalHoursPerWeek / workerCount) : 0;

  return (
    <div className="app">
      <header className="header">
        <h1>Planificador de Turnos</h1>
        <p>Casa de Acogimiento - Horarios Rotativos</p>
      </header>

      <nav className="tabs">
        <button className={activeTab === 'config' ? 'tab active' : 'tab'} onClick={() => setActiveTab('config')}>
          Configuracion
        </button>
        <button className={activeTab === 'schedule' ? 'tab active' : 'tab'} onClick={() => setActiveTab('schedule')} disabled={!result}>
          Horario
        </button>
        <button className={activeTab === 'stats' ? 'tab active' : 'tab'} onClick={() => setActiveTab('stats')} disabled={!result}>
          Estadisticas
        </button>
      </nav>

      <main className="content">
        {activeTab === 'config' && (
          <div className="config-panel">
            <div className="capacity-summary">
              <div className="capacity-item">
                <span className="capacity-label">Turnos/dia</span>
                <span className="capacity-value">{shifts.reduce((s, sh) => s + sh.workersNeeded, 0)}</span>
              </div>
              <div className="capacity-item">
                <span className="capacity-label">Horas/semana totales</span>
                <span className="capacity-value">{formatDuration(totalHoursPerWeek)}</span>
              </div>
              <div className="capacity-item">
                <span className="capacity-label">Horas/semana por persona</span>
                <span className={`capacity-value ${Math.abs(hoursPerWorkerPerWeek - targetWeeklyHours) <= 5 ? 'good' : 'warn'}`}>
                  {formatDuration(hoursPerWorkerPerWeek)}
                </span>
              </div>
              <div className="capacity-item">
                <span className="capacity-label">Objetivo</span>
                <span className="capacity-value">{targetWeeklyHours}h</span>
              </div>
            </div>

            <section className="config-section">
              <h2>Parametros Generales</h2>
              <div className="form-grid">
                <label>
                  Semanas a generar
                  <input type="number" min={1} max={52} value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} />
                </label>
                <label>
                  Horas objetivo por semana
                  <input type="number" min={10} max={80} value={targetWeeklyHours} onChange={(e) => setTargetWeeklyHours(Number(e.target.value))} />
                </label>
                <label>
                  Tope máximo semanal (horas)
                  <input type="number" min={10} max={80} value={maxWeeklyHours} onChange={(e) => setMaxWeeklyHours(Number(e.target.value))} />
                </label>
                <label>
                  Descanso minimo entre turnos (horas)
                  <input type="number" min={0} max={24} step={0.5} value={minRestHours} onChange={(e) => setMinRestHours(Number(e.target.value))} />
                  <span className="field-hint">
                    Salud laboral: se recomiendan al menos 11h de descanso entre turnos.
                  </span>
                </label>
                <label>
                  Máx. días seguidos de trabajo
                  <input type="number" min={1} max={14} value={maxConsecutiveDays} onChange={(e) => setMaxConsecutiveDays(Number(e.target.value))} />
                  <span className="field-hint">
                    Tope duro contra la fatiga. Recomendado: 5–6 días; tras el tope siempre hay al menos un día libre.
                  </span>
                </label>
                <label>
                  Prioridad fin de semana libre
                  <select value={weekendPriority} onChange={(e) => setWeekendPriority(Number(e.target.value))}>
                    <option value={0}>Desactivada</option>
                    <option value={1}>Baja</option>
                    <option value={2}>Media</option>
                    <option value={3}>Alta</option>
                  </select>
                  <span className="field-hint">
                    Intenta dar sábado y domingo libres completos y rotar a quién le toca trabajar el finde. Nunca rompe la equidad de horas.
                  </span>
                </label>
              </div>
            </section>

            <section className="config-section">
              <h2>Turnos (Jornadas)</h2>
              <p className="section-hint">Cada turno puede tener varios bloques horarios con descansos intermedios.</p>
              <div className="shifts-list">
                {shifts.map((shift, si) => (
                  <div key={si} className="shift-card">
                    <div className="shift-card-header">
                      <div className="shift-color" style={{ backgroundColor: SHIFT_COLORS[si % SHIFT_COLORS.length] }} />
                      <input type="text" value={shift.name}
                        onChange={(e) => updateShift(si, 'name', e.target.value)}
                        className="shift-name-input" />
                      <label className="shift-workers-label">
                        Personal/dia:
                        <input type="number" min={1} max={20} value={shift.workersNeeded}
                          onChange={(e) => updateShift(si, 'workersNeeded', Number(e.target.value))}
                          className="shift-workers-input" />
                      </label>
                      <span className="shift-total-hours">{formatDuration(calcShiftHours(shift))} totales</span>
                      <button className="btn-icon btn-remove" onClick={() => removeShift(si)} disabled={shifts.length <= 1}>x</button>
                    </div>
                    <div className="blocks-list">
                      <div className="blocks-section-label">Lunes a Viernes</div>
                      {shift.blocks.map((block, bi) => {
                        const dur = blockDuration(block.start, block.end);
                        return (
                          <div key={bi} className="block-row">
                            <span className="block-label">Bloque {bi + 1}:</span>
                            <input type="time" className="time-input"
                              value={toTimeStr(block.start)}
                              onChange={(e) => updateBlockTime(si, bi, 'start', e.target.value, false)} />
                            <span className="block-separator">a</span>
                            <input type="time" className="time-input"
                              value={toTimeStr(block.end)}
                              onChange={(e) => updateBlockTime(si, bi, 'end', e.target.value, false)} />
                            <span className="block-hours">({formatDuration(dur)})</span>
                            {shift.blocks.length > 1 && (
                              <button className="btn-icon btn-remove-small" onClick={() => removeBlock(si, bi, false)}>x</button>
                            )}
                          </div>
                        );
                      })}
                      <button className="btn btn-text" onClick={() => addBlock(si, false)}>+ Agregar bloque horario</button>

                      <label className="weekend-toggle">
                        <input type="checkbox"
                          checked={!!(shift.weekendBlocks && shift.weekendBlocks.length > 0)}
                          onChange={() => toggleWeekendBlocks(si)} />
                        Horario distinto sábado y domingo
                      </label>

                      {shift.weekendBlocks && shift.weekendBlocks.length > 0 && (
                        <>
                          <div className="blocks-section-label">Sábado y Domingo</div>
                          {shift.weekendBlocks.map((block, bi) => {
                            const dur = blockDuration(block.start, block.end);
                            return (
                              <div key={bi} className="block-row">
                                <span className="block-label">Bloque {bi + 1}:</span>
                                <input type="time" className="time-input"
                                  value={toTimeStr(block.start)}
                                  onChange={(e) => updateBlockTime(si, bi, 'start', e.target.value, true)} />
                                <span className="block-separator">a</span>
                                <input type="time" className="time-input"
                                  value={toTimeStr(block.end)}
                                  onChange={(e) => updateBlockTime(si, bi, 'end', e.target.value, true)} />
                                <span className="block-hours">({formatDuration(dur)})</span>
                                {shift.weekendBlocks.length > 1 && (
                                  <button className="btn-icon btn-remove-small" onClick={() => removeBlock(si, bi, true)}>x</button>
                                )}
                              </div>
                            );
                          })}
                          <button className="btn btn-text" onClick={() => addBlock(si, true)}>+ Agregar bloque horario (finde)</button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <button className="btn btn-secondary" onClick={addShift}>+ Agregar turno</button>
            </section>

            <section className="config-section">
              <h2>Trabajadores ({workerCount})</h2>
              <div className="worker-count-control">
                <button className="btn btn-small" onClick={() => handleWorkerCountChange(workerCount - 1)}>-</button>
                <span className="worker-count">{workerCount}</span>
                <button className="btn btn-small" onClick={() => handleWorkerCountChange(workerCount + 1)}>+</button>
              </div>
              <div className="workers-grid">
                {Array.from({ length: workerCount }, (_, i) => (
                  <input key={i} type="text" value={workerNames[i] || `Trabajador ${i + 1}`}
                    onChange={(e) => handleWorkerNameChange(i, e.target.value)}
                    className="worker-name-input" />
                ))}
              </div>
            </section>

            <button className="btn btn-primary btn-generate" onClick={generate}>
              Generar Horario
            </button>
          </div>
        )}

        {activeTab === 'schedule' && result && <ScheduleView result={result} />}
        {activeTab === 'stats' && result && <StatsView result={result} />}
      </main>
    </div>
  );
}

// ─── Schedule View ───────────────────────────────────────────────

function ScheduleView({ result }) {
  const { schedule, totalDays, shifts, workerNames, warnings } = result;
  const weekCount = Math.ceil(totalDays / 7);

  return (
    <div className="schedule-view">
      <div className="schedule-actions no-print">
        <button className="btn btn-secondary" onClick={() => window.print()}>Imprimir / PDF</button>
        {warnings.length > 0 && (
          <div className="warnings">
            <strong>Advertencias ({warnings.length}):</strong>
            <ul>
              {warnings.slice(0, 10).map((w, i) => <li key={i}>{w}</li>)}
              {warnings.length > 10 && <li>...y {warnings.length - 10} mas</li>}
            </ul>
          </div>
        )}
      </div>

      <div className="legend no-print">
        {shifts.map((s, i) => {
          const weekdayDetail = s.blocks.map((b) => `${toTimeStr(b.start)}-${toTimeStr(b.end)}`).join(' / ');
          const hasWeekend = s.weekendBlocks && s.weekendBlocks.length > 0;
          const weekendDetail = hasWeekend
            ? s.weekendBlocks.map((b) => `${toTimeStr(b.start)}-${toTimeStr(b.end)}`).join(' / ')
            : null;
          return (
            <span key={i} className="legend-item">
              <span className="legend-dot" style={{ backgroundColor: SHIFT_COLORS[i % SHIFT_COLORS.length] }} />
              {s.name}
              {hasWeekend ? (
                <>
                  {' '}· L-V ({weekdayDetail}) {formatDuration(calcShiftHours(s))}
                  {' '}· S-D ({weekendDetail}) {formatDuration(calcShiftHoursForDay(s, 5))}
                </>
              ) : (
                <> ({weekdayDetail}) - {formatDuration(calcShiftHours(s))}</>
              )}
            </span>
          );
        })}
        <span className="legend-item">
          <span className="legend-dot" style={{ backgroundColor: '#e5e7eb' }} />
          Libre
        </span>
      </div>

      {Array.from({ length: weekCount }, (_, weekIdx) => (
        <div key={weekIdx} className="week-block">
          <h3>Semana {weekIdx + 1}</h3>
          <div className="schedule-table-wrapper">
            <table className="schedule-table">
              <thead>
                <tr>
                  <th>Trabajador</th>
                  {DAY_NAMES.map((d, i) => <th key={i}>{d}</th>)}
                  <th>Horas</th>
                </tr>
              </thead>
              <tbody>
                {workerNames.map((name, wi) => {
                  let weekHours = 0;
                  return (
                    <tr key={wi}>
                      <td className="worker-cell">{name}</td>
                      {Array.from({ length: 7 }, (_, dayInWeek) => {
                        const day = weekIdx * 7 + dayInWeek;
                        if (day >= totalDays) return <td key={dayInWeek} className="empty-cell" />;
                        const assignedShifts = [];
                        for (let si = 0; si < shifts.length; si++) {
                          if (schedule[day][si].includes(wi)) {
                            assignedShifts.push(si);
                            weekHours += calcShiftHoursForDay(shifts[si], dayInWeek);
                          }
                        }
                        if (assignedShifts.length === 0) {
                          return <td key={dayInWeek} className="day-cell day-off">LIBRE</td>;
                        }
                        return (
                          <td key={dayInWeek} className="day-cell">
                            {assignedShifts.map((si) => (
                              <div key={si} className="shift-badge" style={{ backgroundColor: SHIFT_COLORS[si % SHIFT_COLORS.length] }}>
                                {shifts[si].name}
                              </div>
                            ))}
                          </td>
                        );
                      })}
                      <td className="hours-cell">{formatDuration(weekHours)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Stats View ──────────────────────────────────────────────────

function StatsView({ result }) {
  const { stats, shifts, totalDays, weeks } = result;
  const maxHours = Math.max(...stats.map((s) => s.totalHours));
  const minHours = Math.min(...stats.map((s) => s.totalHours));

  return (
    <div className="stats-view">
      <h2>Resumen de Equidad</h2>
      <div className="equity-summary">
        <div className="equity-card">
          <span className="equity-label">Diferencia max</span>
          <span className="equity-value">{formatDuration(maxHours - minHours)}</span>
        </div>
        <div className="equity-card">
          <span className="equity-label">Total dias</span>
          <span className="equity-value">{totalDays}</span>
        </div>
        <div className="equity-card">
          <span className="equity-label">Promedio h/semana</span>
          <span className="equity-value">
            {formatDuration(stats.reduce((s, w) => s + w.totalHours, 0) / stats.length / weeks)}
          </span>
        </div>
      </div>

      <h2>Detalle por Trabajador</h2>
      <div className="stats-table-wrapper">
        <table className="stats-table">
          <thead>
            <tr>
              <th>Trabajador</th>
              <th>Horas totales</th>
              <th>Promedio/sem</th>
              {shifts.map((s, i) => <th key={i}>{s.name}</th>)}
              <th>Dias libres</th>
              <th>Findes libres</th>
              <th>Racha máx</th>
              <th>Descanso mín</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((s, i) => (
              <tr key={i}>
                <td>{s.name}</td>
                <td>
                  <div className="bar-cell">
                    <div className="bar" style={{ width: `${maxHours > 0 ? (s.totalHours / maxHours) * 100 : 0}%`, backgroundColor: '#3b82f6' }} />
                    <span>{formatDuration(s.totalHours)}</span>
                  </div>
                </td>
                <td>{formatDuration(s.avgWeeklyHours)}</td>
                {shifts.map((sh, si) => <td key={si}>{s.shiftCounts[sh.name]}</td>)}
                <td>{s.daysOff}</td>
                <td>{s.freeWeekends} / {weeks}</td>
                <td className={s.maxConsecutiveWorkDays > 6 ? 'hours-high' : ''}>
                  {s.maxConsecutiveWorkDays} días
                </td>
                <td className={s.minRestObserved != null && s.minRestObserved < 11 ? 'hours-high' : ''}>
                  {s.minRestObserved == null ? '—' : formatDuration(s.minRestObserved)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Horas por Semana</h2>
      <div className="stats-table-wrapper">
        <table className="stats-table">
          <thead>
            <tr>
              <th>Trabajador</th>
              {Array.from({ length: weeks }, (_, i) => <th key={i}>Sem {i + 1}</th>)}
            </tr>
          </thead>
          <tbody>
            {stats.map((s, i) => (
              <tr key={i}>
                <td>{s.name}</td>
                {Array.from({ length: weeks }, (_, wk) => (
                  <td key={wk} className={s.weeklyHours[wk] > 45 ? 'hours-high' : s.weeklyHours[wk] < 35 ? 'hours-low' : ''}>
                    {formatDuration(s.weeklyHours[wk])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default App;
