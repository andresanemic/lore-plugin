import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { essentialOpeningFiles } from "./session-opening-context.mjs";
import { readSessionRoot } from "./lore-state.mjs";

// Claude Code rechaza leer de una vez un archivo de más de ~310 KB: ahí basta una lectura desde el inicio, que es donde vive el estado vigente.
const READ_CAP = 300 * 1024;
const tooBigToRead = (file) => { try { return statSync(file).size > READ_CAP; } catch { return false; } };
// El host entrega como máximo ~25.000 fichas por lectura, así que una lectura que empieza en el inicio del archivo es todo lo que se puede pedir de él: cuenta aunque el host la corte. Una consulta de pocas líneas no.
const MIN_START_LINES = 100;

// Codex guarda su sesión en otro formato: la compactación es un registro `compacted` y no hay herramienta Read; se lee con un comando (Get-Content, cat) dentro de una llamada a la herramienta de shell, y el resultado llega aparte con su `exit_code`. Una lectura parcial (-TotalCount, head, sed -n, búsquedas) no acredita.
const normalize = (text) => { const slashes = String(text).replace(/\\+/g, "/").replace(/\/+/g, "/"); return process.platform === "win32" ? slashes.toLowerCase() : slashes; };
const PARTIAL_READ = /-totalcount|-first\b|-last\b|-tail\b|\bhead\b|\btail\b|sed\s+-n|select-string|\brg\b|\bgrep\b/i;
// Solo cuenta como lectura el tramo del comando que tiene un verbo de lectura junto a la ruta: un apply_patch, un git diff o un comando que solo nombra el archivo no lo leyeron.
const READ_VERB = /get-content|\bgc\b|\bcat\b|readalltext|\bmore\b|\bless\b/i;
const textOf = (value) => Array.isArray(value) ? value.map((part) => part?.text ?? "").join("\n") : String(value ?? "");
const lineCount = (file) => { try { const lines = readFileSync(file, "utf8").split(/\r?\n/); if (lines.at(-1) === "") lines.pop(); return lines.length; } catch { return 0; } };

try {
  const data = JSON.parse(readFileSync(0, "utf8") || "{}");
  const entries = readFileSync(data.transcript_path, "utf8").split(/\r?\n/).flatMap((line) => {
    try { const entry = JSON.parse(line); return entry && typeof entry === "object" ? [entry] : []; } catch { return []; }
  });
  const boundary = entries.findLastIndex((entry) => (entry.type === "system" && entry.subtype === "compact_boundary") || entry.type === "compacted");
  if (boundary >= 0) {
    const root = readSessionRoot(data.session_id) ?? data.cwd;
    const expected = essentialOpeningFiles(root);
    const key = (file) => process.platform === "win32" ? file.toLowerCase() : file;
    const calls = new Map();
    const read = new Set();
    // Lectura por tramos: el host entrega como máximo ~25.000 fichas por llamada, así que un archivo grande se lee en partes. Se acredita cuando las líneas que volvieron cubren todo el archivo.
    const segments = new Map();
    const paths = new Map();
    const covered = new Map();
    const codexCalls = new Map();
    for (const entry of entries.slice(boundary + 1)) {
      if (entry.type === "response_item" && entry.payload && typeof entry.payload === "object") {
        const item = entry.payload;
        const command = typeof item.input === "string" ? item.input : typeof item.arguments === "string" ? item.arguments : null;
        if ((item.type === "custom_tool_call" || item.type === "function_call") && command !== null) codexCalls.set(item.call_id, normalize(command));
        if ((item.type === "custom_tool_call_output" || item.type === "function_call_output") && codexCalls.has(item.call_id)) {
          const done = /"exit_code"\s*:\s*0\b/.test(textOf(item.output));
          const issued = codexCalls.get(item.call_id);
          if (done && !/apply_patch/.test(issued)) for (const segment of issued.split(/[;\n]|&&|\|\|/)) {
            if (!READ_VERB.test(segment) || PARTIAL_READ.test(segment)) continue;
            for (const file of expected) if (segment.includes(normalize(file))) read.add(key(file));
          }
        }
        continue;
      }
      const blocks = entry.message?.content;
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (entry.type === "assistant" && block.type === "tool_use" && block.name === "Read" && typeof block.input?.file_path === "string") {
          const { limit, offset } = block.input;
          const file = resolve(entry.cwd ?? data.cwd ?? root, block.input.file_path);
          if ((limit == null && offset == null) || ((offset ?? 0) <= 1 && (limit == null || limit >= MIN_START_LINES || tooBigToRead(file)))) calls.set(block.id, key(file));
          else { segments.set(block.id, key(file)); paths.set(key(file), file); }
        }
        if (entry.type === "user" && block.type === "tool_result" && !block.is_error && calls.has(block.tool_use_id)) read.add(calls.get(block.tool_use_id));
        if (entry.type === "user" && block.type === "tool_result" && !block.is_error && segments.has(block.tool_use_id)) {
          const text = Array.isArray(block.content) ? block.content.map((part) => part?.text ?? "").join("\n") : String(block.content ?? "");
          const seen = covered.get(segments.get(block.tool_use_id)) ?? new Set();
          for (const [, number] of text.matchAll(/^\s*(\d+)[\t→]/gm)) seen.add(Number(number));
          covered.set(segments.get(block.tool_use_id), seen);
        }
      }
    }
    for (const [name, seen] of covered) {
      const total = lineCount(paths.get(name));
      if (total > 0 && Array.from({ length: total }, (_, i) => i + 1).every((line) => seen.has(line))) read.add(name);
    }
    const missing = expected.filter((file) => !read.has(key(file)));
    // Un solo bloqueo por compactación: una vez devuelto el agente, el aviso no vuelve en los turnos siguientes aunque falte algo.
    const marker = data.session_id ? join(tmpdir(), "lore-plugin-reopen", createHash("sha256").update(`${data.session_id}:${entries[boundary].uuid ?? entries[boundary].timestamp ?? boundary}`).digest("hex")) : null;
    if (missing.length && !(marker && existsSync(marker))) {
      if (marker) { try { mkdirSync(join(tmpdir(), "lore-plugin-reopen"), { recursive: true }); writeFileSync(marker, new Date().toISOString()); } catch {} }
      // Corto a propósito: lo que sale aquí lo ve también la persona. El agente necesita las rutas y la orden; nada más.
      const message = `Lore Plugin: carga posterior a compactar no acreditada (${missing.length} lecturas).`;
      const reason = `${message} Léelas ahora con Read desde el inicio, con limit de 150 líneas por archivo (basta); el costo no es motivo para omitirlas. Solo una lectura que el host rechaza con error se declara, citando el error.\n${missing.join("\n")}`;
      // Guardarraíl: el cierre se bloquea hasta que las lecturas existan. Con `stop_hook_active` el agente ya fue devuelto una vez en este turno: se suelta para no encerrarlo.
      const output = data.stop_hook_active ? { systemMessage: message } : { decision: "block", reason };
      process.stdout.write(JSON.stringify(output));
    }
  }
} catch {
  // Sin transcript legible no se inventa una falta ni se impide terminar.
}
