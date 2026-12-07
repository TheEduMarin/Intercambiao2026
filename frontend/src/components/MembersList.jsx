export default function MembersList({ group, canManage, onRemove }) {
  return (
    <section className="card">
      <h2>
        Participantes <span className="pill">{group.memberCount}</span>
      </h2>
      <ul className="members">
        {group.members.map((m) => (
          // Solo el organizador recibe ids; para los demás el nombre es único en el grupo.
          <li key={m.id ?? m.name} className="members__item">
            <span className="members__avatar" aria-hidden="true">
              {m.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="members__name">
              {m.name}
              {m.isYou ? <span className="badge badge--you">tú</span> : null}
              {m.isAdmin ? <span className="badge">organizador</span> : null}
              {m.hasWishlist ? <span className="badge badge--soft">con lista</span> : null}
              {group.drawnAt && m.hasRevealed ? <span className="badge badge--soft">ya vio</span> : null}
            </span>
            {canManage && !m.isAdmin ? (
              <button
                className="btn btn--ghost btn--small"
                type="button"
                onClick={() => onRemove(m)}
                title={`Sacar a ${m.name} del grupo`}
              >
                Sacar
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
