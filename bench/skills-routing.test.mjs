import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import test from "node:test";
import { skillText } from "../scripts/skill-text.mjs";

const skillsRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "skills");
const skill = (name) => skillText(join(skillsRoot, name));

test("save-to-lore carga la función app-neutral solo para peticiones sobre notas", () => {
  const text = skill("save-to-lore");
  assert.match(text, /Loose-note function — load only for note tasks/);
  assert.match(text, /read\s+\[`notas\.md`\]\(notas\.md\)/i);
  assert.match(text, /Do not load `notas\.md` for an ordinary CAPTURE or GRAFT/);
});

test("las notas minadas se archivan al cerrar, con trazabilidad y sin borrar", () => {
  const text = readFileSync(join(skillsRoot, "save-to-lore", "notas.md"), "utf8");
  assert.match(text, /Close and archive/);
  assert.match(text, /archivadas/);
  assert.match(text, /Never delete a\s+note/i);
  assert.match(text, /frontmatter travels with them/i);
  assert.doesNotMatch(text, /Never move\s+or delete the note after mining/);
});

test("la función de notas define raíz inválida, frontmatter recuperable y cierre posterior a la escritura", () => {
  const text = readFileSync(join(skillsRoot, "save-to-lore", "notas.md"), "utf8");
  assert.match(text, /The root never has an inbox/i);
  assert.match(text, /Empty or missing `destilado` means unmined/);
  assert.match(text, /without frontmatter.*add\s+the fields only after approval/is);
  assert.match(text, /ordinary CAPTURE or GRAFT machinery in `SKILL\.md`/);
  assert.match(text, /\(`git mv` in\s+a repository/);
  assert.match(text, /\.docx\.destilado\.md/);
  assert.match(text, /archive the original and sidecar together/);
  assert.match(text, /No automatic commit or push\. Commit only when the user explicitly asks for one/);
  assert.doesNotMatch(text, /Would delegate|obsidian-sweep\.mjs/);
});

test("UPGRADE diagnostica antes de exigir un arbol limpio para escribir", () => {
  const text = skill("transmute-lore");
  assert.match(text, /do not stop the diagnosis/);
  assert.match(text, /precondition for \*\*Phase 4 \(writing\)\*\*/);
  assert.match(text, /conditional `save-to-lore\/notas\.md` function/);
});

test("use-lore declara precedencia de la fuente inbox", () => {
  assert.match(skill("use-lore"), /Source-side precedence/);
});

test("brainstorming-lore carga criterio y estado antes de diseñar", () => {
  const text = skill("brainstorming-lore");
  assert.match(text, /CLAUDE\.md/);
  assert.match(text, /FASES\.md/);
  assert.match(text, /lore\/index\.md/);
  assert.match(text, /read before asking/);
});

test("brainstorming-lore es neutral al dominio y entrega al plan nativo", () => {
  const text = skill("brainstorming-lore");
  assert.match(text, /domain-neutral/);
  assert.match(text, /native Plan Mode/);
  assert.match(text, /does not require `writing-plans`/);
  assert.match(text, /does not create a spec file or commit by default/);
});

test("brainstorming-lore preserva las puertas de las skills propietarias", () => {
  const text = skill("brainstorming-lore");
  assert.match(text, /owner\s+skill's threshold/);
  assert.match(text, /one question at a time/);
  assert.match(text, /two or three approaches/);
});

test("las skills que piden diseño de Lore enrutan a brainstorming-lore", () => {
  for (const name of ["use-lore", "create-area", "create-project", "create-bot"]) {
    const text = skill(name);
    assert.match(text, /Lore Plugin's own\s+`brainstorming-lore` skill/);
    assert.match(text, /lore:brainstorming-lore/);
  }
});

test("ninguna skill depende del brainstorming de Superpowers", () => {
  const root = new URL("../skills/", import.meta.url);
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "brainstorming-lore") continue;
    const text = skill(entry.name);
    assert.doesNotMatch(text, /Superpowers.{0,80}brainstorm|brainstorm.{0,80}Superpowers/i);
  }
});

test("create-bot nombra el launcher retirado una vez y no invoca un plugin aparte", () => {
  // El launcher local salió del kit en 2.4.9. La aserción que exigía ofrecerlo se retira con la
  // pieza; quedan las dos guardas negativas, que siguen hablando de algo vivo: el kit no puede
  // ofrecer un launcher externo ni nombrar un producto que ya no existe.
  const createBot = skill("create-bot");
  assert.match(createBot, /The local launcher left the kit in 2\.4\.9/);
  assert.doesNotMatch(createBot, /lore-in-the-shell/);
  assert.doesNotMatch(createBot, /Telegram/);
});

test("brainstorming-lore no se activa para brainstorming genérico", () => {
  const text = skill("brainstorming-lore");
  assert.match(text, /Explicit non-triggers/);
  assert.match(text, /merely says «hagamos brainstorming»/);
  assert.match(text, /not changing Lore itself/);
});

test("brainstorming-lore exige módulos de proceso para el disparo implícito", () => {
  const text = skill("brainstorming-lore");
  assert.match(text, /relevant process modules/i);
  assert.match(text, /`identidad\.md` and `principios\.md`\s+alone do not satisfy/i);
  assert.match(text, /an empty `lore\/` does not satisfy/i);
  assert.match(text, /explicit request to design.*Lore-owned artifact/is);
  assert.doesNotMatch(text, /above\)\./);
});

