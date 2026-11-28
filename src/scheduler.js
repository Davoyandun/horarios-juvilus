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

// ─── Utilidades de tiempo ────────────────────────────────────────

function blockHours(start, end) {
  if (end > start) return end - start;
  return 24 - start + end;
}

// Sáb = 5, Dom = 6. Si el turno tiene weekendBlocks y el día es fin de semana, los usa.
function getBlocks(shift, dayIndex) {
  const isWeekend = dayIndex % 7 >= 5;
  if (isWeekend && shift.weekendBlocks && shift.weekendBlocks.length > 0) {
    return shift.weekendBlocks;
  }
  return shift.blocks;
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
        const works = schedule[d].some((s) => s.includes(w.id));
        if (prev !== null && prev !== works) transitions++;
        // Detectar libre aislado: ayer trabajó, hoy libre, mañana trabaja
        if (prev === false && prevPrev === true) {
          // ayer fue el libre, antes trabajó; si hoy vuelve a trabajar → aislado
          if (works === true) isolated++;
        }
        // Rachas largas de trabajo: la fatiga crece de forma no lineal a
        // partir del 5to dia seguido (criterio de salud laboral)
        if (works) {
          runLen++;
        } else {
          if (runLen > 5) overworkPenalty += (runLen - 5) ** 2;
          runLen = 0;
        }
        prevPrev = prev;
        prev = works;
      }
      if (runLen > 5) overworkPenalty += (runLen - 5) ** 2;
      fragPenalty += transitions + isolated * 3;
    }
  }

  // Fin de semana libre: cada "finde arruinado" (trabajar sáb o dom) suma
  // penalización. Concentrar el trabajo de finde en pocas personas por semana
  // maximiza los findes completamente libres (sáb+dom seguidos); la varianza
  // reparte equitativamente a quién le toca trabajar el finde.
  let weekendPenalty = 0;
  if (weekendWeight > 0 && schedule) {
    const n2 = workers.length;
    const ruined = new Array(n2).fill(0);
    for (let wk = 0; wk < weeks; wk++) {
      const sat = wk * 7 + 5;
      const sun = wk * 7 + 6;
      for (let i = 0; i < n2; i++) {
        const id = workers[i].id;
        const wSat = sat < totalDays && schedule[sat].some((s) => s.includes(id));
        const wSun = sun < totalDays && schedule[sun].some((s) => s.includes(id));
        if (wSat || wSun) ruined[i]++;
      }
    }
    const ruinedTotal = ruined.reduce((a, b) => a + b, 0);
    const avgR = ruinedTotal / n2;
    const ruinedVar = ruined.reduce((s, r) => s + (r - avgR) ** 2, 0) / n2;
    weekendPenalty = ruinedTotal * 3 + ruinedVar * 6;
  }

  // Horas (totales y semanales) principal; tipos secundarios; fragmentación
  // como preferencia suave para agrupar libres; rachas largas penalizadas
  // por salud; finde libre segun prioridad elegida (nunca por encima de la
  // equidad de horas).
  return hourVariance * 20 + weekVariance * 5 + typeVariance * 10 + fragPenalty * 2
    + overworkPenalty * 4 + weekendPenalty * weekendWeight;
}

// ─── Fase 1: Asignacion greedy ───────────────────────────────────

