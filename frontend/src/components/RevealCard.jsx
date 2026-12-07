import { useState } from 'react';
import { api } from '../api.js';
import Countdown from './Countdown.jsx';

export default function RevealCard({ group, onDue }) {
  const [state, setState] = useState('idle'); // idle | loading | revealed
  const [receiver, setReceiver] = useState(null);
  const [error, setError] = useState('');

  async function reveal() {
    setError('');
    setState('loading');
    try {
      const data = await api.assignment();
      if (!data.drawn) {
        setError('El sorteo todavía no se hizo');
        setState('idle');
        return;
      }
      setReceiver(data.receiver);
      setState('revealed');
    } catch (err) {
      setError(err.message);
      setState('idle');
    }
  }

  if (!group.drawnAt) {
    const faltan = Math.max(0, 3 - group.memberCount);
    return (
      <section className="card card--waiting">
        <h2>Esperando el sorteo</h2>
        {group.drawAt ? (
          <Countdown target={group.drawAt} onElapsed={onDue} />
        ) : (
          <p className="muted">
            {group.memberCount} participante{group.memberCount === 1 ? '' : 's'} hasta ahora.
            {faltan > 0
              ? ` Faltan ${faltan} para poder sortear.`
              : ' El organizador ya puede hacer el sorteo.'}
          </p>
        )}
        {group.autoDrawStatus && !group.autoDrawStatus.ok ? (
          <p className="alert alert--warn">{group.autoDrawStatus.error}</p>
        ) : null}
        <p className="muted small">Mientras tanto, llena tu lista de deseos 👇</p>
      </section>
    );
  }

  if (state === 'revealed') {
    return (
      <section className="card card--reveal is-open">
        <p className="reveal__label">Te toca regalarle a</p>
        <p className="reveal__name">{receiver.name}</p>
        {receiver.wishlist ? (
          <div className="reveal__wishlist">
            <span className="reveal__wishlist-label">Su lista de deseos</span>
            <p>{receiver.wishlist}</p>
          </div>
        ) : (
          <p className="muted small">Todavía no escribió su lista de deseos.</p>
        )}
        <p className="muted small">Guárdalo bien: nadie más puede ver esto. 🤫</p>
      </section>
    );
  }

  return (
    <section className="card card--reveal">
      <p className="reveal__label">El sorteo ya está hecho</p>
      <p className="muted">Asegúrate de que nadie esté mirando tu pantalla.</p>
      {error ? <p className="alert alert--error">{error}</p> : null}
      <button className="btn btn--primary btn--big" type="button" onClick={reveal} disabled={state === 'loading'}>
        {state === 'loading' ? 'Abriendo…' : '🎁 Ver a quién me toca'}
      </button>
    </section>
  );
}
