import { useEffect, useMemo, useRef, useState } from 'react';
import ConfigView from './components/ConfigView';
import ScheduleView from './components/ScheduleView';
import StatsView from './components/StatsView';
import { loadSaved, save, clearSaved } from './lib/storage';
import { MAX_WORKERS, paletteFor, parseISODate, toISODate } from './lib/format';
import { defaultPeriod, resolvePeriod, dayIndexOf, MAX_DAYS, PERIOD_MODES } from './lib/period';
import { resolveDayRules, sanitizeRules } from './lib/dayRules';
import './App.css';

// ─── Valores iniciales ───────────────────────────────────────────

const DEFAULT_SHIFTS = [
  {
    name: 'Turno Tarde',
    color: 'indigo',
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
    color: 'maiz',
    blocks: [
      { start: 6.5, end: 8 },
      { start: 8.5, end: 13 },
      { start: 13.5, end: 19 },
    ],
    workersNeeded: 1,
  },
];


function defaultNames(n = MAX_WORKERS) {
  return Array.from({ length: n }, (_, i) => `Tutora ${i + 1}`);
}

function defaultSettings() {
  return {
    workerCount: 4,
    workerNames: defaultNames(),
    shifts: DEFAULT_SHIFTS,
    period: defaultPeriod(),
    // Cambios a mano: turnos fijados y días en que alguien no puede trabajar.
    // Se guardan por fecha, así siguen valiendo si cambias el periodo.
    manual: { pins: [], off: [] },
    // Días especiales: otro horario o cantidad de personas, o actividades para todas
    dayRules: [],
    minRestHours: 11,
    targetWeeklyHours: 40,
    maxWeeklyHours: 48,
    weekendPriority: 2,
    maxConsecutiveDays: 6,
  };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function validBlocks(blocks) {
  return Array.isArray(blocks) && blocks.length > 0 &&
    blocks.every((b) => b && isNum(b.start) && isNum(b.end) && b.start >= 0 && b.start < 24 && b.end >= 0 && b.end < 24);
}

// Acepta lo guardado solo si tiene la forma correcta; si no, usa el valor por defecto.
function restore(saved) {
  const base = defaultSettings();
  if (!saved || typeof saved !== 'object') return base;
  const s = saved.settings || {};
  const out = { ...base };
  if (isNum(s.workerCount)) out.workerCount = Math.min(MAX_WORKERS, Math.max(1, Math.round(s.workerCount)));
  if (Array.isArray(s.workerNames)) {
    const names = defaultNames();
    s.workerNames.slice(0, MAX_WORKERS).forEach((n, i) => { if (typeof n === 'string') names[i] = n; });
    out.workerNames = names;
  }
  if (Array.isArray(s.shifts) && s.shifts.length > 0 &&
      s.shifts.every((sh) => sh && typeof sh.name === 'string' && validBlocks(sh.blocks))) {
    out.shifts = s.shifts.map((sh) => ({
      name: sh.name,
      color: typeof sh.color === 'string' ? sh.color : undefined,
      blocks: sh.blocks,
      ...(validBlocks(sh.weekendBlocks) ? { weekendBlocks: sh.weekendBlocks } : {}),
      ...(Array.isArray(sh.weekly) && sh.weekly.length === 7 && sh.weekly.every((d) => d && validBlocks(d.blocks) && isNum(d.need))
        ? { weekly: sh.weekly.map((d) => ({ blocks: d.blocks, need: Math.max(0, Math.round(d.need)) })) }
        : {}),
      workersNeeded: isNum(sh.workersNeeded) ? Math.max(1, Math.round(sh.workersNeeded)) : 1,
    }));
  }
  // Periodo (y migración del formato viejo: lunes + semanas)
  const per = s.period;
  if (per && typeof per === 'object') {
    const p = { ...base.period };
    if (PERIOD_MODES.some((m) => m.id === per.mode)) p.mode = per.mode;
    if (typeof per.month === 'string' && /^\d{4}-\d{2}$/.test(per.month)) p.month = per.month;
    if (typeof per.startDate === 'string' && parseISODate(per.startDate)) p.startDate = per.startDate;
    if (typeof per.endDate === 'string' && parseISODate(per.endDate)) p.endDate = per.endDate;
    if (isNum(per.weeks)) p.weeks = Math.min(26, Math.max(1, Math.round(per.weeks)));
    if (isNum(per.days)) p.days = Math.min(MAX_DAYS, Math.max(1, Math.round(per.days)));
    out.period = p;
  } else if (typeof s.startDate === 'string' && parseISODate(s.startDate)) {
    out.period = { ...base.period, mode: 'weeks', startDate: s.startDate, weeks: isNum(s.weeks) ? s.weeks : 4 };
  }
  const m = s.manual;
  if (m && typeof m === 'object') {
    const okDate = (d) => typeof d === 'string' && !!parseISODate(d);
    out.manual = {
      pins: Array.isArray(m.pins) ? m.pins.filter((x) => x && okDate(x.date) && isNum(x.shift) && isNum(x.worker)) : [],
      off: Array.isArray(m.off) ? m.off.filter((x) => x && okDate(x.date) && isNum(x.worker)) : [],
    };
  }
  out.dayRules = sanitizeRules(s.dayRules);
  for (const k of ['minRestHours', 'targetWeeklyHours', 'maxWeeklyHours', 'weekendPriority', 'maxConsecutiveDays']) {
    if (isNum(s[k])) out[k] = s[k];
  }
  return out;
}

// Lo que el generador necesita (y con lo que se detecta si el horario quedó desactualizado)
function generatorInput(st, period) {
  const special = resolveDayRules(st.dayRules, period, st.shifts.length);
  const inPeriod = (x) => x.worker < st.workerCount && dayIndexOf(x.date, period.start, period.totalDays) != null;
  return {
    workerNames: st.workerNames.slice(0, st.workerCount).map((n, i) => n.trim() || `Tutora ${i + 1}`),
    shifts: st.shifts,
    totalDays: period.totalDays,
    startWeekday: period.startWeekday,
    pinned: st.manual.pins.filter((x) => inPeriod(x) && x.shift < st.shifts.length)
      .map((x) => ({ day: dayIndexOf(x.date, period.start, period.totalDays), shift: x.shift, worker: x.worker })),
    unavailable: st.manual.off.filter(inPeriod)
      .map((x) => ({ day: dayIndexOf(x.date, period.start, period.totalDays), worker: x.worker })),
    dayOverrides: special.dayOverrides,
    events: special.events,
    holidayDays: special.holidayDays,
    minRestHours: st.minRestHours,
    targetWeeklyHours: st.targetWeeklyHours,
    maxWeeklyHours: st.maxWeeklyHours,
    weekendPriority: st.weekendPriority,
    maxConsecutiveDays: st.maxConsecutiveDays,
  };
}

const TABS = [
  { id: 'config', label: 'Preparar' },
  { id: 'schedule', label: 'Horario' },
  { id: 'stats', label: 'Revisión' },
];

export default function App() {
  const initial = useMemo(() => loadSaved(), []);
  const [settings, setSettings] = useState(() => restore(initial));
  const [generated, setGenerated] = useState(() => (initial?.generated?.result ? initial.generated : null));
  const [activeTab, setActiveTab] = useState(() => (initial?.generated?.result ? 'schedule' : 'config'));
  const [status, setStatus] = useState('idle'); // idle | working | error
  const [error, setError] = useState('');
  const workerRef = useRef(null);

  // Recordar todo en este navegador
  useEffect(() => { save({ settings, generated }); }, [settings, generated]);

  useEffect(() => () => workerRef.current?.terminate(), []);

  const update = (patch) => setSettings((prev) => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) }));

  const period = useMemo(() => resolvePeriod(settings.period), [settings.period]);
  const inputKey = period.error ? 'invalid' : JSON.stringify(generatorInput(settings, period)) + period.start.getTime();
  const isStale = !!generated && generated.key !== inputKey;

  // Cambio a mano en una celda: fijar un turno, marcar "no puede" o devolverla al generador
  function setManualCell(date, worker, action) {
    update((prev) => {
      const pins = prev.manual.pins.filter((x) => !(x.date === date && x.worker === worker));
      const off = prev.manual.off.filter((x) => !(x.date === date && x.worker === worker));
      if (action.type === 'pin') pins.push({ date, worker, shift: action.shift });
      if (action.type === 'off') off.push({ date, worker });
      return { manual: { pins, off } };
    });
  }

  function clearManual() {
    update({ manual: { pins: [], off: [] } });
  }

  function cancelGeneration() {
    workerRef.current?.terminate();
    workerRef.current = null;
    setStatus('idle');
  }

  function generate() {
    workerRef.current?.terminate();
    if (period.error) {
      setError(period.error);
      setStatus('error');
      setActiveTab('config');
      return;
    }
    setError('');
    setStatus('working');
    const input = generatorInput(settings, period);
    const key = inputKey;
    const startDate = toISODate(period.start);
    const periodLabel = period.label;
    const specialDays = [...resolveDayRules(settings.dayRules, period, settings.shifts.length, settings.shifts).labels.entries()]
      .map(([day, labels]) => ({ day, labels }));
    const rules = {
      minRestHours: input.minRestHours,
      targetWeeklyHours: input.targetWeeklyHours,
      maxWeeklyHours: input.maxWeeklyHours,
      maxConsecutiveDays: input.maxConsecutiveDays,
    };
    const worker = new Worker(new URL('./scheduler.worker.js', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.onmessage = (e) => {
      worker.terminate();
      workerRef.current = null;
      if (e.data.ok) {
        setGenerated({ key, startDate, periodLabel, specialDays, rules, result: e.data.result, createdAt: Date.now() });
        setStatus('idle');
        setActiveTab('schedule');
      } else {
        setError(e.data.error || 'No se pudo generar el horario.');
        setStatus('error');
      }
    };
    worker.onerror = () => {
      worker.terminate();
      workerRef.current = null;
      setError('El generador se detuvo por un error. Revisa los horarios de los turnos e inténtalo otra vez.');
      setStatus('error');
    };
    worker.postMessage(input);
  }

  function resetAll() {
    if (!window.confirm('¿Volver a la configuración inicial? Se borran los nombres, turnos y el horario guardados en este navegador.')) return;
    cancelGeneration();
    clearSaved();
    setSettings(defaultSettings());
    setGenerated(null);
    setActiveTab('config');
  }

  const bandShifts = (generated?.result?.shifts || settings.shifts);

  return (
    <div className="app">
      <header className="masthead">
        <div className="band" aria-hidden="true">
          {bandShifts.map((s, i) => {
            const p = paletteFor(s, i);
            return <span key={i} style={{ background: p.bg }} />;
          })}
        </div>
        <div className="masthead-inner">
          <div className="brand">
            <h1>Horarios JUVILUS</h1>
            <p>Turnos rotativos de las tutoras, repartidos por igual</p>
          </div>
          <nav className="tabs" aria-label="Secciones">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className="tab"
                aria-current={activeTab === t.id ? 'page' : undefined}
                onClick={() => setActiveTab(t.id)}
                disabled={t.id !== 'config' && !generated}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="content">
        {activeTab === 'config' && (
          <ConfigView
            settings={settings}
            update={update}
            period={period}
            onManualCell={setManualCell}
            onClearManual={clearManual}
            status={status}
            error={error}
            onGenerate={generate}
            onCancel={cancelGeneration}
            onReset={resetAll}
            hasResult={!!generated}
            isStale={isStale}
            onShowSchedule={() => setActiveTab('schedule')}
          />
        )}
        {activeTab === 'schedule' && generated && (
          <ScheduleView
            generated={generated}
            isStale={isStale}
            status={status}
            onRegenerate={generate}
            onEdit={() => setActiveTab('config')}
            manual={settings.manual}
            workerCount={settings.workerCount}
            onManualCell={setManualCell}
          />
        )}
        {activeTab === 'stats' && generated && (
          <StatsView generated={generated} isStale={isStale} />
        )}
      </main>
    </div>
  );
}
