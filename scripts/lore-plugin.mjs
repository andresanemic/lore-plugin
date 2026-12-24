#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tomarTurno, claudeCommands, claudePluginInstallPath, installClaude, installCodex, installLocalEntry, installOpenCode, refreshCodexPlugin } from "./installer.mjs";
import { installClaudeStatuslineFromInstalledCopy, uninstallClaudeStatusline } from "./install-claude-statusline.mjs";
import { codexCachedPluginRoot, codexInstalledCopies, inspectCodexContent, inspectCodexHooks, marketplaceDe, reportCodexHooks } from "./doctor-codex.mjs";
import { entradaLocal, informeDeEntrada, resultado } from "./doctor-entrada.mjs";
import { declaredHookFiles, hookRunLines, inspectClaude, inspectOpenCode } from "./doctor-hosts.mjs";
import { evaluateState, formatIntervention, receiptClaims } from "../hooks/lore-guard.mjs";
import { approvalOf, claimAnnounce, federatedRule, formatBodies, unnamedBodies, readReceipt, snapshot, writeReceipt, RECEIPT } from "../hooks/lore-state.mjs";
import { DEFECTO_NIVEL, NIVELES, estado, estadoDir, marca } from "../hooks/lore-turno.mjs";
import { scanHygiene, salidaHygiene } from "./hygiene.mjs";
import { SKILL_COMMANDS_HELP, exitWithSkillCommand } from "./skill-commands.mjs";
import { MARCA_PRE_COMMIT, RECIBO, escribirRecibo, informe, verificar, verificarRecibo } from "./vigilante.mjs";

const args = process.argv.slice(2);
const command = args[0];
const targetIndex = args.indexOf("--target");
const target = targetIndex === -1 ? null : args[targetIndex + 1];
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function usage(stream = process.stdout) {
  stream.write([
    "Usage: lore-plugin install --target codex|claude|opencode|all [--entry-only]   --entry-only renueva solo la copia de ~/.lore-plugin",
    "       lore-plugin doctor claude|opencode",
    "       lore-plugin doctor codex [--plugin-root <dir>]",
    "       lore-plugin statusline install|uninstall",
    "       lore-plugin nivel [off|lite|full]",
    "       lore-plugin crystallize pack --bot <dir> --out <file.md>",
    "       lore-plugin crystallize extract --from <file.md> --out <dir>",
    "       lore-plugin hygiene [ruta] [--json]",
    "       lore-plugin vigilante [raiz] [--json] [--escribir]   verifica desde afuera que cada FASES siga al trabajo",
    "       lore-plugin vigilante verify <recibo>                comprueba su sello, su raíz y que siga siendo cierto",
    "       lore-plugin fases install-hook [repo]                 pre-commit: sin FASES.md del arbol no entra el commit; si el kit se mueve, avisa y lo deja pasar",
    "       lore-plugin operation <command> --root <dir> [--id <op>] [--json <payload>]",
    "       lore-plugin operation prompt|confirm-delivery --root <dir> --id <op> --task <t>   entrega de un trabajador observada por el host",
    "       lore-plugin operation obligations|fulfill --root <dir> --id <op> --json <payload>   obligaciones del encargo y su evidencia",
    "       lore-plugin opencode-permissions [--project <dir>] [--from-routing] [--allow <path>...] [--write]",
    "       lore-plugin opencode-sandbox <dir> [--json]",
    "       lore-plugin mycelium receipt [--tree <dir>] [--sweep-type structural|full] [--accept-always-on]",
    "       lore-plugin mycelium bodies|announce|federated [--tree <dir>]",
    ...SKILL_COMMANDS_HELP.map((line) => `       lore-plugin ${line}`),
    "       lore-plugin --help",
    "",
  ].join("\n"));
}

// Preguntar la guía no es equivocarse: se imprime y se sale con 0. Antes `--help` caia en el mismo
// `process.exit(command ? 2 : 0)` que un comando desconocido, así que quien solo quería leer las
// órdenes tenía que leer un 2 antes que el texto. La bandera manda donde aparezca: pedir la guía
// es inequívoco, y el bloque de abajo es el mismo que siempre-printaba, no una segunda verdad.
// `operation` trae la suya, por subcomando: sin ella el agente termina leyendo el código para saber qué escribir.
if (command === undefined || (command !== "operation" && (args.includes("--help") || args.includes("-h")))) {
  usage();
  process.exit(0);
}

