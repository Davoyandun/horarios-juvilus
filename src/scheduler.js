/**
 * Algoritmo de horarios rotativos v4.
 *
 * Fases:
 *  1. Asignacion greedy mejorada (balance de tipos + horas globales)
 *  2. Optimizacion por intercambios (swaps) para igualar horas y tipos
 *  3. Rebalanceo activo de horas (transferir turnos del que mas al que menos)
 *  Las fases 2 y 3 se alternan hasta que el horario se estabiliza.
 *
 * Los tiempos se manejan en horas decimales (15.5 = 15:30).
 * Cada celda schedule[dia][turno] es un array de ids de trabajadores
 * (soporta workersNeeded > 1).
 */

const DAY_NAMES = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

// ─── Calendario ──────────────────────────────────────────────────
// El periodo puede empezar cualquier día de la semana y durar cualquier
// número de días. El día 0 es la fecha de inicio; CAL_START dice qué día de
// la semana es (0 = lunes). Las "semanas" son semanas de calendario
// (lunes a domingo), así que la primera y la última pueden quedar parciales.
// Se fija al empezar cada generateSchedule (JS es síncrono: no se pisa).
let CAL_START = 0;

// Días en que una persona no puede trabajar ("worker:day") y turnos fijados
// a mano ("day:shift:worker"). Los fijados nunca se mueven ni se quitan.
let UNAVAILABLE = new Set();
let LOCKED = new Set();

// Días especiales: horario o cantidad de personas distintos para un turno
// en un día concreto ("day:shift" → blocks / need), y actividades para todas.
let SHIFT_INDEX = new Map(); // objeto turno → índice
let OVERRIDE_BLOCKS = new Map();
let OVERRIDE_NEED = new Map();
let SHIFTS_REF = [];
// Feriados (índices de día): cuentan como "días de descanso" igual que el
// sábado y el domingo para repartir con equidad quién trabaja esos días.
let HOLIDAYS = new Set();

// Pesos de la equidad de fines de semana y feriados (siempre activa)
export const WEEKEND_EQUITY = { days: 120, satSun: 30, freeWeekends: 30, priorityUnit: 1, types: 10 };

function isRestDay(day) {
  return isWeekendDay(day) || HOLIDAYS.has(day);
}

function needOn(day, si) {
  const o = OVERRIDE_NEED.get(`${day}:${si}`);
  if (o != null) return o;
  const wk = SHIFTS_REF[si].weekly?.[dow(day)];
  if (wk && Number.isFinite(wk.need)) return wk.need;
  return SHIFTS_REF[si].workersNeeded;
}

function isLocked(day, si, workerId) {
  return LOCKED.has(`${day}:${si}:${workerId}`);
}

function dow(day) {
  return (((CAL_START + day) % 7) + 7) % 7;
}

function weekOf(day) {
  return Math.floor((CAL_START + day) / 7);
}

function isWeekendDay(day) {
  return dow(day) >= 5;
}

// Primer día (índice del periodo, puede ser negativo) de la semana wk
function weekStartDay(wk) {
  return wk * 7 - CAL_START;
}

// ─── Utilidades de tiempo ────────────────────────────────────────

function blockHours(start, end) {
  if (end > start) return end - start;
  return 24 - start + end;
}

// Sáb = 5, Dom = 6. Si el turno tiene weekendBlocks y el día es fin de semana, los usa.
function getBlocks(shift, dayIndex) {
  const si = SHIFT_INDEX.get(shift);
  if (si != null) {
    const o = OVERRIDE_BLOCKS.get(`${dayIndex}:${si}`);
    if (o) return o;
  }
  // Horario distinto para cada día de la semana
  const wk = shift.weekly?.[dow(dayIndex)];
  if (wk && wk.blocks && wk.blocks.length > 0) return wk.blocks;
  if (isWeekendDay(dayIndex) && shift.weekendBlocks && shift.weekendBlocks.length > 0) {
    return shift.weekendBlocks;
  }
  return shift.blocks;
}

// Bloques de un día como intervalos absolutos (en horas desde el día 0),
// encadenados igual que un turno: cada bloque va después del anterior.
function absIntervals(day, blocks) {
  const out = [];
  let cursor = day * 24 + blocks[0].start;
  for (const b of blocks) {
    let start = day * 24 + b.start;
    while (start < cursor) start += 24;
    const end = start + blockHours(b.start, b.end);
    out.push([start, end]);
    cursor = end;
  }
  return out;
}

function overlapHours(a, b) {
  let sum = 0;
  for (const [s1, e1] of a) {
    for (const [s2, e2] of b) sum += Math.max(0, Math.min(e1, e2) - Math.max(s1, s2));
  }
  return sum;
}

function shiftTotalHours(shift, dayIndex) {
  return getBlocks(shift, dayIndex).reduce((sum, b) => sum + blockHours(b.start, b.end), 0);
}

function shiftAbsoluteStart(dayIndex, shift) {
  return dayIndex * 24 + getBlocks(shift, dayIndex)[0].start;
}

function shiftAbsoluteEnd(dayIndex, shift) {
  const blocks = getBlocks(shift, dayIndex);
  let cursor = dayIndex * 24 + blocks[0].start;
  for (const block of blocks) {
    let blockStart = dayIndex * 24 + block.start;
    while (blockStart < cursor) blockStart += 24;
    cursor = blockStart + blockHours(block.start, block.end);
  }
  return cursor;
}

// ─── Validacion de restricciones ─────────────────────────────────

/**
 * Verifica si un trabajador puede hacer un turno especifico en un dia dado,
 * considerando el turno que hizo antes Y el que hara despues, ademas del
 * limite de dias seguidos de trabajo (proteccion contra fatiga).
 */
function canAssign(workerId, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays) {
  // Día marcado como no disponible para esta persona
  if (UNAVAILABLE.has(`${workerId}:${day}`)) return false;

  // Ya asignado hoy?
  for (let s = 0; s < shifts.length; s++) {
    if (schedule[day][s].includes(workerId)) return false;
  }

  // Limite de dias seguidos: trabajar hoy no puede crear una racha mayor
  // al maximo (cuenta hacia atras y hacia adelante desde este dia).
  if (maxConsecutiveDays) {
    let run = 1; // este dia
    for (let d = day - 1; d >= 0; d--) {
      if (schedule[d].some((s) => s.includes(workerId))) run++;
      else break;
    }
    for (let d = day + 1; d < totalDays; d++) {
      if (schedule[d].some((s) => s.includes(workerId))) run++;
      else break;
    }
    if (run > maxConsecutiveDays) return false;
  }

  const slotStart = shiftAbsoluteStart(day, shifts[si]);

  // Buscar ultimo turno ANTES de este dia
  let prevEnd = -999;
  for (let d = day - 1; d >= Math.max(0, day - 3); d--) {
    for (let s = 0; s < shifts.length; s++) {
      if (schedule[d][s].includes(workerId)) {
        prevEnd = Math.max(prevEnd, shiftEnds[d][s]);
      }
    }
    if (prevEnd > -999) break;
  }
  if (slotStart - prevEnd < minRestHours) return false;

  // Buscar proximo turno DESPUES de este dia (look-ahead)
  const myEnd = shiftAbsoluteEnd(day, shifts[si]);
  for (let d = day + 1; d < Math.min(totalDays, day + 3); d++) {
    for (let s = 0; s < shifts.length; s++) {
      if (schedule[d][s].includes(workerId)) {
        const nextStart = shiftAbsoluteStart(d, shifts[s]);
        if (nextStart - myEnd < minRestHours) return false;
      }
    }
  }

  return true;
}

// ─── Scoring (menor es mejor) ────────────────────────────────────

