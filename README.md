# Horarios JUVILUS

Generador de horarios rotativos para las tutoras de la Fundación JUVILUS. Reparte los turnos sin IA, con un algoritmo propio (`src/scheduler.js`):

- reparte las horas y los tipos de turno por igual entre todas,
- respeta el descanso mínimo entre turnos y el máximo de días seguidos,
- admite horarios distintos para el fin de semana y da prioridad a fines de semana libres.

El periodo se elige como mes completo, de fecha a fecha, por semanas o por número de días, y empieza exactamente el día elegido (las semanas de la tabla van de lunes a domingo; la primera y la última pueden ser parciales). Se pueden hacer **cambios a mano**: fijar un turno a una tutora en una fecha o marcar los días en que no puede trabajar (vacaciones, permisos); el generador respeta eso y reparte lo demás con todas las reglas.

Con **días especiales** se cambia el horario de un turno o cuántas personas hacen falta en una fecha, un rango de fechas o ciertos días de la semana (por ejemplo, todos los viernes), y se agregan actividades para todas (por ejemplo, una celebración de 15:00 a 18:00) que suman horas a cada tutora sin contar dos veces lo que ya cae en su turno.

La pantalla tiene tres partes: **Preparar** (periodo, tutoras, turnos y reglas), **Horario** (la tabla con fechas reales, lista para imprimir o guardar en PDF) y **Revisión** (comprueba cobertura, horas, descanso y días seguidos).

La configuración y el último horario se guardan solo en el navegador de quien lo usa; los nombres reales no se suben a ningún lado. El cálculo corre en segundo plano (Web Worker), así que la pantalla no se congela con periodos largos.

Publicado en: https://davoyandun.github.io/horarios-juvilus/

## Desarrollo

```bash
npm install
npm run dev
```

## Pruebas del generador

```bash
node test-scheduler.mjs
```

## Publicación

Cada push a `main` construye el sitio y lo publica en GitHub Pages (`.github/workflows/deploy.yml`).
