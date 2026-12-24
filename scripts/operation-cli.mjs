import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  closeOperation,
  calibrateEstimates,
  delegationStatus,
  dispatchTask,
  holdOperation,
  integrateTask,
  reopenTask,
  observeTask,
  recordRetrySearch,
  arbitrateRetry,
  consultCriterion,
  operationEntry,
  planTask,
  readOperation,
  receiveTask,
  resumeOperation,
  reviewTask,
  taskSummary,
  rejectVerification,
  verifyTask,
  withDeclaredEffect,
} from "../skills/vespi/core/vespi.mjs";
import { approveExternalEffect, archivedOperation, assertNotTerminal, attemptWall, authorizeExternalEffect, handEdited, handEditedReason, migrateOperationsFile, migrationBlockers, operationsFileOf, operationStatePath, replaceBlockWithArchiveLine, requestExternalEffect, resealOperation, revokeExternalEffectApproval, saveOperationState, transitionArtifact, validateGateBContract, withOperationLock } from "../skills/vespi/core/operation-state.mjs";
import { assertExecuted, executeHostVerification, executeVerification, prepareHostVerification } from "../skills/vespi/core/verification-execution.mjs";
import { readCalibrationSeed } from "../skills/vespi/core/calibration-seed.mjs";
import { agentTaskName, handEditedNotice, seenLeaving, verifierName } from "../hooks/codex-agents.mjs";
import { cancelOperation, cancelTask, declaredOnly, commissionFileProblem, commissionPrompt, completePrepared, recordInteractionTrace, recordSelfReport, recordCoordinatorTestimony, compareTechnology, describeOperationCapability, launchability, operationTrust, renderTaskCommission, taskPrompt, confirmObservedDelivery, declareFinalOutputs, declareObligations, fulfillObligation } from "../skills/vespi/core/coordinator.mjs";
import { createHash } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { readHookLog } from "../hooks/hook-log.mjs";
import { treeRoot } from "../hooks/session-opening-context.mjs";
import { closureCount, hookLinesFor, storedCount } from "../skills/vespi/core/closure-count.mjs";
import { ARCHIVE_DIRECTORY, FASES_WARN_BYTES, applyCompaction, loadArchivedTasks, prepareCompaction, prepareOperationArchive, serializeArchive } from "../skills/vespi/core/operation-archive.mjs";
import { archiveSheet, readSheet, renderSheet, sheetCommand, sheetPath, sheetStaleness, writeSheet } from "../skills/vespi/core/operation-sheet.mjs";
import { offerOperationCard, answerOperationCard, arbitrateOperationCard } from "../skills/vespi/core/cards.mjs";
import { ofrecerFormaTrabajo } from "../skills/vespi/ofrece-formas-trabajo.mjs";

export const COMMANDS = [
  "entry",
  "recommend",
  "hold",
  "authorize",
  "pause",
  "cancel",
  "plan",
  "dispatch",
  "prompt",
  "confirm-delivery",
  "obligations",
  "outputs",
  "fulfill",
  "observe",
  "retry-search",
  "arbitrate",
  "consult",
  "card",
  "compare",
  "capability",
  "trust",
  "receive",
  "request-effect",
  "approve-effect",
  "revoke-effect",
  "effect-permission",
  "trace",
  "self-report",
  "attest",
  "review",
  "verify",
  "integrate",
  "reopen",
  "close",
  "count",
  "current",
  "compact",
  "migrate",
  "reseal",
  "sheet",
  "status",
  "resume",
];

// Los que consultan. Todo lo demás escribe, también lo que se agregue después: olvidarse de clasificar un subcomando lo deja vigilado.
const READING_COMMANDS = ["entry", "recommend", "prompt", "capability", "trust", "effect-permission", "status", "resume", "count", "current"];
export const WRITING_COMMANDS = COMMANDS.filter((sub) => !READING_COMMANDS.includes(sub));

// El codigo con el que la puerta dice que hay algo abierto. No es 1 (un fallo) ni 2 (no entiendo el
// comando): es una respuesta, y tiene que poder distinguirse de las dos para que quien la invoca no
// la confunda con que la CLI se rompio.
const PUERTA_CERRADA = 3;

const FLAGS = new Set(["root", "id", "task", "tools", "json", "file", "reason", "restore", "by", "words"]);

