import test from 'node:test';
import assert from 'node:assert/strict';
import { tirarCarta, tirarMultiples, listarFuentes, cargarBaraja } from '../skills/vespi/core/card-deck.mjs';
import { attemptWall, createArtifact, saveOperationState, loadOperationState } from '../skills/vespi/core/operation-state.mjs';
import { mkdtemp, cp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('cartas funcionan desde la skill instalada sin scripts externos', async t => {
  const root = await mkdtemp(join(tmpdir(), 'cards-installed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(resolve(import.meta.dirname, '../skills/vespi'), join(root, 'vespi'), { recursive: true });
  const api = await import(pathToFileURL(join(root, 'vespi/core/cards.mjs')));
  assert.equal(typeof api.offerOperationCard, 'function');
});

const decisionPoint = { dimension: 'sequence', options: [{ id: 'a', viable: true, consequence: 'build then check' }, { id: 'b', viable: true, consequence: 'check before build' }] };
test('una tarea iniciada recibe una carta silenciosa registrada, no un prompt para la persona', async () => {
  const api = await import('../skills/vespi/core/cards.mjs');
  const { offerTaskCard } = api;
  assert.equal(typeof offerTaskCard, 'function');
  const started = offerTaskCard({ id: 'task-start', state: 'running', perturbations: [] }, { taskId: 'task-1', semilla: 19 });
  assert.equal(started.perturbations[0].response_status, 'offered');
  assert.equal(Object.hasOwn(started.perturbations[0], 'request'), false);
  assert.equal(started.perturbations[0].silent, true);
  assert.ok(started.perturbations[0].estimated_tokens > 0);
  let op = started;
  for (const taskId of ['task-2', 'task-3']) op = offerTaskCard(op, { taskId, semilla: 19 });
  assert.deepEqual(op.perturbations.map(({ card }) => card.fuente), Array(3).fill('baraja-entre'));
  assert.throws(() => offerTaskCard(op, { taskId: 'task-1' }), /no unsolicited repetition/);
});

test('oferta y respuesta no determinan clase; regla aprobada exige evidencia posterior', async () => {
  const api = await import('../skills/vespi/core/cards.mjs');
  assert.equal(typeof api.offerOperationCard, 'function');
  const initial = { id: 'fixture-op', state: 'running', perturbations: [] };
  const offered = api.offerOperationCard(initial, { decisionPoint, semilla: 19, decisionBefore: 'build then check' });
  const card = offered.perturbations[0];
  assert.equal(card.classification_status, 'pending');
  assert.equal(card.classification, null);
  for (const response of ['accepted', 'declined', 'ignored']) {
    const answered = api.answerOperationCard(offered, { id: card.id, response });
    assert.equal(answered.perturbations[0].classification, null);
    assert.throws(() => api.offerOperationCard(answered, { decisionPoint }), /already offered/i);
  }
  const answered = api.answerOperationCard(offered, { id: card.id, response: 'accepted' });
  const observation = { cardId: card.id, source: 'fixture://observed-decision', by: 'fixture-verifier', at: new Date().toISOString(), decisionBefore: card.decision_before, decisionAfter: 'check before build', kind: 'opening', distinction: 'verify assumptions first', description: 'changed execution order after reading the card' };
  const germen = api.arbitrateOperationCard(answered, { id: card.id, evidence: observation });
  assert.equal(germen.perturbations[0].classification, 'germen');
  const neutral = api.arbitrateOperationCard(answered, { id: card.id, evidence: { ...observation, kind: 'evaluation', decisionAfter: card.decision_before, description: 'evaluated alternatives, retained order' } });
  assert.equal(neutral.perturbations[0].classification, 'neutral');
  const noise = api.arbitrateOperationCard(answered, { id: card.id, evidence: { ...observation, kind: 'friction', disposition: 'reverted', reversalReason: 'unrelated branch delayed the task', decisionAfter: card.decision_before } });
  assert.equal(noise.perturbations[0].classification, 'ruido');
  for (const evidence of [null, { ...observation, cardId: 'other' }, { ...observation, contradictory: true }, { ...observation, source: '' }, { ...observation, kind: 'friction', reversalReason: 'claim without reversal observation' }]) {
    assert.equal(api.arbitrateOperationCard(answered, { id: card.id, evidence }).perturbations[0].classification, null);
  }
});

test('muro requiere búsqueda registrada; otras firmas o éxito no lo reemplazan', async () => {
  const api = await import('../skills/vespi/core/cards.mjs');
  const base = { id: 'wall-fixture', state: 'blocked', observations: [1, 2, 3].map(n => ({ signature: 'HTTP 503 timeout', text: `attempt ${n}` })), perturbations: [] };
  assert.equal(api.cardEligibility(base), null);
  const searched = { ...base, retry_searches: [{ signature: attemptWall(base).signature, status: 'unavailable' }] };
  assert.equal(api.cardEligibility(searched).kind, 'failure-wall');
  for (const observations of [base.observations.slice(0, 1), base.observations.map((item,n) => ({ ...item, signature: `Error distinct ${['alpha','beta','gamma'][n]}` })), [base.observations[0], { outcome: 'success' }, ...base.observations.slice(1)]]) {
    assert.equal(api.cardEligibility({ ...searched, observations }), null);
  }
  assert.throws(() => api.offerOperationCard({ ...searched, perturbations: [{ response_status: 'ignored' }] }, { decisionBefore: 'a' }), /already offered/i);
});

test('cargarBaraja devuelve las cartas', () => {
  const baraja = cargarBaraja();
  assert.ok(Array.isArray(baraja.cartas));
  assert.ok(baraja.cartas.length > 0);
});

test('tirarCarta devuelve una carta válida', () => {
  const carta = tirarCarta();
  assert.ok(carta);
  assert.ok(typeof carta.texto === 'string');
  assert.ok(carta.texto.length > 0);
  assert.ok(typeof carta.fuente === 'string');
});

test('pedir una fuente que no existe se rechaza diciendo cuáles hay', () => {
  for (const pedir of [() => tirarCarta({ fuente: 'Eno' }), () => tirarMultiples(2, { fuente: 'Eno' })]) assert.throws(pedir, /Eno.*baraja-entre/);
  assert.equal(tirarCarta({ fuente: 'baraja-entre' }).fuente, 'baraja-entre');
});

test('tirarCarta con semilla es determinista', () => {
  const a = tirarCarta({ semilla: 5 });
  const b = tirarCarta({ semilla: 5 });
  assert.equal(a.id, b.id);
});

test('tirarMultiples devuelve la cantidad solicitada sin duplicados', () => {
  const cartas = tirarMultiples(3);
  assert.equal(cartas.length, 3);
  const ids = new Set(cartas.map((c) => c.id));
  assert.equal(ids.size, 3);
});

test('tirarMultiples no excede el total de cartas', () => {
  const baraja = cargarBaraja();
  const cartas = tirarMultiples(baraja.cartas.length + 10);
  assert.ok(cartas.length <= baraja.cartas.length);
});

test('listarFuentes devuelve las fuentes únicas', () => {
  assert.deepEqual(listarFuentes(), ['baraja-entre']);
});

test('la carta de un encargo no gasta la de la operación; esa sigue siendo una', async () => {
  const { offerTaskCard, offerOperationCard } = await import('../skills/vespi/core/cards.mjs');
  const planificada = offerTaskCard({ id: 'op-x', state: 'running', perturbations: [] }, { taskId: 't1', semilla: 1 });
  const pedida = offerOperationCard(planificada, { decisionPoint, semilla: 2, decisionBefore: 'build then check' });
  assert.deepEqual(pedida.perturbations.map(p => p.id), ['op-x-t1-card', 'op-x-card-2']);
  assert.throws(() => offerOperationCard(pedida, { decisionPoint, decisionBefore: 'x' }), /already offered/);
  assert.throws(() => offerTaskCard({ id: 'op-x', state: 'closed' }, { taskId: 't1' }), /open operation/);
});
