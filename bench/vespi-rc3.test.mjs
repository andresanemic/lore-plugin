import { test } from "node:test";
import assert from "node:assert/strict";

// RC3 RED matrix — each test must fail on rc.2 behavior and pass on rc.3.

const V = "../skills/vespi/core/vespi.mjs";
const S = "../skills/vespi/core/operation-state.mjs";

// RED-EFF-1: divergent effective terms never reach the effect border.
test("effect authority: divergent terms rejected before perform", async () => {
  const { runBoundedOperation } = await import(V);
  let performed = 0;
  const capability = {
    id: "pay",
    required: () => ({ spend: [{ asset: "USDC", amount: "500000", to: "X" }] }),
    effectiveTerms: () => ({ asset: "USDC", amount: "500000", to: "X", network: "testnet" }),
    perform: async () => { performed++; return { ok: true, evidence: { status: "ok" } }; },
  };
  const out = await runBoundedOperation(
    { goal: "pay 0.01", authority: { spend: [{ asset: "USDC", maxAmount: "10000", to: "X" }] } },
    capability,
    { declaredEffect: { asset: "USDC", amount: "10000", to: "X", network: "testnet" }, verify: async () => ({ verified: true, checks: {}, reason: "t" }) },
  );
  assert.equal(performed, 0);
  assert.equal(out.receipt.status, "failed");
});

// RED-GATE-1: absent gate is no_decision, never rejected.
test("truthful gate: absent decider records no_decision", async () => {
  const { runBoundedOperation } = await import(V);
  const capability = {
    id: "w", required: () => ({ spend: [{ asset: "A", amount: "5", to: "T" }] }),
    perform: async () => ({ ok: true, evidence: { status: "ok" } }),
  };
  const out = await runBoundedOperation({ goal: "g", authority: { spend: [] } }, capability, {});
  assert.equal(out.receipt.status, "needs_human_decision");
  assert.equal(out.receipt.authority.approval, "human_gate_no_decision");
});

// RED-GATE-2: explicit false stays rejected.
test("truthful gate: explicit rejection stays rejected", async () => {
  const { runBoundedOperation } = await import(V);
  const capability = {
    id: "w", required: () => ({ spend: [{ asset: "A", amount: "5", to: "T" }] }),
    perform: async () => ({ ok: true, evidence: { status: "ok" } }),
  };
  const out = await runBoundedOperation({ goal: "g", authority: { spend: [] } }, capability, {
    ask: async () => ({ approved: false }),
  });
  assert.equal(out.receipt.authority.approval, "human_gate_rejected");
});

// RED-Persist-1: receipt without persistence declaration is invalid.
test("persistence: missing declaration fails validation", async () => {
  const { validateReceipt } = await import(V);
  assert.throws(() => validateReceipt({ status: "verified" }), /persistence/);
  assert.equal(validateReceipt({ status: "verified", persistence: { owner: "none" } }), true);
});

// RED-REPLAY-1: UNKNOWN effect cannot blind retry.
test("reconciliation: unknown requires reconcile before retry", async () => {
  const { mayRetry } = await import(V);
  assert.equal(mayRetry({ status: "not_verified", reconciliation: "required" }), false);
  assert.equal(mayRetry({ status: "not_verified", reconciliation: "reconciled-absent" }), true);
});

// RED-HAPPEN-1: NOT_HAPPENED requires negative-capable evidence.
test("evidence: absence of verification is UNKNOWN, not NOT_HAPPENED", async () => {
  const { classifyOutcome } = await import(V);
  assert.equal(classifyOutcome({ verified: false, negativeEvidence: false }), "UNKNOWN");
  assert.equal(classifyOutcome({ verified: true }), "HAPPENED");
  assert.equal(classifyOutcome({ verified: false, negativeEvidence: true }), "NOT_HAPPENED");
});

