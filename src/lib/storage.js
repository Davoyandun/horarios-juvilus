// Guarda la configuración y el último horario en ESTE navegador
// (los nombres reales nunca salen del equipo). Todo va en try/catch:
// en modo privado o con el almacenamiento bloqueado la app sigue funcionando.

const KEY = 'horarios-juvilus:v1';

export function loadSaved() {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

export function save(data) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // sin almacenamiento: no pasa nada, solo no se recuerda
  }
}

export function clearSaved() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // ignorar
  }
}
