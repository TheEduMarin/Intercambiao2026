import { useState } from 'react';
import { api } from '../api.js';

export default function WishlistCard({ me, onMeChange }) {
  const [value, setValue] = useState(me.wishlist ?? '');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = value !== (me.wishlist ?? '');

  async function save() {
    setBusy(true);
    setStatus('');
    try {
      const data = await api.updateWishlist(value);
      onMeChange(data.me);
      setStatus('Guardado ✓');
    } catch (err) {
      setStatus(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>Tu lista de deseos</h2>
      <p className="muted small">
        Solo la ve quien te saque en el sorteo. Ideas, tallas, colores, lo que sea.
      </p>
      <textarea
        rows={4}
        maxLength={500}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Libros de ciencia ficción, café en grano, cualquier cosa de plantas…"
      />
      <div className="card__actions">
        <span className="muted small">{value.length}/500</span>
        <div className="row">
          {status ? <span className="muted small">{status}</span> : null}
          <button className="btn" type="button" onClick={save} disabled={busy || !dirty}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </section>
  );
}
