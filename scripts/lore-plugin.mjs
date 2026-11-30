#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claudeCommands, claudePluginInstallPath, installClaude, installCodex, installOpenCode, refreshCodexPlugin } from "./installer.mjs";
import { installClaudeStatuslineFromInstalledCopy, uninstallClaudeStatusline } from "./install-claude-statusline.mjs";
import { codexCachedPluginRoot, inspectCodexContent, inspectCodexHooks, reportCodexHooks } from "./doctor-codex.mjs";
import { diagnoseClaude, diagnoseOpenCode } from "./doctor-hosts.mjs";
import { evaluateState, formatIntervention } from "../hooks/lore-guard.mjs";
import { claimAnnounce, unnamedBodies, readReceipt, snapshot, writeReceipt, RECEIPT } from "../hooks/lore-state.mjs";
import { DEFECTO_NIVEL, NIVELES, estado, estadoDir, marca } from "../hooks/lore-turno.mjs";
import { scanHygiene, salidaHygiene } from "./hygiene.mjs";
import { RECIBO, escribirRecibo, informe, verificar, verificarRecibo } from "./vigilante.mjs";

const args = process.argv.slice(2);
const command = args[0];
const targetIndex = args.indexOf("--target");
const target = targetIndex === -1 ? null : args[targetIndex + 1];
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function usage(stream = process.stdout) {
  stream.write([
    "Usage: lore-plugin install --target codex|claude|opencode|all",
    "       lore-plugin doctor claude|opencode",
    "       lore-plugin doctor codex [--plugin-root <dir>]",
    "       lore-plugin statusline install|uninstall",
    "       lore-plugin nivel [off|lite|full]",
    "       lore-plugin crystallize pack --bot <dir> --out <file.md>",
    "       lore-plugin crystallize extract --from <file.md> --out <dir>",
    "       lore-plugin hygiene [ruta] [--json]",
    "       lore-plugin vigilante [raiz] [--json] [--escribir]   verifica desde afuera que cada FASES siga al trabajo",
    "       lore-plugin vigilante verify <recibo>                recalcula el digest de un recibo",
    "       lore-plugin fases install-hook [repo]                 pre-commit: sin FASES.md del arbol no entra el commit",
    "       lore-plugin operation <command> --root <dir> [--id <op>] [--json <payload>]",
    "       lore-plugin operation prompt|confirm-delivery --root <dir> --id <op> --task <t>   entrega de un trabajador observada por el host",
    "       lore-plugin operation obligations|fulfill --root <dir> --id <op> --json <payload>   obligaciones del encargo y su evidencia",
    "       lore-plugin opencode-permissions [--project <dir>] [--from-routing] [--allow <path>...] [--write]",
    "       lore-plugin opencode-sandbox <dir> [--json]",
    "       lore-plugin mycelium receipt [--tree <dir>] [--sweep-type structural|full]",
    "       lore-plugin mycelium bodies|announce|federated [--tree <dir>]",
    "       lore-plugin --help",
    "",
  ].join("\n"));
}

// Preguntar la guía no es equivocarse: se imprime y se sale con 0. Antes `--help` caia en el mismo
// `process.exit(command ? 2 : 0)` que un comando desconocido, así que quien solo quería leer las
// órdenes tenía que leer un 2 antes que el texto. La bandera manda donde aparezca: pedir la guía
// es inequívoco, y el bloque de abajo es el mismo que siempre-printaba, no una segunda verdad.
// Lo que no existe todavía es ayuda por comando, y eso es otro trabajo.
if (command === undefined || args.includes("--help") || args.includes("-h")) {
  usage();
  process.exit(0);
}

if (command === "statusline" && ["install", "uninstall"].includes(args[1])) {
  const home = homedir();
  const installedPackageRoot = claudePluginInstallPath({ home });
  const result = args[1] === "install"
    ? installClaudeStatuslineFromInstalledCopy({ home, installedPackageRoot })
    : uninstallClaudeStatusline({ home, packageRoot: installedPackageRoot });
  console.log(`Claude Code statusline ${args[1]} complete: ${result.settingsPath}.`);
  process.exit(0);
}

