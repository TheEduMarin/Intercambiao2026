import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amigo-sched-'));
process.env.DATA_DIR = dir; // db.js lee DATA_DIR al importarse

const BACK = new URL('../backend/src/', import.meta.url).href;
const db = await import(`${BACK}db.js`);
const { runDueDraws } = await import(`${BACK}scheduler.js`);

const member = (id) => ({ id, name: id, pinHash: 'x', wishlist: '', revealedAt: null });
const group = (id, ids, drawAt, exclusions = []) => ({
  id, code: id, name: id, members: ids.map(member), exclusions,
  assignments: {}, drawnAt: null, drawAt, autoDrawStatus: null,
});

const pasado = new Date(Date.now() - 1000).toISOString();
const futuro = new Date(Date.now() + 3600_000).toISOString();

await db.write((data) => {
  data.groups.g1 = group('g1', ['a', 'b', 'c', 'd'], pasado, [['a', 'b']]);
  data.groups.g2 = group('g2', ['a', 'b'], pasado);                       // falta gente
  data.groups.g3 = group('g3', ['a', 'b', 'c'], pasado, [['a','b'],['a','c']]); // imposible
  data.groups.g4 = group('g4', ['a', 'b', 'c'], futuro);                  // todavía no toca
  data.groups.g5 = group('g5', ['a', 'b', 'c'], null);                    // sin programar
});

const hechos = await runDueDraws();
const { groups } = await db.read();

// g1: se sortea, respeta la exclusión y limpia la programación
assert.equal(hechos, 1);
assert.ok(groups.g1.drawnAt, 'g1 debió sortearse');
assert.equal(groups.g1.drawAt, null, 'g1 debió limpiar drawAt');
assert.equal(groups.g1.autoDrawStatus.ok, true);
assert.equal(Object.keys(groups.g1.assignments).length, 4);
assert.ok(groups.g1.assignments.a !== 'b' && groups.g1.assignments.b !== 'a', 'exclusión violada');
assert.ok(['a','b','c','d'].every((x) => groups.g1.assignments[x] !== x), 'auto-asignación');

// g2 y g3: no se sortean y dejan el motivo escrito
for (const [id, frag] of [['g2', 'participantes'], ['g3', 'exclusiones']]) {
  assert.equal(groups[id].drawnAt, null, `${id} no debió sortearse`);
  assert.equal(groups[id].autoDrawStatus.ok, false);
  assert.match(groups[id].autoDrawStatus.error, new RegExp(frag));
  assert.equal(groups[id].drawAt, null, `${id} debió cancelar la programación`);
}

// g4 y g5: intactos
assert.equal(groups.g4.drawnAt, null);
assert.equal(groups.g4.drawAt, futuro, 'g4 no debía tocarse');
assert.equal(groups.g5.drawnAt, null);

// correr de nuevo no debe repetir nada
assert.equal(await runDueDraws(), 0, 'segunda pasada no debe sortear otra vez');

// el resultado sobrevive al reinicio del proceso (está en disco)
const guardado = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
assert.deepEqual(guardado.groups.g1.assignments, groups.g1.assignments);

fs.rmSync(dir, { recursive: true, force: true });
console.log('== SCHEDULER OK ==', { sorteado: groups.g1.assignments, g2: groups.g2.autoDrawStatus.error, g3: groups.g3.autoDrawStatus.error });
