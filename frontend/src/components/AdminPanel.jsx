import { useState } from 'react';
import { api } from '../api.js';
import { formatLocal, localZoneLabel } from './Countdown.jsx';

/** Valor para <input type="datetime-local">: hora local, sin zona. */
function toInputValue(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function AdminPanel({ group, onChange }) {
  const [pairA, setPairA] = useState('');
  const [pairB, setPairB] = useState('');
  const [schedule, setSchedule] = useState(() =>
    group.drawAt ? toInputValue(new Date(group.drawAt)) : '',
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const nameOf = (id) => group.members.find((m) => m.id === id)?.name ?? '¿?';
  const minValue = toInputValue(new Date(Date.now() + 2 * 60 * 1000));

  async function run(action) {
    setError('');
    setBusy(true);
    try {
      const data = await action();
      onChange(data.group);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function addExclusion() {
    if (!pairA || !pairB || pairA === pairB) {
      setError('Elige dos participantes distintos');
      return;
    }
    const exists = group.exclusions.some(
      ([a, b]) => (a === pairA && b === pairB) || (a === pairB && b === pairA),
    );
    if (exists) {
      setError('Ese par ya está excluido');
      return;
    }
    run(() => api.setExclusions([...group.exclusions, [pairA, pairB]])).then((ok) => {
      if (ok) {
        setPairA('');
        setPairB('');
      }
    });
  }

  function removeExclusion(index) {
    run(() => api.setExclusions(group.exclusions.filter((_, i) => i !== index)));
  }

  function saveSchedule() {
    if (!schedule) {
      setError('Elige la fecha y la hora del sorteo');
      return;
    }
    // El input da hora local; Date la interpreta así y toISOString la pasa a UTC.
    const date = new Date(schedule);
    if (Number.isNaN(date.getTime())) {
      setError('La fecha no es válida');
      return;
    }
    run(() => api.setSchedule(date.toISOString()));
  }

  return (
    <section className="card card--admin">
      <h2>Panel del organizador</h2>

      {group.drawnAt ? (
        <>
          <p className="muted small">
            Sorteo hecho el {formatLocal(group.drawnAt)}
            {group.autoDrawStatus?.ok ? ' (automático)' : ''}.
          </p>
          <p className="alert alert--info">
            🔒 Ni tú puedes ver las parejas. Lo único que sabes es quién ya abrió la suya:{' '}
            <strong>
              {group.revealedCount} de {group.memberCount}
            </strong>
            .
          </p>
          <button
            className="btn btn--ghost"
            type="button"
            disabled={busy || group.revealedCount > 0}
            title={
              group.revealedCount > 0
                ? 'Ya hay gente que vio su resultado: reiniciar sería injusto'
                : undefined
            }
            onClick={() => {
              if (confirm('¿Reiniciar el sorteo? Solo se puede si nadie vio su resultado.')) {
                run(api.resetDraw);
              }
            }}
          >
            Reiniciar el sorteo
          </button>
        </>
      ) : (
        <>
          <div className="exclusions">
            <h3>Quién no debe sacar a quién</h3>
            <p className="muted small">
              Para parejas, hermanos o dos que no se llevan bien. El sorteo respeta estos pares
              en ambos sentidos.
            </p>
            <div className="exclusions__form">
              <select value={pairA} onChange={(e) => setPairA(e.target.value)}>
                <option value="">Participante…</option>
                {group.members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <span className="muted">↮</span>
              <select value={pairB} onChange={(e) => setPairB(e.target.value)}>
                <option value="">Participante…</option>
                {group.members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <button className="btn btn--small" type="button" onClick={addExclusion} disabled={busy}>
                Añadir
              </button>
            </div>
            {group.exclusions.length > 0 ? (
              <ul className="chips">
                {group.exclusions.map(([a, b], i) => (
                  <li key={`${a}-${b}`} className="chip">
                    {nameOf(a)} ↮ {nameOf(b)}
                    <button type="button" aria-label="Quitar exclusión" onClick={() => removeExclusion(i)}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="schedule">
            <h3>Sorteo automático</h3>
            {group.drawAt ? (
              <>
                <p className="alert alert--info">
                  Programado para el <strong>{formatLocal(group.drawAt)}</strong>. Todos ven el
                  contador en su propia hora.
                </p>
                <div className="row">
                  <button
                    className="btn btn--small btn--ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => api.setSchedule(null)).then((ok) => ok && setSchedule(''))}
                  >
                    Cancelar programación
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted small">
                  Ponle fecha y hora y el sorteo se hace solo, aunque nadie esté conectado.
                  Lo escribes en tu hora local ({localZoneLabel()}).
                </p>
                {group.autoDrawStatus && !group.autoDrawStatus.ok ? (
                  <p className="alert alert--warn">{group.autoDrawStatus.error}</p>
                ) : null}
                <div className="row">
                  <input
                    type="datetime-local"
                    value={schedule}
                    min={minValue}
                    onChange={(e) => setSchedule(e.target.value)}
                  />
                  <button className="btn btn--small" type="button" onClick={saveSchedule} disabled={busy}>
                    Programar
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            className="btn btn--primary btn--big"
            type="button"
            disabled={busy || group.memberCount < 3}
            onClick={() => {
              if (confirm('¿Hacer el sorteo ahora? Después nadie más podrá unirse al grupo.')) {
                run(api.draw);
              }
            }}
          >
            {group.memberCount < 3 ? 'Se necesitan 3 participantes' : '🎲 Sortear ahora'}
          </button>
        </>
      )}

      {error ? <p className="alert alert--error">{error}</p> : null}
    </section>
  );
}
