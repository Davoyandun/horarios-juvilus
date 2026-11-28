import { useEffect, useRef, useState } from 'react';
import {
  DAY_NAMES, paletteFor, shiftCode, isDayShift, shiftHoursForDay, blocksForDay, blocksLabel,
  formatDuration, parseISODate, addDays, formatShortDate, toISODate, weekSummary,
} from '../lib/format';
import { ShiftIcon, PrintIcon, AlertIcon, PinIcon, CloseIcon } from './ui';

export const DEFAULT_RULES = { minRestHours: 11, targetWeeklyHours: 40, maxWeeklyHours: 48, maxConsecutiveDays: 6 };

const longDay = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long' });

// Calendario del resultado: semanas de lunes a domingo, con los días fuera
// del periodo como null.
export function calendarOf(generated) {
  const { result } = generated;
  const start = parseISODate(generated.startDate) || new Date();
  const startWeekday = result.startWeekday ?? 0;
  const weekCount = result.weeks ?? Math.ceil((startWeekday + result.totalDays) / 7);
  const weeks = [];
  for (let w = 0; w < weekCount; w++) {
    const days = [];
    for (let di = 0; di < 7; di++) {
      const day = w * 7 - startWeekday + di;
      days.push(day >= 0 && day < result.totalDays ? { day, date: addDays(start, day), dow: di } : null);
    }
    weeks.push(days);
  }
  return { start, weeks };
}

