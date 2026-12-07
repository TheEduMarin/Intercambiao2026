import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import AdminPanel from './AdminPanel.jsx';
import MembersList from './MembersList.jsx';
import RevealCard from './RevealCard.jsx';
import WishlistCard from './WishlistCard.jsx';

export default function GroupScreen({
  me, group, sesiones = [], onChange, onMeChange, onSwitch, onAddGroup, onLogout,
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  // Se enciende cuando el contador llega a cero: el sorteo lo hace el servidor,
  // así que a partir de ahí preguntamos más seguido hasta que aparezca el resultado.
  const [dueNow, setDueNow] = useState(false);

  const handleDue = useCallback(() => setDueNow(true), []);

  // Mientras no se sorteó, el grupo cambia (gente que se une): refrescamos cada tanto.
  useEffect(() => {
    if (group.drawnAt) return undefined;
    const id = setInterval(() => {
      api
        .group()
        .then((data) => onChange(data.group))
        .catch(() => {});
    }, dueNow ? 3000 : 10000);
    return () => clearInterval(id);
  }, [group.drawnAt, dueNow, onChange]);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(group.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('No se pudo copiar, anótalo a mano');
    }
  }

  async function removeMember(member) {
    if (!confirm(`¿Sacar a ${member.name} del grupo?`)) return;
    try {
      const data = await api.removeMember(member.id);
      onChange(data.group);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="layout">
      <header className="topbar">
        <div>
          <h1>{group.name}</h1>
          <p className="muted small">
            Hola, {me.name}
            {me.isAdmin ? ' · organizador' : ''}
          </p>
        </div>
        <div className="row">
          {sesiones.length > 1 ? (
            <label className="switcher">
              <span className="switcher__label">cambiar de grupo</span>
              <select
                value={group.code}
                onChange={(e) => {
                  setError('');
                  Promise.resolve(onSwitch(e.target.value)).catch((err) => setError(err.message));
                }}
              >
                {sesiones.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                    {s.isAdmin ? ' (organizas)' : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button className="code" type="button" onClick={copyCode} title="Copiar el código">
            <span className="code__label">código</span>
            <span className="code__value">{group.code}</span>
            <span className="code__hint">{copied ? '¡copiado!' : 'copiar'}</span>
          </button>
          <button className="btn btn--ghost btn--small" type="button" onClick={onAddGroup}>
            + Otro grupo
          </button>
          <button
            className="btn btn--ghost btn--small"
            type="button"
            onClick={() => onLogout(false)}
            title={sesiones.length > 1 ? 'Cierra solo este grupo' : undefined}
          >
            {sesiones.length > 1 ? 'Salir de este' : 'Salir'}
          </button>
          {sesiones.length > 1 ? (
            <button className="linklike small" type="button" onClick={() => onLogout(true)}>
              salir de todos
            </button>
          ) : null}
        </div>
      </header>

      {group.budget || group.exchangeDate || group.description ? (
        <section className="card card--meta">
          {group.budget ? <p><strong>Presupuesto:</strong> {group.budget}</p> : null}
          {group.exchangeDate ? <p><strong>Intercambio:</strong> {group.exchangeDate}</p> : null}
          {group.description ? <p className="muted">{group.description}</p> : null}
        </section>
      ) : null}

      {error ? <p className="alert alert--error">{error}</p> : null}

      <div className="grid">
        <div className="grid__col">
          <RevealCard group={group} onDue={handleDue} />
          <WishlistCard me={me} onMeChange={onMeChange} />
        </div>
        <div className="grid__col">
          <MembersList group={group} canManage={me.isAdmin && !group.drawnAt} onRemove={removeMember} />
          {me.isAdmin ? <AdminPanel group={group} onChange={onChange} /> : null}
        </div>
      </div>
    </div>
  );
}