exitWithSkillCommand(command, args.slice(1));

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
  const copias = codexInstalledCopies();
  if (copias.length > 1) console.log(`Copias en la caché de Codex: ${copias.map((copia) => `${copia.marketplace} ${copia.version} (${copia.root})`).join("; ")}. Se examina la que figura arriba; cuál carga Codex lo dice /plugins.`);
  const content = inspectCodexContent(pluginRoot);
  // El recibo lo escribe el instalador del kit: una copia que trajo Codex desde un marketplace no lo tiene, y eso no es una falla.
  const sinRecibo = content.status === "sin referencia de instalación" && marketplaceDe(pluginRoot) !== "personal";
  console.log(`Contenido instalado: ${content.actual ?? "no comprobable"} — ${sinRecibo ? "sin recibo local: esta copia la instaló Codex" : `${content.status}; el recibo local detecta cambios, no es una firma de editor`}.`);
  const hooks = inspectCodexHooks({ pluginRoot });
  console.log(reportCodexHooks(hooks));
  console.log(hookRunLines("codex", declaredHookFiles(join(pluginRoot, "hooks", "hooks.json")), process.env, join(pluginRoot, "hooks")).join("\n"));
  const hallazgos = { ausente: [], desfasado: [], "no comprobable": [] };
  let version = null;
  try { version = JSON.parse(readFileSync(join(pluginRoot, "package.json"), "utf8")).version ?? null; } catch { hallazgos["no comprobable"].push("la versión del plugin"); }
  console.log(informeDeEntrada({ host: "codex", entrada: entradaLocal({ home: homedir(), host: "codex" }), version, raizDelPlugin: pluginRoot, hallazgos }).join("\n"));
  if (!sinRecibo && content.status !== "íntegro según el recibo local") hallazgos["no comprobable"].push(`el contenido (${content.status})`);
  if (hooks.some((hook) => hook.status !== "coincide con la config local")) hallazgos["no comprobable"].push("la aprobación de los hooks");
  const final = resultado(hallazgos, { contenido: !sinRecibo });
  console.log(final.linea);
  process.exit(final.ok ? 0 : 1);
}