function usage() {
  return [
    "operation <sub> --root <dir> [--id <op>] [--task <t>] [--tools <a,b>] [--json '<obj>' | --file <ruta>]",
    "  entry                              que operacion hay abierta y cual es el primer paso",
    "  recommend  <oferta>                elige una ruta viable y explica por que",
    "  hold       {goal, owner, authority, scope, expected_effect, done, roles, verifier, economy, chain}  prepara la operación en el archivo de operaciones; economy y chain, solo si el efecto es externo",
    "             --json '{\"goal\":\"…\",\"owner\":\"…\",\"authority\":{\"spend\":[]},\"scope\":\"…\",\"expected_effect\":{\"kind\":\"none\"},\"done\":\"…\",\"roles\":[\"worker\",\"verifier\"],\"verifier\":\"…\"}'",
    "  authorize  {by, words}               las palabras citadas, o no hay autorizacion",
    "             --json '{\"by\":\"…\",\"words\":\"…\"}'",
    "  hold       --id <op> {scope, expected_effect, done, roles, verifier}  completa lo que falta en una preparada; no pisa lo dicho",
    "             --json '{\"scope\":\"…\",\"expected_effect\":{\"kind\":\"none\"},\"done\":\"…\",\"roles\":[\"worker\",\"verifier\"],\"verifier\":\"…\"}'",
    "  cancel     {by, words}               termina la operación sin cerrarla: quién lo dijo y con qué palabras; archiva su hoja",
    "             --json '{\"by\":\"…\",\"words\":\"…\"}'",
    "  cancel     --task <t> {reason}       retira una tarea con su motivo; la operación sigue",
    "             --json '{\"reason\":\"…\"}'",
    "  pause      {note}                    deja el checkpoint durable en pausa",
    "  plan       <spec de tarea>           agrega version nueva y conserva la tarea anterior",
    "             --json '{\"role\":\"worker\",\"question\":\"…\",\"scope\":\"…\",\"done_criterion\":\"…\",\"proof\":\"…\",\"output\":{\"path\":\"entrega.md\"},\"timeoutMs\":1800000,\"nextCheckAt\":\"2027-01-31T15:00:00Z\"}'",
    "             criteria:[\"…\", {id, text}] numera lo que la entrega debe responder; sin todas las respuestas, vuelve una vez y después queda rechazada",
    "             writable_paths:[\"carpeta\", \"archivo.md\"] dice dónde puede escribir quien la hace; en Claude Code y Codex se le niega el resto",
    "  dispatch   --task <t> --tools <a,b>  declara la ruta observada; este proceso no ejecuta",
    "  dispatch   {externalExecutor, launchEvidence}  registra, después de lanzarlo, un trabajo que corre fuera de este host",
    "             si quien la tenía no llegó a trabajar: otro externalExecutor y replaces con el nombre del anterior",
    "             --json '{\"externalExecutor\":\"quien ejecuta\",\"launchEvidence\":\"…\"}'",
    "  observe    {text, alive, at}         deja escrito que se vio",
    "             --json '{\"text\":\"…\",\"alive\":true}'",
    "  retry-search <recibo>                registra búsqueda del host o su ausencia; no busca",
    "             --json '{\"available\":true,\"observedBy\":\"…\",\"tool\":\"…\",\"query\":\"…\",\"findings\":[{\"source\":\"…\",\"finding\":\"…\",\"limit\":\"…\",\"applies\":false}]}'",
    "  arbitrate  {by, words, decision, change} lo que decidió el dueño sobre la tarea detenida: retry (con change) o abandon",
    "             --json '{\"by\":\"…\",\"words\":\"…\",\"decision\":\"retry\",\"change\":\"…\"}'",
    "  consult    <fuente/decisión>         lee criterio situado; MCP solo mediante host real",
    "  card offer|answer|arbitrate          ofrece y registra perturbación con efecto posterior",
    "  compare <alternativas>               conserva comparación; no ejecuta efectos",
    "  capability <id/limites>              informa presencia; CLI no configura puertos",
    "  trust                               cobertura situada, sin puntuación universal",
    "  obligations {obligations:[{id,description}]}  declara una vez todo lo que el encargo pide entregar",
    "  outputs    {outputs:[{id,path,criterion,sources}]}  declara una vez las salidas finales del encargo",
    "  fulfill {id, evidence}              cumple una obligacion con task, artifact o attestation",
    "  prompt                              encargo canónico de una tarea de cualquier rol, con el método fijado; no escribe ni lanza, y dice si se puede lanzar",
    "  confirm-delivery {hostName, model}  pone en marcha solo con par Pre/Post del host y transcript que lo respalda",
    "  receive    {path, spark, usage:{tokens}}  lee, dentro de root, el archivo que el ejecutor dejo; spark es su frase de salida, de 20 palabras o menos",
    "             answers:{c1:\"…\"} trae las respuestas del informe cuando la entrega no es prosa; queda anotado que las puso quien coordina",
    "             --json '{\"path\":\"entrega.md\",\"spark\":\"…\"}'",
    "  request-effect {action, destination} registra una solicitud; no ejecuta el efecto",
    "  approve-effect {requestId, action, destination, by, words, expiresAt} autoriza ese efecto exacto",
    "  revoke-effect {approvalId} revoca un permiso",
    "  effect-permission {requestId, action, destination} comprueba vigencia; no ejecuta el efecto",
    "  trace      {events}                  guarda la traza relacional validada por separado",
    "  self-report {report|null}            registra solo declaracion explicita del usuario",
    "  attest {quote, saidAt, saidWhere, attestedBy, decision} registra testimonio del coordinador; no autoriza efectos",
    "  review     {verdict, reviewer, checked, notes, findings, usage:{tokens}}  verdict: accepted, changes_requested o rejected; revisa quien no lo ejecutó",
    "             findings: una lista de textos o un número",
    "             --json '{\"verdict\":\"accepted\",\"reviewer\":\"quien revisa\",\"checked\":[\"scope\",\"sources\",\"risks\"],\"notes\":\"…\"}'",
    "  verify     {verifier}                corre la comprobación que el encargo dejó declarada, o lee el veredicto preparado; verifica quien no lo ejecutó ni lo revisó",
    "             --json '{\"verifier\":\"quien verifica\"}'",
    "  verify     {prepare:true, verifier}  la prepara para otro agente de este host: devuelve su encargo y dónde deja el veredicto",
    "             --json '{\"prepare\":true,\"verifier\":\"quien verifica\"}'",
    "  integrate  {destination}             registra dónde quedó la entrega verificada",
    "             --json '{\"destination\":\"entrega.md\"}'",
    "  reopen     {by, reason}             devuelve al ciclo una tarea revisada, verificada o integrada, y guarda lo que tenía",
    "             --json '{\"by\":\"…\",\"reason\":\"…\"}'",
    "  close      {verification, perturbation_effects:[{ref, changed, decision}]}  cierra la operación y archiva su hoja en FASES-archivo; ref es el id de la carta o spark:<t>, y lo que no se nombra queda no observado",
    "             --json '{\"verification\":{\"verified\":true,\"observed\":true,\"by\":\"quien verifica\"}}'",
    "  reseal                              repone lo que se lee en el archivo si alguien lo editó a mano",
    "  reseal     --restore yes            si cambiaron los datos, vuelve a lo último que el kit había escrito y dice qué deshizo",
    "  reseal     --by <quién> --words <sus palabras>  si cambiaron los datos y la persona los quiere así, lo deja escrito",
    "  current                              declara que esta sesión sirve esta operación y muestra su hoja; no cambia la operación",
    "  count                                qué hizo y costó cada tarea, sus revisiones y qué movieron las cartas y chispas; lee y no escribe",
    "  compact    {apply, includeReceived}  mueve a FASES-archivo las tareas terminadas; sin apply solo muestra qué movería. Una operación terminada se archiva entera",
    "             --json '{\"apply\":true}'",
    "  migrate    {apply, from}             saca las operaciones de FASES.md a OPERACIONES.md; sin apply solo muestra qué movería (no pide --id); from, las que quedaron en otro documento",
    "             --json '{\"apply\":true}'",
    "  sheet      {meta, quienJuega, donde, criterio, pasoEnCurso}  la hoja de la operación; sin carga, la muestra",
    "             con hoja ya escrita, una carga sin meta ni quienJuega cambia solo lo que trae: --json '{\"pasoEnCurso\":\"…\"}'",
    "             --json '{\"meta\":\"…\",\"quienJuega\":\"…\",\"donde\":{\"plan\":\"specs/plan.md\"},\"criterio\":[\"lore/principios.md#Encabezado\"]}'",
    "  status                              una linea por tarea",
    "  resume                              veredicto del kernel sobre lo guardado; si está en pausa y se puede seguir, la saca de la pausa",
  ].join("\n");
}

/** La ayuda de un subcomando, con su ejemplo; la completa si no se nombró uno. */
export function operationHelp(sub = null) {
  if (!COMMANDS.includes(sub)) return usage();
  const lines = usage().split("\n"), out = [lines[0].replace("<sub>", sub)];
  let own = false;
  for (const line of lines.slice(1)) {
    if (/^  \S/.test(line)) own = line.trimStart().split(/[ |]/)[0] === sub;
    if (own) out.push(line);
  }
  return out.join("\n");
}

function present(value) {
  return value !== undefined && value !== null && value !== "";
}

function message(error) {
  if (typeof error?.message === "string" && error.message.length > 0) return error.message;
  return String(error);
}

function emit(stdout, value) {
  stdout.write(`${JSON.stringify(value)}\n`);
  return 0;
}

function fail(stdout, error, stderr) {
  emit(stdout, { ok: false, error: message(error) });
  stderr?.write(`${message(error)}\n`);
  return 1;
}

function parseFlags(tokens) {
  const flags = {};
  for (let index = 0; index < tokens.length; index++) {
    const token = String(tokens[index]);
    if (!token.startsWith("--")) throw new Error(`unexpected argument: ${token}`);
    const equals = token.indexOf("=");
    const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
    if (!FLAGS.has(name)) throw new Error(`unknown flag: --${name}`);
    if (equals !== -1) {
      flags[name] = token.slice(equals + 1);
      continue;
    }
    const value = tokens[index + 1];
    if (value === undefined) throw new Error(`--${name} needs a value`);
    flags[name] = value;
    index++;
  }
  return flags;
}

