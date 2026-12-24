#!/usr/bin/env node
// SessionStart + PreToolUse + PostToolUse + UserPromptSubmit hook — Lore Plugin.
//
// Codex adapter of the same guard. `SessionStart` records a silent per-session
// baseline and never evaluates Lore state; since 2.4.8 it adds one static check:
// when the cwd is a federated bot whose always-on block does not declare its
// load, it emits exactly one line, else zero bytes. `PostToolUse` evaluates
// only once the current Lore digest departs from that baseline — i.e. once THIS
// session has touched the Lore. A receipt that was already stale when the
// session opened stays silent until the first in-session Lore edit.
// Fails open on any error.
//
// `UserPromptSubmit` es otra cosa y no es la guardia: es el recordatorio por turno
// (R28). Pone delante, en cada turno y sin que la persona lo vea, el registro que esta
// en vigor y donde vive el estado. No evalua nada del Lore y no bloquea nunca.

import { existsSync, readFileSync, readSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";

import { asksOf, chatQuestion, grantsOf, removalOf, loreQuestions, patchRemovals, pendingWrites,
  anotarDesconocidos,
  evaluateState,
  foreignLorePaths, ownLorePaths,
  foreignWrites,
  formatIntervention,
  structuredWritePaths,
  unknownWrites,
  cliDelKit,
} from "./lore-guard.mjs";
import { hostOf, logHook, returnToAgent } from "./hook-log.mjs";
import { commissionFileSha, handEditedNotice, ownVerdict, stateEdit, stateEditReason, verdictReason } from "./codex-agents.mjs";
import { UNDELIVERED_REASON, boundsReason, changedReason, cliReason, deliveredAtStart, outOfBounds, taskOfAgent } from "./task-bounds.mjs";
import { closeNeighbours, formatNeighbours, mayWrite, startNeighbourTurn, watchNeighbours } from "./protected-files.mjs";
import { receiptTree, shellWrites } from "./shell-words.mjs";
import { inyeccion, nivel as nivelActivo, estadoDir } from "./lore-turno.mjs";
import { insideExited, treeRoot } from "./session-opening-context.mjs";
import {
  answerChatAsks,
  approvalNoted,
  confirmWriteAsked,
  treeKey,
  endWriteGrants,
  noteTurnStart,
  loreDeparted,
  markIntervened,
  nextTurn,
  noteApprovalAsked,
  noteChatAsk,
  fromAgentTerminal,
  noteWriteAsked,
  readCompactMark,
  readReceipt,
  readServedOperation,
  readSessionBaseline,
  readSessionRoot,
  snapshot,
  takeCompactMark,
  wasIntervened,
  writeCompactMark,
  writeAskedAt,
  writeGranted,
  writeReceipt,
  writeSessionBaseline,
  writeSessionRoot,
  federatedRule,
  namesChatAsk,
} from "./lore-state.mjs";

const event = process.argv[2];
let data;
let registrada = null;
let hablo = false;
// Toda salida pasa por aquí y deja su línea en el registro. La causa es un código de este archivo o la clase del error, nunca su mensaje.
const OK = (result = hablo ? "habló" : "calló", cause = null) => {
  logHook({ hook: "codex-guard.mjs", event, root: registrada ?? data?.cwd ?? null, host: hostOf(data), result, cause, ms: Math.round(performance.now()) });
  process.exit(0);
};
const FALLO = (error) => OK("falló", error?.name ?? "Error");
const di = (salida) => { hablo = true; process.stdout.write(JSON.stringify(salida)); };

try {
  const maxInputBytes = 1_048_576;
  const chunks = [];
  let totalBytes = 0;
  while (totalBytes <= maxInputBytes) {
    const chunk = Buffer.alloc(Math.min(65_536, maxInputBytes - totalBytes + 1));
    const bytesRead = readSync(0, chunk, 0, chunk.length, null);
    if (bytesRead === 0) break;
    totalBytes += bytesRead;
    if (totalBytes > maxInputBytes) OK("omitió", "entrada-mayor-que-1-MiB");
    chunks.push(chunk.subarray(0, bytesRead));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  data = JSON.parse(raw || "{}");
} catch (error) {
  FALLO(error);
}

if (!["session_start", "pre_tool_use", "post_tool_use", "user_prompt_submit", "turn_start", "pre_compact", "stop"].includes(event)) OK("omitió", "evento-desconocido");
const quien = { sessionId: typeof data.session_id === "string" ? data.session_id : null, agentId: typeof data.agent_id === "string" ? data.agent_id : null };
// Los árboles de un sí que la persona dio antes del mensaje con que empezó este turno: cubre lo que acaba de terminar y nada más.
const antes = event === "post_tool_use" ? confirmWriteAsked({ ...quien, toolUseId: data.tool_use_id }).map(treeKey) : [];

const sessionId = typeof data.session_id === "string" ? data.session_id : null;
const rawRoot = typeof data.cwd === "string" && data.cwd ? data.cwd : process.cwd();
const compactMark = event === "session_start" && data.source === "compact" ? readCompactMark(sessionId) : null;
const abierta = compactMark?.raiz ?? readSessionRoot(sessionId) ?? rawRoot;
const root = treeRoot(abierta) ?? rawRoot;
registrada = root;
// Un árbol que salió de Lore no recibe recordatorio, recibo, línea federada ni intervención. La raíz de la sesión sí se anota: la
// usa la puerta de delegación, y salir de Lore no cierra las operaciones abiertas.
const siSalio = () => { if (insideExited(root)) OK("omitió", "árbol-que-salió-de-lore"); };

// La persona escribió: empieza un turno. Se marca y nada más; una salida aquí llegaría al modelo como si la hubiera escrito ella.
if (event === "turn_start") {
  // Codex pone esta variable en la terminal del agente y no en los hooks de la persona (visto en 0.179.0, 2026-12-23). Un Codex lanzado
  // desde ahí la hereda, venga el «sí» entero, en pedazos o dentro de un guion: ese mensaje no lo escribió la persona.
  const loMandoElAgente = fromAgentTerminal();
  try { noteTurnStart(sessionId); if (!loMandoElAgente) answerChatAsks(sessionId, data.prompt); if (!insideExited(root)) startNeighbourTurn(sessionId, root); } catch { /* sin marca, el permiso termina con el cierre o con su tope */ }
  OK("calló");
}

// El Lore de los vecinos, mirado después de lo que pudo escribir. Aquí se anota; se dice al cerrar el turno.
const pideVecinos = (owner, quitado) => writeAskedAt({ sessionId, owner: quitado ? removalOf(owner) : owner });
const miraVecinos = () => watchNeighbours({ sessionId, root, askedAt: pideVecinos, ran: event === "post_tool_use", granted: (owner, quitado) => { const permiso = quitado ? removalOf(owner) : owner; return antes.includes(treeKey(permiso)) || writeGranted({ ...quien, owner: permiso }); }, durationMs: event === "post_tool_use" ? data.duration_ms : null });
if (event === "post_tool_use") {
  try { if (mayWrite(data.tool_name) && !insideExited(root)) miraVecinos(); } catch { /* sin mirada no hay aviso */ }
}
if (event === "post_tool_use" && typeof data.turn_id !== "string") OK("omitió", "sin-turn_id");

// El recordatorio por turno (R28) corre antes que todo lo demás, y con el guard alrededor:
// la guardia solo tiene algo que decir cuando ESTA sesion toco el Lore, y esto se dice
// siempre. El payload de Codex trae `nivel`; Claude Code no lo trae nunca, asi que la
// perilla se lee del archivo y del entorno, y el campo es solo una via para probarla.
function recordatorioDe(turno) {
  try {
    const bruto = typeof data.nivel === "string" ? data.nivel : nivelActivo({ estadoDir: estadoDir() });
    return inyeccion({ raiz: root, turno, nivel: bruto });
  } catch {
    return { inyectar: false, texto: null };
  }
}

function emite(turno, aviso = null) {
  const r = recordatorioDe(turno);
  if (!r.inyectar || !r.texto) {
    if (aviso) di({ systemMessage: aviso });
    return;
  }
  di({
    ...(aviso ? { systemMessage: aviso } : {}),
    hookSpecificOutput: {
      hookEventName: turno === null ? "SessionStart" : "UserPromptSubmit",
      additionalContext: r.texto,
    },
  });
  OK();
}

// Un turno por peticion, y el numero sale de un contador por sesion. Un `turn_id`
// ausente o repetido no es una razon para callar: el recordatorio es un piso, y un piso
// que se salta porque falto un campo no es un piso.
// El recordatorio por turno (R28), y la razón por la que NO está en `hooks.json`. Ahí `UserPromptSubmit` corre `turn_start`,
// que no le dice nada al modelo: marca el comienzo del turno y lee la respuesta de la persona. Esto es otra cosa.
//
// El evento existe y el guard lo contesta, porque es el canal que el host con forma
// Codex usa para hablar por turno. Lo que NO se hace es engancharlo a Claude Code, y la
// razon no es una preferencia: se midio. En Claude Code 2.1.284, sesion fresca con el
// plugin cargado y dos turnos, el `UserPromptSubmit` con `additionalContext` SI llega al
// modelo — y el modelo lo clasifica como instruccion de la persona y lo narra:
// "Contexto de tu hook: «Turno 2: hablo cercana…». Lo tomo como indicaciones tuyas."
// Eso es exactamente el defecto que 2.4.7 registro y por el que se retiro el adaptador,
// y en esta version sigue igual. Un recordatorio "que la persona no ve" del que el
// agente responde no es un recordatorio privado: es una frase mas en la conversacion.
//
// Lo que si es privado en Claude Code es la marca de la linea de estado, que no entra al
// contexto del modelo por construccion. Por eso R46 la puso ahi y no en la prosa.
if (event === "user_prompt_submit") {
  siSalio();
  let turno = 1;
  try {
    turno = nextTurn(sessionId, root);
  } catch {
    /* sin tmp: el numero no avanza y el recordatorio sigue llegando */
  }
  emite(turno);
  // Este evento no evalúa nada del Lore y no bloquea nunca: termina aquí. Sin esta salida,
  // cuando no había recordatorio que inyectar la ejecución seguía hasta el código de
  // PostToolUse y armaba la línea base de la sesión desde un turno humano.
  OK();
}


// --- `pre_compact`: la marca silenciosa (2.4.9) ---------------------------------
//
// Cero bytes de salida, y esa es toda la restricción: Claude Code usa la salida plana de `PreCompact` como instrucciones para el
// resumen, y un texto del kit que se lee como instrucción de la persona es exactamente el defecto medido en `UserPromptSubmit`. Lo que queda
// es un archivo en el tmp de la sesión, que no es contexto: es un hecho en disco.
//
// Se ancla en la MISMA raíz que el resto de la guardia (`readSessionRoot`), no en el `cwd`, que
// en Claude Code yaderivó cuando se compacta. Falla abierto: una marca que no se puede escribir
// deja pasar la compactación, que es lo único razonable.
if (event === "pre_compact") {
  writeCompactMark(sessionId, {
    cwd: root,
    raiz: readSessionRoot(sessionId) ?? root,
    trigger: data.trigger,
  });
  OK();
}

// Solo la primera vez: Claude Code re-dispara SessionStart al compactar/reanudar con el cwd ya
// derivado, y sobrescribir ahí re-anclaba la jurisdicción en ese cwd (ocurrió en uso real el
// 2026-09-25 y salió como NC-B-2, junto con el de la memoria de sesión).
if (event === "session_start" && !readSessionRoot(sessionId)) writeSessionRoot(sessionId, root);

if (event === "pre_tool_use") {
  // La jurisdicción es la raíz donde abrió la sesión; el cwd solo si no hay raíz registrada.
  const jurisdiction = readSessionRoot(sessionId) ?? root;
  // Escribir en el Lore de otro proyecto pide la aprobación de la persona, por la pregunta del propio host (decisión de Andrés,
  // 2026-12-22): una vez por turno y por proyecto. En otro lugar de ese árbol solo se anota. Codex no deja preguntar desde aquí: se niega
  // con un número, y la persona lo aprueba en el chat.
  // Codex llama `Bash` a su terminal también en Windows, donde corre PowerShell.
  const enCodex = (hostOf(data) ?? (typeof data.turn_id === "string" ? "codex" : null)) === "codex";
  const terminal = { Bash: !enCodex || process.platform !== "win32", PowerShell: false, exec_command: process.platform !== "win32" }[data.tool_name];
  const comando = data.tool_input?.command ?? data.tool_input?.cmd;
  const lugar = { cwd: data.tool_input?.workdir ?? rawRoot, posix: terminal };
  // Codex manda `turn_id`; Claude Code, no.
  const pregunta = !enCodex;
  const { targets: destinos, gone: quitados } = terminal === undefined
    ? { targets: structuredWritePaths(data.tool_name, data.tool_input).map((path) => resolve(lugar.cwd, path)), gone: data.tool_name === "apply_patch" ? patchRemovals(data.tool_input).map((path) => resolve(lugar.cwd, path)) : data.tool_name === "Write" && data.tool_input?.content === "" ? structuredWritePaths("Write", data.tool_input).map((path) => resolve(lugar.cwd, path)).filter((path) => existsSync(path)) : [] }
    : shellWrites(comando, lugar);
  // Un delegado escribe donde su tarea dice, y nunca su encargo ni el estado de la operación (decisión de Andrés, 2026-12-23).
  const nombraLaCli = terminal !== undefined && typeof comando === "string" && /\boperation\b|operation-cli/.test(comando);
  // Codex manda cada comando de terminal hasta aquí: ahí el que no recibió su encargo no corre ninguno, tampoco los que no se reconocen.
  const actua = destinos.length > 0 || (enCodex && terminal !== undefined);
  const suya = quien.agentId && (actua || nombraLaCli) ? taskOfAgent(data) : null;
  const sinEncargo = (motivo = UNDELIVERED_REASON) => {
    di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: motivo } });
    OK("negó", "delegado-sin-encargo");
  };
  if (suya?.undelivered && actua) sinEncargo();
  // El número lo contesta la persona escribiendo; un comando que lo lleva se lo contestaría el agente.
  if (enCodex && terminal !== undefined && namesChatAsk(sessionId, comando)) {
    di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "Ese número lo contesta la persona con un mensaje suyo en el chat. Pregúntale y termina el turno." } });
    OK("negó", "número-de-la-persona");
  }
  if (suya && !suya.undelivered) {
    const { loadOperationStateSync, operationsFileOf } = await import("../skills/vespi/core/operation-state.mjs");
    let hallada = false;
    const huellaDelEncargo = async (artifact, id) => { if (suya.check) return artifact.tasks.find((item) => item.id === id).verification_request?.commission_sha256 ?? ""; try { return (await import("../skills/vespi/core/coordinator.mjs")).renderTaskCommission(artifact, id).prompt_sha256; } catch { return null; } };
    for (const raiz of new Set([jurisdiction, resolve(rawRoot)])) {
      let candidatas = [suya];
      if (suya.brief !== undefined) {
        // Lo lanzaron con la orden de leer su encargo. Si dos tareas comparten ese archivo no se sabe cuál es: se niega lo que ninguna permite.
        try { candidatas = await (await import("./delegation-guard.mjs")).tasksOfBrief(suya.brief, raiz); } catch { candidatas = []; }
      }
      const tareas = candidatas.flatMap(({ task: id, operation }) => {
        try {
          const artifact = loadOperationStateSync(raiz, operation), task = artifact?.tasks?.find((item) => item.id === id);
          // Cancelar la operación cancela lo que cada delegado estaba haciendo.
          if (artifact?.state === "cancelled") return [{ artifact, task: { ...(task ?? {}), id, state: "cancelled" } }];
          if (task && suya.check) return [{ artifact, task: { id, state: task.state, writable_paths: [], output: { path: task.verification_request?.verdict } } }];  // quien verifica solo deja su veredicto
          return task ? [{ artifact, task }] : [];
        } catch { return []; }
      });
      if (tareas.length === 0) continue;
      hallada = true;
      const [{ artifact, task }] = tareas;
      if (suya.atStart && actua && task.state !== "cancelled" && !deliveredAtStart(raiz, quien.agentId, suya, await huellaDelEncargo(artifact, task.id), suya.check ? null : commissionFileSha(raiz, task))) sinEncargo(deliveredAtStart(raiz, quien.agentId, suya) ? changedReason(task.id, { root: raiz, id: artifact.id }) : undefined);
      // Tampoco por la CLI: un comando que cambia una operación de este árbol, entendido entero. Otro árbol —el de una prueba— no cuenta.
      if (nombraLaCli) {
        const { cliUse } = await import("./reopen-payload.mjs");
        const operacion = cliUse(comando, { cwd: lugar.cwd, base: raiz });
        if (typeof operacion === "string") {
          di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: cliReason(task.id, operacion) } });
          OK("negó", "delegado-cambia-la-operación");
        }
      }
      const porTarea = tareas.map((item) => outOfBounds({ root: raiz, task: item.task, stateFile: operationsFileOf(raiz), paths: destinos }));
      const denied = porTarea[0].filter(({ path }) => porTarea.every((lista) => lista.some((item) => item.path === path)));
      if (denied.length > 0) {
        di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: boundsReason({ taskId: task.id, task, denied }) } });
        OK("negó", denied.some(({ why }) => why === "protected") ? "delegado-sobre-el-encargo-o-el-estado" : "delegado-fuera-de-sus-rutas");
      }
      break;
    }
    // Su nombre dice de qué tarea es y esa tarea no se puede leer: tampoco pudo recibir su encargo.
    if (suya.atStart && !hallada && actua) sinEncargo();
  }
  // El estado de una operación lo escribe el kit: editado a mano, la persona lee un avance que no ocurrió (visto en dos hosts, 2026-12-24).
  const aMano = stateEdit([...destinos, ...quitados]);
  if (aMano) {
    di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: stateEditReason(aMano) } });
    OK("negó", "estado-a-mano");
  }
  // El veredicto de una verificación lo deja otro agente. Quien coordina la operación lo escribió él mismo y cerró sin que nadie
  // verificara (OpenCode, 2026-12-24). Coordina la sesión que cambió la operación con la CLI: lo dice la marca que deja la CLI
  // (Claude Code) o su registro (Codex, que no le dice su sesión a la CLI). Un ayudante y una sesión que solo verifica no la cambiaron.
  if (!quien.agentId && [...destinos, ...quitados].some((path) => /\.lore-verification/i.test(path))) {
    const { operationsChanged } = await import("./reopen-payload.mjs");
    let registro = null;
    const cambiadas = (base) => {
      try { registro ??= readFileSync(data.transcript_path, "utf8").split(/\r?\n/).flatMap((line) => { try { const entry = JSON.parse(line); return entry && typeof entry === "object" ? [entry] : []; } catch { return []; } }); } catch { registro = []; }
      return operationsChanged(registro, base);
    };
    // La raíz como la escribió el comando puede no ser, letra por letra, la de la ruta: valen también las de la sesión si son la misma carpeta.
    const coordina = (raiz, operacion) => [raiz, ...[jurisdiction, resolve(rawRoot)].filter((otra) => treeKey(otra) === treeKey(raiz))].some((base) => readServedOperation(sessionId, base) === operacion || cambiadas(base).has(operacion));
    const suyo = ownVerdict([...destinos, ...quitados], coordina);
    if (suyo) {
      di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: verdictReason(suyo) } });
      OK("negó", "veredicto-propio");
    }
  }
  // Lo que se carga siempre creció 8 KiB o más: registrarlo necesita que la persona lo vea.
  let recibo = null, porRegistrar = null;
  const registra = terminal === undefined ? null : receiptTree(comando, lugar);
  if (registra) {
    try {
      const estado = snapshot(registra), { expansion, requiresApproval } = evaluateState(estado, readReceipt(registra));
      if (requiresApproval && (pregunta || !approvalNoted(registra, estado.digest))) {
        if (pregunta) noteApprovalAsked(registra, estado.digest, Date.now(), sessionId);
        else porRegistrar = { root: registra, digest: estado.digest };
        const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
        recibo = `Lore Plugin: lo que se carga siempre en ${registra} pasó de ${kb(expansion.before)} a ${kb(expansion.after)}. ¿Registrar ese tamaño como aprobado?`;
      }
    } catch (error) { FALLO(error); }
  }
  // El host hace una sola pregunta por comando: si hay dos cosas que aprobar, las nombra las dos.
  const pide = (causa, owners, ...motivos) => {
    if (!pregunta) {
      const code = quien.agentId ? null : noteChatAsk(sessionId, { owners, receipt: porRegistrar });
      const como = fromAgentTerminal() ? "Esta sesión de Codex se abrió desde la terminal de otro agente, y aquí un sí escrito no se puede tomar por el de la persona. No lo hagas: dilo en tu respuesta con el texto listo. La persona puede aprobarlo en su propia sesión."
        : code === null ? "No lo hagas: dilo en tu informe con el texto listo. Quien coordina se lo pregunta a la persona y, con su sí, lo escribe quien coordina."
        : chatQuestion({ questions: motivos, code, why: "en Codex se le pide por el chat" });
      di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: code === null || fromAgentTerminal() ? [...motivos.filter(Boolean), como].join("\n") : como } });
      OK("negó", causa ?? "falta-la-aprobación-de-la-persona");
    }
    di({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: motivos.filter(Boolean).join("\n") } });
    OK("preguntó", causa);
  };
  const ajeno = foreignLorePaths(jurisdiction, destinos);
  // Guardar criterio en el Lore propio también lo decide la persona, una vez por turno y por proyecto (decisión de Andrés, 2026-12-23).
  // Borrar o mover se pregunta aparte, aunque ya haya dicho que sí a guardar.
  const concedido = (owner) => writeGranted({ ...quien, owner });
  const propio = pendingWrites(ownLorePaths(jurisdiction, destinos).filter(({ owner }) => !insideExited(owner)), quitados, concedido);
  const propios = grantsOf(propio);
  const textos = { from: jurisdiction, ownLasts: "hasta que termine este turno", foreignLasts: "hasta tu próximo mensaje" };
  const [umbral = null] = loreQuestions({ ...textos, own: propio });
  if (ajeno.length > 0) {
    anotarDesconocidos(jurisdiction, data.tool_name, ajeno.map(({ path }) => path));
    const vecinos = [...new Set(ajeno.map(({ owner }) => owner))];
    // Desde ahora también se mira ese árbol, aunque el enrutamiento no lo nombre.
    try { watchNeighbours({ sessionId, root, ran: false, extra: vecinos, granted: (owner, quitado) => writeGranted({ ...quien, owner: quitado ? removalOf(owner) : owner }) }); } catch { /* sin mirada no hay aviso */ }
    const pendientes = pendingWrites(ajeno, quitados, concedido), owners = grantsOf(pendientes);
    if (recibo && owners.length === 0 && !umbral) pide("crecimiento-del-recibo", [], recibo);
    if (owners.length === 0 && !umbral) OK("anotó", "escritura-en-otro-lore");
    if (pregunta) noteWriteAsked({ ...quien, toolUseId: data.tool_use_id, owners: asksOf([...pendientes, ...propio]), gives: [...owners, ...propios] });
    if (owners.length === 0) pide("escritura-en-el-lore-propio", propios, recibo, umbral);
    pide(null, [...owners, ...propios], recibo, umbral, ...loreQuestions({ ...textos, foreign: pendientes }));
  }
  if (umbral) {
    if (pregunta) noteWriteAsked({ ...quien, toolUseId: data.tool_use_id, owners: asksOf(propio), gives: propios });
    pide("escritura-en-el-lore-propio", propios, recibo, umbral);
  }
  if (recibo) pide("crecimiento-del-recibo", [], recibo);
  if (terminal !== undefined) OK();
  const foreign = foreignWrites(jurisdiction, data.tool_name, data.tool_input);
  // 2.5.2: la constancia queda en disco (`anotarDesconocidos`) y el aviso se retira. Una escritura
  // permitida no es un fallo, y en Claude Code móvil (Remote Control) un `systemMessage` de
  // PreToolUse se pinta en rojo como `PreToolUse:Write says: …`, igual que un error.
  if (foreign.length > 0) {
    anotarDesconocidos(jurisdiction, data.tool_name, foreign);
    OK("anotó", "escritura-en-otro-lore");
  }
  // R16: lo desconocido pasa con constancia y sin aviso; nunca se bloquea.
  const unknown = unknownWrites(jurisdiction, data.tool_name, data.tool_input);
  if (unknown.length > 0) {
    anotarDesconocidos(jurisdiction, data.tool_name, unknown);
    OK("anotó", "escritura-fuera-de-lore");
  }
  OK();
}

