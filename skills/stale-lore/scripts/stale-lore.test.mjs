import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as modulo from './stale-lore.mjs';
const { buscaRastroCapacidad, informeStaleLore, leeCapacidadesCentrales } = modulo;

const kit = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
function arbol(t, archivos = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'stale-lore-')); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  for (const [ruta, texto] of Object.entries(archivos)) { mkdirSync(dirname(join(raiz, ruta)), { recursive: true }); writeFileSync(join(raiz, ruta), texto); }
  return raiz;
}
const de = (informe, capacidad) => informe.evaluadas.find((x) => x.capacidad === capacidad);
const huella = (raiz) => { const h = createHash('sha256'); for (const rel of readdirSync(raiz, { recursive: true }).map(String).sort()) { h.update(rel); const p = join(raiz, rel); if (statSync(p).isFile()) h.update(readFileSync(p)); } return h.digest('hex'); };
const recibo = (sweepType) => ({ '.lore-mycelium': `${JSON.stringify({ version: 2, digest: 'a'.repeat(64), alwaysOnBytes: 10, sweepType, approval: 'none' })}\n` });
const operacion = (id) => `# Estado\n\n<!-- vespi:operacion ${id} -->\n### Operacion ${id}\n\n\`\`\`json\n${JSON.stringify({ id, state: 'prepared', working_goal: 'Prueba', checkpoints: [{ id: 'R1-genesis', at: '2026-11-28T12:00:00.000Z', note: 'iniciado', validity: {} }] }, null, 2)}\n\`\`\`\n<!-- /vespi:operacion ${id} -->\n`;

test('el informe no escribe en ninguna de las dos raíces, ni en las skills del kit', (t) => {
  const mio = arbol(t, { 'CHANGELOG.md': '# Cambios\n', 'FASES.md': '# F\n', ...recibo('full') }), publicado = arbol(t, { 'skills/use-lore/SKILL.md': 'x', 'skills/create-bot/SKILL.md': 'x', 'CHANGELOG.md': '# Cambios\n' });
  const antes = [huella(publicado), huella(mio)]; assert.equal(informeStaleLore({ kit: publicado, arbol: mio }).evaluadas.length, 2);
  assert.deepEqual([huella(publicado), huella(mio)], antes);
});

test('con una sola raíz no informa y dice cuál falta', (t) => {
  const mio = arbol(t);
  assert.deepEqual(informeStaleLore({ kit }), { evaluadas: [], falta: 'arbol' }); assert.deepEqual(informeStaleLore({ arbol: mio }), { evaluadas: [], falta: 'kit' });
  assert.equal(informeStaleLore({ kit: mio, arbol: mio }).falta, 'kit', 'una carpeta sin skills no es el kit'); assert.equal(informeStaleLore({ kit, arbol: join(mio, 'no-existe') }).falta, 'arbol'); assert.equal(informeStaleLore().falta, 'kit');
});

test('las capacidades salen del kit y el rastro, del árbol de la persona', (t) => {
  const r = informeStaleLore({ kit, arbol: arbol(t, { 'lore/x.md': '**Pista:** algo\n' }) });
  assert.equal(r.falta, undefined); assert.equal(r.evaluadas.length, 9); assert.equal(de(r, 'save-to-lore').encontrado, true); assert.equal(de(r, 'use-lore').encontrado, false); assert.equal(de(r, 'use-lore').sinDetector, false);
  assert.deepEqual(leeCapacidadesCentrales(arbol(t, { 'skills/nueva-inventada/SKILL.md': 'x', 'skills/sin-archivo/otro.md': 'x' })), ['nueva-inventada']);
  assert.deepEqual(leeCapacidadesCentrales(arbol(t)), []);
});

test('el módulo no exporta nada que retire, marque ni cuente días', () => assert.deepEqual(Object.keys(modulo).sort(), ['buscaRastroCapacidad', 'informeStaleLore', 'leeCapacidadesCentrales']));

test('un bot con cualquiera de los dos contratos está ejercido', (t) => {
  for (const contrato of ['AGENTS.md', 'CLAUDE.md']) assert.equal(buscaRastroCapacidad('create-bot', arbol(t, { [contrato]: '# B\n', 'lore/x.md': 'x', 'canon/y.md': 'y' })).encontrado, true, contrato);
  assert.equal(buscaRastroCapacidad('create-bot', arbol(t, { 'lore/x.md': 'x', 'canon/y.md': 'y' })).encontrado, false);
});