function parsePayload(text, origin) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${origin} is not valid JSON: ${message(error)}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${origin} must be a JSON object`);
  }
  return value;
}

async function readPayload(flags) {
  const fromText = present(flags.json);
  const fromFile = present(flags.file);
  if (fromText && fromFile) throw new Error("the payload arrives once: --json or --file, not both");
  if (fromFile) {
    let text;
    try {
      text = await readFile(flags.file, "utf8");
    } catch (error) {
      throw new Error(`--file could not be read: ${flags.file} (${error?.code ?? "unreadable"})`);
    }
    return parsePayload(text, `--file ${flags.file}`);
  }
  if (fromText) return parsePayload(flags.json, "--json");
  return {};
}

function requiredRoot(flags) {
  if (!present(flags.root)) throw new Error(`operation root is missing (root: <missing>; id: ${flags.id ?? "<missing>"}). Next step: pass --root <ruta> and retry the operation command`);
  return flags.root;
}

function requiredId(flags, sub) {
  if (!present(flags.id)) throw new Error(`operation id is missing (root: ${flags.root}; id: <missing>). Next step: list operations in ${operationsFileOf(flags.root)} and retry with --id <id>`);
  return flags.id;
}

function requiredTask(flags) {
  if (!present(flags.task)) throw new Error("operation needs --task <t>: which task");
  return flags.task;
}

// `--tools` declara lo que el operador OBSERVO en el host. Antes esta funcion fabricaba una por
// cada nombre —una que solo lanzaba al ser llamada— para que `routeOperation` la diera por expuesta:
// con eso la tarea pasaba a `running` con un ejecutor que este proceso no tiene, y el FASES.md
// guardaba un trabajo que nadie iba a hacer. Ahora no se fabrica nada: los nombres se pasan como
// declaracion, `host` queda vacio y la ruta se bloquea en la entrada con su motivo.
function declaredTools(names) {
  if (!present(names)) return [];
  return String(names).split(",").map((each) => each.trim()).filter((each) => each.length > 0);
}

async function load(sub, flags) {
  const root = requiredRoot(flags);
  const id = requiredId(flags, sub);
  let artifact;
  try {
    artifact = await readOperation({ root, id });
  } catch (error) {
    if (/not found|does not exist|no existe/i.test(message(error))) {
      const archivada = archivedOperation(root, id);
      if (archivada) throw new Error(`operation ${id} está ${archivada.state} y archivada en ${archivada.file} (sha256 ${archivada.sha256})`);
      throw new Error(`operation ${id} was not found under root ${root} (${basename(operationsFileOf(root))}). Next step: list operations in ${operationsFileOf(root)}, then run node "${fileURLToPath(import.meta.url).replaceAll("\\", "/")}" status --root <ruta> --id <id>`);
    }
    throw error;
  }
  return { root, id, artifact, directory: operationStatePath(root, id).directory };
}

/**
 * Guarda un documento en la carpeta de archivo y lo relee antes de que nadie quite nada de la operación: sin copia verificada, no se poda.
 * Si ya existe, solo sirve cuando `same` dice que es el mismo contenido: un corte entre guardar y quitar deja los dos.
 */
async function writeArchive({ root, id }, name, document, same = () => false) {
  let { text, sha256 } = serializeArchive(document);
  const folder = join(dirname(operationStatePath(root, id).file), ARCHIVE_DIRECTORY);
  const path = join(folder, name);
  await mkdir(folder, { recursive: true });
  try { await writeFile(path, text, { flag: "wx" }); }
  catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const previous = await readFile(path, "utf8");
    let igual = false;
    try { igual = same(previous); } catch { /* no se entiende: no es el mismo */ }
    if (!igual) throw new Error(`archive ${ARCHIVE_DIRECTORY}/${name} already exists with other content; nothing was removed from the operation`);
    text = previous;
    sha256 = createHash("sha256").update(text).digest("hex");
  }
  const back = createHash("sha256").update(await readFile(path, "utf8")).digest("hex");
  if (back !== sha256) throw new Error(`archive ${name} did not read back with the same sha256; nothing was removed from the operation`);
  return { file: `${ARCHIVE_DIRECTORY}/${name}`, sha256 };
}

/** La operación ya terminó y está guardada: su hoja va al archivo, y si no se puede se dice sin deshacer nada. */
function archivedSheet({ root, id, track }, sub, terminada) {
  const path = sheetPath(root, id);
  try {
    const archived = archiveSheet(root, id);
    return archived === null ? {} : { sheet: { archived: true, path: archived } };
  } catch (error) {
    const target = join(dirname(path), ARCHIVE_DIRECTORY, basename(path));
    const note = `La operación quedó ${terminada} y ${terminada === "cerrada" ? "su cierre está guardado" : "su cancelación está guardada"}. La hoja no se archivó: sigue en ${path}. Una operación ${terminada} no se reabre para repetirlo: mueve la hoja a mano a ${target}, sin pisar la que ya esté ahí.`;
    if (track) track.warning = `operation ${sub}: la hoja no se archivó (${message(error)}). ${note}`;
    return { sheet: { archived: false, path, error: message(error), note } };
  }
}

// El aviso de peso se dice al cruzar un tramo, no en cada comando: repetido deja de leerse.
const WEIGHT_STEP_BYTES = 50 * 1024;
const weightBand = (size) => (size > FASES_WARN_BYTES ? 1 + Math.floor((size - FASES_WARN_BYTES) / WEIGHT_STEP_BYTES) : 0);

// Hasta qué tramo se dijo ya, por archivo. Vive con las marcas de sesión, en la carpeta temporal: si se pierde, el aviso sale una vez más.
// Se guarda y no se calcula con el antes y el después de este comando, porque no todo lo que escribe el archivo pasa por aquí.
async function weightAlreadySaid(file, band) {
  const { SESSION_DIR, ensureSessionDir } = await import("../hooks/lore-state.mjs");
  const marca = join(SESSION_DIR, `peso-${createHash("sha256").update(resolve(file).toLowerCase()).digest("hex").slice(0, 32)}.json`);
  let dicho = 0;
  try { dicho = Number(JSON.parse(await readFile(marca, "utf8")).band) || 0; } catch { /* nunca se dijo */ }
  if (band !== dicho && ensureSessionDir()) await writeFile(marca, JSON.stringify({ band }), { mode: 0o600 }).catch(() => {});
  return band <= dicho;
}

async function persist(context, artifact) {
  await saveOperationState(context.directory, artifact);
  // Este comando cambió la operación: es lo que deja anotar, si termina bien, qué operación modificó la sesión.
  if (context.track) Object.assign(context.track, { changed: true, ended: ["closed", "cancelled"].includes(artifact.state) });
  // La hoja envejece callada: cuando las tareas cambiadas desde que se escribió su paso cruzan un múltiplo de tres, se dice en una línea.
  // Se calcula con el antes y el después de este comando, así que no guarda nada ni se repite en cada uno.
  try {
    const sheet = readSheet(context.root, context.id);
    if (sheet && !sheet.damaged && sheet.written !== null) {
      const antes = sheetStaleness(context.artifact, sheet.written).moved, ahora = sheetStaleness(artifact, sheet.written).moved;
      if (Math.floor(ahora / 3) > Math.floor(antes / 3)) process.stderr.write(`Aviso: el paso en curso de la hoja es del ${sheet.written} y desde entonces cambiaron ${ahora} tareas. Ponlo al día con: ${sheetCommand(context.root)} --id ${context.id} --json '{"pasoEnCurso":"…"}'\n`);
    }
  } catch { /* sin hoja no hay aviso */ }
  // El kit cuida el peso del estado: cada sesión nueva paga FASES.md al abrir. Va por stderr para no cambiar la línea JSON de stdout.
  try {
    const { file } = operationStatePath(context.root, context.id);
    const { size } = await stat(file);
    if (!(await weightAlreadySaid(file, weightBand(size)))) process.stderr.write(`Aviso: ${basename(file)} pesa ${Math.round(size / 1024)} KB. Las tareas terminadas se pueden archivar con: operation compact --root ${context.root} --id ${context.id} (sin apply solo muestra qué movería).${basename(file) === "FASES.md" && migrationBlockers(await readFile(file, "utf8")).length === 0 ? ` Para sacar las operaciones de FASES.md: operation migrate --root ${context.root}.` : ""}\n`);
  } catch {}
  return artifact;
}

// observedDelivery: busca en el registro del hook (`.lore-deliveries.jsonl` en la raiz) el ultimo par Pre/Post
// de esta tarea cuya huella es la del encargo canonico, y lo contrasta con el transcript de la sesion: el
// tool_use del transcript debe llevar ese mismo prompt. Sin par devuelve null; con par, el resultado del
// contraste va en `transcript` (matched, absent o mismatch) y decide el coordinador.
async function observedDelivery(root, operationId, taskId, { promptSha, commissionSha }) {
  let text = "";
  try { text = await readFile(resolve(root, ".lore-deliveries.jsonl"), "utf8"); } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const lines = text.split(/\r?\n/).filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  const known = new Set([promptSha, commissionSha]);
  const mine = lines.filter((line) => line.operation === operationId && line.task === taskId && known.has(line.prompt_sha256) && typeof line.tool_use_id === "string");
  const post = mine.filter((line) => line.event === "post").at(-1);
  const pre = post ? mine.find((line) => line.event === "pre" && line.tool_use_id === post.tool_use_id) : null;
  if (!post || !pre) return null;
  if (pre.route === "agent-start") {
    // Codex: el encargo no viaja en la herramienta, lo entrega el kit cuando el subagente empieza.
    const start = lines.findLast((line) => line.event === "start" && line.operation === operationId && line.task === taskId && line.prompt_sha256 === promptSha
      && line.session_id === pre.session_id && String(line.agent_path ?? "").split("/").pop() === pre.agent_name && !(line.at < pre.at));
    return {
      tool_use_id: pre.tool_use_id, session_id: pre.session_id ?? null, agent_id: start?.agent_id ?? null, route: "agent-start", prompt_sha256: promptSha,
      expanded_by_host: start !== undefined,
      transcript: await codexCallBacks(pre.transcript_path, pre.tool_use_id, pre.agent_name),
      worker_received: start ? await codexReceived(start.transcript_path, start.agent_id, promptSha) : "absent",
    };
  }
  const route = pre.route === "kit-worker" && pre.prompt_sha256 === commissionSha ? "kit-worker" : "prompt";
  const expected = route === "kit-worker" ? commissionSha : promptSha;
  if (pre.prompt_sha256 !== expected) return null;
  const worker = await workerReceived(pre.transcript_path, post.agent_id, pre.tool_use_id, expected);
  return {
    tool_use_id: pre.tool_use_id,
    session_id: pre.session_id ?? null,
    agent_id: post.agent_id ?? null,
    route,
    prompt_sha256: expected,
    expanded_by_host: pre.expanded === true,
    ...(route === "kit-worker" ? { definition_method_sha256: pre.definition_method_sha256 ?? null } : {}),
    transcript: await transcriptBacks(pre.transcript_path, pre.tool_use_id, expected, { operationId, taskId }),
    worker_received: worker.status,
    worker_agent_type: worker.agentType,
  };
}

// Lo que recibio el trabajador lo guarda el host en el transcript del propio subagente, junto al de la
// sesion: `<sesion>/subagents/agent-<id>.jsonl`, con un `.meta.json` que nombra el tool_use que lo lanzo. Su
// primer mensaje es el encargo que le llego. `absent` cuando el host no lo guarda o no se encuentra; esa
// ausencia se registra y no se rotula como recepcion.
async function workerReceived(sessionTranscript, agentId, toolUseId, promptSha) {
  const absent = { status: "absent", agentType: null };
  if (typeof sessionTranscript !== "string" || !sessionTranscript || typeof agentId !== "string" || !agentId) return absent;
  const dir = resolve(sessionTranscript.replace(/\.jsonl$/, ""), "subagents");
  let meta;
  try { meta = JSON.parse(await readFile(resolve(dir, `agent-${agentId}.meta.json`), "utf8")); } catch { return absent; }
  const agentType = typeof meta?.agentType === "string" ? meta.agentType : null;
  if (meta?.toolUseId !== toolUseId) return { status: "mismatch", agentType };
  let text;
  try { text = await readFile(resolve(dir, `agent-${agentId}.jsonl`), "utf8"); } catch { return { status: "absent", agentType }; }
  for (const line of text.split(/\r?\n/)) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry?.type !== "user") continue;
    const content = entry.message?.content;
    const first = typeof content === "string" ? content : Array.isArray(content) ? content.map((block) => block?.text ?? "").join("") : "";
    return { status: createHash("sha256").update(first).digest("hex") === promptSha ? "matched" : "mismatch", agentType };
  }
  return { status: "absent", agentType };
}

async function codexEntries(path) {
  if (typeof path !== "string" || !path) return [];
  let text;
  try { text = await readFile(path, "utf8"); } catch { return []; }
  return text.split(/\r?\n/).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
}

/** La transcripción de la sesión de Codex muestra ese lanzamiento con ese nombre. El texto va cifrado y no se compara. */
async function codexCallBacks(path, toolUseId, name) {
  const call = (await codexEntries(path)).map(({ payload }) => payload).find((item) => item?.type === "function_call" && item.call_id === toolUseId);
  if (!call) return "absent";
  try { return JSON.parse(call.arguments).task_name === name ? "matched-reference" : "mismatch"; } catch { return "mismatch"; }
}

/** El encargo y el método, enteros, en la transcripción del propio subagente: Codex guarda cada entrega como un mensaje. */
async function codexReceived(path, agentId, promptSha) {
  const entries = await codexEntries(path);
  if (entries[0]?.payload?.id !== agentId) return "absent";
  const texts = entries.flatMap(({ payload }) => payload?.type === "message" && payload.role === "developer" && Array.isArray(payload.content) ? payload.content.map((block) => block?.text ?? "") : []);
  const commission = texts.find((text) => /^# Task t\d+ of operation /.test(text)), method = texts.find((text) => text.startsWith("<<<METHOD\n"));
  if (!commission || !method) return "absent";
  return createHash("sha256").update(`${commission.trimEnd()}\n\n${method.trimEnd()}\n`).digest("hex") === promptSha ? "matched" : "mismatch";
}

// El transcript guarda lo que escribio el modelo. Si escribio el encargo entero, su huella debe ser la del
// encargo (`matched`); si escribio la referencia corta, debe ser exactamente la referencia de esta operacion,
// tarea y huella (`matched-reference`). Que el hook la haya expandido lo dice el registro, no el transcript.
async function transcriptBacks(path, toolUseId, promptSha, { operationId, taskId }) {
  if (typeof path !== "string" || !path) return "absent";
  let text;
  try { text = await readFile(path, "utf8"); } catch { return "absent"; }
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes(toolUseId)) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const blocks = Array.isArray(entry?.message?.content) ? entry.message.content : [];
    const use = blocks.find((block) => block?.type === "tool_use" && block.id === toolUseId);
    if (!use) continue;
    const prompt = use.input?.prompt;
    if (typeof prompt !== "string") return "mismatch";
    if (prompt.trim() === `@lore-task ${operationId} ${taskId} sha256:${promptSha}`) return "matched-reference";
    return createHash("sha256").update(prompt).digest("hex") === promptSha ? "matched" : "mismatch";
  }
  return "absent";
}

function recordOf(artifact, taskId) {
  const found = (artifact?.tasks ?? []).find((task) => task.id === taskId);
  if (!found) throw new Error(`unknown task: ${String(taskId)}`);
  return found;
}

// El reloj, CONSULTADO. El kernel trae `due_at` por tarea y `delegationStatus`, y su propia
// declaracion —RELEASE_0.1.4_KERNEL.md— dice que los plazos informan el estado solo cuando los
// consultas y nunca programan ni ejecutan trabajo. Eso es exactamente lo que hay aqui: nadie
// programo nada y nadie ejecuto nada; solo se pregunta, y la respuesta es un muro con su edad.
//
// Por eso NO hay rechazo en `integrate`. Ejecutar juicio con el reloj es otra cosa —es decidir que
// una tarea vencida no se integra— y esa consecuencia la decide el host, no el kernel. El kernel
// declara; este archivo enseña lo que declara. Un muro dicho es capacidad prometida; un muro que
// ademas frena trabajo es una politica que nadie acudo.
//
// Un solo reloj para las dos superficies: `status` y `entry` se llaman por separado y cada una mide
// su propio `ahora`, asi que un `Date.now()` por tarea haria que dos tareas del mismo informe
// tuvieran edades incompatibles si el segundo cae entre medias.
function murosDeVencimiento(tareas, ahora = Date.now()) {
  const muros = [];
  for (const tarea of tareas ?? []) {
    // Tres horas distintas: el plazo de la entrega vale hasta que se integra; el de ejecución y la hora de mirarla, mientras corre.
    const corre = tarea?.state === "running";
    for (const [kind, hora] of [["due_at", tarea?.due_at], ["deadline", corre ? tarea.deadline : null], ["next_check", corre ? tarea.nextCheckAt : null]]) {
      const { overdue, dueAt } = delegationStatus({ dueAt: Date.parse(hora), state: tarea?.state }, ahora);
      if (!overdue) continue;
      muros.push({
        task: tarea.id,
        kind,
        state: tarea.state,
        role: tarea.role ?? null,
        [kind === "due_at" ? "due_at" : "at"]: new Date(dueAt).toISOString(),
        age_ms: ahora - dueAt,
        age_human: edadLegible(ahora - dueAt),
      });
    }
  }
  return muros;
}

// La edad en palabras, porque `age_ms` no lo lee nadie. Redondeo hacia abajo y sin decimales: una
// edad que dice 3 min cuando son 3 min y 59 s no esta mintiendo todavia, y una que dijera "hace un
// rato" no diria nada.
function edadLegible(ms) {
  if (!Number.isFinite(ms) || ms < 0) return null;
  const segundos = Math.floor(ms / 1000);
  if (segundos < 60) return `${segundos} s`;
  const minutos = Math.floor(segundos / 60);
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `${horas} h ${minutos % 60} min`;
  return `${Math.floor(horas / 24)} d ${horas % 24} h`;
}

function fraseDelMuro(muros) {
  if (muros.length === 0) return "";
  const dicho = { due_at: "vencida hace", deadline: "pasó su plazo de ejecución hace", next_check: "por mirar desde hace" };
  const lista = muros.map((m) => `${m.task} (${m.role ?? "sin rol"}, ${m.state}) ${dicho[m.kind]} ${m.age_human}`).join(", ");
  return ` ${muros.some((m) => m.kind === "due_at") ? "Tarea vencida, sin verificar" : "Reloj"}: ${lista}. El plazo informa, no bloquea: la consecuencia la decide quien coordina.`;
}

async function execute(sub, flags, stdout, track = null) {
  const payload = await readPayload(flags);

  // `entry` es la unica puerta y por eso va antes de `load`: no pide un id, porque lo que responde
  // es si hay algo abierto. Sin `--root` sigue fallando con el mismo mensaje que el resto.
  if (sub === "migrate") {
    const result = await migrateOperationsFile(requiredRoot(flags), { apply: payload.apply === true, from: payload.from ?? null });
    return emit(stdout, { ok: true, ...result, ...(result.applied || result.moved.length === 0 ? {} : { next: `repite con ${JSON.stringify({ ...(payload.from ? { from: payload.from } : {}), apply: true })} para mover las operaciones` }) });
  }

  if (sub === "entry") {
    const root = requiredRoot(flags);
    const entrada = operationEntry({ root });
    const fuera = (entrada.misplaced ?? []).map(({ file, ids }) => ` Hay operaciones guardadas en ${file}, que no es el archivo de estado (${ids.join(", ")}): ningún comando las ve hasta moverlas con operation migrate --json '${JSON.stringify({ from: file, apply: true })}'.`).join("");
    // Una operación que alguien dejó «cerrada» a mano ya no cuenta como abierta: se dice igual.
    const editadas = handEdited(root), aviso = editadas.length > 0 ? ` ${handEditedNotice(root, editadas)}` : "";
    if (!entrada.open) {
      const pendiente = aviso !== "" || (entrada.misplaced ?? []).some(({ open }) => open.length > 0);
      emit(stdout, { ok: !pendiente, gate: "operation_entry", ...entrada, ...(fuera + aviso ? { instruction: `operation entry:${fuera}${aviso}` } : {}) });
      if (fuera + aviso) process.stderr.write(`operation entry:${fuera}${aviso}\n`);
      return pendiente ? PUERTA_CERRADA : 0;
    }
    // El muro se consulta tambien en la puerta, y no solo en `status`: son las dos superficies por
    // las que se pregunta, y una que supiera y la otra no seria una consulta sino dos. Lo que
    // llega aqui es `pending_by_role`, que ya trae `due_at` porque operation-state no puede
    // importar el kernel.
    const muros = murosDeVencimiento((entrada.pending_by_role ?? []).flatMap(({ tasks }) => tasks ?? []));
    const instruction = `operation entry: hay una operacion abierta y su entrada sigue sin leerse. `
      + `Abre ${entrada.file} (${entrada.file_to_open}) antes de coordinar nada; ${entrada.next_step ? `siguiente: ${entrada.next_step}` : entrada.next_note}.`
      + (entrada.blocked_next_action ? ` La tarea está detenida: ${entrada.blocked_next_action}.` : "")
      + (entrada.next_step?.startsWith("prompt ") ? " Lanza con la herramienta del host y registra con confirm-delivery si el host lo observa. Para un lanzamiento externo constatado, registra dispatch con externalExecutor y launchEvidence." : "")
      + (entrada.also_open.length > 0 ? ` Tambien abiertas: ${entrada.also_open.join(", ")}.` : "")
      + fuera
      + fraseDelMuro(muros)
      + aviso;
    emit(stdout, { ok: false, gate: "operation_entry", ...entrada, ...(muros.length > 0 ? { muro: muros } : {}), instruction });
    process.stderr.write(`${instruction}\n`);
    return PUERTA_CERRADA;
  }

  if (sub === "recommend") {
    const root = requiredRoot(flags);
    if (!payload.contexto) throw new Error("recommend requiere contexto verificable de tarea, Pistas y skills del host");
    let offer = ofrecerFormaTrabajo(payload);
    if (flags.id) {
      const prior = await readOperation({ root, id: flags.id });
      if (["closed", "cancelled"].includes(prior.state)) {
        throw new Error("recommend no retoma preferencias de una operación terminal");
      }
      if (prior.coordinacion) {
        const savedFingerprint = prior.coordinacion.huellaContexto;
        const currentFingerprint = offer.fundamento?.huellaContexto;
        offer = ofrecerFormaTrabajo({
          ...payload,
          preferencia: {
            modalidad: prior.coordinacion.modalidad,
            skills: prior.coordinacion.skills,
            mismaOperacion: true,
            contextoCambioMaterial: !savedFingerprint || savedFingerprint !== currentFingerprint,
          },
        });
      }
    }
    return emit(stdout, { ok: true, offer });
  }
  if (sub === "hold") {
    if (present(flags.id)) {
      const context = await load(sub, flags);
      context.track = track;
      const artifact = completePrepared(context.artifact, payload);
      await persist(context, artifact);
      return emit(stdout, { ok: true, id: context.id, state: artifact.state, completed: Object.keys(payload) });
    }
    const root = requiredRoot(flags);
    const authority = payload.authority ?? { spend: [] };
    if (!Array.isArray(authority.spend)) {
      return emit(stdout, { ok: false, error: "hold requiere authority.spend como arreglo" });
    }
    if (authority.spend.length > 0) {
      return emit(stdout, { ok: false, error: "hold no acepta authority.spend: el gasto real pide credencial externa y se declara en otra ruta" });
    }
    const { artifact, file, migrated, warning } = await holdOperation({
      root,
      goal: payload.goal,
      intent: payload.intent ?? payload.goal,
      owner: payload.owner,
      authority,
      coordinacion: payload.coordinacion ?? null,
      scope: payload.scope,
      expected_effect: payload.expected_effect,
      done: payload.done,
      roles: payload.roles,
      verifier: payload.verifier,
      receipt: payload.receipt,
      economy: payload.economy ?? null,
      chain: payload.chain ?? null,
    });
    return emit(stdout, { ok: true, id: artifact.id, state: artifact.state, file, ...(migrated.length > 0 ? { migrated } : {}), ...(warning ? { warning } : {}) });
  }

  // Va antes de cargar la operación: unos datos que ya no se leen también se pueden reponer.
  if (sub === "reseal") {
    const id = requiredId(flags, sub);
    const hecho = await resealOperation(requiredRoot(flags), id, { restore: payload.restore === true || /^(?:yes|si|sí|true|1)$/i.test(flags.restore ?? ""), by: flags.by ?? payload.by, words: flags.words ?? payload.words });
    return emit(stdout, { ok: true, id, ...hecho, ...(hecho.resealed ? {} : { note: "el archivo ya dice lo que el kit registró" }) });
  }

  const context = await load(sub, flags);
  context.track = track;
  // Una operación terminada no cambia. Una sola guarda para todo lo que escribe; ver la hoja es consulta, y archivarla entera no la cambia.
  const consulta = (sub === "sheet" && !present(flags.json) && !present(flags.file)) || sub === "compact";
  if (WRITING_COMMANDS.includes(sub) && !consulta) {
    // Unos datos cambiados a mano se dicen antes que nada: «cerrada» pudo escribirla cualquiera.
    const editada = handEdited(context.root).find(({ id, data }) => id === context.id && !data);
    if (editada) throw new Error(handEditedReason(editada));
    assertNotTerminal(context.artifact);
  }

  if (sub === "authorize") {
    if (![payload.by, payload.words].every((value) => typeof value === "string" && value.trim() !== "")) {
      throw new Error("an authorization needs who authorized and the words said: by and words cannot be empty");
    }
    // Una guardada por una versión anterior puede esperar un efecto externo sin haber dicho su costo: se completa con `hold --id`.
    try { withDeclaredEffect(context.artifact, context.artifact); } catch (error) {
      throw new Error(`${message(error)}. Next step: operation hold --id ${context.id} --json '{"economy":{…},"chain":{…}}', then authorize`);
    }
    try { validateGateBContract({ ...context.artifact, next_action: context.artifact.next_legitimate_action }); } catch (error) {
      throw new Error(`${message(error)}. Next step: operation hold --id ${context.id} with those fields in --json, then authorize`);
    }
    const artifact = transitionArtifact(context.artifact, {
      state: "authorized",
      note: `autorizacion de ${payload.by}: "${payload.words}"`,
    });
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, state: artifact.state });
  }

  if (sub === "cancel") {
    if (present(flags.task)) {
      const taskId = requiredTask(flags);
      // `--reason` evita el JSON entre comillas, que cada terminal parte a su manera.
      const artifact = cancelTask(context.artifact, taskId, flags.reason === undefined ? payload : { ...payload, reason: flags.reason });
      await persist(context, artifact);
      return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
    }
    const artifact = cancelOperation(context.artifact, { by: payload.by, words: payload.words, archived: loadArchivedTasks(operationStatePath(context.root, context.id).file, context.artifact), hookLog: hookLinesFor(context.artifact, context.root, readHookLog({ limit: Infinity }), { rootOf: treeRoot }) });
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, state: artifact.state, ...archivedSheet(context, sub, "cancelada") });
  }

  if (sub === "pause") {
    const artifact = transitionArtifact(context.artifact, {
      state: "paused",
      note: present(payload.note) ? `pausa: ${payload.note}` : "operacion pausada",
    });
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, state: artifact.state });
  }

  if (sub === "plan") {
    const { artifact, task } = planTask(context.artifact, payload, { root: context.root });
    await persist(context, artifact);
    const notice = task.role === "worker" && !task.criteria ? "sin `criteria`, receive no comprueba que la entrega responda a cada punto del encargo" : commissionFileProblem(task, context.root);
    return emit(stdout, { ok: true, task: task.id, taskRecord: task, ...(notice ? { notice } : {}) });
  }

  if (sub === "dispatch") {
    const taskId = requiredTask(flags);
    if ((Object.hasOwn(payload, "externalExecutor") || Object.hasOwn(payload, "launchEvidence"))
        && (typeof payload.externalExecutor !== "string" || !payload.externalExecutor.trim()
          || typeof payload.launchEvidence !== "string" || !payload.launchEvidence.trim())) {
      throw new Error("external dispatch needs a non-empty externalExecutor label and launchEvidence");
    }
    // Sin `host`: este proceso no expone ninguna herramienta del host y no va a fingir que si. Lo
    // que `--tools` trae es la declaracion de quien opera, que queda escrita como tal.
    const artifact = dispatchTask(context.artifact, taskId, {
      host: {},
      declaredTools: declaredTools(flags.tools),
      hostName: payload.hostName,
      model: payload.model,
      effort: payload.effort,
      process: payload.process,
      externalExecutor: payload.externalExecutor,
      replaces: typeof payload.replaces === "string" ? payload.replaces : null,
      launchEvidence: payload.launchEvidence,
      retryChange: payload.retryChange,
      now: payload.now,
    });
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }

  if (sub === "obligations") {
    const artifact = declareObligations(context.artifact, payload.obligations);
    await persist(context, artifact);
    return emit(stdout, { ok: true, obligations: artifact.obligations, obligations_sha256: artifact.obligations_sha256 });
  }

  if (sub === "outputs") {
    const artifact = declareFinalOutputs(context.artifact, payload.outputs);
    await persist(context, artifact);
    return emit(stdout, { ok: true, final_outputs: artifact.final_outputs, final_outputs_sha256: artifact.final_outputs_sha256 });
  }

  if (sub === "fulfill") {
    const artifact = fulfillObligation(context.artifact, payload.id, { evidence: payload.evidence, at: payload.at ?? null, root: context.root });
    await persist(context, artifact);
    return emit(stdout, { ok: true, obligation: artifact.obligations.find((item) => item.id === payload.id) });
  }

  if (sub === "prompt") {
    const taskId = requiredTask(flags);
    const registro = recordOf(context.artifact, taskId), encargo = registro.commission_path;
    // Solo registrada y ya vista salir: la puerta no la deja lanzar otra vez, y aquí se dice lo mismo.
    const yaSalio = declaredOnly(registro) && seenLeaving(context.root, context.id, registro) ? `${taskId} ya salió: espera su entrega y recíbela con operation receive` : null;
    const puerta = launchability(context.artifact, taskId), blocked_by = puerta.blocked_by ?? yaSalio ?? commissionFileProblem(registro, context.root), launchable = blocked_by === null;
    return emit(stdout, { ok: true, task: taskId, ...renderTaskCommission(context.artifact, taskId), codex_task_name: agentTaskName(context.artifact.id, taskId), ...(encargo ? { terminal_prompt: commissionPrompt(resolve(context.root, encargo)) } : {}), launchable, launch_blocked_by: blocked_by });
  }

  if (sub === "confirm-delivery") {
    const taskId = requiredTask(flags);
    const { prompt_sha256, commission_sha256 } = taskPrompt(context.artifact, taskId);
    const observation = await observedDelivery(context.root, context.id, taskId, { promptSha: prompt_sha256, commissionSha: commission_sha256 });
    const artifact = confirmObservedDelivery(context.artifact, taskId, {
      observation,
      hostName: payload.hostName,
      model: payload.model,
      effort: payload.effort,
      now: payload.now,
    });
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }

  if (sub === "arbitrate") {
    const artifact = arbitrateRetry(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, artifact.retry_stop.task_id), retry_stop: artifact.retry_stop });
  }
  if (sub === "retry-search") {
    const artifact = recordRetrySearch(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, artifact });
  }

  if (sub === "consult") {
    const artifact = await consultCriterion(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, consultation: artifact.loaded.at(-1) });
  }

  if (sub === "card") {
    const handler = { offer: offerOperationCard, answer: answerOperationCard, arbitrate: arbitrateOperationCard }[flags.cardAction];
    const artifact = handler(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, card: flags.cardAction === "offer" ? artifact.perturbations.at(-1) : artifact.perturbations.find(card => card.id === payload.id) });
  }

  if (sub === "compare") {
    const artifact = compareTechnology(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, choice: artifact.technology_choices.at(-1) });
  }
  if (sub === "capability") return emit(stdout, { ok: true, capability: describeOperationCapability(context.artifact, payload) });
  if (sub === "trust") return emit(stdout, { ok: true, trust: operationTrust(context.artifact) });

  if (sub === "observe") {
    const taskId = requiredTask(flags);
    const artifact = observeTask(context.artifact, taskId, payload);
    await persist(context, artifact);
    const wall = attemptWall(artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId), ...(wall.stop ? { wall: wallReceipt(wall) } : {}) });
  }

  if (sub === "receive") {
    const taskId = requiredTask(flags);
    // `root` viaja porque sin el no hay contra que comparar: la huella que se sella en FASES.md tiene
    // que ser la de un archivo de este proyecto, y una ruta de fuera no se lee.
    const artifact = await receiveTask(context.artifact, taskId, { ...payload, root: context.root });
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }

  if (sub === "request-effect") {
    const artifact = requestExternalEffect(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, request: artifact.external_effect_requests.at(-1) });
  }

  if (sub === "approve-effect") {
    const artifact = approveExternalEffect(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, approval: artifact.external_effect_approvals.at(-1) });
  }

  if (sub === "revoke-effect") {
    const artifact = revokeExternalEffectApproval(context.artifact, { approvalId: payload.approvalId });
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, approval: artifact.external_effect_approvals.find((item) => item.id === payload.approvalId) });
  }

  if (sub === "effect-permission") {
    const { requestId, action, destination } = payload;
    const permission = authorizeExternalEffect(context.artifact, { requestId, action, destination });
    return emit(stdout, { ok: true, id: context.id, ...permission });
  }

  if (sub === "trace") {
    const artifact = recordInteractionTrace(context.artifact, payload.events);
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, state: artifact.state, interaction_events: artifact.interaction_trace.length });
  }

  if (sub === "self-report") {
    if (!Object.hasOwn(payload, "report")) throw new Error("self-report needs an explicit report field; leave it absent when the user has not declared one");
    const artifact = recordSelfReport(context.artifact, payload.report);
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, state: artifact.state, self_report: artifact.self_report });
  }

  if (sub === "attest") {
    const artifact = recordCoordinatorTestimony(context.artifact, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, id: context.id, state: artifact.state, testimony: artifact.coordinator_testimony.at(-1) });
  }

  if (sub === "review") {
    const taskId = requiredTask(flags);
    const artifact = reviewTask(context.artifact, taskId, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }

  if (sub === "verify") {
    const taskId = requiredTask(flags);
    const task = recordOf(context.artifact, taskId);
    if (task.state !== "reviewed") throw new Error("verify needs a reviewed task before executing any check");
    const executor = task.executor?.by ?? task.declared_route?.by ?? "";
    if (!String(payload.verifier ?? "").trim()) throw new Error("verification needs a verifier: who will read and judge");
    if (String(payload.verifier).trim().toLowerCase() === String(executor).trim().toLowerCase()) throw new Error("verification must be independent");
    if (payload.prepare === true) {
      const { artifact, prepared } = prepareHostVerification(context.artifact, taskId, { root: context.root, verifier: payload.verifier });
      await persist(context, artifact);
      return emit(stdout, { ok: true, task: taskId, prepared, launch_prompt: commissionPrompt(resolve(context.root, prepared.commission_path)), codex_task_name: verifierName(context.artifact.id, taskId), next_action: "launch another agent whose whole prompt is launch_prompt, copied as is (in Codex, a subagent named codex_task_name: it gets the commission when it starts); when it has written its verdict, run operation verify with the same verifier" });
    }
    const evidence = payload.evidence?.execution_receipt && !task.final_output ? payload.evidence
      : task.verification_request && payload.prepare !== false ? executeHostVerification(context.artifact, taskId, { root: context.root, verifier: payload.verifier })
        : await executeVerification(context.artifact, taskId, { root: context.root });
    const execution = assertExecuted(context.artifact, task, evidence, { requirePass: false });
    if (execution.passed !== true) {
      const rejected = rejectVerification(context.artifact, taskId, { verifier: payload.verifier, evidence, execution });
      await persist(context, rejected);
      emit(stdout, { ok: false, task: recordOf(rejected, taskId), next_action: "correct the result, receive it again, review it, then run verify", reason: "executed verification rejected the result" });
      return 1;
    }
    const artifact = verifyTask(context.artifact, taskId, { verifier: payload.verifier, observed: true, evidence });
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }

  if (sub === "reopen") {
    const taskId = requiredTask(flags);
    const artifact = reopenTask(context.artifact, taskId, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }
  if (sub === "integrate") {
    const taskId = requiredTask(flags);
    const artifact = integrateTask(context.artifact, taskId, payload);
    await persist(context, artifact);
    return emit(stdout, { ok: true, task: recordOf(artifact, taskId) });
  }

  // Cerrar archiva la hoja junto con la operación (2.6.2, criterio A-18): la mueve a la carpeta que ya usa `compact`. Primero se
  // guarda el cierre y después se mueve la hoja: si archivar falla (ya hay una hoja archivada con ese nombre, o la carpeta no se
  // puede escribir), el cierre ya guardado no se pierde ni se deshace, el comando termina bien y dice que la hoja quedó donde estaba,
  // por qué y adónde iba. Una operación sin hoja se cierra como siempre, sin mencionarla.
  if (sub === "close") {
    const artifact = closeOperation(context.artifact, { verification: payload.verification, perturbation_effects: payload.perturbation_effects ?? [], root: context.root, archived: loadArchivedTasks(operationStatePath(context.root, context.id).file, context.artifact), hookLog: hookLinesFor(context.artifact, context.root, readHookLog({ limit: Infinity }), { rootOf: treeRoot }) });
    await persist(context, artifact);
    // Cada carta y chispa con lo que se dijo de ella: lo que nadie nombró queda `not_observed`, y quien cierra lo ve aquí.
    return emit(stdout, { ok: true, id: context.id, state: artifact.state, completion: artifact.verification.completion, perturbations: artifact.verification.closure.perturbations.map(({ ref, effect }) => ({ ref, effect })), ...archivedSheet(context, sub, "cerrada") });
  }

  if (sub === "count") {
    if (["closed", "cancelled"].includes(context.artifact.state)) {
      const count = storedCount(context.artifact);
      return emit(stdout, { ok: true, id: context.id, count, ...(count ? {} : { note: `la operación terminó antes de que el kit guardara el conteo` }) });
    }
    return emit(stdout, { ok: true, id: context.id, count: closureCount(context.artifact, { archived: loadArchivedTasks(operationStatePath(context.root, context.id).file, context.artifact), hookLog: hookLinesFor(context.artifact, context.root, readHookLog({ limit: Infinity }), { rootOf: treeRoot }) }) });
  }

  // Archivar escribe un archivo antes de tocar el bloque: unos datos cambiados a mano se ven primero.
  if (sub === "compact" && payload.apply === true) {
    const editada = handEdited(context.root).find(({ id, data }) => id === context.id && !data);
    if (editada) throw new Error(handEditedReason(editada));
  }
  if (sub === "compact" && ["closed", "cancelled"].includes(context.artifact.state)) {
    if (payload.apply !== true) return emit(stdout, { ok: true, applied: false, operation: context.id, next: "la operación terminó: repite con {\"apply\":true} para archivarla entera" });
    const prepared = prepareOperationArchive(context.artifact);
    const archive = await writeArchive(context, prepared.name, prepared.document, (text) => isDeepStrictEqual(JSON.parse(text).artifact, context.artifact));
    await replaceBlockWithArchiveLine(context.root, context.artifact, archive);
    context.track.changed = context.track.ended = true;
    return emit(stdout, { ok: true, applied: true, operation: context.id, archive });
  }

  if (sub === "compact") {
    const prepared = prepareCompaction(context.artifact, { includeReceived: payload.includeReceived === true });
    const summary = { moved: prepared.moved, retained: prepared.retained };
    if (!prepared.document || payload.apply !== true) {
      return emit(stdout, { ok: true, applied: false, ...summary, next: prepared.document ? "repite con {\"apply\":true} para archivar" : "no hay tareas por archivar" });
    }
    const archive = await writeArchive(context, `${context.id}-${prepared.document.archived_at.replace(/[:.]/g, "-")}.json`, prepared.document);
    await persist(context, applyCompaction(context.artifact, { moved: prepared.moved, ...archive, at: prepared.document.archived_at }));
    return emit(stdout, { ok: true, applied: true, ...summary, archive });
  }

  // La hoja no pasa por `persist`: es un archivo aparte, junto al de operaciones, y escribirla no cambia el estado de la operación.
  // Sin carga se muestra, con el marcador derivado del estado recién leído. Un rechazo sube como error: `{ ok: false, error }` y código 1.
  // Al escribir, un criterio pesado no se rechaza: la respuesta dice cuánto pesa cada sección (`criterion`, `notes`) y, por host, qué
  // piezas se exigirían tras compactar en vez de entregarse (`reopen`), con la misma decisión que usa la reapertura.
  if (sub === "sheet") {
    if (!present(flags.json) && !present(flags.file)) return emit(stdout, { ok: true, text: renderSheet(context.root, context.id, context.artifact) });
    const written = writeSheet(context.root, context.id, payload, { artifact: context.artifact });
    if (track) track.changed = true;
    // Se carga aquí y no al principio: solo este subcomando lo usa, y el resto de la CLI no tiene por qué cargar los hooks de apertura.
    const { HOST_CAPACITY_BYTES, buildReopen } = await import("../hooks/reopen-payload.mjs");
    const reopen = Object.entries(HOST_CAPACITY_BYTES).map(([host, capacityBytes]) => {
      const decided = buildReopen({ root: context.root, host, capacityBytes, operation: context.id });
      const pieces = decided.require.filter((piece) => piece.kind === "sheet" || piece.kind === "section").map((piece) => (piece.kind === "sheet" ? "hoja" : piece.pointer));
      return { host, capacityBytes, required: decided.operation === context.id ? [...new Set(pieces)] : null };
    });
    return emit(stdout, { ok: true, ...written, reopen, reopenNote: "Lo que se exigiría leer tras compactar en cada host, contra su capacidad medida (0: sin medir, se exige todo). El aviso suma su encabezado: en el límite puede exigirse una pieza más. null: no se pudo estimar desde esta raíz." });
  }

  // La sesión dice qué operación sirve, en vez de que el kit lo deduzca. No escribe en la operación: mueve la marca de la sesión.
  if (sub === "current") {
    assertNotTerminal(context.artifact);
    if (track) track.changed = true;
    const { sessionIdFromEnv } = await import("../hooks/lore-state.mjs");
    let sheet = null;
    try { sheet = renderSheet(context.root, context.id, context.artifact); } catch { /* sin hoja, o dañada: se dice con null */ }
    return emit(stdout, { ok: true, id: context.id, state: context.artifact.state, sheet, ...(sessionIdFromEnv(track?.env ?? process.env) === null ? { note: "este host no le dice su sesión a la CLI: tras compactar, el kit busca este comando en el registro de la sesión" } : {}) });
  }

  if (sub === "status") {
    const ahora = Date.now();
    const muros = murosDeVencimiento(context.artifact.tasks ?? [], ahora);
    const vencido = new Set(muros.filter((m) => m.kind !== "next_check").map((m) => m.task));
    // El `overdue` que se escribe al observar no se tira: es la vencida que alguien YA vio y nadie
    // consulto despues. El reloj no lo reemplaza, lo confirma —son la misma pregunta hecha por dos
    // caminos— y por eso la linea dice vencido con cualquiera de los dos.
    const observado = new Map((context.artifact.tasks ?? []).map((task) => [task.id, task.overdue === true]));
    const tasks = taskSummary(context.artifact).map((task) => ({ ...task, overdue: vencido.has(task.id) || observado.get(task.id) === true }));
    const wall = attemptWall(context.artifact);
    const calibration = calibrateEstimates(context.artifact.tasks ?? []);
    const measured = Object.fromEntries(Object.entries(calibration).filter(([, value]) => value.measured !== false));
    const suggestions = Object.fromEntries(Object.entries(measured).map(([key, value]) => [key,
      `sugerencia, no regla: el tiempo suele ser ${value.medianRatio} de lo estimado (${value.samples} muestras)`,
    ]));
    const seed = await readCalibrationSeed();
    const seedByKind = new Map((seed?.entries ?? []).map((entry) => [entry.kind, entry]));
    const measuredKeys = new Set(Object.entries(calibration).filter(([, value]) => value.measured !== false).map(([key]) => key));
    const calibrationLines = [];
    for (const task of context.artifact.tasks ?? []) {
      // Misma clave que la calibracion: ejecutor cuando lo hay, declaracion cuando no. Preguntar por
      // una clave distinta daria la referencia inicial a una tarea que ya tiene su propia medicion.
      const loHizo = task.executor ?? task.declared_route ?? null;
      const key = `${task.role ?? "unknown"}|host=${loHizo?.host ?? "unspecified"}|model=${loHizo?.model ?? "unspecified"}`;
      if (measuredKeys.has(key)) continue;
      const entry = typeof task.kind === "string" ? seedByKind.get(task.kind) : null;
      const line = entry
        ? `referencia inicial (no medida en tu máquina): suele tardar del orden de ${entry.medianMinutes} min, hasta unos ${entry.p80Minutes} min; viene de ${entry.samples} trabajos de una sesión del ${seed.header.observedOn}; tu propia medición la reemplaza con 3 muestras`
        : "sin referencia";
      calibrationLines.push({ task: task.id, line });
    }
    const editadas = handEdited(context.root).filter(({ id }) => id === context.id);
    return emit(stdout, {
      ok: true,
      id: context.id,
      state: context.artifact.state,
      ...(editadas.length > 0 ? { hand_edited: editadas[0].data ? "view" : "data", warning: handEditedNotice(context.root, editadas) } : {}),
      tasks,
      calibrationLines,
      ...(Object.keys(measured).length > 0
        ? { calibration, suggestions }
        : { calibrationNote: "calibración no medida: se requieren al menos 3 muestras por clave" }),
      ...(wall.stop ? { wall: wallReceipt(wall) } : {}),
      ...(muros.length > 0 ? { muro: muros } : {}),
      ...(Array.isArray(context.artifact.final_outputs)
        ? { final_outputs: context.artifact.final_outputs.map((item) => ({ id: item.id, path: item.path, criterion: item.criterion })) }
        : {}),
      coordinator_testimony: context.artifact.coordinator_testimony ?? [],
      ...(Array.isArray(context.artifact.obligations)
        ? { obligations: context.artifact.obligations.map((item) => ({ id: item.id, description: item.description, fulfilled: item.fulfilled ? Object.keys(item.fulfilled.evidence ?? {})[0] ?? "unknown" : null })) }
        : {}),
    });
  }

  const verdict = await resumeOperation({ root: context.root, id: context.id });
  if (verdict.allowed && verdict.artifact.state === "paused") {
    const artifact = transitionArtifact(verdict.artifact, { state: "running", note: "operación reanudada" });
    await persist(context, artifact);
    return emit(stdout, {
      ok: true,
      id: context.id,
      allowed: verdict.allowed,
      reason: verdict.reason,
      state: artifact.state,
    });
  }
  return emit(stdout, {
    ok: true,
    id: context.id,
    allowed: verdict.allowed,
    reason: verdict.reason,
    state: verdict.artifact.state,
  });
}

function wallReceipt(wall) {
  return {
    ...wall,
    instruction: "stop_and_search",
    attempted: wall.attempts.map((attempt) => attempt.text),
  };
}

// Enmiendas 2 y 3 de la spec de la 2.6.2: cuando un comando que cambia la operación termina bien y encuentra en su entorno la sesión
// del host, anota «esta sesión modificó esta operación» en el estado de sesión del kit, y la reapertura tras compactar lee esa marca
// antes de mirar el registro. «Cambia la operación» es haber escrito su estado o su hoja: planificar, despachar, confirmar una
// entrega, recibir, revisar, verificar, integrar, escribir la hoja, autorizar, pausar, reanudar una pausada y los demás que guardan.
// La mueve también `current`, que es la sesión diciendo cuál sirve. No la mueve mirar (`status`, `prompt`, `sheet` sin carga, `entry`, un `resume` que solo responde, un `compact` sin aplicar), ni un
// comando rechazado, ni un `--id` que no existe: ninguno de esos llega aquí. Cerrar o cancelar la operación quita la marca que la nombra.
// La raíz es la de `--root`, que para un comando que terminó bien es la carpeta donde vive el archivo de operaciones: la misma que
// resuelve la reapertura. Es una ayuda: sin sesión en el entorno no escribe nada, y si no puede escribir (o cargar el módulo de los
// hooks) no dice nada y el comando ya terminó.
async function markServedOperation(track, flags, env) {
  try {
    if (!present(flags.id) || !present(flags.root)) return;
    const { clearServedOperation, sessionIdFromEnv, writeServedOperation } = await import("../hooks/lore-state.mjs");
    const sessionId = sessionIdFromEnv(env);
    if (sessionId === null) return;
    if (track.ended) clearServedOperation(sessionId, resolve(flags.root), String(flags.id));
    else writeServedOperation(sessionId, resolve(flags.root), String(flags.id));
  } catch { /* la marca no frena la CLI */ }
}

export async function runOperationCli(argv = [], { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  const list = Array.isArray(argv) ? argv.map((token) => String(token)) : [];
  const sub = list.length > 0 && !list[0].startsWith("-") ? list[0] : null;
  if (sub === "help" || list.includes("--help") || list.includes("-h")) {
    stdout.write(`${operationHelp(sub === "help" ? list[1] : sub)}\n`);
    return 0;
  }
  if (sub === null || !COMMANDS.includes(sub)) {
    stderr.write(`${sub === null ? "operation needs a subcommand" : `unknown operation subcommand: ${sub}`}\n`);
    stderr.write(`${usage()}\n`);
    return 2;
  }
  try {
    if (sub === "card" && !["offer", "answer", "arbitrate"].includes(list[1])) throw new Error("card needs offer, answer or arbitrate");
    const flags = parseFlags(list.slice(sub === "card" ? 2 : 1));
    if (sub === "card") flags.cardAction = list[1];
    const track = { changed: false, env };
    const code = ["entry", "recommend", "status", "capability", "trust", "effect-permission", "migrate", "prompt", "count", "current"].includes(sub)
      ? await execute(sub, flags, stdout, track)
      : await withOperationLock(requiredRoot(flags), () => execute(sub, flags, stdout, track));
    if (code === 0 && track.changed) await markServedOperation(track, flags, env);
    if (typeof track.warning === "string") stderr.write(`${track.warning}\n`);
    return code;
  } catch (error) {
    return fail(stdout, error, stderr);
  }
}

// Este archivo es dos cosas a la vez, y solo una de ellas se ejecutaba. Lo exportado lo consume
// la facade —`lore-plugin.mjs operation`, que es la via publicada— y lo importado lo consumen las
// pruebas. Pero el `usage()` de arriba anuncia la forma "operation <sub> --root <dir>", que es este
// archivo como proceso, y por ahi no pasaba nada: sin salida y con codigo 0. Un ok vacio es lo peor
// que puede responder una puerta, porque quien pregunto se va con la certeza de haber preguntado.
//
// La comparacion es de rutas resueltas, no de cadenas: por symlink o por `\` de Windows el mismo
// archivo llega con dos formas distintas, y una guarda que no reconoce su propia ruta volveria a
// fallar en silencio en el host que mas la usa. Importado, esto no corre.
const invocadoComoProceso = process.argv[1] !== undefined
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invocadoComoProceso) {
  process.exitCode = await runOperationCli(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
  });
}