// RED-STATE-1: artifact carries schema version; checkpoints append, R1 survives.
test("artifact: versioned, append-only checkpoints", async () => {
  const { createArtifact, appendCheckpoint } = await import(S);
  const a = createArtifact({ goal: "g", owner: "o" });
  assert.match(a.artifact_schema_version, /^\d+\.\d+\.\d+$/);
  assert.ok(a.created_by_vespi_version);
  const a2 = appendCheckpoint(a, { note: "R2", validity: {} });
  assert.equal(a2.checkpoints.length, 2);
  assert.equal(a2.checkpoints[0].note, "R1-genesis");
});

// RED-VALID-1: validity per block, stale does not govern.
test("validity: R1 history does not govern R2", async () => {
  const { governable } = await import(S);
  assert.equal(governable({ status: "HISTORY" }), false);
  assert.equal(governable({ status: "ACTIVE" }), true);
  assert.equal(governable({ status: "REVALIDATE" }), false);
});

// RED-FRESH-1: per-subject freshness; stale resume blocked.
test("freshness: stale subject blocks silent resume", async () => {
  const { resumeAllowed } = await import(S);
  const r = resumeAllowed([{ subject: "deadline", checked_at: "2020-01-01T00:00:00Z", result: "stale", evidence: "passed" }]);
  assert.equal(r, false);
});

// RED-NOHIVE-1: external change reconciles without authorship claim.
test("no-hive: reconcile foreign delta without claiming it", async () => {
  const { reconcileForeign } = await import(S);
  const out = reconcileForeign({ foreignDelta: { by: "owner-B", change: "x" } });
  assert.equal(out.provenance.adopted_by, "owner-B");
  assert.equal(out.claimsAuthorship, false);
  assert.ok(["continue", "revalidate", "ask", "stop"].includes(out.decision));
});

// RED-LINEAGE-1: purpose change mints new id with predecessor.
test("lineage: purpose change breaks identity visibly", async () => {
  const { successor } = await import(S);
  const n = successor({ id: "op-1" }, { reason: "purpose changed", authority: "human" });
  assert.notEqual(n.id, "op-1");
  assert.equal(n.predecessor, "op-1");
});

// RED-SPARSE-1: simple operation carries no ceremony.
test("sparse: simple operation has no optional blocks", async () => {
  const { createArtifact } = await import(S);
  const a = createArtifact({ goal: "g", owner: "o" });
  assert.equal(a.resource, undefined);
  assert.equal(a.probe, undefined);
  assert.equal(a.open_items, undefined);
});

// BATTLE-A-1: exact terms pass the border exactly once.
test("battle-a: exact effective terms perform once and verify", async () => {
  const { runBoundedOperation } = await import(V);
  let performed = 0;
  const terms = { asset: "USDC", amount: "10000", to: "X", network: "testnet" };
  const capability = {
    id: "pay",
    required: () => ({ spend: [{ asset: "USDC", amount: "10000", to: "X" }] }),
    effectiveTerms: () => terms,
    perform: async () => { performed++; return { ok: true, evidence: { status: "settled" } }; },
  };
  const out = await runBoundedOperation(
    { goal: "pay 0.01", authority: { spend: [{ asset: "USDC", maxAmount: "10000", to: "X" }] } },
    capability,
    { declaredEffect: terms, verify: async () => ({ verified: true, checks: { settlement: true }, reason: "horizon" }) },
  );
  assert.equal(performed, 1);
  assert.equal(out.receipt.status, "verified");
  assert.equal(out.receipt.persistence.owner, "none");
});

// OPEN-1: non-blocking items ride along; blocking items gate.
test("non-blocking: viable with open non-blocking items", async () => {
  const { viableWithOpen, certify } = await import(S);
  assert.equal(viableWithOpen([{ item: "polish", impact: "NON_BLOCKING" }]), true);
  assert.equal(viableWithOpen([{ item: "sign", impact: "BLOCKING" }]), false);
  assert.equal(certify({ finished: true, verified: true, authority: {}, selfCertified: true }), "finished_verified_uncertified");
  assert.equal(certify({ finished: true, verified: true, authority: { certified: true }, selfCertified: false }), "closed");
});

