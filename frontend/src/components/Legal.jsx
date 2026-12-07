import { useEffect, useRef } from 'react';

/**
 * Aviso de privacidad y condiciones de uso.
 * Dice lo que de verdad hace la app, sin promesas que no podemos cumplir:
 * los datos viven en el servidor donde esté desplegada, sin cifrado en reposo.
 */
export default function Legal({ open, onClose }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="legal"
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="legal__body">
        <header className="legal__header">
          <h2>Privacidad y condiciones de uso</h2>
          <button className="btn btn--small btn--ghost" type="button" onClick={onClose} aria-label="Cerrar">
            ×
          </button>
        </header>

        <h3>Qué guardamos</h3>
        <ul>
          <li>El <strong>nombre o apodo</strong> que elijas para el grupo. No pedimos tu nombre real.</li>
          <li>Tu <strong>PIN, nunca en claro</strong>: se guarda solo un hash (scrypt con sal) del que no se puede volver atrás.</li>
          <li>Tu <strong>lista de deseos</strong> y los datos del grupo (nombre, presupuesto, fecha, notas).</li>
          <li>El <strong>resultado del sorteo</strong> y la marca de si ya lo abriste.</li>
        </ul>

        <h3>Qué no pedimos</h3>
        <p>
          Ni correo, ni teléfono, ni documento, ni datos de pago. No hay analítica, ni
          publicidad, ni cookies de rastreo: la única cookie es la de tu sesión.
        </p>

        <h3>Quién ve qué</h3>
        <ul>
          <li>Tu lista de deseos la ve <strong>solo quien te saque</strong> en el sorteo.</li>
          <li>
            A quién le regalas <strong>no lo ve nadie más</strong>, tampoco el organizador.
            Lo único que el organizador ve es <em>quién ya abrió</em> su resultado, nunca cuál.
          </li>
          <li>Los demás participantes solo ven la lista de nombres del grupo.</li>
        </ul>

        <h3>Dónde viven los datos y cuánto duran</h3>
        <p>
          En el servidor donde esté desplegada esta app, en un archivo, <strong>sin cifrado
          en reposo</strong>: quien administre ese servidor puede leerlos. No se comparten
          con terceros. Los grupos se <strong>borran automáticamente a los 90 días</strong> de
          creados, con todo lo que contienen.
        </p>

        <h3>Recomendaciones</h3>
        <ul>
          <li>Usa un PIN <strong>que no uses en ningún otro lado</strong> (ni el de tu tarjeta).</li>
          <li>No escribas datos personales de otras personas en tu lista de deseos.</li>
          <li>Comparte el código del grupo solo con quienes participan.</li>
        </ul>

        <h3>Condiciones de uso</h3>
        <ul>
          <li>
            Es un proyecto personal, sin fines comerciales, ofrecido <strong>tal cual</strong> y
            sin garantías: puede fallar, reiniciarse o perder datos sin aviso.
          </li>
          <li>Está pensado para un intercambio de regalos entre personas que se conocen.</li>
          <li>No lo uses para información sensible ni para nada ilegal.</li>
          <li>El organizador decide a quién invita y es responsable de su grupo.</li>
          <li>Si algo te incomoda, pídele al organizador que te saque del grupo.</li>
        </ul>

        <footer className="legal__footer">
          <button className="btn btn--primary" type="button" onClick={onClose}>Entendido</button>
        </footer>
      </div>
    </dialog>
  );
}