function calcScore(workers, shifts, weeks, schedule, totalDays, weekendWeight = 0) {
  const n = workers.length;
  const numTypes = shifts.length;

  // Tabla "quién trabaja qué día" (se arma una vez; mucho más rápido que
  // buscar en el horario para cada tutora y cada día)
  let works = null;
  if (schedule && totalDays) {
    works = new Uint8Array(totalDays * n);
    for (let d = 0; d < totalDays; d++) {
      const day = schedule[d];
      for (let s = 0; s < day.length; s++) {
        const occ = day[s];
        for (let k = 0; k < occ.length; k++) {
          const id = occ[k];
          if (id >= 0 && id < n) works[d * n + id] = 1;
        }
      }
    }
  }
  const worksOn = (d, id) => works[d * n + id] === 1;

  // Varianza de horas totales
  const avgHours = workers.reduce((s, w) => s + w.totalHours, 0) / n;
  const hourVariance = workers.reduce((s, w) => s + (w.totalHours - avgHours) ** 2, 0) / n;

  // Varianza de cada tipo de turno
  let typeVariance = 0;
  for (let si = 0; si < numTypes; si++) {
    const avg = workers.reduce((s, w) => s + w.shiftTypeCounts[si], 0) / n;
    typeVariance += workers.reduce((s, w) => s + (w.shiftTypeCounts[si] - avg) ** 2, 0) / n;
  }

  // Varianza semanal (penalizar semanas muy desiguales)
  let weekVariance = 0;
  for (let wk = 0; wk < weeks; wk++) {
    const weekHours = workers.map((w) => w.weeklyHours[wk] || 0);
    const weekAvg = weekHours.reduce((s, h) => s + h, 0) / n;
    weekVariance += weekHours.reduce((s, h) => s + (h - weekAvg) ** 2, 0) / n;
  }

  // Fragmentación: transiciones trabajo↔libre por trabajador. Menos transiciones
  // = bloques de libres más largos. Se penalizan especialmente los días libres
  // aislados (libre rodeado de trabajo).
  let fragPenalty = 0;
  let overworkPenalty = 0;
  if (schedule && totalDays) {
    for (const w of workers) {
      let prev = null;
      let isolated = 0;
      let transitions = 0;
      let prevPrev = null;
      let runLen = 0;
      for (let d = 0; d < totalDays; d++) {
        const isWorking = worksOn(d, w.id);
        if (prev !== null && prev !== isWorking) transitions++;
        // Detectar libre aislado: ayer trabajó, hoy libre, mañana trabaja
        if (prev === false && prevPrev === true) {
          // ayer fue el libre, antes trabajó; si hoy vuelve a trabajar → aislado
          if (isWorking === true) isolated++;
        }
        // Rachas largas de trabajo: la fatiga crece de forma no lineal a
        // partir del 5to dia seguido (criterio de salud laboral)
        if (isWorking) {
          runLen++;
        } else {
          if (runLen > 5) overworkPenalty += (runLen - 5) ** 2;
          runLen = 0;
        }
        prevPrev = prev;
        prev = isWorking;
      }
      if (runLen > 5) overworkPenalty += (runLen - 5) ** 2;
      fragPenalty += transitions + isolated * 3;
    }
  }

  // Fin de semana libre: cada "finde arruinado" (trabajar sáb o dom) suma
  // penalización. Concentrar el trabajo de finde en pocas personas por semana
  // maximiza los findes completamente libres (sáb+dom seguidos); la varianza
  // reparte equitativamente a quién le toca trabajar el finde.
  // Equidad de fines de semana y feriados: que todas trabajen una cantidad
  // parecida de esos días, de sábados y de domingos, y tengan una cantidad
  // parecida de fines de semana completos libres. Siempre activa.
  let weekendEquity = 0;
  if (schedule) {
    const variance = (arr) => {
      const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
      return arr.reduce((acc, x) => acc + (x - avg) ** 2, 0) / arr.length;
    };
    const restDays = new Array(n).fill(0);
    const sats = new Array(n).fill(0);
    const suns = new Array(n).fill(0);
    for (let d = 0; d < totalDays; d++) {
      if (!isRestDay(d)) continue;
      const wd = dow(d);
      for (let i = 0; i < n; i++) {
        if (worksOn(d, workers[i].id)) {
          restDays[i]++;
          if (wd === 5) sats[i]++;
          if (wd === 6) suns[i]++;
        }
      }
    }
    const ruinedEq = new Array(n).fill(0);
    for (let wk = 0; wk < weeks; wk++) {
      const sat = weekStartDay(wk) + 5;
      const sun = sat + 1;
      for (let i = 0; i < n; i++) {
        const id = workers[i].id;
        const wSat = sat >= 0 && sat < totalDays && worksOn(sat, id);
        const wSun = sun >= 0 && sun < totalDays && worksOn(sun, id);
        if (wSat || wSun) ruinedEq[i]++;
      }
    }
    weekendEquity = variance(restDays) * WEEKEND_EQUITY.days
      + (variance(sats) + variance(suns)) * WEEKEND_EQUITY.satSun
      + variance(ruinedEq) * WEEKEND_EQUITY.freeWeekends;
  }

  let weekendPenalty = 0;
  if (weekendWeight > 0 && schedule) {
    const n2 = workers.length;
    const ruined = new Array(n2).fill(0);
    for (let wk = 0; wk < weeks; wk++) {
      const sat = weekStartDay(wk) + 5;
      const sun = sat + 1;
      for (let i = 0; i < n2; i++) {
        const id = workers[i].id;
        const wSat = sat >= 0 && sat < totalDays && worksOn(sat, id);
        const wSun = sun >= 0 && sun < totalDays && worksOn(sun, id);
        if (wSat || wSun) ruined[i]++;
      }
    }
    const ruinedTotal = ruined.reduce((a, b) => a + b, 0);
    const avgR = ruinedTotal / n2;
    const ruinedVar = ruined.reduce((s, r) => s + (r - avgR) ** 2, 0) / n2;
    void ruinedVar; // la equidad ya la mide weekendEquity
    weekendPenalty = ruinedTotal * WEEKEND_EQUITY.priorityUnit;
  }

  // Horas (totales y semanales) principal; tipos secundarios; fragmentación
  // como preferencia suave para agrupar libres; rachas largas penalizadas
  // por salud; finde libre segun prioridad elegida (nunca por encima de la
  // equidad de horas).
  return hourVariance * 20 + weekVariance * 5 + typeVariance * WEEKEND_EQUITY.types + fragPenalty * 2
    + overworkPenalty * 4 + weekendPenalty * weekendWeight + weekendEquity;
}

// ─── Fase 1: Asignacion greedy ───────────────────────────────────

function greedyAssign(config) {
  const { workerNames, shifts, weeks, minRestHours, maxWeeklyHours, weekendPriority = 0, maxConsecutiveDays = 0 } = config;
  const { totalDays } = config;
  const numWorkers = workerNames.length;

  const workers = workerNames.map((name, i) => ({
    id: i, name, totalHours: 0, weeklyHours: {},
    shiftTypeCounts: new Array(shifts.length).fill(0),
  }));

  const schedule = [];
  const shiftEnds = []; // hora absoluta de fin por [dia][turno]
  const shiftHrsByDay = []; // horas reales por [dia][turno] (varia entre semana/finde)
  for (let d = 0; d < totalDays; d++) {
    schedule.push(shifts.map(() => []));
    shiftEnds.push(shifts.map((s) => shiftAbsoluteEnd(d, s)));
    shiftHrsByDay.push(shifts.map((s) => shiftTotalHours(s, d)));
  }

  // Turnos fijados a mano: se colocan primero y cuentan para las horas, el
  // descanso y los días seguidos de todo lo que se asigne alrededor.
  for (const key of LOCKED) {
    const [day, si, wid] = key.split(':').map(Number);
    const w = workers[wid];
    schedule[day][si].push(wid);
    const hrs = shiftHrsByDay[day][si];
    w.totalHours += hrs;
    w.weeklyHours[weekOf(day)] = (w.weeklyHours[weekOf(day)] || 0) + hrs;
    w.shiftTypeCounts[si]++;
  }

  for (let day = 0; day < totalDays; day++) {
    const weekIndex = weekOf(day);

    // Slots del dia que faltan (descontando lo fijado), mas restrictivos primero
    const slots = [];
    for (let si = 0; si < shifts.length; si++) {
      for (let k = schedule[day][si].length; k < needOn(day, si); k++) {
        slots.push(si);
      }
    }
    slots.sort((a, b) => shiftEnds[day][b] - shiftEnds[day][a]);

    const assignedToday = new Set(schedule[day].flat());

    for (const si of slots) {
      const thisShiftHrs = shiftHrsByDay[day][si];

      // canAssign revisa descanso antes y despues (incluye lo fijado),
      // dias seguidos y disponibilidad; aqui se suma el tope semanal.
      const candidates = workers.filter((w) =>
        !assignedToday.has(w.id) &&
        (w.weeklyHours[weekIndex] || 0) + thisShiftHrs <= maxWeeklyHours &&
        canAssign(w.id, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays));

      if (candidates.length === 0) continue;

      const workedYesterday = (w) =>
        day > 0 && schedule[day - 1].some((s) => s.includes(w.id));

      candidates.sort((a, b) => {
        // 0. Prioridad de finde libre: en sábado/domingo manda la preferencia
        //    de finde (las fases posteriores reequilibran las horas).
        //    Domingo → preferir a quien ya hizo el sábado (se arruina UN finde
        //    y no dos). Rotación → quien libró el finde pasado, trabaja este.
        if (weekendPriority > 0 && isWeekendDay(day)) {
          if (dow(day) === 6 && day > 0) {
            const aSat = schedule[day - 1].some((s) => s.includes(a.id));
            const bSat = schedule[day - 1].some((s) => s.includes(b.id));
            if (aSat !== bSat) return aSat ? -1 : 1;
          }
          const prevSat = weekStartDay(weekIndex) - 2;
          if (prevSat + 1 >= 0) {
            const workedPrevWeekend = (w) =>
              (prevSat >= 0 && schedule[prevSat].some((s) => s.includes(w.id))) ||
              schedule[prevSat + 1].some((s) => s.includes(w.id));
            const aPrev = workedPrevWeekend(a);
            const bPrev = workedPrevWeekend(b);
            if (aPrev !== bPrev) return aPrev ? 1 : -1;
          }
        }

        // 1. Horas semanales: el que menos ha trabajado esta semana primero
        const weekDiff = (a.weeklyHours[weekIndex] || 0) - (b.weeklyHours[weekIndex] || 0);
        if (Math.abs(weekDiff) > 0.1) return weekDiff;

        // 2. Horas totales acumuladas
        const totalDiff = a.totalHours - b.totalHours;
        if (Math.abs(totalDiff) > 0.1) return totalDiff;

        // 3. Consolidar bloques: si empatan en horas, preferir al que ya
        //    trabajó ayer (así se dejan libres consecutivos más largos).
        const aYest = workedYesterday(a);
        const bYest = workedYesterday(b);
        if (aYest !== bYest) return aYest ? -1 : 1;

        // 4. Balance del tipo de turno concreto
        const typeDiff = a.shiftTypeCounts[si] - b.shiftTypeCounts[si];
        if (typeDiff !== 0) return typeDiff;

        // 5. Desbalance global entre tipos
        const imbA = Math.max(...a.shiftTypeCounts) - Math.min(...a.shiftTypeCounts);
        const imbB = Math.max(...b.shiftTypeCounts) - Math.min(...b.shiftTypeCounts);
        if (imbA !== imbB) return imbB - imbA;

        // 6. Rotacion determinista
        // Desempate según el intento: cada intento prueba un orden distinto
        const seed = config.seed || 0;
        const rank = (id) => (Math.imul(id + 1, 2654435761) ^ Math.imul(seed + 1, 40503) ^ Math.imul(day + 1, 69069)) >>> 0;
        return seed === 0
          ? ((a.id + day) % numWorkers) - ((b.id + day) % numWorkers)
          : rank(a.id) - rank(b.id);
      });

      const winner = candidates[0];
      // push (no sobrescribir): un turno puede necesitar varias personas
      schedule[day][si].push(winner.id);
      assignedToday.add(winner.id);
      winner.totalHours += thisShiftHrs;
      winner.weeklyHours[weekIndex] = (winner.weeklyHours[weekIndex] || 0) + thisShiftHrs;
      winner.shiftTypeCounts[si]++;
    }
  }

  return { schedule, workers, shiftEnds, shiftHrsByDay };
}