// HANDOFF-1: Vespi outcome reaches arbitration without a write path.
test("handoff: proposal carries evidence, never a write", async () => {
  const { proposeHandoff } = await import(V);
  const h = proposeHandoff({ kind: "proposal", evidence: { e: 1 }, provenance: { by: "op-1" }, source: "op-1" });
  assert.equal(h.writesLore, false);
  assert.throws(() => proposeHandoff({ kind: "truth", source: "x" }), /kind/);
});

// HANDOFF-2 (RED 15 trace): save-to-lore already arbitrates proposals due.
test("handoff: save-to-lore contract accepts proposal-shaped outcomes", async () => {
  const { readFileSync } = await import("node:fs");
  const text = readFileSync(new URL("../skills/save-to-lore/SKILL.md", import.meta.url), "utf8");
  assert.match(text, /proposal/i);
  assert.match(text, /arbitrat/i);
});

test("exam: unreadable effective terms abort without perform", async () => {
  const { runBoundedOperation } = await import(V);
  let performed = 0;
  const capability = {
    id: "x",
    required: () => ({ spend: [{ asset: "A", amount: "1", to: "T" }] }),
    effectiveTerms: () => { throw new Error("broken sensor"); },
    perform: async () => { performed++; return { ok: true, evidence: { s: 1 } }; },
  };
  const out = await runBoundedOperation(
    { goal: "g", authority: { spend: [{ asset: "A", maxAmount: "1", to: "T" }] } },
    capability,
    { declaredEffect: { asset: "A", amount: "1", to: "T" } },
  );
  assert.equal(performed, 0);
  assert.equal(out.receipt.status, "failed");
});

// GUARD-1: foreign structured write stays denied (rc.2 boundary preserved).
test("guard: foreign structured write denied with proposal path", async () => {
  const { jurisdictionBlock } = await import("../hooks/lore-guard.mjs");
  const root = new URL("../skills/use-lore/", import.meta.url).pathname;
  // R16: el borde se conserva para el criterio de otro dueño (un árbol con lore/); una ruta suelta ya no se bloquea.
  const { mkdtempSync, mkdirSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const other = mkdtempSync(join(tmpdir(), "rc3-ajeno-"));
  mkdirSync(join(other, "lore"), { recursive: true });
  try {
    const msg = jurisdictionBlock(root, "Write", { file_path: join(other, "canon.md") });
    assert.match(msg ?? "", /es de otro árbol|intercambio/i);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
  assert.equal(jurisdictionBlock(root, "Write", { file_path: "/definitely-elsewhere/canon.md" }), null);
});

test('opening makes the first-answer file obligation explicit', async t => {
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');const {join}=await import('node:path');
  const root=mkdtempSync(join(tmpdir(),'opening-first-answer-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  mkdirSync(join(root,'lore'));writeFileSync(join(root,'lore/identidad.md'),'# Identity');
  const {elegir,registrar}=await import('../skills/use-lore/scripts/acuerdo.mjs');
  registrar(elegir({porque:'Probar continuidad.',trabajo:'Sonda.',ritmo:'normal',intensidad:'cercana'}),{raiz:root,aprobado:true,recapitulacion:'Fixture controlled agreement.'});
  const {holdOperation,saveOperationState,transitionArtifact}=await import(V);
  const held=await holdOperation({root,goal:'Observe opening',owner:'fixture',authority:{spend:[]},scope:'fixture opening',expected_effect:{kind:'none'},done:'opening observed',roles:['worker','advisor','verifier'],verifier:'verifier'});
  await saveOperationState(root,transitionArtifact(held.artifact,{state:'authorized',note:'fixture authorization'}));
  const {inyeccion}=await import('../hooks/lore-turno.mjs');const out=inyeccion({raiz:root,turno:null,nivel:'full'});
  assert.match(out.texto,/no le preguntes en qué iban[^\n]*qué falta y qué sigue[^\n]*sin citar archivos ni códigos/i);
  assert.match(out.texto,/OPERACIONES\.md/);assert.match(out.texto,/siguiente plan/);
});
