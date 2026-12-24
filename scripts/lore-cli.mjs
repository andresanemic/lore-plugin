// The local entry point: the executable MYCELIUM prose invokes by path.
//
// It exists because the prose orders a command that had exactly one resolution — the npm
// registry, where the package was not published. An instruction that names something the host
// does not have is not an instruction: it is a promise, and a promise writes no receipt.
//
// Why a separate entry instead of `lore-plugin.mjs`: that file carries the whole surface and needs the whole package beside it.
// This entry does MYCELIUM, the level knob, the hygiene scan and the commands the skills order by itself; everything else it runs
// from the full copy of the kit that each host has (`copia-completa.mjs`). Without that copy it says where it looked and exits
// with its own code.
// The behaviour below is the installed `lore-plugin.mjs` behaviour, reduced to this subset.
// It is not a re-implementation: a receipt computed two ways would be a second truth.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { evaluateState, formatIntervention, receiptClaims } from "../hooks/lore-guard.mjs";
import { approvalOf, claimAnnounce, federatedRule, formatBodies, readReceipt, snapshot, unnamedBodies, writeReceipt, RECEIPT } from "../hooks/lore-state.mjs";
import { DEFECTO_NIVEL, NIVELES, estado, estadoDir, marca } from "../hooks/lore-turno.mjs";
import { DELEGADOS, SIN_COPIA, copiaCompleta, dondeBusca } from "./copia-completa.mjs";
import { scanHygiene, salidaHygiene } from "./hygiene.mjs";
import { SKILL_COMMANDS_HELP, exitWithSkillCommand } from "./skill-commands.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(here, "..", "..");

const args = process.argv.slice(2);
const command = args[0];
const tree = args.includes("--tree") ? resolve(args[args.indexOf("--tree") + 1]) : process.cwd();

function usage(stream = process.stderr) {
  stream.write([
    "Usage: lore-cli mycelium receipt   [--tree <dir>] [--sweep-type structural|full] [--accept-always-on]",
    "       lore-cli mycelium bodies    [--tree <dir>]",
    "       lore-cli mycelium federated [--tree <dir>]",
    "       lore-cli mycelium announce  [--tree <dir>]",
    "       lore-cli hygiene [ruta] [--json]",
    "       lore-cli nivel [off|lite|full]",
    ...SKILL_COMMANDS_HELP.map((line) => `       lore-cli ${line}`),
    `       lore-cli ${DELEGADOS.join("|")} …   run by the full copy of the kit on this host`,
    "       lore-cli --help",
    "",
  ].join("\n"));
}

// Preguntar la guía sale con 0, también aquí: esta entrada es la misma CLI reducida, y la prosa
// la invoca por ruta. Un 2 donde solo se preguntaba delata a quien no conoce el 2.
// `operation` trae la suya, por subcomando: sin ella el agente termina leyendo el código para saber qué escribir.
if (command === undefined || (command !== "operation" && (args.includes("--help") || args.includes("-h")))) {
  usage(process.stdout);
  process.exit(0);
}

exitWithSkillCommand(command, args.slice(1));

// Lo demás lo hace la copia completa del host, en un proceso aparte y con el mismo entorno. La entrada vive en `entry/<host>/scripts`.
if (DELEGADOS.includes(command)) {
  const donde = { host: basename(resolve(here, "..")), desde: here };
  const completa = copiaCompleta(donde);
  if (completa) process.exit(spawnSync(process.execPath, [completa, ...args], { stdio: "inherit" }).status ?? 1);
  console.error(`«${command}» lo hace la copia completa del kit y aquí no hay ninguna. Se buscó en: ${dondeBusca(donde).join("; ")}. Instala Lore Plugin en este host y vuelve a correrlo.`);
  process.exit(SIN_COPIA);
}