// ─── Fase 2: Optimizacion por intercambios ───────────────────────

function optimizeSwaps(state, config) {
  const { shifts, weeks, minRestHours, maxWeeklyHours, weekendPriority = 0, maxConsecutiveDays = 0 } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const { totalDays } = config;
  const numTypes = shifts.length;

  let bestScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);
  let improved = true;
  let passes = 0;
  const maxPasses = 50;

  while (improved && passes < maxPasses) {
    improved = false;
    passes++;

    for (let day = 0; day < totalDays; day++) {
      const weekIndex = weekOf(day);

      for (let si = 0; si < numTypes; si++) {
        const occupants = schedule[day][si];

        for (let oi = 0; oi < occupants.length; oi++) {
          const aId = occupants[oi];
          if (isLocked(day, si, aId)) continue; // fijado a mano: no se toca
          const workerA = workers[aId];
          const hrsSi = shiftHrsByDay[day][si];
          let swapped = false;

          // Tipo 1: ceder el turno a un trabajador libre ese dia
          for (const workerB of workers) {
            if (workerB.id === aId) continue;

            // B debe estar libre hoy (en cualquier turno, incluido este)
            if (schedule[day].some((s) => s.includes(workerB.id))) continue;

            // B debe poder hacer este turno (descanso antes Y despues)
            if (!canAssign(workerB.id, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays)) continue;

            // B no puede superar el tope semanal al aceptar este turno
            if ((workerB.weeklyHours[weekIndex] || 0) + hrsSi > maxWeeklyHours) continue;

            // Aplicar swap temporalmente
            occupants[oi] = workerB.id;
            workerA.totalHours -= hrsSi;
            workerA.weeklyHours[weekIndex] -= hrsSi;
            workerA.shiftTypeCounts[si]--;
            workerB.totalHours += hrsSi;
            workerB.weeklyHours[weekIndex] = (workerB.weeklyHours[weekIndex] || 0) + hrsSi;
            workerB.shiftTypeCounts[si]++;

            const newScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);

            if (newScore < bestScore - 0.01) {
              bestScore = newScore;
              improved = true;
              swapped = true;
              // IMPORTANTE: el ocupante cambio; salir para no reutilizar aId viejo
              break;
            }

            // Revertir
            occupants[oi] = aId;
            workerA.totalHours += hrsSi;
            workerA.weeklyHours[weekIndex] += hrsSi;
            workerA.shiftTypeCounts[si]++;
            workerB.totalHours -= hrsSi;
            workerB.weeklyHours[weekIndex] -= hrsSi;
            workerB.shiftTypeCounts[si]--;
          }

          if (swapped) continue; // siguiente ocupante

          // Tipo 2: intercambiar turnos entre dos trabajadores el mismo dia
          for (let si2 = si + 1; si2 < numTypes && !swapped; si2++) {
            const occ2 = schedule[day][si2];

            for (let oj = 0; oj < occ2.length; oj++) {
              const bId = occ2[oj];
              if (bId === aId || isLocked(day, si2, bId)) continue;
              const workerB = workers[bId];
              const hrsSi2 = shiftHrsByDay[day][si2];

              // Quitar SOLO a estos dos temporalmente (sin tocar otros ocupantes)
              occupants[oi] = -1;
              occ2[oj] = -1;

              const aCanDoSi2 = canAssign(aId, day, si2, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);
              const bCanDoSi = canAssign(bId, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);

              // Si el swap hiciera subir a alguno por encima del tope semanal, saltar
              const aDelta = hrsSi2 - hrsSi;
              const bDelta = hrsSi - hrsSi2;
              const aWouldExceed = (workerA.weeklyHours[weekIndex] || 0) + aDelta > maxWeeklyHours;
              const bWouldExceed = (workerB.weeklyHours[weekIndex] || 0) + bDelta > maxWeeklyHours;

              if (!aCanDoSi2 || !bCanDoSi || aWouldExceed || bWouldExceed) {
                // Restaurar
                occupants[oi] = aId;
                occ2[oj] = bId;
                continue;
              }

              // Simular swap
              occupants[oi] = bId;
              occ2[oj] = aId;

              workerA.shiftTypeCounts[si]--;
              workerA.shiftTypeCounts[si2]++;
              workerA.totalHours += aDelta;
              workerA.weeklyHours[weekIndex] += aDelta;

              workerB.shiftTypeCounts[si2]--;
              workerB.shiftTypeCounts[si]++;
              workerB.totalHours += bDelta;
              workerB.weeklyHours[weekIndex] += bDelta;

              const newScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);

              if (newScore < bestScore - 0.01) {
                bestScore = newScore;
                improved = true;
                swapped = true;
                // IMPORTANTE: el ocupante cambio; salir para no reutilizar aId viejo
                break;
              }

              // Revertir
              occupants[oi] = aId;
              occ2[oj] = bId;
              workerA.shiftTypeCounts[si]++;
              workerA.shiftTypeCounts[si2]--;
              workerA.totalHours -= aDelta;
              workerA.weeklyHours[weekIndex] -= aDelta;
              workerB.shiftTypeCounts[si2]++;
              workerB.shiftTypeCounts[si]--;
              workerB.totalHours -= bDelta;
              workerB.weeklyHours[weekIndex] -= bDelta;
            }
          }
        }
      }
    }
  }

  return { schedule, workers, passes };
}

// ─── Fase 3: rebalanceo de horas ─────────────────────────────────
// Busca activamente transferir turnos del trabajador con más horas al de
// menos horas. Prueba mover directo (día donde sobra uno y libre el otro)
// y, si no es posible, hace un intercambio cruzado de días para desbloquear.
// Solo acepta movimientos que REDUZCAN la brecha entre ambos (evita oscilar).