if (command === "doctor" && args[1] === "codex") {
  const rootIndex = args.indexOf("--plugin-root");
  let pluginRoot;
  try { pluginRoot = rootIndex === -1 ? codexCachedPluginRoot() : resolve(args[rootIndex + 1]); }
  catch (error) { console.log(`AVISO ${error.message}`); process.exit(1); }
  console.log(`Plugin examinado: ${pluginRoot}`);
  const content = inspectCodexContent(pluginRoot);
  console.log(`Contenido instalado: ${content.actual ?? "no comprobable"} — ${content.status}; el recibo local detecta cambios, no es una firma de editor.`);
  const hooks = inspectCodexHooks({ pluginRoot });
  console.log(reportCodexHooks(hooks));
  process.exit(hooks.some((hook) => hook.status !== "coincide con la config local") || content.status !== "íntegro según el recibo local" ? 1 : 0);
}

if (command === "doctor" && args[1] === "claude") {
  console.log(diagnoseClaude().join("\n"));
  process.exit(0);
}

if (command === "doctor" && args[1] === "opencode") {
  console.log(diagnoseOpenCode().join("\n"));
  process.exit(0);
}

if (command === "crystallize") {
  const script = resolve(packageRoot, "skills/transmute-lore/scripts/crystallize.mjs");
  const result = spawnSync(process.execPath, [script, ...args.slice(1)], { stdio: "inherit" });
  process.exit(result.status ?? 1);
}

if (command === "hygiene") {
  const targetPath = args.slice(1).find((arg) => arg !== "--json") ?? process.cwd();
  const result = scanHygiene(resolve(targetPath));
  // La redaccion vive en `hygiene.mjs` y no aca: la entrada local imprime el mismo escaneo
  // con la misma forma, y dos redacciones del mismo hecho son dos verdades.
  for (const linea of salidaHygiene(result, { json: args.includes("--json") })) console.log(linea);
  process.exit(0);
}

// El vigilante (2.5.2): un proceso aparte del que trabaja. Sale con 1 si hay FASES desfasadas, y con
// `--escribir` deja el recibo sellado en `.lore-vigilante.json`.
if (command === "vigilante") {
  if (args[1] === "verify") {
    const r = verificarRecibo(resolve(args[2] ?? RECIBO));
    console.log(r.ok ? `recibo íntegro: ${r.veredicto} (${r.arboles} árbol(es))` : `recibo NO verifica: ${r.motivo}`);
    process.exit(r.ok ? 0 : 1);
  }
  const raiz = resolve(args.slice(1).find((a) => !a.startsWith("--")) ?? process.cwd());
  const recibo = verificar(raiz);
  if (args.includes("--escribir")) escribirRecibo(raiz, recibo);
  console.log(args.includes("--json") ? JSON.stringify(recibo, null, 2) : informe(recibo));
  process.exit(recibo.veredicto === "al-dia" ? 0 : 1);
}

// Instala el pre-commit que obliga a llevar FASES.md en el mismo commit que el trabajo del árbol.
if (command === "fases" && args[1] === "install-hook") {
  const { chmodSync, mkdirSync, writeFileSync, existsSync: hay, readFileSync: lee } = await import("node:fs");
  const { execFileSync } = await import("node:child_process");
  const repo = resolve(args[2] ?? process.cwd());
  let top;
  try { top = execFileSync("git", ["-C", repo, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(); }
  catch { console.error(`${repo} no es un repositorio git: sin git no hay pre-commit que instalar (el vigilante sí corre).`); process.exit(2); }
  const hooksDir = execFileSync("git", ["-C", top, "rev-parse", "--git-path", "hooks"], { encoding: "utf8" }).trim();
  const dir = resolve(top, hooksDir);
  mkdirSync(dir, { recursive: true });
  const destino = join(dir, "pre-commit");
  const MARCA = "# lore-plugin: fases-pre-commit";
  if (hay(destino) && !lee(destino, "utf8").includes(MARCA)) {
    console.error(`Ya hay un pre-commit propio en ${destino}; no lo piso. Añade esta línea a tu hook: node "${join(packageRoot, "scripts", "fases-pre-commit.mjs")}" || exit 1`);
    process.exit(2);
  }
  const guion = join(packageRoot, "scripts", "fases-pre-commit.mjs").split("\\").join("/");
  writeFileSync(destino, ["#!/bin/sh", MARCA, `if [ -f "${guion}" ]; then node "${guion}" || exit 1; else echo "lore-plugin: pre-commit omitted; package script is missing: ${guion}" >&2; fi`, ""].join("\n"));
  try { chmodSync(destino, 0o755); } catch { /* en Windows el bit no aplica */ }
  console.log(`pre-commit de FASES instalado en ${destino}`);
  process.exit(0);
}

if (command === "opencode-permissions") {
  const { opencodePermissions, writePermissions } = await import("./opencode-permissions.mjs");
  const projectIndex = args.indexOf("--project");
  const project = projectIndex === -1 ? process.cwd() : args[projectIndex + 1];
  const allow = [];
  for (let i = 1; i < args.length; i++) if (args[i] === "--allow" && args[i + 1]) allow.push(args[++i]);
  try {
    const options = { project, fromRouting: args.includes("--from-routing"), allow };
    const result = args.includes("--write") ? writePermissions(options) : opencodePermissions(options);
    console.log(JSON.stringify(result.proposed, null, 2));
    console.log(args.includes("--write") ? (result.written ? `Wrote ${result.configPath}.` : `Already up to date: ${result.configPath}.`) : `Would write ${result.configPath} with --write.`);
    process.exit(0);
  } catch (error) {
    const proposed = error.message.match(/Proposed JSON follows:\n([\s\S]*)$/)?.[1];
    if (proposed) console.log(`Proposed JSON:\n${proposed}`);
    console.error(error.message);
    process.exit(1);
  }
}

if (command === "opencode-sandbox") {
  const { writeSandbox } = await import("./opencode-permissions.mjs");
  if (!args[1]) { console.error("Usage: lore-plugin opencode-sandbox <dir> [--json]"); process.exit(2); }
  try {
    const result = writeSandbox(args[1]);
    if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`Wrote ${result.path} and created ${result.env.TMP}.`);
      console.log(`Environment: ${JSON.stringify(result.env)}`);
      console.log(`Recommended command (message before -f, stdin closed): ${result.command}`);
    }
    process.exit(0);
  } catch (error) { console.error(error.message); process.exit(1); }
}