if (command === "doctor" && ["claude", "opencode"].includes(args[1])) {
  const { lines, ok } = args[1] === "claude" ? inspectClaude() : inspectOpenCode();
  console.log(lines.join("\n"));
  process.exit(ok ? 0 : 1);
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
    console.log(r.ok ? `recibo vigente: ${r.veredicto} (${r.arboles} árbol(es))` : `recibo NO verifica: ${r.motivo}`);
    process.exit(r.ok ? 0 : 1);
  }
  const raiz = resolve(args.slice(1).find((a) => !a.startsWith("--")) ?? process.cwd());
  const rara = args.slice(1).find((a) => a.startsWith("--") && !["--escribir", "--json"].includes(a));
  if (rara) { console.error(`Opción desconocida: ${rara}. Vale --escribir y --json.`); process.exit(2); }
  if (!existsSync(raiz) || !statSync(raiz).isDirectory()) { console.error(`No existe la carpeta ${raiz}: no hay nada que vigilar.`); process.exit(2); }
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
  const MARCA = MARCA_PRE_COMMIT;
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
  const uso = "Usage: lore-plugin opencode-permissions [--project <dir>] [--from-routing] [--allow <dir>]... [--write]";
  // Una opción mal escrita o sin su carpeta no puede pasar por hecha: concede menos, o concede otra cosa.
  for (let i = 1; i < args.length; i++) {
    if (["--from-routing", "--write"].includes(args[i])) continue;
    const sinValor = ["--project", "--allow"].includes(args[i]);
    if (sinValor && args[i + 1] && !args[i + 1].startsWith("--")) { i++; continue; }
    console.error(`${sinValor ? `${args[i]} needs a folder.` : `Unknown option: ${args[i]}.`} ${uso}`); process.exit(2);
  }
  const projectIndex = args.indexOf("--project");
  const project = projectIndex === -1 ? process.cwd() : args[projectIndex + 1];
  const allow = [];
  for (let i = 1; i < args.length; i++) if (args[i] === "--allow" && args[i + 1]) allow.push(args[++i]);
  try {
    const options = { project, fromRouting: args.includes("--from-routing"), allow };
    const result = args.includes("--write") ? writePermissions(options) : opencodePermissions(options);
    console.log(JSON.stringify(result.proposed, null, 2));
    // Lo que se lee primero es JSON; lo que cada árbol recibe va por el otro canal, para quien canaliza la propuesta.
    for (const { path, write, source } of result.access) console.error(`  · ${path}: ${write ? "lectura y escritura" : "lectura"} (${source === "allow" ? "--allow" : "enrutado"})`);
    for (const path of result.previousWrite) console.error(`  · ${path}: tenía escritura por una versión anterior del kit; ${args.includes("--write") ? "queda en lectura" : "con --write queda en lectura"}. Para conservarla: --allow "${path}"`);
    for (const { path } of result.access) if (!existsSync(path)) console.error(`  · ${path}: esa carpeta no existe; revisa que esté bien escrita.`);
    for (const { path, rule, effect } of result.refused) console.error(`  · ${path}: no se concede. opencode.json ya dice «${effect}» en ${rule}, y esa regla manda; cámbiala tú si quieres darlo.`);
    if (result.access.length) console.error("  La terminal del delegado no pasa por estos permisos: puede escribir en un árbol de solo lectura.");
    console.log(args.includes("--write") ? (result.written ? `Wrote ${result.configPath}.` : `Already up to date: ${result.configPath}.`) : `Would write ${result.configPath} with --write.`);
    process.exit(result.refused.some(({ source }) => source === "allow") ? 1 : 0);
  } catch (error) {
    const proposed = error.message.match(/Proposed JSON follows:\n([\s\S]*)$/)?.[1];
    if (proposed) console.log(`Proposed JSON:\n${proposed}`);
    console.error(error.message);
    process.exit(1);
  }
}