function rebalanceHours(state, config) {
  const { shifts, weeks, minRestHours, maxWeeklyHours, maxConsecutiveDays = 0 } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const { totalDays } = config;
  const numTypes = shifts.length;

  let improvements = 0;
  let attempt = 0;
  const maxAttempts = 200;

  while (attempt < maxAttempts) {
    attempt++;

    const sorted = [...workers].sort((a, b) => a.totalHours - b.totalHours);
    const lo = sorted[0];
    const hi = sorted[sorted.length - 1];
    const gap = hi.totalHours - lo.totalHours;

    if (gap < 1e-9) break; // ya perfectamente igualado

    let moved = false;

    // Intento directo: día donde hi trabaja y lo está libre
    for (let day = 0; day < totalDays && !moved; day++) {
      const weekIndex = weekOf(day);
      const loWorksToday = schedule[day].some((s) => s.includes(lo.id));
      if (loWorksToday) continue;

      for (let si = 0; si < numTypes; si++) {
        const k = schedule[day][si].indexOf(hi.id);
        if (k === -1 || isLocked(day, si, hi.id)) continue;
        const hrs = shiftHrsByDay[day][si];

        // El traspaso debe reducir la brecha entre hi y lo (hi -hrs, lo +hrs)
        if (Math.abs(gap - 2 * hrs) >= gap - 1e-9) continue;

        // lo no puede pasarse del tope semanal
        if ((lo.weeklyHours[weekIndex] || 0) + hrs > maxWeeklyHours) continue;

        // lo debe respetar el descanso
        if (!canAssign(lo.id, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays)) continue;

        // Aplicar el traspaso (reemplazar SOLO a hi, conservar otros ocupantes)
        schedule[day][si][k] = lo.id;
        hi.totalHours -= hrs;
        hi.weeklyHours[weekIndex] -= hrs;
        hi.shiftTypeCounts[si]--;
        lo.totalHours += hrs;
        lo.weeklyHours[weekIndex] = (lo.weeklyHours[weekIndex] || 0) + hrs;
        lo.shiftTypeCounts[si]++;
        improvements++;
        moved = true;
        break;
      }
    }

    if (moved) continue;

    // Intento cruzado: swap día X (hi→lo) ↔ día Y (lo→hi) con turnos de distinta duración
    // Útil si lo no puede hacer NINGÚN día por descanso pero sí puede hacer uno concreto
    // tras liberar otro día suyo.
    for (let dX = 0; dX < totalDays && !moved; dX++) {
      const wkX = weekOf(dX);
      const loFreeX = !schedule[dX].some((s) => s.includes(lo.id));
      if (!loFreeX) continue;

      for (let siX = 0; siX < numTypes; siX++) {
        const kX = schedule[dX][siX].indexOf(hi.id);
        if (kX === -1 || isLocked(dX, siX, hi.id)) continue;
        const hrsX = shiftHrsByDay[dX][siX];

        for (let dY = 0; dY < totalDays && !moved; dY++) {
          if (dY === dX) continue;
          const wkY = weekOf(dY);
          const hiFreeY = !schedule[dY].some((s) => s.includes(hi.id));
          if (!hiFreeY) continue;

          for (let siY = 0; siY < numTypes; siY++) {
            const kY = schedule[dY][siY].indexOf(lo.id);
            if (kY === -1 || isLocked(dY, siY, lo.id)) continue;
            const hrsY = shiftHrsByDay[dY][siY];

            // El neto (lo gana delta, hi pierde delta) debe reducir la brecha
            const delta = hrsX - hrsY;
            if (delta <= 0) continue;
            if (Math.abs(gap - 2 * delta) >= gap - 1e-9) continue;

            // Simular: quitar SOLO a estos dos, comprobar viabilidad
            schedule[dX][siX][kX] = -1;
            schedule[dY][siY][kY] = -1;

            const loCanX = canAssign(lo.id, dX, siX, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);
            const hiCanY = canAssign(hi.id, dY, siY, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);

            if (!loCanX || !hiCanY) {
              schedule[dX][siX][kX] = hi.id;
              schedule[dY][siY][kY] = lo.id;
              continue;
            }

            // Comprobar topes semanales resultantes
            const loNewX = (lo.weeklyHours[wkX] || 0) + hrsX - (wkX === wkY ? hrsY : 0);
            const loNewY = wkX === wkY ? loNewX : (lo.weeklyHours[wkY] || 0) - hrsY;
            const hiNewX = (hi.weeklyHours[wkX] || 0) - hrsX + (wkX === wkY ? hrsY : 0);
            const hiNewY = wkX === wkY ? hiNewX : (hi.weeklyHours[wkY] || 0) + hrsY;

            if (loNewX > maxWeeklyHours || loNewY > maxWeeklyHours ||
                hiNewX > maxWeeklyHours || hiNewY > maxWeeklyHours) {
              schedule[dX][siX][kX] = hi.id;
              schedule[dY][siY][kY] = lo.id;
              continue;
            }

            // Aplicar
            schedule[dX][siX][kX] = lo.id;
            schedule[dY][siY][kY] = hi.id;
            hi.totalHours += hrsY - hrsX;
            hi.weeklyHours[wkX] = (hi.weeklyHours[wkX] || 0) - hrsX + (wkX === wkY ? hrsY : 0);
            if (wkX !== wkY) hi.weeklyHours[wkY] = (hi.weeklyHours[wkY] || 0) + hrsY;
            hi.shiftTypeCounts[siX]--;
            hi.shiftTypeCounts[siY]++;
            lo.totalHours += hrsX - hrsY;
            lo.weeklyHours[wkX] = (lo.weeklyHours[wkX] || 0) + hrsX - (wkX === wkY ? hrsY : 0);
            if (wkX !== wkY) lo.weeklyHours[wkY] = (lo.weeklyHours[wkY] || 0) - hrsY;
            lo.shiftTypeCounts[siX]++;
            lo.shiftTypeCounts[siY]--;
            improvements++;
            moved = true;
            break;
          }
        }
      }
    }

    if (!moved) break;
  }

  return improvements;
}

// ─── Fase 2b: liberar fines de semana ────────────────────────────
// Los swaps normales solo intercambian dentro del mismo dia, asi que no
// pueden mover trabajo de finde a entre-semana. Esta fase intercambia un
// turno de SABADO/DOMINGO de A por un turno ENTRE SEMANA de B: A libera su
// finde y B (idealmente alguien que ya trabaja el otro dia del finde) lo
// cubre. Solo se acepta si el score global (que incluye equidad de horas)
// mejora.

function improveWeekends(state, config) {
  const { shifts, weeks, minRestHours, maxWeeklyHours, weekendPriority = 0, maxConsecutiveDays = 0 } = config;
  // Siempre corre: además de liberar fines de semana, reparte con equidad
  // quién los trabaja (el puntaje decide si un intercambio conviene).
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const { totalDays } = config;
  const numTypes = shifts.length;

  let bestScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);
  let swapsDone = 0;
  let improved = true;
  let passes = 0;

  while (improved && passes < 10) {
    improved = false;
    passes++;

    for (let dW = 0; dW < totalDays; dW++) {
      if (!isRestDay(dW)) continue; // origen: sábado, domingo o feriado

      for (let siW = 0; siW < numTypes; siW++) {
        const occW = schedule[dW][siW];

        for (let oi = 0; oi < occW.length; oi++) {
          const aId = occW[oi];
          if (isLocked(dW, siW, aId)) continue;
          const A = workers[aId];
          const hrsW = shiftHrsByDay[dW][siW];
          const wkW = weekOf(dW);
          let done = false;

          // Destino: cualquier otro día cercano (también otro finde). Basta con
          // ±3 semanas; mirar todo el periodo es lento y no mejora el reparto.
          const dFrom = Math.max(0, dW - 21);
          const dTo = Math.min(totalDays, dW + 22);
          for (let dD = dFrom; dD < dTo && !done; dD++) {
            if (dD === dW) continue;
            if (schedule[dD].some((s) => s.includes(aId))) continue; // A libre alli

            for (let siD = 0; siD < numTypes && !done; siD++) {
              const occD = schedule[dD][siD];

              for (let oj = 0; oj < occD.length; oj++) {
                const bId = occD[oj];
                if (bId === aId || isLocked(dD, siD, bId)) continue;
                const B = workers[bId];
                if (schedule[dW].some((s) => s.includes(bId))) continue; // B libre el finde

                const hrsD = shiftHrsByDay[dD][siD];
                const wkD = weekOf(dD);

                // Quitar ambos con centinela y validar descansos cruzados
                occW[oi] = -1;
                occD[oj] = -1;
                const aCan = canAssign(aId, dD, siD, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);
                const bCan = canAssign(bId, dW, siW, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);

                // Topes semanales resultantes
                const aNewW = (A.weeklyHours[wkW] || 0) - hrsW + (wkW === wkD ? hrsD : 0);
                const aNewD = wkW === wkD ? aNewW : (A.weeklyHours[wkD] || 0) + hrsD;
                const bNewW = (B.weeklyHours[wkW] || 0) + hrsW - (wkW === wkD ? hrsD : 0);
                const bNewD = wkW === wkD ? bNewW : (B.weeklyHours[wkD] || 0) - hrsD;

                if (!aCan || !bCan ||
                    aNewW > maxWeeklyHours || aNewD > maxWeeklyHours ||
                    bNewW > maxWeeklyHours || bNewD > maxWeeklyHours) {
                  occW[oi] = aId;
                  occD[oj] = bId;
                  continue;
                }

                // Simular
                occW[oi] = bId;
                occD[oj] = aId;
                const aOldW = A.weeklyHours[wkW], aOldD = A.weeklyHours[wkD];
                const bOldW = B.weeklyHours[wkW], bOldD = B.weeklyHours[wkD];
                A.totalHours += hrsD - hrsW;
                B.totalHours += hrsW - hrsD;
                A.weeklyHours[wkW] = aNewW;
                if (wkW !== wkD) A.weeklyHours[wkD] = aNewD;
                B.weeklyHours[wkW] = bNewW;
                if (wkW !== wkD) B.weeklyHours[wkD] = bNewD;
                A.shiftTypeCounts[siW]--;
                A.shiftTypeCounts[siD]++;
                B.shiftTypeCounts[siD]--;
                B.shiftTypeCounts[siW]++;

                const newScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);

                if (newScore < bestScore - 0.01) {
                  bestScore = newScore;
                  improved = true;
                  swapsDone++;
                  done = true; // el ocupante cambio: no reutilizar aId
                  break;
                }

                // Revertir
                occW[oi] = aId;
                occD[oj] = bId;
                A.totalHours -= hrsD - hrsW;
                B.totalHours -= hrsW - hrsD;
                A.weeklyHours[wkW] = aOldW;
                if (wkW !== wkD) A.weeklyHours[wkD] = aOldD;
                B.weeklyHours[wkW] = bOldW;
                if (wkW !== wkD) B.weeklyHours[wkD] = bOldD;
                A.shiftTypeCounts[siW]++;
                A.shiftTypeCounts[siD]--;
                B.shiftTypeCounts[siD]++;
                B.shiftTypeCounts[siW]--;
              }
            }
          }
        }
      }
    }
  }

  return swapsDone;
}