// La CLI de la operación: una línea JSON por comando y nada simulado. Se carga
// por demanda para que el kernel de vespi solo se cargue cuando se lo pide.
if (command === "operation") {
  const { runOperationCli } = await import("./operation-cli.mjs");
  process.exit(await runOperationCli(args.slice(1), { stdout: process.stdout, stderr: process.stderr }));
}

// Registra que el barrido MYCELIUM corrió sobre este árbol. Es lo que cierra el
// bracket de salida: un hecho derivado del contenido del Lore, no una frase.
if (command === "mycelium") {
  if (!["receipt", "bodies", "announce", "federated"].includes(args[1])) {
    console.log("Usage: lore-plugin mycelium receipt   [--tree <dir>]");
    console.log("       lore-plugin mycelium bodies    [--tree <dir>]");
    console.log("       lore-plugin mycelium announce  [--tree <dir>]");
    console.log("       lore-plugin mycelium federated [--tree <dir>]");
    process.exit(2);
  }
  const treeIndex = args.indexOf("--tree");
  const tree = treeIndex === -1 ? process.cwd() : resolve(args[treeIndex + 1]);

  // El receipt distingue entre escaneo estructural (bodies/federated) y escaneo completo
  // (cada pista con su paso). El cierre de MYCELIUM no se da por hecho tras correr solo
  // los escaneos estructurales: el receipt registra qué tipo de escaneo se hizo.
  const sweepTypeIndex = args.indexOf("--sweep-type");
  const sweepType = sweepTypeIndex === -1 ? "structural" : args[sweepTypeIndex + 1];
  if (!["structural", "full"].includes(sweepType)) {
    console.error(`Invalid --sweep-type: ${sweepType}. Must be "structural" or "full".`);
    process.exit(2);
  }

  // ¿El cuerpo de criterio de este árbol se carga? Reporta datos, no veredicto: un
  // cuerpo no nombrado se repara conectándolo O declarándolo fuera del universo, y
  // cuál corresponde no lo sabe un recorrido de archivos.
  if (args[1] === "bodies") {
    const r = unnamedBodies(tree);
    if (!r.contract) {
      console.log(`No CLAUDE.md or AGENTS.md at ${tree} - nothing to compare the bodies against.`);
      process.exit(0);
    }
    const total = r.unnamed.length + r.unindexed.length;
    if (total === 0) {
      console.log(`${r.contract}: every core piece is named${r.hasBlock ? " in the always-on block" : ""}, and the index reaches every module.`);
    } else {
      for (const f of r.unnamed) console.log(`  not named by ${r.contract}: ${f}`);
      for (const f of r.unindexed) console.log(`  not named by lore/index.md: ${f}`);
      console.log("");
      console.log("Two repairs are possible and they are opposite: name it so it loads, or");
      console.log("declare it out of the universe in writing, with its reason. Decide each one.");
    }
    // Cobertura declarada: la frase de arriba es verdadera y mas estrecha de lo que
    // se lee. Dice que clase de objeto quedo fuera del universo, y ningun veredicto
    // sobre el: no afirma que falte una frontera, ni que este mal, ni que haya deuda.
    console.log("");
    console.log("Coverage: this walked contract -> index -> module and nothing else. It did not");
    console.log("ask what step runs any clue, and validity boundaries were never in its universe.");
    console.log("");
    console.log("This scan does not close the sweep: closing needs the full MYCELIUM pass (every clue gets a step, a junction written or declined with its reason) and then `mycelium receipt`.");
    process.exit(0);
  }
  // Chequeo federado: el always-on de un bot que federa árboles hermanos lleva la
  // regla del triplete (misma que verifica bots/scripts/verificar-triplete.mjs: la
  // palabra más la marca de hermano/no-inyecta). Reporta datos, no veredicto: en
  // rojo dice que la regla falta y sugiere transmute-lore UPGRADE. No exige cuerpos
  // literales —un bot empaquetado legítimo no tiene canon/—.
  if (args[1] === "federated") {
    const contract = ["CLAUDE.md", "AGENTS.md"].map((n) => join(tree, n)).find((p) => existsSync(p)) || null;
    if (!contract) {
      console.log(`No CLAUDE.md or AGENTS.md at ${tree} - nothing to check the federated load against.`);
      process.exit(0);
    }
    if (!existsSync(join(tree, "lore", "enrutamiento.md"))) {
      console.log(`No lore/enrutamiento.md at ${tree} - not a federated bot, nothing to check.`);
      process.exit(0);
    }
    const text = readFileSync(contract, "utf8");
    const block = (text.match(/<!-- lore:always-on -->([\s\S]*?)<!-- \/lore:always-on -->/) || [])[1] || "";
    const hasRule = /triplete/i.test(block)
      && /(hermano|no ancestro|no los inyecta|no lo inyecta)/i.test(block);
    if (hasRule) {
      console.log(`${contract}: federated load declares the triplete rule.`);
      console.log("This scan does not close the sweep: it checked one rule, not what step runs each clue. Closing needs the full MYCELIUM pass and then `mycelium receipt`.");
      process.exit(0);
    }
    console.log("  the always-on block does not declare the triplete rule for sibling trees");
    console.log("");
    console.log("Declare the rule or run transmute-lore UPGRADE.");
    console.log("This scan does not close the sweep: it checked one rule, not what step runs each clue. Closing needs the full MYCELIUM pass and then `mycelium receipt`.");
    process.exit(1);
  }
  // Ecualización del Anuncio: reclama una de las tres franjas del árbol. No emite
  // el anuncio —eso es prosa del agente— ni decide su contenido; solo dice si queda
  // presupuesto. Declara su propia cobertura por la misma razón que `bodies`.
  if (args[1] === "announce") {
    const claim = claimAnnounce(tree);
    if (claim.granted) {
      console.log(`Announce ${claim.used}/${claim.pool} claimed for ${tree}.`);
      console.log("This meters per tree. One per session is written in use-lore and nothing here checks it.");
      process.exit(0);
    }
    console.log(claim.reason === "exhausted"
      ? `Announce pool spent for ${tree} (${claim.used}/${claim.pool}). No budget left.`
      : `No ${RECEIPT} at ${tree} - no recorded sweep to meter an announce against.`);
    process.exit(1);
  }

  const current = snapshot(tree);
  if (current.fileCount === 0) {
    console.log(`No Lore files found under ${tree} - nothing to record.`);
    process.exit(1);
  }
  const guard = evaluateState(current, readReceipt(tree));
  // R4, fricción 2 (2026-10-04): sin la opción de aceptación NO se escribe. El nombre del
  // comando invita a usarlo como consulta —«corre el receipt a ver»— y grababa estado en el
  // árbol: el chequeo se llevaba por delante el estado de otro barrido sin que nadie lo
  // pidiera. Escribir es el efecto; el efecto se pide explícito.
  if (!args.includes("--accept-always-on")) {
    console.log(`Nothing recorded for ${tree}: mycelium receipt writes ${RECEIPT}, and writing needs the explicit --accept-always-on.`);
    console.log(`Would record ${current.fileCount} Lore file(s) in ${tree}; digest ${current.digest.slice(0, 12)}...`);
    // Y si además el bloque siempre-activo creció de forma material, se dice aquí y no
    // después de escribir: la intervención y el registro no pueden contradecirse.
    if (guard.requiresApproval) console.log(formatIntervention({ ...guard, pendingLore: false }));
    console.log("Missing: --accept-always-on — the acceptance of this tree's state. Nothing was written and nothing was changed.");
    if (sweepType === "full") {
      console.log("This records the state of the tree after the FULL MYCELIUM sweep.");
    } else {
      console.log("This records the state of the tree after a STRUCTURAL scan (bodies/federated).");
      console.log("It does not certify that the full MYCELIUM sweep ran (every clue getting a step, a junction written or declined with its reason).");
    }
    process.exit(2);
  }
  const value = writeReceipt(tree, { ...current, sweepType });
  console.log(`MYCELIUM state recorded for ${current.fileCount} Lore file(s) in ${tree}`);
  if (sweepType === "full") {
    console.log("This records the state of the tree after the FULL MYCELIUM sweep.");
  } else {
    console.log("This records the state of the tree after a STRUCTURAL scan (bodies/federated).");
    console.log("It does not certify that the full MYCELIUM sweep ran (every clue getting a step, a junction written or declined with its reason).");
  }
  console.log(`${RECEIPT}: ${value.digest.slice(0, 12)}...`);
  process.exit(0);
}

