// Auditoría independiente del generador de horarios.
// Verifica desde cero (sin confiar en los contadores internos):
//   - cobertura completa de turnos (sin huecos ni duplicados)
//   - nadie con dos turnos el mismo día
//   - descanso mínimo respetado (incluyendo turnos que cruzan medianoche)
//   - tope semanal respetado
//   - equidad: brecha de horas totales y de tipos de turno
// Uso: node test-scheduler.mjs

import { generateSchedule } from './src/scheduler.js';

const DEFAULT_SHIFTS = [
  {
    name: 'Turno Tarde',
    blocks: [
      { start: 14, end: 20 },
      { start: 20.5, end: 21 },
      { start: 23, end: 1 },
      { start: 4, end: 7 },
    ],
    workersNeeded: 1,
  },
  {
    name: 'Turno Mañana',
    blocks: [
      { start: 6.5, end: 8 },
      { start: 8.5, end: 13 },
      { start: 13.5, end: 19 },
    ],
    workersNeeded: 1,
  },
];

// --- réplica independiente de las utilidades de tiempo ---
const bh = (s, e) => (e > s ? e - s : 24 - s + e);
const getBlocks = (shift, d) =>
  d % 7 >= 5 && shift.weekendBlocks?.length ? shift.weekendBlocks : shift.blocks;
const absStart = (d, shift) => d * 24 + getBlocks(shift, d)[0].start;
function absEnd(d, shift) {
  const bs = getBlocks(shift, d);
  let c = d * 24 + bs[0].start;
  for (const b of bs) {
    let st = d * 24 + b.start;
    while (st < c) st += 24;
    c = st + bh(b.start, b.end);
  }
  return c;
}
const hoursOf = (shift, d) => getBlocks(shift, d).reduce((s, b) => s + bh(b.start, b.end), 0);

function audit(label, config) {
  const r = generateSchedule(config);
  const { schedule, stats, warnings } = r;
  const totalDays = config.weeks * 7;
  const n = config.workerNames.length;
  const errs = [];

  // 1. Cobertura y duplicados
  for (let d = 0; d < totalDays; d++) {
    for (let si = 0; si < config.shifts.length; si++) {
      const occ = schedule[d][si];
      if (occ.includes(-1)) errs.push(`día ${d} turno ${si}: centinela -1 sin restaurar`);
      if (occ.length !== config.shifts[si].workersNeeded)
        errs.push(`día ${d} turno ${si}: ${occ.length}/${config.shifts[si].workersNeeded} cubiertos`);
      if (new Set(occ).size !== occ.length) errs.push(`día ${d} turno ${si}: trabajador duplicado`);
    }
    const all = schedule[d].flat();
    if (new Set(all).size !== all.length) errs.push(`día ${d}: alguien con 2 turnos el mismo día`);
  }

  // 2. Descanso mínimo, solapes, tope semanal y rachas (desde el schedule)
  const maxConsec = config.maxConsecutiveDays ?? 6; // default del generador
  const maxRuns = [];
  for (let w = 0; w < n; w++) {
    // Racha máxima de días seguidos trabajados
    let maxRun = 0, runLen = 0;
    for (let d = 0; d < totalDays; d++) {
      if (schedule[d].some((s) => s.includes(w))) {
        runLen++;
        if (runLen > maxRun) maxRun = runLen;
      } else runLen = 0;
    }
    maxRuns.push(maxRun);
    if (maxConsec > 0 && maxRun > maxConsec)
      errs.push(`w${w}: racha de ${maxRun} días seguidos > máximo ${maxConsec}`);
    const asg = [];
    for (let d = 0; d < totalDays; d++)
      for (let si = 0; si < config.shifts.length; si++)
        if (schedule[d][si].includes(w))
          asg.push({ d, si, start: absStart(d, config.shifts[si]), end: absEnd(d, config.shifts[si]) });
    asg.sort((a, b) => a.start - b.start);
    for (let i = 1; i < asg.length; i++) {
      const rest = asg[i].start - asg[i - 1].end;
      if (rest < -1e-9)
        errs.push(`w${w}: SOLAPE entre día ${asg[i - 1].d} y día ${asg[i].d}`);
      else if (rest < (config.minRestHours ?? 0) - 1e-9)
        errs.push(`w${w}: descanso ${rest.toFixed(1)}h < ${config.minRestHours}h (día ${asg[i - 1].d}→${asg[i].d})`);
    }
    const wh = {};
    for (const a of asg) {
      const wk = Math.floor(a.d / 7);
      wh[wk] = (wh[wk] || 0) + hoursOf(config.shifts[a.si], a.d);
    }
    for (const wk in wh)
      if (wh[wk] > (config.maxWeeklyHours ?? 48) + 1e-9)
        errs.push(`w${w} sem ${wk}: ${wh[wk].toFixed(1)}h > tope ${config.maxWeeklyHours}h`);
  }

  // 3. Equidad
  const hours = stats.map((s) => s.totalHours);
  const gap = Math.max(...hours) - Math.min(...hours);
  const typeGaps = config.shifts.map((sh) => {
    const c = stats.map((s) => s.shiftCounts[sh.name]);
    return Math.max(...c) - Math.min(...c);
  });

  // 4. Findes libres (verificados desde el schedule, no desde stats)
  const freeWk = [];
  for (let w = 0; w < n; w++) {
    let count = 0;
    for (let wk = 0; wk < config.weeks; wk++) {
      const sat = wk * 7 + 5, sun = wk * 7 + 6;
      const works = (d) => schedule[d].some((s) => s.includes(w));
      if (!works(sat) && !works(sun)) count++;
    }
    if (stats[w].freeWeekends !== count) errs.push(`w${w}: stats.freeWeekends=${stats[w].freeWeekends} ≠ real ${count}`);
    freeWk.push(count);
  }

  console.log(`\n=== ${label} ===`);
  console.log(`horas por trabajador: ${hours.map((h) => h.toFixed(1)).join(' | ')}`);
  console.log(`brecha de horas: ${gap.toFixed(2)}h   brecha por tipo de turno: [${typeGaps.join(', ')}]`);
  console.log(`findes libres por trabajador: ${freeWk.join(' | ')}  (de ${config.weeks})`);
  console.log(`racha máx de días seguidos: ${maxRuns.join(' | ')}  (tope: ${maxConsec || 'sin límite'})`);
  console.log(`warnings del generador: ${warnings.length}   violaciones detectadas: ${errs.length}`);
  for (const e of errs.slice(0, 10)) console.log(`  ✗ ${e}`);
  if (errs.length > 10) console.log(`  ... y ${errs.length - 10} más`);
  return { gap, errs: errs.length, warnings: warnings.length, freeWk };
}

