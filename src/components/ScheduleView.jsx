import {
  DAY_NAMES, paletteFor, shiftCode, isDayShift, shiftHoursForDay, blocksForDay, blocksLabel,
  formatDuration, parseISODate, mondayOf, addDays, formatRange, formatShortDate,
} from '../lib/format';
import { ShiftIcon, PrintIcon, AlertIcon } from './ui';

export const DEFAULT_RULES = { minRestHours: 11, targetWeeklyHours: 40, maxWeeklyHours: 48, maxConsecutiveDays: 6 };

export default function ScheduleView({ generated, isStale, status, onRegenerate, onEdit }) {
  const { result } = generated;
  const rules = generated.rules || DEFAULT_RULES;
  const { schedule, totalDays, shifts, workerNames, warnings } = result;
  const weekCount = Math.ceil(totalDays / 7);
  const monday = mondayOf(parseISODate(generated.startDate) || new Date());
  const lastDay = addDays(monday, totalDays - 1);
  const working = status === 'working';

  // Faltantes por día (para marcar huecos en la tabla)
  const missingByDay = Array.from({ length: totalDays }, (_, d) =>
    shifts.reduce((sum, s, si) => sum + Math.max(0, s.workersNeeded - schedule[d][si].length), 0));

  return (
    <div className="schedule">
      <header className="page-head">
        <div>
          <h2>Horario del {formatRange(monday, lastDay)}</h2>
          <p>{workerNames.length} tutoras, {shifts.length} {shifts.length === 1 ? 'turno' : 'turnos'}, {weekCount} {weekCount === 1 ? 'semana' : 'semanas'}.</p>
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
          <span>Cambiaste la configuración después de generar este horario.</span>
          <button type="button" className="btn btn-small" onClick={onRegenerate} disabled={working}>
            {working ? 'Generando…' : 'Generar de nuevo'}
          </button>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="notice notice-bad" role="alert">
          <AlertIcon />
          <div>
            <strong>{warnings.length === 1 ? 'Queda 1 turno sin cubrir.' : `Quedan ${warnings.length} turnos sin cubrir.`}</strong>
            <span> No alcanzan las tutoras con las reglas actuales: agrega una tutora, sube el tope semanal o baja el descanso mínimo. Los días afectados están marcados en rojo.</span>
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
                  {hasWeekend ? 'L a V ' : ''}{blocksLabel(s.blocks)} ({formatDuration(shiftHoursForDay(s, 0))})
                  {hasWeekend && <>; S y D {blocksLabel(s.weekendBlocks)} ({formatDuration(shiftHoursForDay(s, 5))})</>}
                </span>
              </span>
            </li>
          );
        })}
      </ul>

      {Array.from({ length: weekCount }, (_, w) => {
        const weekStart = addDays(monday, w * 7);
        return (
          <section key={w} className="week" aria-labelledby={`week-${w}`}>
            <h3 id={`week-${w}`}>
              Semana {w + 1}
              <span>{formatShortDate(weekStart)} – {formatShortDate(addDays(weekStart, 6))}</span>
            </h3>
            <div className="table-scroll">
              <table className="roster">
                <thead>
                  <tr>
                    <th scope="col" className="col-name">Tutora</th>
                    {DAY_NAMES.map((d, di) => {
                      const day = w * 7 + di;
                      const date = addDays(weekStart, di);
                      const gap = day < totalDays && missingByDay[day] > 0;
                      return (
                        <th key={di} scope="col" className={`col-day${di >= 5 ? ' weekend' : ''}${gap ? ' has-gap' : ''}`}>
                          <span className="day-name">{d}</span>
                          <span className="day-num">{date.getDate()}</span>
                        </th>
                      );
                    })}
                    <th scope="col" className="col-hours">Horas</th>
                  </tr>
                </thead>
                <tbody>
                  {workerNames.map((name, wi) => {
                    let weekHours = 0;
                    const cells = DAY_NAMES.map((_, di) => {
                      const day = w * 7 + di;
                      if (day >= totalDays) return <td key={di} />;
                      const mine = [];
                      shifts.forEach((s, si) => {
                        if (schedule[day][si].includes(wi)) {
                          mine.push(si);
                          weekHours += shiftHoursForDay(s, di);
                        }
                      });
                      const cls = `cell${di >= 5 ? ' weekend' : ''}`;
                      if (mine.length === 0) {
                        return <td key={di} className={`${cls} is-free`}><span className="cell-free">libre</span></td>;
                      }
                      return (
                        <td key={di} className={cls}>
                          {mine.map((si) => {
                            const s = shifts[si];
                            const p = paletteFor(s, si);
                            const tip = `${s.name}: ${blocksLabel(blocksForDay(s, di))} (${formatDuration(shiftHoursForDay(s, di))})`;
                            return (
                              <span key={si} className="cell-shift" style={{ background: p.bg, color: p.fg }} title={tip}>
                                <ShiftIcon day={isDayShift(s)} />
                                <span>{shiftCode(s, si)}</span>
                                <span className="sr-only">{tip}</span>
                              </span>
                            );
                          })}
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
                  {DAY_NAMES.some((_, di) => missingByDay[w * 7 + di] > 0) && (
                    <tr className="gap-row">
                      <th scope="row" className="col-name">Sin cubrir</th>
                      {DAY_NAMES.map((_, di) => {
                        const m = missingByDay[w * 7 + di] || 0;
                        return <td key={di}>{m > 0 ? `Faltan ${m}` : ''}</td>;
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
    </div>
  );
}
