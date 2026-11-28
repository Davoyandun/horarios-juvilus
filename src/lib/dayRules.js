// Días especiales: reglas que cambian un turno (horario o personas) o agregan
// una actividad para todas, en una fecha, un rango de fechas o ciertos días
// de la semana. Se resuelven a cambios por día para el generador.

import { addDays, parseISODate, toISODate, blocksLabel, formatDuration, hoursOf } from './format';

export const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const WEEKDAYS_PLURAL = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];

let seq = 0;
export function newRuleId() {
  seq += 1;
  return `r${Date.now().toString(36)}${seq}`;
}

export function newShiftRule(startISO, shifts) {
  const s = shifts[0];
  return {
    id: newRuleId(),
    kind: 'shift',
    when: { type: 'weekdays', weekdays: [4], date: startISO, endDate: startISO },
    shift: 0,
    changeHours: true,
    blocks: (s?.blocks || [{ start: 8, end: 16 }]).map((b) => ({ ...b })),
    changeNeed: false,
    need: s?.workersNeeded ?? 1,
  };
}

// Día con horario propio (feriados): define TODOS los turnos esos días.
export function newDayRule(startISO, shifts, dates = null, name = 'Feriado') {
  return {
    id: newRuleId(),
    kind: 'day',
    name,
    when: dates
      ? { type: 'list', weekdays: [], date: startISO, endDate: startISO, dates: dates.map((d) => d.date), names: Object.fromEntries(dates.map((d) => [d.date, d.name])) }
      : { type: 'date', weekdays: [], date: startISO, endDate: startISO, dates: [], names: {} },
    shifts: shifts.map((s) => ({ on: true, blocks: s.blocks.map((b) => ({ ...b })), need: s.workersNeeded })),
  };
}

export function newEventRule(startISO) {
  return {
    id: newRuleId(),
    kind: 'event',
    when: { type: 'date', weekdays: [], date: startISO, endDate: startISO },
    name: 'Celebración',
    blocks: [{ start: 15, end: 18 }],
  };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const okBlocks = (bs) => Array.isArray(bs) && bs.length > 0 &&
  bs.every((b) => b && isNum(b.start) && isNum(b.end) && b.start >= 0 && b.start < 24 && b.end >= 0 && b.end < 24);

// Valida lo guardado; descarta reglas rotas
export function sanitizeRules(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((r) => r && ['shift', 'event', 'day'].includes(r.kind) && r.when && typeof r.when === 'object')
    .map((r) => {
      const when = {
        type: ['date', 'range', 'list', 'weekdays'].includes(r.when.type) ? r.when.type : 'date',
        dates: Array.isArray(r.when.dates) ? r.when.dates.filter((d) => parseISODate(d)) : [],
        names: r.when.names && typeof r.when.names === 'object' ? r.when.names : {},
        weekdays: Array.isArray(r.when.weekdays) ? r.when.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d < 7) : [],
        date: parseISODate(r.when.date) ? r.when.date : toISODate(new Date()),
        endDate: parseISODate(r.when.endDate) ? r.when.endDate : (parseISODate(r.when.date) ? r.when.date : toISODate(new Date())),
      };
      if (r.kind === 'day') {
        return {
          id: typeof r.id === 'string' ? r.id : newRuleId(),
          kind: 'day', when,
          name: typeof r.name === 'string' ? r.name : 'Feriado',
          shifts: Array.isArray(r.shifts) ? r.shifts.map((x) => ({
            on: !!(x && x.on),
            blocks: x && okBlocks(x.blocks) ? x.blocks : [{ start: 8, end: 16 }],
            need: x && isNum(x.need) ? Math.max(1, Math.round(x.need)) : 1,
          })) : [],
        };
      }
      if (r.kind === 'event') {
        return {
          id: typeof r.id === 'string' ? r.id : newRuleId(),
          kind: 'event', when,
          name: typeof r.name === 'string' ? r.name : 'Actividad',
          blocks: okBlocks(r.blocks) ? r.blocks : [{ start: 15, end: 18 }],
        };
      }
      return {
        id: typeof r.id === 'string' ? r.id : newRuleId(),
        kind: 'shift', when,
        shift: isNum(r.shift) ? r.shift : 0,
        changeHours: !!r.changeHours,
        blocks: okBlocks(r.blocks) ? r.blocks : [{ start: 8, end: 16 }],
        changeNeed: !!r.changeNeed,
        need: isNum(r.need) ? Math.max(0, Math.round(r.need)) : 1,
      };
    });
}

// ¿Qué días del periodo toca la regla?
function daysOf(rule, period) {
  const out = [];
  const { when } = rule;
  if (when.type === 'weekdays') {
    for (let d = 0; d < period.totalDays; d++) {
      if (when.weekdays.includes((period.startWeekday + d) % 7)) out.push(d);
    }
    return out;
  }
  if (when.type === 'list') {
    const set = new Set(when.dates || []);
    for (let d = 0; d < period.totalDays; d++) {
      if (set.has(toISODate(addDays(period.start, d)))) out.push(d);
    }
    return out;
  }
  const from = parseISODate(when.date);
  const to = when.type === 'range' ? parseISODate(when.endDate) : from;
  if (!from || !to) return out;
  for (let d = 0; d < period.totalDays; d++) {
    const date = addDays(period.start, d);
    if (date >= from && date <= to) out.push(d);
  }
  return out;
}