export default function ScheduleView({ generated, isStale, status, onRegenerate, onEdit, manual, workerCount, onManualCell }) {
  const { result } = generated;
  const rules = generated.rules || DEFAULT_RULES;
  const { schedule, totalDays, shifts, workerNames, warnings } = result;
  const { start, weeks } = calendarOf(generated);
  const end = addDays(start, totalDays - 1);
  const working = status === 'working';
  const [menu, setMenu] = useState(null); // { worker, day, date, x, y }

  // Horario, horas y personas de cada turno en cada día (con días especiales)
  const hrsOn = (day, si, di) => result.shiftHrsByDay?.[day]?.[si] ?? shiftHoursForDay(shifts[si], di);
  const blocksOn = (day, si, di) => result.blocksByDay?.[day]?.[si] ?? blocksForDay(shifts[si], di);
  const needOn = (day, si) => result.needByDay?.[day]?.[si] ?? shifts[si].workersNeeded;

  const missingByDay = Array.from({ length: totalDays }, (_, d) =>
    shifts.reduce((sum, s, si) => sum + Math.max(0, needOn(d, si) - schedule[d][si].length), 0));

  // Días especiales: marcas en la cabecera y lista agrupada
  const specialByDay = new Map((generated.specialDays || []).map((x) => [x.day, x.labels]));
  const eventsByDay = new Map();
  for (const ev of result.events || []) {
    if (!eventsByDay.has(ev.day)) eventsByDay.set(ev.day, []);
    eventsByDay.get(ev.day).push(ev);
  }
  const specialGroups = new Map(); // texto → [fechas]
  for (const [day, labels] of specialByDay) {
    for (const text of labels) {
      if (!specialGroups.has(text)) specialGroups.set(text, []);
      specialGroups.get(text).push(addDays(start, day));
    }
  }
  const eventIssues = result.eventIssues || [];

  // Cambios a mano por "fecha|tutora"
  const manualMap = new Map();
  for (const p of manual.pins) manualMap.set(`${p.date}|${p.worker}`, { type: 'pin', shift: p.shift });
  for (const o of manual.off) manualMap.set(`${o.date}|${o.worker}`, { type: 'off' });
  const manualCount = manual.pins.length + manual.off.length;

  const pinIssues = result.pinIssues || [];
  const title = generated.periodLabel || `Horario del ${formatShortDate(start)} al ${formatShortDate(end)}`;

  return (
    <div className="schedule">
      <header className="page-head">
        <div>
          <h2>{title}</h2>
          <p>
            {workerNames.length} tutoras, {shifts.length} {shifts.length === 1 ? 'turno' : 'turnos'}, {totalDays} días
            {manualCount > 0 ? `, ${manualCount} ${manualCount === 1 ? 'cambio' : 'cambios'} por tutora` : ''}.
          </p>
        </div>
        <div className="page-actions no-print">
          <button type="button" className="btn btn-ghost" onClick={onEdit}>Cambiar configuración</button>
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <PrintIcon /> Imprimir o guardar PDF
          </button>
        </div>
      </header>

      {isStale && (
        <div className="notice notice-info no-print" role="status">
          <span>Hay cambios que aún no están en este horario. Genéralo de nuevo para aplicarlos; lo que fijaste se respeta.</span>
          <button type="button" className="btn btn-small" onClick={onRegenerate} disabled={working}>
            {working ? 'Generando…' : 'Aplicar y generar de nuevo'}
          </button>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="notice notice-bad" role="alert">
          <AlertIcon />
          <div>
            <strong>{warnings.length === 1 ? 'Queda 1 turno sin cubrir.' : `Quedan ${warnings.length} turnos sin cubrir.`}</strong>
            <span> No alcanzan las tutoras con las reglas y los cambios por tutora actuales: agrega una tutora, sube el tope semanal, baja el descanso mínimo o quita algún día marcado como «no puede». Los días afectados están en rojo.</span>
          </div>
        </div>
      )}

      {pinIssues.length > 0 && (
        <div className="notice notice-warn" role="status">
          <AlertIcon />
          <div>
            <strong>Algo de lo que fijaste rompe una regla.</strong>
            <span> {describePinIssues(pinIssues, workerNames, start, rules)}</span>
          </div>
        </div>
      )}

      <ul className="legend" aria-label="Turnos">
        {shifts.map((s, i) => {
          const p = paletteFor(s, i);
          const hasWeekend = s.weekendBlocks && s.weekendBlocks.length > 0;
          return (
            <li key={i}>
              <span className="cell-shift" style={{ background: p.bg, color: p.fg }}>
                <ShiftIcon day={isDayShift(s)} /> {shiftCode(s, i)}
              </span>
              <span className="legend-text">
                <strong>{s.name}</strong>
                <span>
                  {hasWeekend || s.weekly ? weekSummary(s) : `${blocksLabel(s.blocks)} (${formatDuration(shiftHoursForDay(s, 0))})`}
                </span>
              </span>
            </li>
          );
        })}
        <li className="legend-hint no-print">
          <PinIcon /> <span>Toca una celda para fijar un turno o marcar que no puede.</span>
        </li>
      </ul>

      {specialGroups.size > 0 && (
        <section className="specials" aria-labelledby="specials-title">
          <h3 id="specials-title">Días especiales</h3>
          <ul>
            {[...specialGroups.entries()].map(([text, dates]) => (
              <li key={text}>
                <span className="special-dot" aria-hidden="true" />
                <span><strong>{text}</strong> <span className="specials-dates">{dates.map((d) => formatShortDate(d)).join(', ')}</span></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {eventIssues.length > 0 && (
        <div className="notice notice-warn" role="status">
          <AlertIcon />
          <div>
            <strong>Con las actividades, alguien pasa del tope semanal.</strong>
            <span> {[...new Set(eventIssues.map((i) => `${workerNames[i.worker]} (${formatDuration(i.hours)} en la semana ${i.week + 1})`))].join(', ')}. Los turnos siguen cubiertos; decide si compensas con un día libre.</span>
          </div>
        </div>
      )}

      {weeks.map((days, w) => {
        const inRange = days.filter(Boolean);
        const first = inRange[0].date;
        const last = inRange[inRange.length - 1].date;
        const partial = inRange.length < 7;
        return (
          <section key={w} className="week" aria-labelledby={`week-${w}`}>
            <h3 id={`week-${w}`}>
              Semana {w + 1}
              <span>{formatShortDate(first)} – {formatShortDate(last)}{partial ? ` (${inRange.length} ${inRange.length === 1 ? 'día' : 'días'})` : ''}</span>
            </h3>
            <div className="table-scroll">
              <table className="roster">
                <thead>
                  <tr>
                    <th scope="col" className="col-name">Tutora</th>
                    {DAY_NAMES.map((d, di) => {
                      const info = days[di];
                      if (!info) return <th key={di} scope="col" className="col-day is-out"><span className="day-name">{d}</span></th>;
                      const gap = missingByDay[info.day] > 0;
                      const monthStart = info.date.getDate() === 1;
                      const special = specialByDay.get(info.day);
                      return (
                        <th key={di} scope="col" className={`col-day${di >= 5 ? ' weekend' : ''}${gap ? ' has-gap' : ''}${special ? ' is-special' : ''}`}
                          title={special ? special.join('\n') : undefined}>
                          <span className="day-name">{d}</span>
                          <span className="day-num">{monthStart ? formatShortDate(info.date) : info.date.getDate()}</span>
                          {special && <span className="special-dot" aria-label={`Día especial: ${special.join('; ')}`} />}
                        </th>
                      );
                    })}
                    <th scope="col" className="col-hours">Horas</th>
                  </tr>
                </thead>
                <tbody>
                  {days.some((info) => info && eventsByDay.has(info.day)) && (
                    <tr className="event-row">
                      <th scope="row" className="col-name">Todas</th>
                      {days.map((info, di) => {
                        const evs = info ? eventsByDay.get(info.day) : null;
                        return (
                          <td key={di}>
                            {evs && evs.map((ev, k) => (
                              <span key={k} className="event-chip" title={`${ev.name}: ${blocksLabel(ev.blocks)}`}>
                                <strong>{ev.name}</strong>
                                <span>{blocksLabel(ev.blocks)}</span>
                              </span>
                            ))}
                          </td>
                        );
                      })}
                      <td />
                    </tr>
                  )}
                  {workerNames.map((name, wi) => {
                    let weekHours = 0;
                    const cells = days.map((info, di) => {
                      if (!info) return <td key={di} className="cell is-out" aria-hidden="true" />;
                      const iso = toISODate(info.date);
                      const m = wi < workerCount ? manualMap.get(`${iso}|${wi}`) : null;
                      const mine = [];
                      shifts.forEach((s, si) => {
                        if (schedule[info.day][si].includes(wi)) {
                          mine.push(si);
                          weekHours += hrsOn(info.day, si, di);
                        }
                      });
                      weekHours += result.stats[wi]?.eventHours?.[info.day] || 0;
                      const label = `${name}, ${longDay.format(info.date)}`;
                      const open = (e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setMenu({ worker: wi, date: iso, label, x: r.left + r.width / 2, y: r.bottom, top: r.top });
                      };
                      const isOpen = menu && menu.worker === wi && menu.date === iso;

                      let content;
                      if (m && m.type === 'off') {
                        const pending = mine.length > 0;
                        content = (
                          <span className={`cell-off${pending ? ' is-pending' : ''}`}>
                            no puede
                          </span>
                        );
                      } else if (m && m.type === 'pin' && shifts[m.shift]) {
                        const s = shifts[m.shift];
                        const p = paletteFor(s, m.shift);
                        const pending = !mine.includes(m.shift);
                        content = (
                          <span className={`cell-shift is-pinned${pending ? ' is-pending' : ''}`} style={{ background: p.bg, color: p.fg }}>
                            <ShiftIcon day={isDayShift(s)} />
                            <span>{shiftCode(s, m.shift)}</span>
                            <PinIcon className="pin-mark" />
                          </span>
                        );
                      } else if (mine.length === 0) {
                        content = <span className="cell-free">libre</span>;
                      } else {
                        content = mine.map((si) => {
                          const s = shifts[si];
                          const p = paletteFor(s, si);
                          return (
                            <span key={si} className="cell-shift" style={{ background: p.bg, color: p.fg }}>
                              <ShiftIcon day={isDayShift(s)} />
                              <span>{shiftCode(s, si)}</span>
                            </span>
                          );
                        });
                      }

                      const tip = mine.length
                        ? mine.map((si) => `${shifts[si].name}: ${blocksLabel(blocksOn(info.day, si, di))}`).join('; ')
                        : 'Libre';
                      return (
                        <td key={di} className={`cell${di >= 5 ? ' weekend' : ''}`}>
                          <button type="button" className="cell-btn" onClick={open} title={tip}
                            aria-label={`${label}: ${m?.type === 'off' ? 'no puede trabajar' : tip}${m ? ' (cambio por tutora)' : ''}. Cambiar`}
                            aria-haspopup="menu" aria-expanded={isOpen ? 'true' : 'false'}
                            disabled={wi >= workerCount}>
                            {content}
                          </button>
                        </td>
                      );
                    });
                    const over = weekHours > rules.maxWeeklyHours + 1e-9;
                    return (
                      <tr key={wi}>
                        <th scope="row" className="col-name">{name}</th>
                        {cells}
                        <td className={`col-hours${over ? ' over' : ''}`}>{formatDuration(weekHours)}</td>
                      </tr>
                    );
                  })}
                  {days.some((info) => info && missingByDay[info.day] > 0) && (
                    <tr className="gap-row">
                      <th scope="row" className="col-name">Sin cubrir</th>
                      {days.map((info, di) => {
                        const mi = info ? missingByDay[info.day] : 0;
                        return <td key={di}>{mi > 0 ? `Faltan ${mi}` : ''}</td>;
                      })}
                      <td />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      <section className="totals" aria-labelledby="totals-title">
        <h3 id="totals-title">Total del periodo</h3>
        <p>Las horas se igualan en todo el periodo; cada semana puede variar un poco.</p>
        <ul>
          {result.stats.map((st, wi) => (
            <li key={wi}>
              <span>{workerNames[wi]}</span>
              <strong>{formatDuration(st.totalHours)}</strong>
            </li>
          ))}
        </ul>
      </section>

      {menu && (
        <CellMenu
          menu={menu}
          shifts={shifts}
          current={manualMap.get(`${menu.date}|${menu.worker}`)}
          onPick={(action) => { onManualCell(menu.date, menu.worker, action); setMenu(null); }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function describePinIssues(issues, workerNames, start, rules) {
  const seen = new Set();
  const parts = [];
  for (const i of issues) {
    const key = `${i.kind}|${i.worker}|${i.kind === 'cap' ? '' : i.day}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const who = workerNames[i.worker];
    const when = formatShortDate(addDays(start, i.day));
    if (i.kind === 'rest') {
      parts.push(i.value < 0
        ? `${who} queda con dos turnos que se cruzan cerca del ${when}`
        : `${who} descansa solo ${formatDuration(i.value)} cerca del ${when} (mínimo ${formatDuration(rules.minRestHours)})`);
    } else {
      parts.push(`${who} pasa de ${rules.maxWeeklyHours} h en la semana del ${when} (${formatDuration(i.value)})`);
    }
  }
  return parts.slice(0, 4).join('. ') + (parts.length > 4 ? '…' : '.');
}

function CellMenu({ menu, shifts, current, onPick, onClose }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const close = () => closeRef.current();
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) close(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', close, { passive: true });
    ref.current?.querySelector('.cell-menu-item')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', close);
    };
  }, [menu.worker, menu.date]);

  // Posición: debajo de la celda, o encima si no cabe; siempre dentro de la pantalla
  const width = 260;
  const left = Math.min(Math.max(8, menu.x - width / 2), window.innerWidth - width - 8);
  const estHeight = 120 + shifts.length * 44;
  const below = menu.y + estHeight < window.innerHeight;
  const style = below ? { left, top: menu.y + 6, width } : { left, bottom: window.innerHeight - menu.top + 6, width };

  return (
    <div className="cell-menu" role="menu" aria-label={menu.label} ref={ref} style={style}>
      <div className="cell-menu-head">
        <strong>{menu.label}</strong>
        <button type="button" className="icon-btn small" onClick={onClose} aria-label="Cerrar"><CloseIcon /></button>
      </div>
      {shifts.map((s, si) => {
        const p = paletteFor(s, si);
        const on = current?.type === 'pin' && current.shift === si;
        return (
          <button key={si} type="button" role="menuitemradio" aria-checked={on} className={`cell-menu-item${on ? ' is-on' : ''}`}
            onClick={() => onPick({ type: 'pin', shift: si })}>
            <span className="cell-shift mini" style={{ background: p.bg, color: p.fg }}>
              <ShiftIcon day={isDayShift(s)} /> {shiftCode(s, si)}
            </span>
            Fijar {s.name}
          </button>
        );
      })}
      <button type="button" role="menuitemradio" aria-checked={current?.type === 'off'}
        className={`cell-menu-item${current?.type === 'off' ? ' is-on' : ''}`} onClick={() => onPick({ type: 'off' })}>
        <span className="cell-off mini">no</span>
        No puede trabajar
      </button>
      <button type="button" role="menuitemradio" aria-checked={!current}
        className={`cell-menu-item${!current ? ' is-on' : ''}`} onClick={() => onPick({ type: 'clear' })}>
        <span className="cell-free mini" />
        Que decida el generador
      </button>
    </div>
  );
}
