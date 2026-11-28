// Cómo se elige el periodo del horario y qué días cubre.
// Las fechas son siempre las que elige la persona: el horario empieza
// exactamente ese día (no se corre a ningún lunes).

import { addDays, parseISODate, toISODate, formatFullDate, formatRange } from './format';

export const MAX_DAYS = 186; // ~6 meses

export const PERIOD_MODES = [
  { id: 'month', label: 'Mes completo' },
  { id: 'range', label: 'De fecha a fecha' },
  { id: 'weeks', label: 'Semanas' },
  { id: 'days', label: 'Días' },
];

const monthName = new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric' });

export function monthISO(date) {
  return toISODate(date).slice(0, 7);
}

export function parseMonth(s) {
  if (!s || !/^\d{4}-\d{2}$/.test(s)) return null;
  const [y, m] = s.split('-').map(Number);
  return new Date(y, m - 1, 1);
}

export function daysBetween(a, b) {
  return Math.round((b - a) / 86400000);
}

export function defaultPeriod(today = new Date()) {
  const t = new Date(today);
  t.setHours(0, 0, 0, 0);
  const nextMonth = new Date(t.getFullYear(), t.getMonth() + 1, 1);
  return {
    mode: 'month',
    month: monthISO(nextMonth),
    startDate: toISODate(t),
    endDate: toISODate(addDays(t, 27)),
    weeks: 4,
    days: 30,
  };
}

// Resuelve el periodo a { start, end, totalDays, startWeekday, label, error }
export function resolvePeriod(period) {
  const p = period || defaultPeriod();
  let start;
  let end;
  let label;

  if (p.mode === 'month') {
    start = parseMonth(p.month);
    if (!start) return { error: 'Elige un mes.' };
    end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    label = `Horario de ${monthName.format(start)}`;
  } else {
    start = parseISODate(p.startDate);
    if (!start) return { error: 'Elige la fecha de inicio.' };
    if (p.mode === 'range') {
      end = parseISODate(p.endDate);
      if (!end) return { error: 'Elige la fecha de fin.' };
      if (end < start) return { error: 'La fecha de fin es anterior a la de inicio.' };
    } else if (p.mode === 'weeks') {
      end = addDays(start, Math.max(1, p.weeks) * 7 - 1);
    } else {
      end = addDays(start, Math.max(1, p.days) - 1);
    }
  }

  const totalDays = daysBetween(start, end) + 1;
  if (totalDays > MAX_DAYS) {
    return { error: `El periodo tiene ${totalDays} días; el máximo es ${MAX_DAYS} (unos 6 meses).` };
  }
  if (!label) label = `Horario del ${formatRange(start, end)}`;

  return {
    start,
    end,
    totalDays,
    startWeekday: (start.getDay() + 6) % 7, // 0 = lunes
    label,
    summary: start.getTime() === end.getTime()
      ? `Solo el ${formatFullDate(start)}.`
      : `Del ${formatRange(start, end)}: ${totalDays} días.`,
  };
}

// Fecha ISO → índice de día dentro del periodo (o null si cae fuera)
export function dayIndexOf(iso, start, totalDays) {
  const d = parseISODate(iso);
  if (!d) return null;
  const i = daysBetween(start, d);
  return i >= 0 && i < totalDays ? i : null;
}