// ─── Fase 4: relleno de huecos ───────────────────────────────────
// El greedy puede dejar slots sin cubrir si en ese momento nadie cumplia
// descanso/tope. Aqui se rellenan: primero con alguien libre que cumpla
// todo; si nadie puede, se intenta DESBLOQUEAR a un trabajador recolocando
// el turno suyo que choca (por descanso o tope) en otro companero.

// ─── Fase 2c: equilibrar tipos de turno ─────────────────────────
// Si una tutora tiene muchos más turnos de un tipo que otra, intercambian
// turnos en dos días "del mismo tipo" (dos días normales, dos sábados, dos
// domingos o dos feriados): así cambian los tipos sin mover horas ni la
// equidad de fines de semana. Solo se acepta si cumple todas las reglas.

function dayClass(day) {
  if (HOLIDAYS.has(day)) return 'feriado';
  const wd = dow(day);
  return wd === 5 ? 'sab' : wd === 6 ? 'dom' : 'normal';
}

function balanceTypes(state, config) {
  const { shifts, minRestHours, maxWeeklyHours, maxConsecutiveDays = 0, totalDays } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const numTypes = shifts.length;
  if (numTypes < 2) return 0;
  let moves = 0;

  for (let attempt = 0; attempt < 60; attempt++) {
    // Tipo con más diferencia entre tutoras
    let si = -1;
    let worst = 1;
    for (let t = 0; t < numTypes; t++) {
      const c = workers.map((w) => w.shiftTypeCounts[t]);
      const sp = Math.max(...c) - Math.min(...c);
      if (sp > worst) { worst = sp; si = t; }
    }
    if (si < 0) break; // todas a 1 o menos de diferencia

    const sorted = [...workers].sort((a, b) => b.shiftTypeCounts[si] - a.shiftTypeCounts[si]);
    let moved = false;

    for (let hiIdx = 0; hiIdx < sorted.length && !moved; hiIdx++) {
      const hi = sorted[hiIdx];
      for (let loIdx = sorted.length - 1; loIdx > hiIdx && !moved; loIdx--) {
        const lo = sorted[loIdx];
        if (hi.shiftTypeCounts[si] - lo.shiftTypeCounts[si] < 2) continue;

        for (let x = 0; x < totalDays && !moved; x++) {
          const kx = schedule[x][si].indexOf(hi.id);
          if (kx === -1 || isLocked(x, si, hi.id)) continue;
          if (schedule[x].some((occ) => occ.includes(lo.id))) continue;

          for (let y = 0; y < totalDays && !moved; y++) {
            if (y === x || dayClass(y) !== dayClass(x)) continue;
            if (schedule[y].some((occ) => occ.includes(hi.id))) continue;
            for (let sj = 0; sj < numTypes && !moved; sj++) {
              if (sj === si) continue;
              const ky = schedule[y][sj].indexOf(lo.id);
              if (ky === -1 || isLocked(y, sj, lo.id)) continue;
              const hx = shiftHrsByDay[x][si];
              const hy = shiftHrsByDay[y][sj];
              if (Math.abs(hx - hy) > 1e-9) continue; // sin mover horas

              schedule[x][si][kx] = -1;
              schedule[y][sj][ky] = -1;
              const wkX = weekOf(x);
              const wkY = weekOf(y);
              const capOk = wkX === wkY || (
                (lo.weeklyHours[wkX] || 0) + hx <= maxWeeklyHours + 1e-9 &&
                (hi.weeklyHours[wkY] || 0) + hy <= maxWeeklyHours + 1e-9);
              if (capOk &&
                  canAssign(lo.id, x, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays) &&
                  canAssign(hi.id, y, sj, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays)) {
                // ¿Sigue bien con los dos puestos? (descanso entre los nuevos)
                schedule[x][si][kx] = lo.id;
                schedule[y][sj][ky] = hi.id;
                hi.shiftTypeCounts[si]--; hi.shiftTypeCounts[sj]++;
                lo.shiftTypeCounts[si]++; lo.shiftTypeCounts[sj]--;
                if (wkX !== wkY) {
                  hi.weeklyHours[wkX] -= hx; hi.weeklyHours[wkY] = (hi.weeklyHours[wkY] || 0) + hy;
                  lo.weeklyHours[wkY] -= hy; lo.weeklyHours[wkX] = (lo.weeklyHours[wkX] || 0) + hx;
                }
                moves++;
                moved = true;
              } else {
                schedule[x][si][kx] = hi.id;
                schedule[y][sj][ky] = lo.id;
              }
            }
          }
        }
      }
    }
    if (!moved) break;
  }
  return moves;
}

// ─── Fase 2d: equilibrar sábados, domingos y feriados ───────────
// La que más sábados (o domingos, o feriados) trabaja le pasa uno a la que
// menos, y a cambio toma un turno de ella en otro día cercano. Se acepta
// solo si la equidad total (días de descanso, sábados, domingos, tipos de
// turno y horas) mejora y se cumplen todas las reglas.

function balanceRestDays(state, config) {
  const { shifts, minRestHours, maxWeeklyHours, maxConsecutiveDays = 0, totalDays } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const n = workers.length;
  const numTypes = shifts.length;
  const CLASSES = ['sab', 'dom', 'feriado'];

  const counts = () => {
    const c = { rest: new Array(n).fill(0), sab: new Array(n).fill(0), dom: new Array(n).fill(0), feriado: new Array(n).fill(0) };
    for (let d = 0; d < totalDays; d++) {
      const cls = dayClass(d);
      if (cls === 'normal') continue;
      for (const occ of schedule[d]) for (const id of occ) {
        if (id < 0) continue;
        c[cls][id]++;
        c.rest[id]++;
      }
    }
    return c;
  };
  const spread = (a) => Math.max(...a) - Math.min(...a);
  const cost = () => {
    const c = counts();
    let types = 0;
    for (let t = 0; t < numTypes; t++) types = Math.max(types, spread(workers.map((w) => w.shiftTypeCounts[t])));
    return spread(workers.map((w) => w.totalHours)) * 100 + spread(c.rest) * 60
      + (spread(c.sab) + spread(c.dom) + spread(c.feriado)) * 40 + types * 45;
  };

  let moves = 0;
  let current = cost();
  for (let attempt = 0; attempt < 40; attempt++) {
    const c = counts();
    let target = null;
    for (const cls of CLASSES) {
      const sp = spread(c[cls]);
      if (sp >= 2 && (!target || sp > target.sp)) target = { cls, sp };
    }
    if (!target) break;
    const arr = c[target.cls];
    const hiIds = workers.map((w) => w.id).sort((a, b) => arr[b] - arr[a]);
    let moved = false;

    for (const hiId of hiIds) {
      if (moved || arr[hiId] < Math.max(...arr)) break;
      for (const loId of [...hiIds].reverse()) {
        if (moved || arr[loId] > Math.min(...arr)) break;
        const hi = workers[hiId];
        const lo = workers[loId];
        for (let x = 0; x < totalDays && !moved; x++) {
          if (dayClass(x) !== target.cls) continue;
          if (schedule[x].some((occ) => occ.includes(loId))) continue;
          for (let si = 0; si < numTypes && !moved; si++) {
            const kx = schedule[x][si].indexOf(hiId);
            if (kx === -1 || isLocked(x, si, hiId)) continue;
            const yFrom = Math.max(0, x - 28);
            const yTo = Math.min(totalDays, x + 29);
            for (let y = yFrom; y < yTo && !moved; y++) {
              if (y === x || dayClass(y) === target.cls) continue;
              if (schedule[y].some((occ) => occ.includes(hiId))) continue;
              for (let sj = 0; sj < numTypes && !moved; sj++) {
                const ky = schedule[y][sj].indexOf(loId);
                if (ky === -1 || isLocked(y, sj, loId)) continue;
                const hx = shiftHrsByDay[x][si];
                const hy = shiftHrsByDay[y][sj];
                const wkX = weekOf(x);
                const wkY = weekOf(y);
                const hiX = (hi.weeklyHours[wkX] || 0) - hx + (wkX === wkY ? hy : 0);
                const hiY = wkX === wkY ? hiX : (hi.weeklyHours[wkY] || 0) + hy;
                const loX = (lo.weeklyHours[wkX] || 0) + hx - (wkX === wkY ? hy : 0);
                const loY = wkX === wkY ? loX : (lo.weeklyHours[wkY] || 0) - hy;
                if (hiY > maxWeeklyHours + 1e-9 || loX > maxWeeklyHours + 1e-9) continue;

                schedule[x][si][kx] = -1;
                schedule[y][sj][ky] = -1;
                const ok = canAssign(loId, x, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays) &&
                  canAssign(hiId, y, sj, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays);
                if (!ok) {
                  schedule[x][si][kx] = hiId;
                  schedule[y][sj][ky] = loId;
                  continue;
                }
                // Aplicar y medir
                schedule[x][si][kx] = loId;
                schedule[y][sj][ky] = hiId;
                const save = [hi.totalHours, lo.totalHours, hi.weeklyHours[wkX], hi.weeklyHours[wkY], lo.weeklyHours[wkX], lo.weeklyHours[wkY]];
                hi.totalHours += hy - hx; lo.totalHours += hx - hy;
                hi.weeklyHours[wkX] = hiX; hi.weeklyHours[wkY] = hiY;
                lo.weeklyHours[wkX] = loX; lo.weeklyHours[wkY] = loY;
                hi.shiftTypeCounts[si]--; hi.shiftTypeCounts[sj]++;
                lo.shiftTypeCounts[si]++; lo.shiftTypeCounts[sj]--;
                const next = cost();
                if (next < current - 1e-9) {
                  current = next;
                  moves++;
                  moved = true;
                } else {
                  schedule[x][si][kx] = hiId;
                  schedule[y][sj][ky] = loId;
                  [hi.totalHours, lo.totalHours] = save;
                  hi.weeklyHours[wkX] = save[2]; hi.weeklyHours[wkY] = save[3];
                  lo.weeklyHours[wkX] = save[4]; lo.weeklyHours[wkY] = save[5];
                  hi.shiftTypeCounts[si]++; hi.shiftTypeCounts[sj]--;
                  lo.shiftTypeCounts[si]--; lo.shiftTypeCounts[sj]++;
                }
              }
            }
          }
        }
      }
    }
    if (!moved) break;
  }
  return moves;
}

