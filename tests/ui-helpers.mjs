/**
 * Utilidades para los tests de navegador.
 *
 * Los campos se llenan con el setter nativo + un evento `input` en vez de
 * simular teclas: en headless, después de enviar un formulario, Chrome se queda
 * con el teclado (ni siquiera un input creado a mano fuera de React recibe
 * teclas) y el test falla por algo que no tiene que ver con la aplicación.
 * Este camino dispara el mismo onChange de React, de forma determinista.
 */
export async function setField(page, label, value) {
  const ok = await page.$$eval('.field', (fields, [label, value]) => {
    const campo = fields.find((f) => f.querySelector('.field__label')?.textContent.trim() === label);
    const el = campo?.querySelector('input, textarea');
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, [label, value]);
  if (!ok) throw new Error(`campo no encontrado: ${label}`);
}

/** Igual, para un <textarea> suelto (la lista de deseos no está dentro de .field). */
export async function setTextarea(page, selector, value) {
  await page.$eval(selector, (el, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

export async function clickText(page, texto, espera = 700) {
  const ok = await page.$$eval('button', (bs, t) => {
    const b = bs.find((x) => x.textContent.trim() === t) ?? bs.find((x) => x.textContent.trim().includes(t));
    if (!b) return false;
    b.click();
    return true;
  }, texto);
  if (!ok) throw new Error(`botón no encontrado: ${texto}`);
  await new Promise((r) => setTimeout(r, espera));
}

export const textOf = (page, sel) => page.$eval(sel, (n) => n.textContent.trim()).catch(() => null);