siSalio();
// El estado que cambió por una vía que la guardia no reconoce se dice al cerrar, una vez por cambio.
if (event === "stop" && data.stop_hook_active !== true) {
  try {
    const { handEdited } = await import("../skills/vespi/core/operation-state.mjs");
    const editadas = handEdited(root).filter(({ mark }) => !wasIntervened(sessionId, root, { digest: mark }) && markIntervened(sessionId, root, { digest: mark }));
    if (editadas.length > 0) { di(returnToAgent(data, handEditedNotice(root, editadas))); OK("bloqueó", "estado-a-mano"); }
  } catch { /* sin mirada no hay aviso */ }
}
const SIN_LORE = "Al abrir esta sesión este proyecto tenía Lore y ahora no queda ningún archivo en él. Si lo borró este trabajo a pedido de la persona, cuéntaselo en tu respuesta; si no, díselo y ofrécele recuperarlo antes de seguir. No lo deshagas sin que lo pida.";
// Un proyecto dentro de un área que se queda sin Lore ya no es raíz: la sesión pasa a mirar el área. Se mira también donde abrió.
if (event === "stop" && data.stop_hook_active !== true && abierta !== root) {
  try {
    const vacio = snapshot(abierta);
    if (vacio.fileCount === 0 && readSessionBaseline(sessionId, abierta) && !wasIntervened(sessionId, abierta, vacio) && markIntervened(sessionId, abierta, vacio)) { di(returnToAgent(data, SIN_LORE)); OK("bloqueó", "lore-borrado"); }
  } catch { /* una carpeta que ya no está no se puede mirar */ }
}
let current;