// Convierte las reglas en lo que pide el generador. Primero se aplican las
// de días de la semana y después las de fechas, así una fecha concreta
// manda sobre "todos los viernes". Entre iguales, gana la de más abajo.
export function resolveDayRules(rules, period, shiftCount, shifts = null) {
  const overrides = new Map(); // "day:shift" → { blocks?, need? }
  const events = [];
  const labels = new Map(); // day → [texto]
  const holidayDays = new Set();
  if (!rules || period.error) return { dayOverrides: [], events: [], labels, holidayDays: [] };

  const ordered = [
    ...rules.filter((r) => r.when.type === 'weekdays'),
    ...rules.filter((r) => r.when.type !== 'weekdays'),
  ];
  for (const r of ordered) {
    const days = daysOf(r, period);
    if (r.kind === 'event') {
      for (const day of days) {
        events.push({ day, name: r.name || 'Actividad', blocks: r.blocks });
        pushLabel(labels, day, `${r.name || 'Actividad'}: todas de ${blocksLabel(r.blocks)}`);
      }
      continue;
    }
    if (r.kind === 'day') {
      for (const day of days) {
        holidayDays.add(day);
        if (shifts) {
          const iso = toISODate(addDays(period.start, day));
          const holiday = r.when.names?.[iso];
          pushLabel(labels, day, `${r.name || 'Día con horario propio'}${holiday ? ` (${holiday})` : ''}: ${describeDayShifts(r, shifts)}`);
        }
        for (let si = 0; si < shiftCount; si++) {
          const x = r.shifts[si];
          if (!x) continue; // turno creado después de la regla: queda normal
          overrides.set(`${day}:${si}`, x.on ? { blocks: x.blocks, need: x.need } : { need: 0 });
        }
      }
      continue;
    }
    if (r.shift >= shiftCount || (!r.changeHours && !r.changeNeed)) continue;
    const text = shifts ? describeRule(r, shifts) : null;
    for (const day of days) {
      if (text) pushLabel(labels, day, text);
      const key = `${day}:${r.shift}`;
      const cur = overrides.get(key) || {};
      if (r.changeHours) cur.blocks = r.blocks;
      if (r.changeNeed) cur.need = r.need;
      overrides.set(key, cur);
    }
  }

  const dayOverrides = [...overrides.entries()].map(([k, v]) => {
    const [day, shift] = k.split(':').map(Number);
    return { day, shift, ...v };
  });
  return { dayOverrides, events, labels, holidayDays: [...holidayDays].sort((a, b) => a - b) };
}

function pushLabel(map, day, text) {
  if (!map.has(day)) map.set(day, []);
  map.get(day).push(text);
}

const dateFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });

function describeDayShifts(rule, shifts) {
  const parts = shifts.map((s, si) => {
    const x = rule.shifts[si];
    if (!x || !x.on) return null;
    return `${s.name} ${blocksLabel(x.blocks)}${x.need !== 1 ? `, ${x.need} personas` : ', 1 persona'}`;
  }).filter(Boolean);
  return parts.length ? parts.join('; ') : 'sin turnos';
}

export function describeWhen(when) {
  if (when.type === 'weekdays') {
    if (when.weekdays.length === 0) return 'Ningún día elegido';
    if (when.weekdays.length === 7) return 'Todos los días';
    const sorted = [...when.weekdays].sort();
    const names = sorted.map((d) => WEEKDAYS_PLURAL[d]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}` : names[0];
    return `Todos los ${list}`;
  }
  if (when.type === 'list') {
    const ds = when.dates || [];
    if (!ds.length) return 'Ninguna fecha elegida';
    const shown = [...ds].sort().slice(0, 6).map((d) => dateFmt.format(parseISODate(d)));
    return `${shown.join(', ')}${ds.length > 6 ? ` y ${ds.length - 6} más` : ''}`;
  }
  const from = parseISODate(when.date);
  if (when.type === 'range') {
    const to = parseISODate(when.endDate);
    return from && to ? `Del ${dateFmt.format(from)} al ${dateFmt.format(to)}` : 'Fechas sin elegir';
  }
  return from ? `El ${dateFmt.format(from)}` : 'Fecha sin elegir';
}

export function describeRule(rule, shifts) {
  if (rule.kind === 'day') return `${rule.name || 'Día con horario propio'}: ${describeDayShifts(rule, shifts)}`;
  if (rule.kind === 'event') {
    return `${rule.name || 'Actividad'}: todas de ${blocksLabel(rule.blocks)} (${formatDuration(hoursOf(rule.blocks))} más para cada una)`;
  }
  const s = shifts[rule.shift];
  if (!s) return 'Turno que ya no existe';
  const parts = [];
  if (rule.changeHours) parts.push(`${blocksLabel(rule.blocks)} (${formatDuration(hoursOf(rule.blocks))})`);
  if (rule.changeNeed) parts.push(rule.need === 0 ? 'no se necesita' : `${rule.need} ${rule.need === 1 ? 'persona' : 'personas'}`);
  return parts.length ? `${s.name}: ${parts.join(', ')}` : `${s.name}: sin cambios`;
}