// La perilla del recordatorio por turno (R28, R46). Vive fuera del arbol a proposito:
// el nivel es de la persona, no del proyecto, y tiene que regir igual en un area, en
// un bot y en un arbol sin Lore. Un arbol sin acuerdo tambien tiene nivel: el
// recordatorio existe para sostenerse en el tiempo, y la ausencia de acuerdo es
// precisamente el estado en el que mas hace falta.
//
// Sin argumento, esto LEE. Con argumento, escribe y lo dice en una linea. Un nivel que
// no existe sale como error y no como default: la eleccion equivocada se ve, porque
// el defecto se aplica solo cuando nadie eligio nada.
if (command === "nivel") {
  const pedido = args[1];
  if (pedido === undefined || pedido === true) {
    const ahora = estado(estadoDir());
    console.log(`nivel: ${ahora.nivel} (${NIVELES.join(" | ")}; por defecto ${DEFECTO_NIVEL})`);
    process.exit(0);
  }
  const escrito = estado(estadoDir(), pedido);
  console.log(`nivel: ${escrito.nivel} — escrito en ${escrito.ruta}`);
  console.log(`marca en la linea de estado: ${marca(escrito.nivel) || "(ninguna: apagado)"}`);
  process.exit(0);
}

if (command !== "install" || !["codex", "claude", "opencode", "all"].includes(target)) {
  usage(process.stderr);
  process.exit(2);
}