test("create-area devuelve el control a la skill que la pidió", () => {
  const text = skill("create-area");
  assert.match(text, /If another skill sent you here, the next step is to go back to it/);
  assert.match(text, /Resume the owning operation silently in the same session/);
  assert.match(text, /the area is `bots` and its domain is/);
  assert.match(text, /There is \*\*one\*\* `bots` area/);
});

test("create-bot nombra el area anfitriona y declara que se reanuda", () => {
  const text = skill("create-bot");
  assert.match(text, /`bots` — one area, holding every bot as a project/);
  assert.match(text, /\*\*This skill resumes when the area exists\*\*/);
});

test("create-bot federa de forma lazy y no se empaqueta como plugin", () => {
  const bot = skill("create-bot");
  assert.match(bot, /reachable and routed/);
  assert.match(bot, /loaded on demand/i);
  assert.doesNotMatch(bot, /criteria already loaded/);
  {
    const text = readFileSync(join(dirname(skillsRoot), "docs", "REFERENCE_en.md"), "utf8");
    assert.doesNotMatch(text, /criteria already loaded|Packaging it as (?:an? )?plugin is optional/i);
  }
  {
    const text = readFileSync(join(dirname(skillsRoot), "docs", "REFERENCE_es.md"), "utf8");
    assert.doesNotMatch(text, /criterio ya cargado|Empaquetarlo como (?:\*plugin\*|\*plugin\* instalable) es opcional/i);
  }
  const router = skill("use-lore");
  assert.match(router, /Do not preload every federated body/i);
  assert.match(router, /load only the bodies selected by the task/i);
});

test("use-lore define el delta-intersection sin falsos positivos genéricos", () => {
  const text = skill("use-lore");
  assert.match(text, /a module name must appear on both sides/);
  assert.match(text, /`Uses Lore` in general is not an intersection/);
  assert.match(text, /If release notes for any version in the\s+interval are missing/i);
  assert.match(text, /do not claim that the tree is\s+affected or unaffected/i);
  assert.match(text, /If there is no intersection.*say nothing and do not block/is);
});

test("create-bot rechaza el bot que administra bots y verifica el acceso en el estreno", () => {
  const text = skill("create-bot");
  assert.match(text, /\*\*A bot administers no bots\.\*\*/);
  assert.match(text, /Open the bot the way its user will open it/);
  assert.match(text, /Verify by \*\*opening it\*\*/);
});

test("use-lore no reencuadra una peticion de bot como areas", () => {
  const text = skill("use-lore");
  assert.match(text, /A request for a bot is routed through this gate, never answered by it/);
  assert.match(text, /`create-bot`\s+runs \*\*last\*\*/);
});

test("CRYSTALLIZE produce una fotografía derivada sin reemplazar el Lore vivo", () => {
  const text = skill("transmute-lore");
  assert.match(text, /\*\*CRYSTALLIZE\*\*/);
  assert.match(text, /single Markdown derivative/);
  assert.match(text, /does not replace the six live artifacts/);
  assert.match(text, /snapshot may become stale/);
});

test("CRYSTALLIZE protege material privado y exige vista previa", () => {
  const text = skill("transmute-lore");
  assert.match(text, /conversations, secrets, ignored files, undistilled notes/);
  assert.match(text, /threshold/);
  assert.match(text, /exact source manifest/);
  assert.match(text, /writes no source artifact/);
});

test("CRYSTALLIZE inlinea el ecosistema enrutado y no admite recorte por defecto", () => {
  const text = skill("transmute-lore");
  assert.match(text, /lore-ecosistema\/` travels/);
  assert.match(text, /table of absences/);
  assert.match(text, /"Without the ecosystem" is not a default/);
  assert.match(text, /Fail the pass/);
  assert.match(text, /scripts\/ecosistema\.json/);
  assert.doesNotMatch(text, /Alcance elegido[\s\S]{0,80}Sin(?:el )?ecosistema/i);
});

test("CRYSTALLIZE empaqueta con marcadores extraíbles y reconstruye la mini-raíz", () => {
  const text = skill("transmute-lore");
  assert.match(text, /<!-- lore:extract path="/);
  assert.match(text, /<!-- \/lore:extract -->/);
  assert.match(text, /mini-root/);
  assert.match(text, /crystallize\.mjs/);
  assert.match(text, /Do not ask the user to write the extractor/);
  assert.match(text, /Fail extract/);
  assert.match(text, /CRYSTALLIZE is extractable/);
});