function greedyAssign(config) {
  const { workerNames, shifts, weeks, minRestHours, maxWeeklyHours, weekendPriority = 0, maxConsecutiveDays = 0 } = config;
  const totalDays = weeks * 7;
  const numWorkers = workerNames.length;

  const workers = workerNames.map((name, i) => ({
    id: i, name, totalHours: 0, weeklyHours: {},
    shiftTypeCounts: new Array(shifts.length).fill(0),
    lastEndAbsolute: -999, assignments: [],
  }));

  const schedule = [];
  const shiftEnds = []; // hora absoluta de fin por [dia][turno]
  const shiftHrsByDay = []; // horas reales por [dia][turno] (varia entre semana/finde)
  for (let d = 0; d < totalDays; d++) {
    schedule.push(shifts.map(() => []));
    shiftEnds.push(shifts.map((s) => shiftAbsoluteEnd(d, s)));
    shiftHrsByDay.push(shifts.map((s) => shiftTotalHours(s, d)));
  }

  for (let day = 0; day < totalDays; day++) {
    const weekIndex = Math.floor(day / 7);

    // Slots del dia, mas restrictivos primero
    const slots = [];
    for (let si = 0; si < shifts.length; si++) {
      for (let k = 0; k < shifts[si].workersNeeded; k++) {
        slots.push(si);
      }
    }
    slots.sort((a, b) => shiftEnds[day][b] - shiftEnds[day][a]);

    const assignedToday = new Set();

    for (const si of slots) {
      const shift = shifts[si];
      const slotStart = shiftAbsoluteStart(day, shift);
      const thisShiftHrs = shiftHrsByDay[day][si];

      const candidates = workers.filter((w) => {
        if (assignedToday.has(w.id)) return false;
        if (slotStart - w.lastEndAbsolute < minRestHours) return false;
        // Tope duro: tras asignar este turno no puede superar el máximo semanal
        if ((w.weeklyHours[weekIndex] || 0) + thisShiftHrs > maxWeeklyHours) return false;
        // Tope duro de días seguidos: trabajar hoy no puede alargar la racha
        // por encima del máximo (protección contra fatiga)
        if (maxConsecutiveDays) {
          let run = 0;
          for (let d = day - 1; d >= 0; d--) {
            if (schedule[d].some((s) => s.includes(w.id))) run++;
            else break;
          }
          if (run >= maxConsecutiveDays) return false;
        }
        return true;
      });

      if (candidates.length === 0) continue;

      const workedYesterday = (w) =>
        day > 0 && schedule[day - 1].some((s) => s.includes(w.id));

      candidates.sort((a, b) => {
        // 0. Prioridad de finde libre: en sábado/domingo manda la preferencia
        //    de finde (las fases posteriores reequilibran las horas).
        //    Domingo → preferir a quien ya hizo el sábado (se arruina UN finde
        //    y no dos). Rotación → quien libró el finde pasado, trabaja este.
        if (weekendPriority > 0 && day % 7 >= 5) {
          if (day % 7 === 6) {
            const aSat = schedule[day - 1].some((s) => s.includes(a.id));
            const bSat = schedule[day - 1].some((s) => s.includes(b.id));
            if (aSat !== bSat) return aSat ? -1 : 1;
          }
          const prevSat = (weekIndex - 1) * 7 + 5;
          if (prevSat >= 0) {
            const workedPrevWeekend = (w) =>
              schedule[prevSat].some((s) => s.includes(w.id)) ||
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
        return ((a.id + day) % numWorkers) - ((b.id + day) % numWorkers);
      });

      const winner = candidates[0];
      // push (no sobrescribir): un turno puede necesitar varias personas
      schedule[day][si].push(winner.id);
      assignedToday.add(winner.id);
      winner.totalHours += thisShiftHrs;
      winner.weeklyHours[weekIndex] = (winner.weeklyHours[weekIndex] || 0) + thisShiftHrs;
      winner.shiftTypeCounts[si]++;
      winner.lastEndAbsolute = shiftEnds[day][si];
      winner.assignments.push({ day, shiftIndex: si });
    }
  }

  return { schedule, workers, shiftEnds, shiftHrsByDay };
}

// ─── Fase 2: Optimizacion por intercambios ───────────────────────

function optimizeSwaps(state, config) {
  const { shifts, weeks, minRestHours, maxWeeklyHours, weekendPriority = 0, maxConsecutiveDays = 0 } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const totalDays = weeks * 7;
  const numTypes = shifts.length;

  let bestScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);
  let improved = true;
  let passes = 0;
  const maxPasses = 50;

  while (improved && passes < maxPasses) {
    improved = false;
    passes++;

    for (let day = 0; day < totalDays; day++) {
      const weekIndex = Math.floor(day / 7);

      for (let si = 0; si < numTypes; si++) {
        const occupants = schedule[day][si];

        for (let oi = 0; oi < occupants.length; oi++) {
          const aId = occupants[oi];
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
              if (bId === aId) continue;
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
  const totalDays = weeks * 7;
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
      const weekIndex = Math.floor(day / 7);
      const loWorksToday = schedule[day].some((s) => s.includes(lo.id));
      if (loWorksToday) continue;

      for (let si = 0; si < numTypes; si++) {
        const k = schedule[day][si].indexOf(hi.id);
        if (k === -1) continue;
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
      const wkX = Math.floor(dX / 7);
      const loFreeX = !schedule[dX].some((s) => s.includes(lo.id));
      if (!loFreeX) continue;

      for (let siX = 0; siX < numTypes; siX++) {
        const kX = schedule[dX][siX].indexOf(hi.id);
        if (kX === -1) continue;
        const hrsX = shiftHrsByDay[dX][siX];

        for (let dY = 0; dY < totalDays && !moved; dY++) {
          if (dY === dX) continue;
          const wkY = Math.floor(dY / 7);
          const hiFreeY = !schedule[dY].some((s) => s.includes(hi.id));
          if (!hiFreeY) continue;

          for (let siY = 0; siY < numTypes; siY++) {
            const kY = schedule[dY][siY].indexOf(lo.id);
            if (kY === -1) continue;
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
  if (!weekendPriority) return 0;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const totalDays = weeks * 7;
  const numTypes = shifts.length;

  let bestScore = calcScore(workers, shifts, weeks, schedule, totalDays, weekendPriority);
  let swapsDone = 0;
  let improved = true;
  let passes = 0;

  while (improved && passes < 10) {
    improved = false;
    passes++;

    for (let dW = 0; dW < totalDays; dW++) {
      if (dW % 7 < 5) continue; // origen: solo sabado/domingo

      for (let siW = 0; siW < numTypes; siW++) {
        const occW = schedule[dW][siW];

        for (let oi = 0; oi < occW.length; oi++) {
          const aId = occW[oi];
          const A = workers[aId];
          const hrsW = shiftHrsByDay[dW][siW];
          const wkW = Math.floor(dW / 7);
          let done = false;

          for (let dD = 0; dD < totalDays && !done; dD++) {
            if (dD % 7 >= 5) continue; // destino: solo entre semana
            if (schedule[dD].some((s) => s.includes(aId))) continue; // A libre alli

            for (let siD = 0; siD < numTypes && !done; siD++) {
              const occD = schedule[dD][siD];

              for (let oj = 0; oj < occD.length; oj++) {
                const bId = occD[oj];
                if (bId === aId) continue;
                const B = workers[bId];
                if (schedule[dW].some((s) => s.includes(bId))) continue; // B libre el finde

                const hrsD = shiftHrsByDay[dD][siD];
                const wkD = Math.floor(dD / 7);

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

function fillGaps(state, config) {
  const { shifts, weeks, minRestHours, maxWeeklyHours, maxConsecutiveDays = 0 } = config;
  const { schedule, workers, shiftEnds, shiftHrsByDay } = state;
  const totalDays = weeks * 7;
  const numTypes = shifts.length;
  let filled = 0;

  function assignTo(w, day, si) {
    const weekIndex = Math.floor(day / 7);
    const hrs = shiftHrsByDay[day][si];
    schedule[day][si].push(w.id);
    w.totalHours += hrs;
    w.weeklyHours[weekIndex] = (w.weeklyHours[weekIndex] || 0) + hrs;
    w.shiftTypeCounts[si]++;
  }

  // Intenta liberar a w de los turnos que le impiden tomar (day, si),
  // pasandoselos a otros trabajadores. Devuelve true si lo consigue.
  function tryUnblock(w, day, si) {
    const weekIndex = Math.floor(day / 7);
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
      .filter((c) => Math.floor(c.d2 / 7) === weekIndex)
      .reduce((s, c) => s + shiftHrsByDay[c.d2][c.s2], 0);
    let capExcess = (w.weeklyHours[weekIndex] || 0) - conflictWeekHrs + hrs - maxWeeklyHours;
    if (capExcess > 1e-9) {
      let found = false;
      for (let d2 = weekIndex * 7; d2 < Math.min(totalDays, weekIndex * 7 + 7) && !found; d2++) {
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
      const wk2 = Math.floor(c.d2 / 7);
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
    const weekIndex = Math.floor(day / 7);
    for (let si = 0; si < numTypes; si++) {
      let guard = 0;
      while (schedule[day][si].length < shifts[si].workersNeeded && guard < 20) {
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

export function generateSchedule(config) {
  const {
    workerNames: rawNames,
    shifts: rawShifts,
    weeks: rawWeeks,
    minRestHours = 0,
    targetWeeklyHours = 40,
    maxWeeklyHours = 48,
    weekendPriority = 0, // 0 = desactivada, 1 = baja, 2 = media, 3 = alta
    maxConsecutiveDays = 6, // tope duro de dias seguidos trabajados (0 = sin limite)
  } = config;

  // Saneamiento de entrada: nunca confiar en lo que llega del formulario
  const weeks = Math.max(1, Math.round(Number(rawWeeks) || 1));
  const workerNames = rawNames.map((n, i) => (String(n ?? '').trim() || `Tutora ${i + 1}`));
  const shifts = rawShifts
    .filter((s) => s.blocks && s.blocks.length > 0)
    .map((s) => ({ ...s, workersNeeded: Math.max(1, Math.round(Number(s.workersNeeded) || 1)) }));
  if (workerNames.length === 0 || shifts.length === 0) {
    throw new Error('Hace falta al menos una tutora y un turno.');
  }

  const fullConfig = { workerNames, shifts, weeks, minRestHours, targetWeeklyHours, maxWeeklyHours, weekendPriority, maxConsecutiveDays };
  const totalDays = weeks * 7;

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
    const filled = fillGaps(state, fullConfig);
    const r = rebalanceHours(state, fullConfig);
    rebalances += r;
    if (r === 0 && filled === 0 && wkSwaps === 0) break; // estable
  }

  const { schedule, workers } = state;

  // Recalcular estadisticas despues de swaps
  const stats = workers.map((w) => {
    // Reconstruir desde schedule (fuente de verdad post-swaps)
    // Por nombre (compatibilidad) y por índice (robusto si dos turnos se llaman igual)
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
          const wk = Math.floor(d / 7);
          const hrs = shiftHrsByDay[d][si];
          weeklyHrs[wk] = (weeklyHrs[wk] || 0) + hrs;
          total += hrs;
          workedDays.add(d);
        }
      }
    }

    const weeklyBreakdown = {};
    for (let wk = 0; wk < weeks; wk++) {
      weeklyBreakdown[wk] = weeklyHrs[wk] || 0;
    }

    // Findes completamente libres (sábado Y domingo sin trabajar)
    let freeWeekends = 0;
    for (let wk = 0; wk < weeks; wk++) {
      if (!workedDays.has(wk * 7 + 5) && !workedDays.has(wk * 7 + 6)) freeWeekends++;
    }

    // Métricas de salud: racha máxima de días seguidos trabajados y
    // descanso mínimo observado entre turnos consecutivos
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
      avgWeeklyHours: weeks > 0 ? Math.round(total / weeks * 10) / 10 : 0,
    };
  });

  // Huecos
  const warnings = [];
  for (let d = 0; d < totalDays; d++) {
    for (let si = 0; si < shifts.length; si++) {
      if (schedule[d][si].length < shifts[si].workersNeeded) {
        const missing = shifts[si].workersNeeded - schedule[d][si].length;
        const weekNum = Math.floor(d / 7) + 1;
        const dayName = DAY_NAMES[d % 7];
        warnings.push(
          `Semana ${weekNum}, ${dayName}: faltan ${missing} en turno "${shifts[si].name}"`
        );
      }
    }
  }

  let totalPeriodHours = 0;
  for (let d = 0; d < totalDays; d++) {
    for (let si = 0; si < shifts.length; si++) {
      totalPeriodHours += shiftHrsByDay[d][si] * shifts[si].workersNeeded;
    }
  }

  return {
    schedule, stats, warnings, totalDays, shifts, workerNames, weeks, dayNames: DAY_NAMES,
    targetTotalHours: Math.round(totalPeriodHours / workerNames.length * 10) / 10,
    optimizationPasses: passes,
    rebalances,
  };
}