if (target === "codex" || target === "all") {
  const result = installCodex({ home: homedir(), packageRoot });
  if (!result.verified) throw new Error("Codex installation digest differs from source");
  console.log(`Codex plugin prepared at ${result.pluginRoot}`);
  console.log(refreshCodexPlugin().message);
  console.log("Codex hook trust:");
  try {
    const cachedRoot = codexCachedPluginRoot({ sourceRoot: result.pluginRoot });
    console.log(`Plugin examinado: ${cachedRoot}`);
    console.log(`Installed content: ${inspectCodexContent(cachedRoot).status}.`);
    console.log(reportCodexHooks(inspectCodexHooks({ pluginRoot: cachedRoot })));
  } catch (error) { console.log(`AVISO ${error.message}`); }
}

if (target === "opencode" || target === "all") {
  const result = installOpenCode({ home: homedir(), packageRoot });
  if (!result.verified) throw new Error("OpenCode installation digest differs from source");
  console.log(`OpenCode skills installed and verified at ${result.skillsRoot}`);
  console.log(`OpenCode plugin (hook) installed and verified at ${result.pluginRoot}`);
  console.log(`OpenCode TUI mark installed and verified at ${result.tuiRoot}`);
  console.log(`OpenCode TUI config updated at ${result.tuiConfigPath}; restart OpenCode to see [Lore Plugin].`);
}

if (target === "claude" || target === "all") {
  for (const [bin, ...binArgs] of claudeCommands()) {
    const result = spawnSync(bin, binArgs, { stdio: "inherit", shell: process.platform === "win32" });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  const home = homedir();
  const local = installClaude({ home, packageRoot });
  if (!local.cli.verified) throw new Error("Claude local entry digest differs from source");
  console.log(`Claude local Lore CLI installed and verified at ${local.cli.cliRoot}.`);
  const installedPackageRoot = claudePluginInstallPath({ home });
  const statusline = installClaudeStatuslineFromInstalledCopy({ home, installedPackageRoot });
  console.log(`Claude Code statusline mark connected at ${statusline.settingsPath}.`);
}