function fillGaps(state, config) {
  const { shifts, weeks, minRestHours, maxWeeklyHours, maxConsecutiveDays = 0 } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const { totalDays } = config;
  const numTypes = shifts.length;
  let filled = 0;

  function assignTo(w, day, si) {
    const weekIndex = weekOf(day);
    const hrs = shiftHrsByDay[day][si];
    schedule[day][si].push(w.id);
    w.totalHours += hrs;
    w.weeklyHours[weekIndex] = (w.weeklyHours[weekIndex] || 0) + hrs;
    w.shiftTypeCounts[si]++;
  }

  // Intenta liberar a w de los turnos que le impiden tomar (day, si),
  // pasandoselos a otros trabajadores. Devuelve true si lo consigue.
  function tryUnblock(w, day, si) {
    const weekIndex = weekOf(day);
    const hrs = shiftHrsByDay[day][si];
    const newStart = shiftAbsoluteStart(day, shifts[si]);
    const newEnd = shiftAbsoluteEnd(day, shifts[si]);

    // Turnos de w que chocan por descanso con el nuevo
    const conflicts = [];
    for (let d2 = Math.max(0, day - 2); d2 < Math.min(totalDays, day + 3); d2++) {
      if (d2 === day) continue;
      for (let s2 = 0; s2 < numTypes; s2++) {
        if (!schedule[d2][s2].includes(w.id)) continue;
        const violates = d2 < day
          ? newStart - shiftEnds[d2][s2] < minRestHours
          : shiftAbsoluteStart(d2, shifts[s2]) - newEnd < minRestHours;
        if (violates) conflicts.push({ d2, s2 });
      }
    }

    // Tope semanal: descontando conflictos de esta semana, ver si aun se pasa;
    // de ser asi, soltar un turno extra de esta semana que cubra el exceso.
    const conflictWeekHrs = conflicts
      .filter((c) => weekOf(c.d2) === weekIndex)
      .reduce((s, c) => s + shiftHrsByDay[c.d2][c.s2], 0);
    let capExcess = (w.weeklyHours[weekIndex] || 0) - conflictWeekHrs + hrs - maxWeeklyHours;
    if (capExcess > 1e-9) {
      let found = false;
      for (let d2 = Math.max(0, weekStartDay(weekIndex)); d2 < Math.min(totalDays, weekStartDay(weekIndex) + 7) && !found; d2++) {
        if (d2 === day || conflicts.some((c) => c.d2 === d2)) continue;
        for (let s2 = 0; s2 < numTypes; s2++) {
          if (schedule[d2][s2].includes(w.id) && shiftHrsByDay[d2][s2] >= capExcess - 1e-9) {
            conflicts.push({ d2, s2 });
            found = true;
            break;
          }
        }
      }
      if (!found) return false;
    }

    if (conflicts.length === 0 || conflicts.length > 2) return false;
    if (conflicts.some((c) => isLocked(c.d2, c.s2, w.id))) return false;

    // Quitar temporalmente los turnos conflictivos de w
    for (const c of conflicts) {
      const k = schedule[c.d2][c.s2].indexOf(w.id);
      c.k = k;
      schedule[c.d2][c.s2][k] = -1;
    }

    const restoreW = () => {
      for (const c of conflicts) schedule[c.d2][c.s2][c.k] = w.id;
    };

    // Con los conflictos fuera, w debe poder tomar el slot
    if (!canAssign(w.id, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays)) {
      restoreW();
      return false;
    }

    // Buscar sustituto para cada turno liberado (aplicando uno a uno)
    const applied = [];
    for (const c of conflicts) {
      const hrs2 = shiftHrsByDay[c.d2][c.s2];
      const wk2 = weekOf(c.d2);
      const sub = workers
        .filter((v) =>
          v.id !== w.id &&
          !schedule[c.d2].some((s) => s.includes(v.id)) &&
          (v.weeklyHours[wk2] || 0) + hrs2 <= maxWeeklyHours &&
          canAssign(v.id, c.d2, c.s2, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays))
        .sort((a, b) => a.totalHours - b.totalHours)[0];

      if (!sub) {
        // Revertir sustitutos ya aplicados y restaurar a w
        for (const a of applied) {
          schedule[a.c.d2][a.c.s2][a.c.k] = -1;
          a.sub.totalHours -= a.hrs2;
          a.sub.weeklyHours[a.wk2] -= a.hrs2;
          a.sub.shiftTypeCounts[a.c.s2]--;
        }
        restoreW();
        return false;
      }

      schedule[c.d2][c.s2][c.k] = sub.id;
      sub.totalHours += hrs2;
      sub.weeklyHours[wk2] = (sub.weeklyHours[wk2] || 0) + hrs2;
      sub.shiftTypeCounts[c.s2]++;
      applied.push({ c, sub, hrs2, wk2 });
    }

    // Descontar a w los turnos cedidos y asignarle el hueco
    for (const a of applied) {
      w.totalHours -= a.hrs2;
      w.weeklyHours[a.wk2] -= a.hrs2;
      w.shiftTypeCounts[a.c.s2]--;
    }
    assignTo(w, day, si);
    return true;
  }

  for (let day = 0; day < totalDays; day++) {
    const weekIndex = weekOf(day);
    for (let si = 0; si < numTypes; si++) {
      let guard = 0;
      while (schedule[day][si].length < needOn(day, si) && guard < 20) {
        guard++;
        const hrs = shiftHrsByDay[day][si];

        // 1) Relleno directo: alguien libre que cumpla descanso y tope
        const direct = workers
          .filter((w) =>
            !schedule[day].some((s) => s.includes(w.id)) &&
            (w.weeklyHours[weekIndex] || 0) + hrs <= maxWeeklyHours &&
            canAssign(w.id, day, si, schedule, shifts, shiftEnds, minRestHours, totalDays, maxConsecutiveDays))
          .sort((a, b) => a.totalHours - b.totalHours)[0];

        if (direct) {
          assignTo(direct, day, si);
          filled++;
          continue;
        }

        // 2) Desbloqueo: probar con los trabajadores libres hoy (menos horas primero)
        const freeToday = workers
          .filter((w) => !schedule[day].some((s) => s.includes(w.id)))
          .sort((a, b) => a.totalHours - b.totalHours);

        let unblocked = false;
        for (const w of freeToday) {
          if (tryUnblock(w, day, si)) {
            filled++;
            unblocked = true;
            break;
          }
        }
        if (!unblocked) break; // realmente imposible: quedara como warning
      }
    }
  }

  return filled;
}

