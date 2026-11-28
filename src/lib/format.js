// Utilidades de tiempo, fechas y turnos compartidas por toda la interfaz.
// Internamente las horas van en decimales (15.5 = 15:30).

export const MAX_WORKERS = 30;

export const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
export const DAY_NAMES_LONG = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

// Colores de turno: cada uno con un tono "tela" y su texto legible encima.
export const SHIFT_PALETTE = [
  { id: 'indigo', bg: '#3E4C8C', fg: '#FFFFFF', name: 'Índigo' },
  { id: 'maiz', bg: '#E0A93B', fg: '#2A1F05', name: 'Maíz' },
  { id: 'lana', bg: '#A23E6B', fg: '#FFFFFF', name: 'Lana' },
  { id: 'totora', bg: '#55794A', fg: '#FFFFFF', name: 'Totora' },
  { id: 'lago', bg: '#2D7F95', fg: '#FFFFFF', name: 'Lago' },
  { id: 'barro', bg: '#9A6A3A', fg: '#FFFFFF', name: 'Barro' },
];

export function paletteFor(shift, index) {
  return SHIFT_PALETTE.find((p) => p.id === shift.color) || SHIFT_PALETTE[index % SHIFT_PALETTE.length];
}

export function toDecimal(timeStr) {
  if (!timeStr || !timeStr.includes(':')) return null;
  const [h, m] = timeStr.split(':').map(Number);
  if (Number.isNaN(h)) return null;
  return h + (m || 0) / 60;
}

export function toTimeStr(dec) {
  if (dec == null || Number.isNaN(dec)) return '00:00';
  const d = ((dec % 24) + 24) % 24;
  let h = Math.floor(d);
  let m = Math.round((d - h) * 60);
  if (m === 60) { h = (h + 1) % 24; m = 0; }
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatDuration(hours) {
  if (hours == null || Number.isNaN(hours)) return '0 h';
  const sign = hours < 0 ? '−' : '';
  const abs = Math.abs(hours);
  let h = Math.floor(abs);
  let m = Math.round((abs - h) * 60);
  if (m === 60) { h += 1; m = 0; }
  if (m === 0) return `${sign}${h} h`;
  if (h === 0) return `${sign}${m} min`;
  return `${sign}${h} h ${m} min`;
}

export function blockDuration(start, end) {
  if (end > start) return end - start;
  return 24 - start + end;
}

// Modo de horario de un turno: igual todos los días, distinto el fin de
// semana, o distinto cada día de la semana.
export function scheduleMode(shift) {
  if (Array.isArray(shift.weekly) && shift.weekly.length === 7) return 'weekly';
  if (shift.weekendBlocks && shift.weekendBlocks.length) return 'weekend';
  return 'same';
}

export function needForDay(shift, dayInWeek) {
  const d = shift.weekly?.[dayInWeek];
  if (d && Number.isFinite(d.need)) return d.need;
  return shift.workersNeeded;
}

export function blocksForDay(shift, dayInWeek) {
  const w = shift.weekly?.[dayInWeek];
  if (w && w.blocks && w.blocks.length) return w.blocks;
  if (dayInWeek >= 5 && shift.weekendBlocks && shift.weekendBlocks.length > 0) {
    return shift.weekendBlocks;
  }
  return shift.blocks;
}

export function hoursOf(blocks) {
  return blocks.reduce((sum, b) => sum + blockDuration(b.start, b.end), 0);
}

export function shiftHoursForDay(shift, dayInWeek) {
  return hoursOf(blocksForDay(shift, dayInWeek));
}

export function blocksLabel(blocks) {
  return blocks.map((b) => `${toTimeStr(b.start)}–${toTimeStr(b.end)}`).join(', ');
}

// Sigla corta para la celda: "Turno Mañana" → "M"
export function shiftCode(shift, index) {
  const words = String(shift.name || '').trim().split(/\s+/).filter((w) => !/^turno$/i.test(w));
  const letter = words.length ? words[0][0] : '';
  return letter ? letter.toUpperCase() : String(index + 1);
}

// ¿Es de día o de noche? Lo decide la hora de entrada del primer bloque.
export function isDayShift(shift) {
  const start = shift.blocks?.[0]?.start ?? 8;
  return start >= 5 && start < 13;
}

// ─── Fechas ──────────────────────────────────────────────────────

export function parseISODate(s) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}

export function mondayOf(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const weekday = (d.getDay() + 6) % 7; // lunes = 0
  return addDays(d, -weekday);
}

export function nextMonday(from = new Date()) {
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  const weekday = (d.getDay() + 6) % 7;
  return weekday === 0 ? d : addDays(d, 7 - weekday);
}

const shortFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
const longFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long' });
const fullFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });

export const formatShortDate = (d) => shortFmt.format(d).replace('.', '');
export const formatLongDate = (d) => longFmt.format(d);
export const formatFullDate = (d) => fullFmt.format(d);

export function formatRange(from, to) {
  if (from.getFullYear() !== to.getFullYear()) return `${formatFullDate(from)} al ${formatFullDate(to)}`;
  return `${formatLongDate(from)} al ${formatFullDate(to)}`;
}

// Resumen de un turno por días: agrupa días seguidos con el mismo horario y
// personas. Ej.: "Lun a Jue 14:00–07:00 (17 h); Vie 14:00–20:00 (6 h)".
export function weekSummary(shift) {
  const parts = [];
  let i = 0;
  while (i < 7) {
    const key = (d) => `${blocksLabel(blocksForDay(shift, d))}|${needForDay(shift, d)}`;
    let j = i;
    while (j + 1 < 7 && key(j + 1) === key(i)) j++;
    const days = i === j ? DAY_NAMES[i] : `${DAY_NAMES[i]} a ${DAY_NAMES[j]}`;
    const need = needForDay(shift, i);
    const blocks = blocksForDay(shift, i);
    parts.push(need === 0
      ? `${days} no se cubre`
      : `${days} ${blocksLabel(blocks)} (${formatDuration(hoursOf(blocks))}${need !== shift.workersNeeded || scheduleMode(shift) === 'weekly' ? `, ${need} ${need === 1 ? 'persona' : 'personas'}` : ''})`);
    i = j + 1;
  }
  return parts.join('; ');
}
