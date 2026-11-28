// Feriados nacionales de Ecuador por año. Carnaval y Viernes Santo dependen
// de la Pascua. Los traslados que decreta el Gobierno cada año NO se
// calculan: hay que revisarlos y mover la fecha a mano.

import { addDays, toISODate } from './format';

// Domingo de Pascua (algoritmo anónimo gregoriano)
function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

export function ecuadorHolidays(year) {
  const e = easter(year);
  const list = [
    [new Date(year, 0, 1), 'Año Nuevo'],
    [addDays(e, -48), 'Carnaval'],
    [addDays(e, -47), 'Carnaval'],
    [addDays(e, -2), 'Viernes Santo'],
    [new Date(year, 4, 1), 'Día del Trabajo'],
    [new Date(year, 4, 24), 'Batalla de Pichincha'],
    [new Date(year, 7, 10), 'Primer Grito de Independencia'],
    [new Date(year, 9, 9), 'Independencia de Guayaquil'],
    [new Date(year, 10, 2), 'Día de Difuntos'],
    [new Date(year, 10, 3), 'Independencia de Cuenca'],
    [new Date(year, 11, 25), 'Navidad'],
  ];
  return list.map(([d, name]) => ({ date: toISODate(d), name }));
}

// Feriados que caen dentro del periodo
export function holidaysInPeriod(period) {
  if (period.error) return [];
  const out = [];
  for (let y = period.start.getFullYear(); y <= period.end.getFullYear(); y++) {
    for (const h of ecuadorHolidays(y)) {
      const [yy, mm, dd] = h.date.split('-').map(Number);
      const d = new Date(yy, mm - 1, dd);
      if (d >= period.start && d <= period.end) out.push(h);
    }
  }
  return out;
}