// ─── Entrada principal ───────────────────────────────────────────

function generateOnce(config) {
  const {
    workerNames: rawNames,
    shifts: rawShifts,
    weeks: rawWeeks,
    totalDays: rawTotalDays,
    startWeekday = 0, // día de la semana de la fecha de inicio (0 = lunes)
    minRestHours = 0,
    targetWeeklyHours = 40,
    maxWeeklyHours = 48,
    weekendPriority = 0, // 0 = desactivada, 1 = baja, 2 = media, 3 = alta
    maxConsecutiveDays = 6, // tope duro de dias seguidos trabajados (0 = sin limite)
    pinned = [], // [{ day, shift, worker }] turnos que pone la persona a mano
    unavailable = [], // [{ day, worker }] días en que alguien no puede trabajar
    dayOverrides = [], // [{ day, shift, blocks?, need? }] turnos distintos ciertos días
    events = [], // [{ day, name, blocks }] actividades para todas (ej. celebración)
    holidayDays = [], // [day] feriados: se reparten con equidad como los fines de semana
  } = config;

  // Saneamiento de entrada: nunca confiar en lo que llega del formulario
  const totalDays = Math.max(1, Math.min(400, Math.round(
    Number(rawTotalDays) || (Math.max(1, Math.round(Number(rawWeeks) || 1)) * 7))));
  const workerNames = rawNames.map((n, i) => (String(n ?? '').trim() || `Tutora ${i + 1}`));
  const shiftIndexMap = [];
  const shifts = [];
  rawShifts.forEach((s, i) => {
    if (s.blocks && s.blocks.length > 0) {
      shiftIndexMap[i] = shifts.length;
      const okB = (bs) => Array.isArray(bs) && bs.length > 0 && bs.every((b) => b && Number.isFinite(b.start) && Number.isFinite(b.end));
      const weekly = Array.isArray(s.weekly) && s.weekly.length === 7
        ? s.weekly.map((d) => ({
          blocks: d && okB(d.blocks) ? d.blocks : s.blocks,
          need: d && Number.isFinite(d.need) ? Math.max(0, Math.round(d.need)) : undefined,
        }))
        : null;
      shifts.push({ ...s, weekly, workersNeeded: Math.max(1, Math.round(Number(s.workersNeeded) || 1)) });
    }
  });
  if (workerNames.length === 0 || shifts.length === 0) {
    throw new Error('Hace falta al menos una tutora y un turno.');
  }

  CAL_START = ((Math.round(Number(startWeekday) || 0) % 7) + 7) % 7;
  SHIFTS_REF = shifts;
  HOLIDAYS = new Set(holidayDays.filter((d) => Number.isInteger(d) && d >= 0 && d < totalDays));
  SHIFT_INDEX = new Map(shifts.map((s, i) => [s, i]));
  OVERRIDE_BLOCKS = new Map();
  OVERRIDE_NEED = new Map();
  const validBlock = (b) => b && Number.isFinite(b.start) && Number.isFinite(b.end) && b.start >= 0 && b.start < 24 && b.end >= 0 && b.end < 24;
  for (const o of dayOverrides) {
    const si = shiftIndexMap[o.shift];
    if (si == null || !Number.isInteger(o.day) || o.day < 0 || o.day >= totalDays) continue;
    if (Array.isArray(o.blocks) && o.blocks.length && o.blocks.every(validBlock)) OVERRIDE_BLOCKS.set(`${o.day}:${si}`, o.blocks);
    if (Number.isFinite(o.need)) OVERRIDE_NEED.set(`${o.day}:${si}`, Math.max(0, Math.round(o.need)));
  }
  const evs = events
    .filter((e) => Number.isInteger(e.day) && e.day >= 0 && e.day < totalDays && Array.isArray(e.blocks) && e.blocks.length && e.blocks.every(validBlock))
    .map((e) => ({ day: e.day, name: String(e.name || 'Actividad'), blocks: e.blocks, hours: e.blocks.reduce((sum, b) => sum + blockHours(b.start, b.end), 0) }));
  const weeks = weekOf(totalDays - 1) + 1; // semanas de calendario que toca el periodo

  // Fijados y no disponibles válidos (dentro del periodo y sin choques obvios)
  const inRange = (d, w) => Number.isInteger(d) && d >= 0 && d < totalDays && Number.isInteger(w) && w >= 0 && w < workerNames.length;
  UNAVAILABLE = new Set();
  for (const u of unavailable) {
    if (inRange(u.day, u.worker)) UNAVAILABLE.add(`${u.worker}:${u.day}`);
  }
  LOCKED = new Set();
  const lockedDayWorker = new Set();
  for (const p of pinned) {
    const si = shiftIndexMap[p.shift];
    if (!inRange(p.day, p.worker) || si == null) continue;
    if (lockedDayWorker.has(`${p.worker}:${p.day}`)) continue; // una persona, un turno por día
    lockedDayWorker.add(`${p.worker}:${p.day}`);
    UNAVAILABLE.delete(`${p.worker}:${p.day}`); // lo fijado manda sobre "no disponible"
    LOCKED.add(`${p.day}:${si}:${p.worker}`);
  }

  const fullConfig = {
    workerNames, shifts, weeks, totalDays, minRestHours, targetWeeklyHours, maxWeeklyHours,
    weekendPriority, maxConsecutiveDays, events: evs,
  };

  // Horas reales de cada turno en cada dia (weekdays/weekend pueden diferir)
  const shiftHrsByDay = [];
  for (let d = 0; d < totalDays; d++) {
    shiftHrsByDay.push(shifts.map((s) => shiftTotalHours(s, d)));
  }

  // Fase 1: greedy
  const state = greedyAssign(fullConfig);

  // Fases 2-4 alternadas hasta estabilizar: los swaps refinan tipos/semanas,
  // el relleno cubre huecos y el rebalanceo cierra la brecha de horas.
  let passes = 0;
  let rebalances = 0;
  for (let round = 0; round < 6; round++) {
    const sw = optimizeSwaps(state, fullConfig);
    passes += sw.passes;
    const wkSwaps = improveWeekends(state, fullConfig);
    balanceTypes(state, fullConfig);
    balanceRestDays(state, fullConfig);
    const filled = fillGaps(state, fullConfig);
    const r = rebalanceHours(state, fullConfig);
    rebalances += r;
    if (r === 0 && filled === 0 && wkSwaps === 0) break; // estable
  }
  // Pasada final: el rebalanceo de horas puede descuadrar los fines de
  // semana o los tipos de turno; se vuelven a emparejar sin tocar horas.
  for (let k = 0; k < 3; k++) {
    const a = balanceRestDays(state, fullConfig);
    const b = balanceTypes(state, fullConfig);
    if (a === 0 && b === 0) break;
  }

  const { schedule, workers } = state;

  // Fines de semana del periodo (cada uno con los días que caen dentro)
  const weekendDays = [];
  for (let wk = 0; wk < weeks; wk++) {
    const days = [weekStartDay(wk) + 5, weekStartDay(wk) + 6].filter((d) => d >= 0 && d < totalDays);
    if (days.length) weekendDays.push(days);
  }

  // Recalcular estadisticas desde el schedule (fuente de verdad post-swaps)
  const stats = workers.map((w) => {
    const shiftCounts = {};
    for (const s of shifts) shiftCounts[s.name] = 0;
    const shiftCountsByIndex = new Array(shifts.length).fill(0);
    const weeklyHrs = {};
    let total = 0;
    const workedDays = new Set();

    for (let d = 0; d < totalDays; d++) {
      for (let si = 0; si < shifts.length; si++) {
        if (schedule[d][si].includes(w.id)) {
          shiftCounts[shifts[si].name]++;
          shiftCountsByIndex[si]++;
          const wk = weekOf(d);
          const hrs = shiftHrsByDay[d][si];
          weeklyHrs[wk] = (weeklyHrs[wk] || 0) + hrs;
          total += hrs;
          workedDays.add(d);
        }
      }
    }

    // Actividades para todas: suman horas, salvo lo que ya cae dentro de su turno
    const eventHours = {};
    for (const ev of evs) {
      const evIntervals = absIntervals(ev.day, ev.blocks);
      const own = [];
      for (let d = Math.max(0, ev.day - 1); d <= ev.day; d++) {
        for (let si = 0; si < shifts.length; si++) {
          if (schedule[d][si].includes(w.id)) own.push(...absIntervals(d, getBlocks(shifts[si], d)));
        }
      }
      const extra = ev.hours - overlapHours(evIntervals, own);
      eventHours[ev.day] = (eventHours[ev.day] || 0) + extra;
      const wk = weekOf(ev.day);
      weeklyHrs[wk] = (weeklyHrs[wk] || 0) + extra;
      total += extra;
    }

    const weeklyBreakdown = {};
    for (let wk = 0; wk < weeks; wk++) weeklyBreakdown[wk] = weeklyHrs[wk] || 0;

    // Findes completamente libres (los días del finde que caen en el periodo)
    const freeWeekends = weekendDays.filter((days) => days.every((d) => !workedDays.has(d))).length;

    // Métricas de salud: racha máxima de días seguidos y descanso mínimo
    let maxRun = 0;
    let run = 0;
    for (let d = 0; d < totalDays; d++) {
      if (workedDays.has(d)) {
        run++;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    const absShifts = [];
    for (let d = 0; d < totalDays; d++) {
      for (let si = 0; si < shifts.length; si++) {
        if (schedule[d][si].includes(w.id)) {
          absShifts.push({ start: shiftAbsoluteStart(d, shifts[si]), end: shiftAbsoluteEnd(d, shifts[si]) });
        }
      }
    }
    absShifts.sort((a, b) => a.start - b.start);
    let minRestObserved = null;
    for (let i = 1; i < absShifts.length; i++) {
      const rest = absShifts[i].start - absShifts[i - 1].end;
      if (minRestObserved === null || rest < minRestObserved) minRestObserved = rest;
    }

    return {
      name: w.name,
      totalHours: total,
      totalShifts: shiftCountsByIndex.reduce((a, b) => a + b, 0),
      shiftCounts,
      shiftCountsByIndex,
      daysOff: totalDays - workedDays.size,
      freeWeekends,
      maxConsecutiveWorkDays: maxRun,
      minRestObserved,
      weeklyHours: weeklyBreakdown,
      avgWeeklyHours: Math.round((total / (totalDays / 7)) * 10) / 10,
      eventHours,
    };
  });

  // Huecos (estructurados para que la interfaz ponga fechas reales)
  const gaps = [];
  const warnings = [];
  for (let d = 0; d < totalDays; d++) {
    for (let si = 0; si < shifts.length; si++) {
      if (schedule[d][si].length < needOn(d, si)) {
        const missing = needOn(d, si) - schedule[d][si].length;
        gaps.push({ day: d, shift: si, missing });
        warnings.push(`Día ${d + 1} (${DAY_NAMES[dow(d)]}): faltan ${missing} en "${shifts[si].name}"`);
      }
    }
  }

  // Lo fijado a mano manda, pero si rompe una regla se avisa
  const pinIssues = [];
  for (const key of LOCKED) {
    const [d, si, wid] = key.split(':').map(Number);
    const start = shiftAbsoluteStart(d, shifts[si]);
    const end = shiftAbsoluteEnd(d, shifts[si]);
    for (let d2 = Math.max(0, d - 2); d2 < Math.min(totalDays, d + 3); d2++) {
      if (d2 === d) continue;
      for (let s2 = 0; s2 < shifts.length; s2++) {
        if (!schedule[d2][s2].includes(wid)) continue;
        const rest = d2 < d ? start - shiftAbsoluteEnd(d2, shifts[s2]) : shiftAbsoluteStart(d2, shifts[s2]) - end;
        if (rest < minRestHours - 1e-9) pinIssues.push({ day: d, shift: si, worker: wid, kind: 'rest', value: rest });
      }
    }
  }
  for (const key of LOCKED) {
    const [d, si, wid] = key.split(':').map(Number);
    const wk = weekOf(d);
    // Solo horas de turnos (las actividades para todas se avisan aparte)
    const evHrs = evs.filter((e) => weekOf(e.day) === wk).reduce((sum, e) => sum + (stats[wid].eventHours[e.day] || 0), 0);
    const hrs = stats[wid].weeklyHours[wk] - evHrs;
    if (hrs > maxWeeklyHours + 1e-9) pinIssues.push({ day: d, shift: si, worker: wid, kind: 'cap', value: hrs });
  }

  // Las actividades para todas no bloquean la cobertura de turnos; si con
  // ellas alguien pasa del tope semanal, se avisa.
  const eventIssues = [];
  if (evs.length) {
    stats.forEach((st, wid) => {
      for (let wk = 0; wk < weeks; wk++) {
        if (st.weeklyHours[wk] > maxWeeklyHours + 1e-9 && evs.some((e) => weekOf(e.day) === wk && (st.eventHours[e.day] || 0) > 0)) {
          eventIssues.push({ worker: wid, week: wk, hours: st.weeklyHours[wk] });
        }
      }
    });
  }

  let totalPeriodHours = 0;
  for (let d = 0; d < totalDays; d++) {
    for (let si = 0; si < shifts.length; si++) {
      totalPeriodHours += shiftHrsByDay[d][si] * needOn(d, si);
    }
  }

  const result = {
    schedule, stats, warnings, gaps, pinIssues, totalDays, startWeekday: CAL_START, shifts, workerNames,
    weeks, dayNames: DAY_NAMES,
    shiftHrsByDay,
    blocksByDay: Array.from({ length: totalDays }, (_, d) => shifts.map((s) => getBlocks(s, d))),
    needByDay: Array.from({ length: totalDays }, (_, d) => shifts.map((_, si) => needOn(d, si))),
    events: evs,
    eventIssues,
    holidayDays: [...HOLIDAYS].sort((a, b) => a - b),
    locked: [...LOCKED].map((k) => { const [day, shift, worker] = k.split(':').map(Number); return { day, shift, worker }; }),
    unavailable: [...UNAVAILABLE].map((k) => { const [worker, day] = k.split(':').map(Number); return { day, worker }; }),
    targetTotalHours: Math.round(totalPeriodHours / workerNames.length * 10) / 10,
    optimizationPasses: passes,
    rebalances,
  };

  result.fairness = fairnessOf(result);

  // Dejar el estado del módulo limpio para la siguiente llamada
  CAL_START = 0;
  LOCKED = new Set();
  UNAVAILABLE = new Set();
  SHIFT_INDEX = new Map();
  OVERRIDE_BLOCKS = new Map();
  OVERRIDE_NEED = new Map();
  SHIFTS_REF = [];
  HOLIDAYS = new Set();
  return result;
}

// ─── Equidad del resultado ───────────────────────────────────────
// Diferencias (máximo − mínimo) entre tutoras. Se calcula con el estado del
// módulo todavía cargado (feriados, calendario).
function fairnessOf(result) {
  const { schedule, stats, totalDays, shifts } = result;
  const n = stats.length;
  const spread = (arr) => (arr.length ? Math.max(...arr) - Math.min(...arr) : 0);
  const rest = new Array(n).fill(0);
  const sat = new Array(n).fill(0);
  const sun = new Array(n).fill(0);
  for (let d = 0; d < totalDays; d++) {
    if (!isRestDay(d)) continue;
    for (let w = 0; w < n; w++) {
      if (schedule[d].some((occ) => occ.includes(w))) {
        rest[w]++;
        if (dow(d) === 5) sat[w]++;
        if (dow(d) === 6) sun[w]++;
      }
    }
  }
  let typeSpread = 0;
  for (let si = 0; si < shifts.length; si++) typeSpread = Math.max(typeSpread, spread(stats.map((s) => s.shiftCountsByIndex[si])));
  return {
    missing: result.gaps.reduce((a, g) => a + g.missing, 0),
    hours: Math.round(spread(stats.map((s) => s.totalHours)) * 10) / 10,
    restDays: spread(rest),
    saturdays: spread(sat),
    sundays: spread(sun),
    freeWeekends: spread(stats.map((s) => s.freeWeekends)),
    freeWeekendsTotal: stats.reduce((a, s) => a + s.freeWeekends, 0),
    shiftTypes: typeSpread,
    restDaysByWorker: rest,
  };
}

// Menor es mejor. Primero cobertura, después horas, después fines de
// semana/feriados, después tipos de turno.
function fairnessCost(f, weekendPriority) {
  return f.missing * 1e6 + f.hours * 100 + f.restDays * 60 + (f.saturdays + f.sundays) * 40
    + f.freeWeekends * 30 + f.shiftTypes * 45 - f.freeWeekendsTotal * weekendPriority;
}

// Entrada principal: prueba varios puntos de partida y se queda con el
// horario más equitativo. La cantidad de intentos depende del tamaño para
// que no tarde demasiado.
export function generateSchedule(config) {
  const days = Number(config.totalDays) || (Number(config.weeks) || 1) * 7;
  const size = days * (config.workerNames?.length || 1);
  const tries = config.tries ?? (size <= 250 ? 8 : size <= 600 ? 4 : size <= 1000 ? 2 : 1);
  let best = null;
  let bestCost = Infinity;
  const wp = config.weekendPriority || 0;
  for (let seed = 0; seed < tries; seed++) {
    // La equidad va primero: la mitad de los intentos no busca concentrar
    // fines de semana libres; si así sale más parejo, gana ese.
    const usePriority = wp > 0 && seed % 2 === 0;
    const r = generateOnce({ ...config, seed, weekendPriority: usePriority ? wp : 0 });
    const cost = fairnessCost(r.fairness, wp);
    if (cost < bestCost - 1e-9) {
      best = r;
      bestCost = cost;
    }
  }
  best.tries = tries;
  return best;
}