try {
  current = snapshot(root);
  if (current.fileCount === 0) {
    // Con línea base es que al abrir había Lore: que no quede ningún archivo es el cambio más grande que puede tener.
    if (event === "stop" && data.stop_hook_active !== true && readSessionBaseline(sessionId, root)
      && !wasIntervened(sessionId, root, current) && markIntervened(sessionId, root, current)) {
      di(returnToAgent(data, SIN_LORE));
      OK("bloqueó", "lore-borrado");
    }
    OK("calló", "sin-lore");
  }
} catch (error) {
  FALLO(error);
}

// SessionStart: fix the silent baseline, bootstrap the receipt if missing, and
// never evaluate. Nobody checks whether something is broken in the first second
// of a session — that is exactly the entry noise this defers.
if (event === "session_start") {
  // Compactar no borra la deuda: lo que esta sesión escribió antes sigue sin registrar. Al reanudar sí se fija otra vez, porque
  // entre medio pudo escribir otro.
  try { if (data.source !== "compact") { watchNeighbours({ sessionId, root, granted: () => true }); closeNeighbours(sessionId, root); } } catch { /* sin mirada no hay aviso */ }
  if (data.source !== "compact" || !readSessionBaseline(sessionId, root)) writeSessionBaseline(sessionId, root, current);
  try {
    if (readReceipt(root) === null) writeReceipt(root, { ...current, sweepType: "bootstrap" });
  } catch {
    /* read-only tree: fail open */
  }
  // Declaración federada, solo-en-rojo (2.4.8-rc.3): si el cwd es un bot federado
  // y su always-on no nombra los tres cuerpos, una línea y nada más. Verde = 0
  // bytes. No evalúa estado del Lore — solo la declaración escrita. Fail open.
  //
  // La apertura compartida entrega las rutas; tras compactar no se añade un aviso visible.
  if (data.source === "compact") {
    takeCompactMark(sessionId);
    OK();
  }
  try {
    const line = federatedRedLine(root);
    emite(null, line);
  } catch (error) {
    FALLO(error);
  }
  OK();
}

