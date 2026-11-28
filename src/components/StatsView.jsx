import { formatDuration, paletteFor, shiftCode, isDayShift, shiftHoursForDay } from '../lib/format';
import { CheckIcon, AlertIcon, ShiftIcon } from './ui';
import { DEFAULT_RULES } from './ScheduleView';

export default function StatsView({ generated, isStale }) {
  const { result } = generated;
  const rules = generated.rules || DEFAULT_RULES;
  const { stats, shifts, weeks, warnings } = result;

  const hours = stats.map((s) => s.totalHours);
  const maxH = Math.max(...hours);
  const minH = Math.min(...hours);
  const gap = maxH - minH;
  const longestShift = Math.max(...shifts.flatMap((s) => [shiftHoursForDay(s, 0), shiftHoursForDay(s, 5)]));

  const maxWeekly = Math.max(...stats.flatMap((s) => Object.values(s.weeklyHours)));
  const rests = stats.map((s) => s.minRestObserved).filter((r) => r != null);
  const minRest = rests.length ? Math.min(...rests) : null;
  const maxRun = Math.max(...stats.map((s) => s.maxConsecutiveWorkDays));

  const checks = [
    {
      ok: warnings.length === 0,
      title: warnings.length === 0 ? 'Todos los turnos están cubiertos' : `Faltan ${warnings.length} turnos por cubrir`,
      detail: warnings.length === 0 ? 'Siempre hay una tutora a cargo.' : warnings.slice(0, 4).join('. ') + (warnings.length > 4 ? '…' : '.'),
    },
    {
      ok: gap <= longestShift + 1e-9,
      title: gap < 1e-9 ? 'Todas trabajan exactamente las mismas horas' : `Diferencia de ${formatDuration(gap)} entre quien más y quien menos trabaja`,
      detail: gap < 1e-9
        ? `${formatDuration(maxH)} cada una en el periodo.`
        : gap <= longestShift + 1e-9
          ? 'Es menos de un turno: los turnos del periodo no se pueden dividir en partes iguales.'
          : 'Es más de un turno. Prueba con otra cantidad de semanas o revisa las reglas.',
    },
    {
      ok: maxWeekly <= rules.maxWeeklyHours + 1e-9,
      title: `Ninguna semana pasa de ${formatDuration(maxWeekly)}`,
      detail: `El tope es ${rules.maxWeeklyHours} h por semana.`,
    },
    {
      ok: minRest == null || minRest >= rules.minRestHours - 1e-9,
      title: minRest == null ? 'Sin turnos seguidos que revisar' : `El descanso más corto entre turnos es de ${formatDuration(minRest)}`,
      detail: `El mínimo pedido es ${formatDuration(rules.minRestHours)}.`,
    },
    {
      ok: maxRun <= rules.maxConsecutiveDays,
      title: `Como mucho ${maxRun} ${maxRun === 1 ? 'día seguido' : 'días seguidos'} de trabajo`,
      detail: `El máximo permitido es ${rules.maxConsecutiveDays}.`,
    },
  ];

  const allOk = checks.every((c) => c.ok);

  return (
    <div className="review">
      <header className="page-head">
        <div>
          <h2>{allOk ? 'El horario cumple todas las reglas' : 'Hay puntos por revisar'}</h2>
          <p>Revisión del horario generado{isStale ? ', con la configuración anterior' : ''}.</p>
        </div>
      </header>

      <ul className="checks">
        {checks.map((c, i) => (
          <li key={i} className={c.ok ? 'ok' : 'bad'}>
            <span className="check-icon">{c.ok ? <CheckIcon /> : <AlertIcon />}</span>
            <div>
              <strong>{c.title}</strong>
              <span>{c.detail}</span>
            </div>
          </li>
        ))}
      </ul>

      <section className="review-block" aria-labelledby="per-person">
        <h3 id="per-person">Por tutora</h3>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Tutora</th>
                <th scope="col" className="col-bar">Horas del periodo</th>
                <th scope="col">Por semana</th>
                {shifts.map((s, i) => {
                  const p = paletteFor(s, i);
                  return (
                    <th scope="col" key={i} title={s.name}>
                      <span className="cell-shift mini" style={{ background: p.bg, color: p.fg }}>
                        <ShiftIcon day={isDayShift(s)} /> {shiftCode(s, i)}
                      </span>
                      <span className="sr-only">{s.name}</span>
                    </th>
                  );
                })}
                <th scope="col">Días libres</th>
                <th scope="col">Findes libres</th>
                <th scope="col">Racha máx.</th>
                <th scope="col">Descanso mín.</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s, i) => (
                <tr key={i}>
                  <th scope="row">{s.name}</th>
                  <td className="col-bar">
                    <div className="bar-cell">
                      <div className="hbar">
                        <span style={{ width: `${maxH > 0 ? (s.totalHours / maxH) * 100 : 0}%` }} />
                      </div>
                      <span className="num">{formatDuration(s.totalHours)}</span>
                    </div>
                  </td>
                  <td className="num">{formatDuration(weeks > 0 ? s.totalHours / weeks : 0)}</td>
                  {shifts.map((sh, si) => (
                    <td key={si} className="num">{s.shiftCountsByIndex ? s.shiftCountsByIndex[si] : s.shiftCounts[sh.name]}</td>
                  ))}
                  <td className="num">{s.daysOff}</td>
                  <td className="num">{s.freeWeekends} de {weeks}</td>
                  <td className={`num${s.maxConsecutiveWorkDays > rules.maxConsecutiveDays ? ' is-bad' : ''}`}>
                    {s.maxConsecutiveWorkDays} {s.maxConsecutiveWorkDays === 1 ? 'día' : 'días'}
                  </td>
                  <td className={`num${s.minRestObserved != null && s.minRestObserved < rules.minRestHours ? ' is-bad' : ''}`}>
                    {s.minRestObserved == null ? '—' : formatDuration(s.minRestObserved)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="review-block" aria-labelledby="per-week">
        <h3 id="per-week">Horas por semana</h3>
        <p className="block-hint">En gris claro, las semanas por debajo del objetivo ({rules.targetWeeklyHours} h); en rojo, las que pasan del tope ({rules.maxWeeklyHours} h).</p>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Tutora</th>
                {Array.from({ length: weeks }, (_, i) => <th scope="col" key={i}>Sem. {i + 1}</th>)}
              </tr>
            </thead>
            <tbody>
              {stats.map((s, i) => (
                <tr key={i}>
                  <th scope="row">{s.name}</th>
                  {Array.from({ length: weeks }, (_, wk) => {
                    const h = s.weeklyHours[wk] || 0;
                    const cls = h > rules.maxWeeklyHours + 1e-9 ? ' is-bad' : h < rules.targetWeeklyHours - 1e-9 ? ' is-low' : '';
                    return <td key={wk} className={`num${cls}`}>{formatDuration(h)}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