// Records that the MYCELIUM sweep ran over this tree. The receipt is a fact derived from the
// content of the Lore, not a sentence about it.
if (command === "mycelium") {
  const sub = args[1];
  if (!["receipt", "bodies", "announce", "federated"].includes(sub)) {
    usage();
    process.exit(2);
  }

  // The receipt distinguishes between structural scan (bodies/federated) and full scan
  // (every clue with its step). MYCELIUM closure is not taken for granted after running only
  // the structural scans: the receipt records which type of scan was performed.
  // Una opción que no existe se dice: ignorada, `--full` registraba otra cosa que la que se pidió.
  const extrana = args.slice(2).find((arg, at) => arg.startsWith("--") && !["--tree", "--sweep-type", "--accept-always-on"].includes(arg) && args[at + 1] !== "--tree");
  if (extrana) {
    console.error(`Unknown option for mycelium: ${extrana}. It takes --tree <dir>, --sweep-type structural|full and --accept-always-on.`);
    process.exit(2);
  }
  const sweepTypeIndex = args.indexOf("--sweep-type");
  const sweepType = sweepTypeIndex === -1 ? "structural" : args[sweepTypeIndex + 1];
  if (!["structural", "full"].includes(sweepType)) {
    console.error(`Invalid --sweep-type: ${sweepType}. Must be "structural" or "full".`);
    process.exit(2);
  }

  // Is this tree's criterion actually loaded? Reports data, not a verdict: a body that is not
  // named is repaired either by naming it so it loads, or by declaring it out of the universe
  // in writing with its reason — and no directory walk knows which one applies.
  if (sub === "bodies") {
    console.log(formatBodies(unnamedBodies(tree), tree));
    process.exit(0);
  }

  // Federated check: the always-on of a bot that federates sibling trees carries the triplete
  // rule. Reports data, not a verdict: in red it says the rule is missing and points at
  // transmute-lore UPGRADE. It does not demand literal bodies.
  if (sub === "federated") {
    const { source, rule } = federatedRule(tree);
    const cierre = "This scan does not close the sweep: it checked one rule, not what step runs each clue. Closing needs the full MYCELIUM pass and then `mycelium receipt`.";
    if (source === null) console.log(`No CLAUDE.md or AGENTS.md at ${tree} - nothing to check the federated load against.`);
    else if (rule === null) console.log(`No lore/enrutamiento.md at ${tree} - not a federated bot, nothing to check.`);
    else if (rule) console.log(`${source}: federated load declares the triplete rule.\n${cierre}`);
    else console.log(`  the always-on block of ${source} does not declare the triplete rule for sibling trees\n\nDeclare the rule or run transmute-lore UPGRADE.\n${cierre}`);
    process.exit(rule === false ? 1 : 0);
  }

  // The Announce budget: claims one of the tree's three slots. It does not emit the announce
  // —that is the agent's prose— and it does not decide its content; it only says whether
  // budget is left, and declares its own coverage for the same reason `bodies` does.
  if (sub === "announce") {
    const claim = claimAnnounce(tree);
    if (claim.granted) {
      console.log(`Announce ${claim.used}/${claim.pool} claimed for ${tree}.`);
      console.log("This meters per tree. One per session is written in use-lore and nothing here checks it.");
      process.exit(0);
    }
    console.log(claim.reason === "exhausted"
      ? `Announce pool spent for ${tree} (${claim.used}/${claim.pool}). No budget left. A full sweep recorded over changed Lore refills it: node "${process.argv[1]}" mycelium receipt --tree "${tree}" --sweep-type full --accept-always-on`
      : `${claim.reason === "no-sweep" ? `The ${RECEIPT} at ${tree} was left when a session opened` : `No ${RECEIPT} at ${tree}`} - no recorded sweep to meter an announce against.`);
    process.exit(1);
  }

  const current = snapshot(tree);
  if (current.fileCount === 0) {
    console.log(`No Lore files found under ${tree} - nothing to record.`);
    process.exit(1);
  }
  const guard = evaluateState(current, readReceipt(tree));
  // Sin la opción de aceptación NO se escribe. El nombre invita a usarlo como consulta y
  // grababa estado en el árbol; escribir es el efecto, y el efecto se pide explícito. Es el
  // mismo contrato que la entrada completa, y el mismo texto: una salida, no dos.
  if (!args.includes("--accept-always-on")) {
    console.log(`Nothing recorded for ${tree}: mycelium receipt writes ${RECEIPT}, and writing needs the explicit --accept-always-on.`);
    console.log(`Would record ${current.fileCount} Lore file(s) in ${tree}; digest ${current.digest.slice(0, 12)}...`);
    if (guard.requiresApproval) console.log(formatIntervention({ ...guard, pendingLore: false }, { root: tree }));
    console.log("Missing: --accept-always-on — the acceptance of this tree's state. Nothing was written and nothing was changed.");
    console.log(`Sweep type it would declare: ${sweepType}. ${sweepType === "full" ? "Nothing checks that the FULL MYCELIUM sweep ran." : "A STRUCTURAL scan does not certify that the full MYCELIUM sweep ran."}`);
    process.exit(2);
  }
  const value = writeReceipt(tree, { ...current, sweepType, approval: approvalOf(tree, current) });
  console.log(`MYCELIUM state recorded for ${current.fileCount} Lore file(s) in ${tree}`);
  for (const line of receiptClaims(value)) console.log(line);
  console.log(`${RECEIPT}: ${value.digest.slice(0, 12)}...`);
  process.exit(0);
}

// El escaneo de higiene de salida. `save-to-lore` lo ordena al cerrar cada pase y lo nombra
// `lore-plugin hygiene`, que es la entrada de la via npm: en un host donde esa via no resuelve,
// la orden no se puede correr donde se la pide (friccion 6, recibo de Desarrollo Web
// 2026-10-04). Aqui se ofrece la MISMA escaneo, delegando en `hygiene.mjs` y con la misma
// redaccion — no una copia: el escaneo y su salida son de solo lectura y no propongan nada
// que no fuera a proponer la otra entrada.
if (command === "hygiene") {
  const targetPath = args.slice(1).find((arg) => arg !== "--json") ?? process.cwd();
  for (const linea of salidaHygiene(scanHygiene(resolve(targetPath)), { json: args.includes("--json") })) {
    console.log(linea);
  }
  process.exit(0);
}

// The per-turn reminder knob. It lives outside the tree on purpose: the level belongs to the
// person, not the project, and has to hold in an area, in a bot and in a tree with no Lore.
if (command === "nivel") {
  const pedido = args[1];
  if (pedido === undefined) {
    console.log(`nivel: ${estado(estadoDir()).nivel} (${NIVELES.join(" | ")}; por defecto ${DEFECTO_NIVEL})`);
    process.exit(0);
  }
  const escrito = estado(estadoDir(), pedido);
  console.log(`nivel: ${escrito.nivel} — escrito en ${escrito.ruta}`);
  console.log(`marca en la linea de estado: ${marca(escrito.nivel) || "(ninguna: apagado)"}`);
  process.exit(0);
}

// Una entrada instalada puede ser más vieja que la skill que la nombra: dice cuál es para que se note.
let version = "desconocida";
try { version = JSON.parse(readFileSync(resolve(here, "..", "package.json"), "utf8")).version; } catch { /* sin manifiesto se dice que no se sabe */ }
console.error(`comando desconocido: ${command} (lore-cli ${version})`);
usage();
process.exit(2);