/** Una línea cuando un bot federado no declara la regla del triplete; null en otro caso.
 *  Mismo predicado que `mycelium federated`. */
function federatedRedLine(root) {
  if (federatedRule(root).rule !== false) return null;
  return `Lore Plugin: el contrato de este bot no dice que abra los proyectos hermanos con los que trabaja. Se agrega con transmute-lore UPGRADE; para mirarlo, corre ${cliDelKit()} mycelium federated --tree "${root.replaceAll("\\", "/")}".`;
}

// Stop: la vía de Claude Code, que no manda `turn_id` tras cada herramienta. Bloquea el cierre una vez por estado del Lore y nunca
// escribe el recibo. Si el host ya devolvió al agente en este turno, por este motivo o por otro, espera al siguiente.
if (event === "stop") {
  let vecinos = [];
  try { vecinos = miraVecinos(); } catch { /* sin mirada no hay aviso */ }
  // Lo aprobado dura lo que dura el turno, y un cierre que se devuelve no lo termina: el agente sigue en él para registrar su recibo.
  const termina = (result, cause) => { endWriteGrants(quien.sessionId, quien.agentId); OK(result, cause); };
  const cierra = (result, cause) => {
    if (vecinos.length === 0) { closeNeighbours(sessionId, root); termina(result, cause); }
    if (data.stop_hook_active === true) termina("omitió", "ya-devuelto-en-este-turno");
    closeNeighbours(sessionId, root);
    di(returnToAgent(data, formatNeighbours(vecinos)));
    OK("bloqueó", "lore-vecino-cambiado");
  };
  const opening = readSessionBaseline(sessionId, root);
  if (!opening) cierra("omitió", "sin-base-de-sesión");
  if (!loreDeparted(opening, current)) cierra();
  const pending = evaluateState(current, readReceipt(root) ?? { version: 2, ...opening });
  if (!pending.pendingLore && !pending.requiresApproval) cierra();
  if (data.stop_hook_active === true) termina("omitió", "ya-devuelto-en-este-turno");
  if (wasIntervened(sessionId, root, current)) cierra("calló", "ya-dicho-por-este-estado");
  if (!markIntervened(sessionId, root, current)) cierra("omitió", "sin-marca-de-sesión");
  closeNeighbours(sessionId, root);
  di(returnToAgent(data, [formatIntervention(pending, { root }), ...(vecinos.length > 0 ? [formatNeighbours(vecinos)] : [])].join("\n\n")));
  OK("bloqueó");
}

