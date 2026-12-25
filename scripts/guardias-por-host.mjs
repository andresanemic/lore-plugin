#!/usr/bin/env node
// Qué guardia está conectada en cada host, leído de los archivos que lo deciden.
// Uso: node scripts/guardias-por-host.mjs [en|es]
import { readFileSync } from "node:fs";
import { join } from "node:path";

const raiz = join(import.meta.dirname, "..");
const leer = (rel) => readFileSync(join(raiz, rel), "utf8");

// `llama`: la llamada que la guardia hace, si el archivo atiende varias. `archivo`: el que atiende la guardia en hooks.json; `orden`, con qué palabra se le llama, si el evento lo comparten dos. `opencode`: las llamadas que la ejercen en el adaptador.
const GUARDIAS = [
  { guardia: "puerta de delegación", eventos: ["PreToolUse"], archivo: "delegation-guard.mjs", opencode: ["delegationBlock(", "puertaDeDelegacion("],
    en: "Blocks a delegation that has no registered commission", es: "Bloquea una delegación sin encargo registrado" },
  { guardia: "carpetas de la tarea", eventos: ["PreToolUse"], archivo: "codex-guard.mjs", llama: "boundsReason(", opencode: ["outOfBounds("],
    en: "Stops an agent writing outside its task's folders, if the task names them", es: "Frena a un agente que escribe fuera de las carpetas de su tarea, si la tarea las nombra" },
  { guardia: "registro de entregas", eventos: ["PreToolUse", "PostToolUse"], archivo: "delivery-observer.mjs", opencode: ["observeDelivery(", 'observarEntrega("pre"', 'observarEntrega("post"'],
    en: "Records that a commission reached the agent", es: "Registra que el encargo le llegó al agente" },
  { guardia: "reapertura tras compactar", eventos: ["Stop"], archivo: "postcompact-read-guard.mjs", opencode: ["postcompact-read-guard"],
    en: "Checks that files were reopened after compaction", es: "Comprueba que se reabrieron los archivos tras compactar" },
  { guardia: "Lore escrito sin barrido", eventos: ["PostToolUse"], archivo: "codex-guard.mjs", pideTurno: true, alCerrar: true, opencode: ["evaluateState(", "formatIntervention("],
    en: "Warns when Lore was written and not yet checked", es: "Avisa si se escribió Lore y falta revisarlo" },
  { guardia: "pregunta por escritura ajena", eventos: ["PreToolUse"], archivo: "codex-guard.mjs", opencode: ["preguntar({", "ctx.permission.assert("],
    en: "Asks you before writing in another project's Lore", es: "Te pregunta antes de escribir en el Lore de otro proyecto" },
  { guardia: "pregunta por el Lore propio", eventos: ["PreToolUse"], archivo: "codex-guard.mjs", llama: "ownLorePaths(jurisdiction", opencode: ["ownLorePaths(desde", "preguntar({", "ctx.permission.assert("],
    en: "Asks you before saving criteria in this project's Lore", es: "Te pregunta antes de guardar criterio en el Lore de este proyecto" },
  { guardia: "cambio en el Lore vecino", eventos: ["PostToolUse", "Stop"], archivo: "codex-guard.mjs", opencode: ["watchNeighbours(", "formatNeighbours("],
    en: "Names changes in another project's Lore that it did not see you approve", es: "Nombra los cambios en el Lore de otro proyecto que no te vio aprobar" },
  { guardia: "aviso de apertura", eventos: ["SessionStart"], archivo: "session-opening-hook.mjs", opencode: ["contextFor("],
    en: "Names the files to open when a session starts", es: "Nombra los archivos que hay que abrir al empezar" },
  { guardia: "recordatorio por turno", eventos: ["UserPromptSubmit"], archivo: "codex-guard.mjs", orden: "user_prompt_submit", opencode: ["inyeccion(", '"chat.message": registrado('],
    en: "Repeats a short reminder during the session", es: "Repite un recordatorio breve durante la sesión" },
];

export function guardiasPorHost({
  hooks = JSON.parse(leer("hooks/hooks.json")),
  adaptador = leer("hooks/opencode-plugin.js"),
  guardia = leer("hooks/codex-guard.mjs"),
  manifiestoCodex = JSON.parse(leer(".codex-plugin/plugin.json")),
} = {}) {
  // Codex solo corre los hooks que su manifiesto declara.
  const codexDeclara = [manifiestoCodex.hooks ?? []].flat().some((ruta) => String(ruta).endsWith("hooks/hooks.json"));
  // Una sola pasada es lo correcto: un comentario de bloque termina en el primer `*/` y no se anida.
  const codigo = adaptador.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{}),])\/\/.*$/gm, "$1");
  const comandos = (evento) => (hooks.hooks?.[evento] ?? []).flatMap((grupo) => grupo.hooks ?? []).map((hook) => hook.command ?? "");
  // Donde no llega `turn_id`, la misma guardia corre al cerrar el turno si `Stop` la nombra.
  const alCerrar = (item) => item.alCerrar && comandos("Stop").some((comando) => comando.includes(`${item.archivo}" stop`));
  // codex-guard se retira en PostToolUse cuando no llega `turn_id`, y Claude Code no lo envía.
  const soloConTurno = /event === "post_tool_use" && typeof data\.turn_id !== "string"\) OK\(/.test(guardia);
  return GUARDIAS.map((item) => {
    const conectada = item.eventos.every((evento) => comandos(evento).some((comando) => comando.includes(item.archivo) && (!item.orden || comando.endsWith(` ${item.orden}`)))) && (!item.llama || guardia.includes(item.llama));
    return {
      guardia: item.guardia,
      claude: conectada && (!(item.pideTurno && soloConTurno) || Boolean(alCerrar(item))),
      // Codex marca como fallido un hook que pregunta, y la llamada sigue: ahí no se conecta.
      codex: conectada && codexDeclara,
      opencode: item.opencode.every((llamada) => codigo.includes(llamada)),
    };
  });
}

export function tablaGuardias(lang, filas = guardiasPorHost()) {
  const [titulo, si, no] = lang === "es" ? ["Qué hace", "Sí", "No"] : ["What it does", "Yes", "No"];
  return [
    `| ${titulo} | Claude Code | Codex | OpenCode |`,
    "|---|---|---|---|",
    ...filas.map((fila) => `| ${GUARDIAS.find((item) => item.guardia === fila.guardia)[lang]} | ${[fila.claude, fila.codex, fila.opencode].map((valor) => (valor ? si : no)).join(" | ")} |`),
  ].join("\n");
}

if (process.argv[1]?.endsWith("guardias-por-host.mjs")) console.log(tablaGuardias(process.argv[2] === "es" ? "es" : "en"));