test('un recibo que nadie barrió no prueba el uso de transmute-lore; uno completo o una cristalización, sí', (t) => {
  for (const tipo of ['structural', 'bootstrap']) assert.equal(buscaRastroCapacidad('transmute-lore', arbol(t, recibo(tipo))).encontrado, false, tipo);
  assert.deepEqual(buscaRastroCapacidad('transmute-lore', arbol(t, recibo('full'))).fuentes, ['mycelium:full']);
  assert.deepEqual(buscaRastroCapacidad('transmute-lore', arbol(t, { 'cristalizaciones/a.md': 'x' })).fuentes, ['cristalizaciones']);
});

test('un Lore en inglés con su línea de evidencia cuenta para save-to-lore; un ejemplo cercado, no', (t) => {
  assert.equal(buscaRastroCapacidad('save-to-lore', arbol(t, { 'lore/m.md': '## A clue\n\nText.\n\nevidencia: ../notes/case.md\n' })).encontrado, true);
  assert.equal(buscaRastroCapacidad('save-to-lore', arbol(t, { 'lore/m.md': '## A clue\n\n```\nevidencia: ../notes/case.md\n```\n' })).encontrado, false);
});

test('lo que no tiene detector se dice, y no pasa por falta de uso', (t) => {
  const r = informeStaleLore({ kit, arbol: arbol(t, { 'specs/acuerdo.md': '# Acuerdo de algo\n' }) });
  for (const capacidad of ['brainstorming-lore', 'create-project', 'stale-lore']) assert.deepEqual(de(r, capacidad), { capacidad, encontrado: false, fuentes: [], sinDetector: true });
  assert.equal(buscaRastroCapacidad('inventada', arbol(t)).sinDetector, true);
});

test('una mención en FASES.md no cuenta como uso', (t) => {
  const r = informeStaleLore({ kit, arbol: arbol(t, { 'FASES.md': '# Estado\n\nPendiente: revisar use-lore, save-to-lore y create-bot.\n' }) });
  for (const capacidad of ['use-lore', 'save-to-lore', 'create-bot', 'vespi']) assert.equal(de(r, capacidad).encontrado, false, capacidad);
});

test('una operación legible cuenta para vespi, viva en OPERACIONES.md o en FASES.md; un recibo del núcleo también', (t) => {
  for (const archivo of ['OPERACIONES.md', 'FASES.md']) assert.deepEqual(buscaRastroCapacidad('vespi', arbol(t, { [archivo]: operacion('op-prueba-1') })).fuentes, ['operacion:op-prueba-1'], archivo);
  const terminada = operacion('op-prueba-2').replace('"state": "prepared"', '"state": "closed"').replace(/,\s*"checkpoints": \[[\s\S]*?\n {2}\]/, '');
  assert.ok(!terminada.includes('checkpoints'), 'una terminada se guarda sin ellos');
  assert.deepEqual(buscaRastroCapacidad('vespi', arbol(t, { 'OPERACIONES.md': `${operacion('op-prueba-1')}${terminada.replace('# Estado', '')}` })).fuentes, ['operacion:op-prueba-1', 'operacion:op-prueba-2']);
  assert.equal(buscaRastroCapacidad('vespi', arbol(t, { 'OPERACIONES.md': operacion('op-prueba-1').replace('"state": "prepared"', '"state": ') })).sinDetector, true, 'una ilegible no es falta de uso');
  assert.deepEqual(buscaRastroCapacidad('vespi', arbol(t, { '.lore/receipts/vespi.json': '[]' })).fuentes, ['recibos:kernel']);
  assert.equal(buscaRastroCapacidad('vespi', arbol(t)).sinDetector, true);
});

test('la tabla de la skill nombra las nueve capacidades y dice sin detector donde el código no tiene', (t) => {
  const skill = readFileSync(join(kit, 'skills', 'stale-lore', 'SKILL.md'), 'utf8'), filas = [...skill.matchAll(/^\| `([a-z-]+)` \| (.+) \|$/gm)].map(([, nombre, que]) => [nombre, /^\*\*no detector/.test(que)]);
  assert.deepEqual(filas.map(([nombre]) => nombre).sort(), leeCapacidadesCentrales(kit));
  const r = informeStaleLore({ kit, arbol: arbol(t, { 'FASES.md': '# F\n' }) });
  for (const [nombre, sinDetector] of filas) assert.equal(de(r, nombre).sinDetector, sinDetector, nombre);
  assert.doesNotMatch(skill, /marcaEjercido|ejecutaRetiro|kernel 0\.1|umbralDias|7 days/);
});