// PostToolUse: deferred arming. Without a baseline the first sight becomes it —
// never an intervention. Arming is on the CHANGE.
const baseline = readSessionBaseline(sessionId, root);
if (!baseline) {
  writeSessionBaseline(sessionId, root, current);
  OK();
}
if (!loreDeparted(baseline, current)) OK(); // this session has not touched the Lore

let recorded;
try {
  recorded = readReceipt(root);
} catch (error) {
  FALLO(error);
}
if (recorded === null) {
  const missingReceiptBaseline = baseline ?? null;
  if (!missingReceiptBaseline) {
    try {
      writeReceipt(root, { ...current, sweepType: "bootstrap" });
    } catch {
      /* read-only tree: fail open */
    }
    OK();
  }
  try { recorded = writeReceipt(root, { ...missingReceiptBaseline, sweepType: "bootstrap" }); }
  catch { recorded = { version: 2, ...missingReceiptBaseline }; }
}

const result = evaluateState(current, recorded);
if (!result.pendingLore && !result.requiresApproval) {
  if (recorded.version === 1) {
    try {
      writeReceipt(root, current);
    } catch {
      /* read-only tree: fail open */
    }
  }
  OK();
}

const additionalContext = formatIntervention(result, { root });
markIntervened(sessionId, root, current);
di({
  hookSpecificOutput: {
    hookEventName: "PostToolUse",
    additionalContext,
  },
});
OK();