const results = [];

results.push(audit('4 trabajadoras, 2 turnos, 4 semanas, descanso 0h (config por defecto)', {
  workerNames: ['Tutora 1', 'Tutora 2', 'Tutora 3', 'Tutora 4'],
  shifts: DEFAULT_SHIFTS,
  weeks: 4,
  minRestHours: 0,
  maxWeeklyHours: 48,
}));

results.push(audit('4 trabajadoras, descanso mínimo 12h', {
  workerNames: ['Tutora 1', 'Tutora 2', 'Tutora 3', 'Tutora 4'],
  shifts: DEFAULT_SHIFTS,
  weeks: 4,
  minRestHours: 12,
  maxWeeklyHours: 48,
}));

results.push(audit('5 trabajadores (reparto NO divisible: brecha mínima posible = 1 turno = 11.5h)', {
  workerNames: ['A', 'B', 'C', 'D', 'E'],
  shifts: DEFAULT_SHIFTS,
  weeks: 4,
  minRestHours: 0,
  maxWeeklyHours: 48,
}));

results.push(audit('workersNeeded=2 (el bug que sobrescribía), 8 trabajadores', {
  workerNames: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
  shifts: DEFAULT_SHIFTS.map((s) => ({ ...s, workersNeeded: 2 })),
  weeks: 4,
  minRestHours: 0,
  maxWeeklyHours: 48,
}));

results.push(audit('horario distinto fin de semana, 6 trabajadores, 6 semanas', {
  workerNames: ['A', 'B', 'C', 'D', 'E', 'F'],
  shifts: [
    { name: 'Día', blocks: [{ start: 7, end: 15 }], weekendBlocks: [{ start: 8, end: 14 }], workersNeeded: 2 },
    { name: 'Tarde', blocks: [{ start: 15, end: 23 }], workersNeeded: 1 },
    { name: 'Noche', blocks: [{ start: 23, end: 7 }], workersNeeded: 1 },
  ],
  weeks: 6,
  minRestHours: 10,
  maxWeeklyHours: 48,
}));

// --- Comparativa: prioridad de finde libre OFF vs ALTA (misma config) ---
const baseCfg = {
  workerNames: ['Tutora 1', 'Tutora 2', 'Tutora 3', 'Tutora 4'],
  shifts: DEFAULT_SHIFTS,
  weeks: 4,
  minRestHours: 0,
  maxWeeklyHours: 48,
};
const off = audit('PRIORIDAD FINDE: desactivada (4 trabajadoras, 4 semanas)', { ...baseCfg, weekendPriority: 0 });
const alta = audit('PRIORIDAD FINDE: alta (misma config)', { ...baseCfg, weekendPriority: 3 });
results.push(off, alta);

const sumOff = off.freeWk.reduce((a, b) => a + b, 0);
const sumAlta = alta.freeWk.reduce((a, b) => a + b, 0);
console.log(`\nFindes libres totales: sin prioridad = ${sumOff}, con prioridad alta = ${sumAlta}`);
if (sumAlta < sumOff) console.log('✗ La prioridad de finde NO mejoró los findes libres');
if (alta.gap > off.gap + 1e-9) console.log('✗ La prioridad de finde ROMPIÓ la equidad de horas');

const totalErrs = results.reduce((s, r) => s + r.errs, 0);
console.log(`\n${'─'.repeat(60)}`);
console.log(totalErrs === 0 ? '✓ TODAS las restricciones se cumplen en todos los escenarios' : `✗ ${totalErrs} violaciones en total`);