if (command === "opencode-sandbox") {
  const { SANDBOX_LIMIT, writeSandbox } = await import("./opencode-permissions.mjs");
  if (!args[1]) { console.error("Usage: lore-plugin opencode-sandbox <dir> [--json]"); process.exit(2); }
  try {
    const result = writeSandbox(args[1]);
    if (args.includes("--json")) console.log(JSON.stringify({ ...result, limit: SANDBOX_LIMIT }, null, 2));
    else {
      console.log(SANDBOX_LIMIT);
      console.log(`Wrote ${result.path} and created ${result.env.TMP}.`);
      console.log(`Environment: ${JSON.stringify(result.env)}`);
      console.log(`Recommended command (stdin closed): ${result.command}`);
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

  // ¿El cuerpo de criterio de este árbol se carga? Reporta datos, no veredicto: un
  // cuerpo no nombrado se repara conectándolo O declarándolo fuera del universo, y
  // cuál corresponde no lo sabe un recorrido de archivos.
  if (args[1] === "bodies") {
    console.log(formatBodies(unnamedBodies(tree), tree));
    process.exit(0);
  }
  // Chequeo federado: el always-on de un bot que federa árboles hermanos lleva la
  // regla del triplete (`federatedRule`). Reporta datos, no veredicto: en
  // rojo dice que la regla falta y sugiere transmute-lore UPGRADE. No exige cuerpos
  // literales —un bot empaquetado legítimo no tiene canon/—.
  if (args[1] === "federated") {
    const { source, rule } = federatedRule(tree);
    const cierre = "This scan does not close the sweep: it checked one rule, not what step runs each clue. Closing needs the full MYCELIUM pass and then `mycelium receipt`.";
    if (source === null) console.log(`No CLAUDE.md or AGENTS.md at ${tree} - nothing to check the federated load against.`);
    else if (rule === null) console.log(`No lore/enrutamiento.md at ${tree} - not a federated bot, nothing to check.`);
    else if (rule) console.log(`${source}: federated load declares the triplete rule.\n${cierre}`);
    else console.log(`  the always-on block of ${source} does not declare the triplete rule for sibling trees\n\nDeclare the rule or run transmute-lore UPGRADE.\n${cierre}`);
    process.exit(rule === false ? 1 : 0);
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
  // R4, fricción 2 (2026-10-04): sin la opción de aceptación NO se escribe. El nombre del
  // comando invita a usarlo como consulta —«corre el receipt a ver»— y grababa estado en el
  // árbol: el chequeo se llevaba por delante el estado de otro barrido sin que nadie lo
  // pidiera. Escribir es el efecto; el efecto se pide explícito.
  if (!args.includes("--accept-always-on")) {
    console.log(`Nothing recorded for ${tree}: mycelium receipt writes ${RECEIPT}, and writing needs the explicit --accept-always-on.`);
    console.log(`Would record ${current.fileCount} Lore file(s) in ${tree}; digest ${current.digest.slice(0, 12)}...`);
    // Y si además el bloque siempre-activo creció de forma material, se dice aquí y no
    // después de escribir: la intervención y el registro no pueden contradecirse.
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

// Una instalación que se detiene le dice a la persona qué la detuvo, no dónde del código.
process.on("uncaughtException", (error) => { console.error(`Lore Plugin: the install stopped: ${error.message}`); process.exit(1); });

const soltarTurno = tomarTurno({ home: homedir(), avisar: () => console.error("Another Lore install is running here; waiting for it to finish.") });
process.on("exit", soltarTurno);

/** Qué se hizo con lo que había dejado otra versión de Lore. */
const sobrantes = ({ leftovers, removed }) => leftovers === "retirados" ? `Removed from another Lore version: ${removed.join(", ")}. A copy stays in ~/.lore-plugin/retirados/.`
  : leftovers === "desconocido" ? "The previous install did not record what it copied: files it left, if any, stay in place."
    : "No files left from another Lore version.";

// Solo la copia de `~/.lore-plugin`: el gestor del host actualiza el plugin y no la toca. No lanza `claude` ni `codex`.
if (args.includes("--entry-only")) {
  for (const host of target === "all" ? ["claude", "codex", "opencode"] : [target]) {
    const result = installLocalEntry({ home: homedir(), packageRoot, host });
    if (!result.verified) throw new Error(`Local entry for ${host} differs from source`);
    console.log(`Local Lore CLI for ${host} installed and verified at ${result.entryRoot}.`);
  }
  process.exit(0);
}

if (target === "codex" || target === "all") {
  const result = installCodex({ home: homedir(), packageRoot });
  if (!result.verified) throw new Error("Codex installation digest differs from source");
  console.log(`Codex plugin prepared at ${result.pluginRoot}`);
  console.log(sobrantes(result));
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
  console.log("Now run opencode service restart: the background service keeps running after you close the window, and it is what loads the kit.");
  if (result.tui.installed) {
    console.log(`OpenCode TUI mark installed and verified at ${result.tuiRoot}`);
    console.log(`OpenCode TUI config updated at ${result.tuiConfigPath}; OpenCode 1 shows [Lore Plugin]; OpenCode 2 ignores this entry.`);
  } else console.log(`OpenCode TUI mark not installed: ${result.tui.motivo}. Everything else is installed.`);
  console.log(sobrantes(result));
}

if (target === "claude" || target === "all") {
  for (const [bin, ...binArgs] of claudeCommands()) {
    const result = spawnSync(bin, binArgs, { stdio: "inherit", shell: process.platform === "win32" });
    if (result.status !== 0) {
      console.error(`${[bin, ...binArgs].join(" ")} failed with ${result.error ? result.error.code : `exit code ${result.status}`}; nothing else was installed for Claude Code.`);
      process.exit(result.status ?? 1);
    }
  }
  const home = homedir();
  const local = installClaude({ home, packageRoot });
  if (!local.cli.verified) throw new Error("Claude local entry digest differs from source");
  console.log(`Claude local Lore CLI installed and verified at ${local.cli.cliRoot}.`);
  const installedPackageRoot = claudePluginInstallPath({ home });
  const statusline = installClaudeStatuslineFromInstalledCopy({ home, installedPackageRoot });
  console.log(`Claude Code statusline mark connected at ${statusline.settingsPath}.`);
}
