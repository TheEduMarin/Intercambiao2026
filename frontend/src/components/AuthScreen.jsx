import { useState } from 'react';
import { api } from '../api.js';
import Field from './Field.jsx';

const TABS = [
  { id: 'join', label: 'Tengo un código' },
  { id: 'create', label: 'Crear grupo' },
  { id: 'login', label: 'Ya me registré' },
];

export default function AuthScreen({ onSession, onShowLegal, onCancel }) {
  const agregando = Boolean(onCancel); // se abrió desde dentro, para sumar otro grupo
  const [tab, setTab] = useState('join');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Un solo estado para los tres formularios: comparten nombre, PIN y código.
  const [form, setForm] = useState({
    code: '',
    name: '',
    pin: '',
    groupName: '',
    description: '',
    budget: '',
    exchangeDate: '',
  });

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await (tab === 'create'
        ? api.createGroup({
            groupName: form.groupName,
            yourName: form.name,
            pin: form.pin,
            description: form.description,
            budget: form.budget,
            exchangeDate: form.exchangeDate,
          })
        : tab === 'join'
          ? api.joinGroup({ code: form.code, name: form.name, pin: form.pin })
          : api.login({ code: form.code, name: form.name, pin: form.pin }));
      onSession(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card card--auth">
      <header className="hero">
        <span className="hero__emoji" aria-hidden="true">🎁</span>
        <h1>{agregando ? 'Entrar a otro grupo' : 'Amigo Secreto'}</h1>
        <p className="muted">
          {agregando
            ? 'No cierra el grupo en el que ya estás: vas a poder cambiar entre los dos.'
            : 'Un código para el grupo, un PIN para cada uno y el sorteo lo hace la computadora.'}
        </p>
      </header>

      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`tabs__btn ${tab === t.id ? 'is-active' : ''}`}
            onClick={() => {
              setTab(t.id);
              setError('');
            }}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* autoComplete off en el formulario entero: son datos de un grupo, no credenciales
          guardables, y el desplegable de Chrome tapaba los campos. */}
      <form className="form" onSubmit={submit} autoComplete="off">
        {tab === 'create' ? (
          <>
            <Field label="Nombre del grupo">
              <input
                value={form.groupName}
                onChange={set('groupName')}
                placeholder="Navidad 2026"
                maxLength={60}
                autoComplete="off"
                required
              />
            </Field>
            <div className="form__row">
              <Field label="Presupuesto" hint="Opcional">
                <input value={form.budget} onChange={set('budget')} placeholder="150 Bs" maxLength={40} />
              </Field>
              <Field label="Fecha del intercambio" hint="Opcional">
                <input value={form.exchangeDate} onChange={set('exchangeDate')} placeholder="24/12/2026" maxLength={40} />
              </Field>
            </div>
            <Field label="Reglas o notas" hint="Opcional, lo ven todos">
              <textarea value={form.description} onChange={set('description')} rows={2} maxLength={300} placeholder="Nada de calcetines 🧦" />
            </Field>
          </>
        ) : (
          <Field label="Código del grupo" hint="Los 6 caracteres que compartió el organizador">
            <input
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
              placeholder="ABC123"
              maxLength={6}
              className="input--code"
              autoComplete="off"
              required
            />
          </Field>
        )}

        <Field label="Tu nombre" hint={tab === 'login' ? 'El mismo con el que te uniste' : 'Como te conocen en el grupo'}>
          <input
              value={form.name}
              onChange={set('name')}
              placeholder="Ej. Sofi"
              maxLength={30}
              autoComplete="off"
              required
            />
        </Field>

        <Field label="Tu PIN" hint="4 a 8 dígitos. Es tu contraseña, no la compartas">
          <input
            value={form.pin}
            onChange={(e) => setForm((f) => ({ ...f, pin: e.target.value.replace(/\D/g, '') }))}
            type="password"
            inputMode="numeric"
            autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
            placeholder="••••"
            maxLength={8}
            required
          />
        </Field>

        {error ? <p className="alert alert--error">{error}</p> : null}

        <p className="muted small legal__notice">
          {tab === 'login' ? 'Al entrar' : tab === 'create' ? 'Al crear el grupo' : 'Al unirte'} aceptas el{' '}
          <button className="linklike" type="button" onClick={onShowLegal}>
            aviso de privacidad y las condiciones de uso
          </button>
          . No pedimos correo ni datos personales.
        </p>

        {agregando ? (
          <button className="btn btn--ghost" type="button" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
        ) : null}

        <button className="btn btn--primary" type="submit" disabled={busy}>
          {busy
            ? 'Un momento…'
            : tab === 'create'
              ? 'Crear el grupo'
              : tab === 'join'
                ? 'Unirme al grupo'
                : 'Entrar'}
        </button>
      </form>
    </section>
  );
}
