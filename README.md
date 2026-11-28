# Horarios JUVILUS

Generador de horarios rotativos para las tutoras de la Fundación JUVILUS. Reparte los turnos sin IA, con un algoritmo propio (`src/scheduler.js`):

- reparte las horas y los tipos de turno por igual entre todas,
- respeta el descanso mínimo entre turnos y el máximo de días seguidos,
- admite horarios distintos para el fin de semana y da prioridad a fines de semana libres.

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
