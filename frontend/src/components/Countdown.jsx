import { useEffect, useRef, useState } from 'react';

// La app está en español, así que la fecha también; la zona horaria sale igual
// del sistema de cada persona, no del idioma del navegador.
const LOCALE = 'es';

/**
 * El servidor guarda el instante del sorteo en UTC; acá lo formateamos con la
 * zona horaria del navegador, así cada participante lo ve en su propia hora.
 */
export function formatLocal(iso) {
  // Ojo: Intl no deja combinar dateStyle/timeStyle con timeZoneName, por eso
  // los campos van uno por uno. El GMT que sale es el del navegador de cada quien.
  return new Intl.DateTimeFormat(LOCALE, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'shortOffset',
  }).format(new Date(iso));
}

export function localZoneLabel() {
  const parts = new Intl.DateTimeFormat(LOCALE, {
    timeZoneName: 'shortOffset',
  }).formatToParts(new Date());
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
}

const UNITS = [
  { label: 'días', ms: 86400000 },
  { label: 'horas', ms: 3600000 },
  { label: 'min', ms: 60000 },
  { label: 'seg', ms: 1000 },
];

function split(remaining) {
  let rest = remaining;
  return UNITS.map((unit) => {
    const value = Math.floor(rest / unit.ms);
    rest -= value * unit.ms;
    return { ...unit, value };
  });
}

export default function Countdown({ target, onElapsed }) {
  const [remaining, setRemaining] = useState(() => new Date(target).getTime() - Date.now());
  const notified = useRef(false);

  useEffect(() => {
    notified.current = false;
    const targetMs = new Date(target).getTime();
    const tick = () => {
      const left = targetMs - Date.now();
      setRemaining(left);
      if (left <= 0 && !notified.current) {
        notified.current = true;
        onElapsed?.();
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target, onElapsed]);

  if (remaining <= 0) {
    return (
      <div className="countdown countdown--due">
        <p className="countdown__due">⏳ ¡Es la hora! Sorteando…</p>
        <p className="muted small">La página se actualiza sola en unos segundos.</p>
      </div>
    );
  }

  const parts = split(remaining);
  // Los días sobran si falta menos de un día: no llenamos la pantalla de ceros.
  const visible = parts[0].value > 0 ? parts : parts.slice(1);

  return (
    <div className="countdown">
      <ul className="countdown__units">
        {visible.map((unit) => (
          <li key={unit.label} className="countdown__unit">
            <span className="countdown__value">{String(unit.value).padStart(2, '0')}</span>
            <span className="countdown__label">{unit.label}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">
        Sorteo automático el {formatLocal(target)} <span className="nowrap">(tu hora)</span>
      </p>
    </div>
  );
}
