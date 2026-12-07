import assert from 'node:assert/strict';

const { drawAssignments } = await import(new URL('../backend/src/draw.js', import.meta.url).href);

const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
const VUELTAS = 2000;

// 1. Sin exclusiones: nadie se saca a sí mismo y cada quien recibe exactamente un regalo.
for (let i = 0; i < VUELTAS; i += 1) {
  const r = drawAssignments(ids);
  assert.equal(Object.keys(r).length, ids.length, 'falta alguien por regalar');
  assert.equal(new Set(Object.values(r)).size, ids.length, 'alguien recibe dos regalos');
  assert.ok(ids.every((id) => r[id] !== id), 'alguien se sacó a sí mismo');
}

// 2. Con exclusiones: dos parejas que no deben tocarse.
const exclusiones = [['a', 'b'], ['c', 'd']];
for (let i = 0; i < VUELTAS; i += 1) {
  const r = drawAssignments(ids, exclusiones);
  assert.ok(r, 'no encontró solución existiendo una');
  for (const [x, y] of exclusiones) {
    assert.notEqual(r[x], y, `exclusión ${x}↮${y} violada`);
    assert.notEqual(r[y], x, `exclusión ${x}↮${y} violada`);
  }
}

// 3. Casos sin solución: lo dice en vez de colgarse.
assert.equal(drawAssignments(['a', 'b', 'c'], [['a', 'b'], ['a', 'c']]), null, 'debió ser imposible');
assert.equal(drawAssignments(['a', 'b']), null, 'con 2 participantes no hay sorteo');

// 4. El resultado varía: no colapsa siempre al mismo emparejamiento.
const variantes = new Set();
for (let i = 0; i < 300; i += 1) variantes.add(JSON.stringify(drawAssignments(ids)));
assert.ok(variantes.size > 50, `poca variedad: solo ${variantes.size} resultados distintos`);

console.log(`== SORTEO OK == ${VUELTAS * 2} sorteos, ${variantes.size}/300 resultados distintos`);
