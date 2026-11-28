// Corre el generador fuera del hilo principal para que la pantalla no se
// congele con planificaciones largas (muchas semanas o muchas tutoras).
import { generateSchedule } from './scheduler';

self.onmessage = (event) => {
  try {
    const result = generateSchedule(event.data);
    self.postMessage({ ok: true, result });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
