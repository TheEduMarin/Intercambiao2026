import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import AuthScreen from './components/AuthScreen.jsx';
import GroupScreen from './components/GroupScreen.jsx';
import Legal from './components/Legal.jsx';

export default function App() {
  // session = { me, group, sesiones } o null si no hay ninguna sesión abierta
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [legalOpen, setLegalOpen] = useState(false);
  const [bloqueo, setBloqueo] = useState(null); // { mensaje, ip } si el API rechaza la región
  // Cuando se quiere entrar a otro grupo sin cerrar el actual.
  const [agregando, setAgregando] = useState(false);

  const aplicar = useCallback((data) => {
    setSession(data?.me ? { me: data.me, group: data.group, sesiones: data.sesiones ?? [] } : null);
  }, []);

  // Al cargar preguntamos si la cookie de sesión sigue viva.
  useEffect(() => {
    api
      .me()
      .then((data) => aplicar(data.authenticated ? data : null))
      .catch((err) => {
        if (err.code === 'fuera_de_region') setBloqueo({ mensaje: err.message, ip: err.ip });
        setSession(null);
      })
      .finally(() => setLoading(false));
  }, [aplicar]);

  const handleGroupChange = useCallback((group) => setSession((s) => ({ ...s, group })), []);
  const handleMeChange = useCallback((me) => setSession((s) => ({ ...s, me })), []);

  const handleSwitch = useCallback(async (code) => {
    aplicar(await api.switchGroup(code));
  }, [aplicar]);

  const handleLogout = useCallback(async (todas = false) => {
    const resultado = await api.logout(todas).catch(() => ({ sesiones: [] }));
    // Si queda algún otro grupo abierto, el servidor ya dejó uno activo.
    if (resultado?.sesiones?.length) aplicar(await api.me());
    else setSession(null);
  }, [aplicar]);

  const handleNuevaSesion = useCallback((data) => {
    aplicar(data);
    setAgregando(false);
  }, [aplicar]);

  if (loading) {
    return (
      <main className="app app--center">
        <p className="muted">Cargando…</p>
      </main>
    );
  }

  if (bloqueo) {
    return (
      <main className="app app--center">
        <section className="card card--auth card--waiting">
          <span className="hero__emoji" aria-hidden="true">🌎</span>
          <h1>No disponible desde aquí</h1>
          <p className="muted">{bloqueo.mensaje}</p>
          {bloqueo.ip ? <p className="muted small">Tu IP: <code>{bloqueo.ip}</code></p> : null}
        </section>
      </main>
    );
  }

  const mostrarAuth = !session || agregando;

  return (
    <main className={mostrarAuth ? 'app app--center' : 'app'}>
      {mostrarAuth ? (
        <AuthScreen
          onSession={handleNuevaSesion}
          onShowLegal={() => setLegalOpen(true)}
          onCancel={agregando ? () => setAgregando(false) : undefined}
        />
      ) : (
        <GroupScreen
          me={session.me}
          group={session.group}
          sesiones={session.sesiones}
          onChange={handleGroupChange}
          onMeChange={handleMeChange}
          onSwitch={handleSwitch}
          onAddGroup={() => setAgregando(true)}
          onLogout={handleLogout}
        />
      )}
      <footer className="footer">
        🎄 Amigo Secreto · hecho entre amigos ·{' '}
        <button className="linklike" type="button" onClick={() => setLegalOpen(true)}>
          Privacidad y condiciones
        </button>
      </footer>
      <Legal open={legalOpen} onClose={() => setLegalOpen(false)} />
    </main>
  );
}
