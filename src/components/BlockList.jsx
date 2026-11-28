import { formatDuration, blockDuration, hoursOf, toTimeStr } from '../lib/format';
import { CloseIcon, PlusIcon } from './ui';

// Lista editable de bloques horarios (entrada y salida) de un turno.
export default function BlockList({ title, blocks, onBlock, onAdd, onRemove }) {
  // Igual que el generador: cada bloque va después del anterior, así que
  // los que quedan "antes" en el reloj caen al día siguiente.
  const nextDay = [];
  let cursor = blocks[0]?.start ?? 0;
  for (const b of blocks) {
    let start = b.start;
    while (start < cursor) start += 24;
    const end = start + blockDuration(b.start, b.end);
    nextDay.push(start >= 24 ? 'madrugada' : end > 24 ? 'pasa la medianoche' : null);
    cursor = end;
  }

  return (
    <div className="blocks">
      <div className="blocks-head">
        <span>{title}</span>
        <strong>{formatDuration(hoursOf(blocks))}</strong>
      </div>
      <ul>
        {blocks.map((b, bi) => (
          <li key={bi} className="block">
            <input type="time" value={toTimeStr(b.start)} aria-label={`Bloque ${bi + 1}, entrada`}
              onChange={(e) => onBlock(bi, 'start', e.target.value)} />
            <span className="block-sep" aria-hidden="true">a</span>
            <input type="time" value={toTimeStr(b.end)} aria-label={`Bloque ${bi + 1}, salida`}
              onChange={(e) => onBlock(bi, 'end', e.target.value)} />
            <span className="block-dur">
              {formatDuration(blockDuration(b.start, b.end))}
              {nextDay[bi] && <em> ({nextDay[bi]})</em>}
            </span>
            {blocks.length > 1 && (
              <button type="button" className="icon-btn small" onClick={() => onRemove(bi)}
                aria-label={`Quitar bloque ${bi + 1}`} title="Quitar bloque">
                <CloseIcon />
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-link small" onClick={onAdd}><PlusIcon /> Agregar bloque</button>
    </div>
  );
}
