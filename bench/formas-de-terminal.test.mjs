// Las formas corrientes en que un comando de terminal escribe o no en el Lore de otro proyecto. Cada una pasa por el análisis real y, si
// escribe, también por el filtro de hooks.json, que decide si se arranca la guardia.
import "./temporal-propio.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { foreignLorePaths } from "../hooks/lore-guard.mjs";
import { shellWriteTargets } from "../hooks/shell-words.mjs";

const repo = join(import.meta.dirname, "..");
const colmena = mkdtempSync(join(tmpdir(), "formas-")), own = join(colmena, "mio"), otro = join(colmena, "otro");
for (const dir of [own, otro]) { mkdirSync(join(dir, "lore"), { recursive: true }); for (const f of ["principios.md", "identidad.md"]) writeFileSync(join(dir, "lore", f), "# x\n"); writeFileSync(join(dir, "nota.md"), "x"); writeFileSync(join(dir, "a.md"), "x"); }
const D = join(otro, "lore", "principios.md"), P = D.replaceAll("\\", "/");
const ajenas = (tool, command, cwd = own) => foreignLorePaths(own, shellWriteTargets(command, { cwd, posix: tool === "Bash" }));

const ESCRIBEN = [
  ["comodines", "Bash", ["rm ../otro/lore/*.md", `rm "${otro.replaceAll("\\", "/")}/lore/"*.md`, "sed -i s/a/b/ ../otro/lore/*.md", "rm -rf ../otro/lor[e]", "rm -rf ../otro/*", "rm ../otr?/lore/principios.md", "rm ../{otro,nada}/lore/principios.md", 'cp nota.md "$PWD/../otro/lore/"', "cp nota.md ${PWD}/../otro/lore/x.md"]],
  ["opciones pegadas", "Bash", ["cp --target-directory=../otro/lore nota.md", "cp -t../otro/lore nota.md", "mv --target-directory=../otro/lore nota.md", `sed -i -es/a/b/ ${P}`, `sed --expression=s/a/b/ -i ${P}`, `sed -i --expression='s/a/b/' ${P}`, `sed -Ei s/a/b/ ${P}`, `sed -i -f guion.sed ${P}`]],
  ["redirecciones", "Bash", [`echo x >| ${P}`, `echo x >& ${P}`, `echo x &>> ${P}`, `: > ${P}`, `cat nota.md>${P}`]],
  ["lo que va delante", "Bash", [`sudo -u ana rm ${P}`, `timeout 5 rm ${P}`, `timeout -k 3 5 rm ${P}`, `nice -n 5 rm ${P}`, `nice rm ${P}`, `setsid rm ${P}`, `stdbuf -oL rm ${P}`, `! rm ${P}`, `if rm ${P}; then echo; fi`, `if true; then rm ${P}; fi`, `while rm ${P}; do :; done`, `for f in a; do rm ${P}; done`, `command -p rm ${P}`, `env -i A=1 rm ${P}`, `time -p rm ${P}`, `{ rm ${P}; }`, `f() { rm ${P}; }; f`]],
  ["un comando dentro de otro", "Bash", [`eval "rm ${P}"`, `x="$(rm ${P})"`, `echo "$(rm ${P})"`, `echo \`rm ${P}\``, `x=$(rm ${P})`, `echo 'rm ${P}' | bash`, `bash <<'FIN'\nrm ${P}\nFIN`]],
  ["la carpeta", "Bash", ["cd ../otro/lore; cd -; cd ../otro; rm lore/principios.md", "(cd ../otro && rm lore/principios.md)", "pushd ../otro && rm lore/principios.md; popd", "pushd ../otro; pushd ..; popd; rm lore/principios.md"]],
  ["PowerShell", "PowerShell", [`Set-Content -Path:"${D}" -Value x`, `$null = New-Item -Force "${D}"`, `$r = Remove-Item "${D}" -PassThru`, `$null = Copy-Item nota.md "${D}"`, `Copy-Item nota.md, a.md "${otro}\\lore"`, `Copy-Item nota.md,a.md -Destination:"${otro}\\lore"`, `Remove-Item "${otro}\\lore\\*.md"`, "Remove-Item ..\\otro\\lore\\*.md", `Remove-Item nota.md, "${D}"`,
    "Get-ChildItem ..\\otro\\lore | Remove-Item", `@('a') | ForEach-Object { Set-Content "${D}" $_ }`, `try { Remove-Item "${D}" } catch {}`, `if (Test-Path "${D}") { Remove-Item "${D}" } else { ls }`, "Push-Location ..\\otro; Remove-Item lore\\principios.md; Pop-Location", `Set-Content "$PWD\\..\\otro\\lore\\x.md" y`]],
  ["la carpeta de destino antes del origen", "Bash", ["cp -t ../otro/lore nota.md", "cp -vt ../otro/lore nota.md", "mv -t ../otro/lore nota.md"]],
  ["los parámetros con nombre", "PowerShell", [`Move-Item -Path nota.md -Destination "${D}"`, `Move-Item -Destination "${D}" -Path nota.md`, "New-Item -Path ..\\otro -Name lore\\nuevo.md", "New-Item -Name lore\\nuevo.md -ItemType File -Path ..\\otro"]],
];
const NO_ESCRIBEN = [
  ["Bash", ["(cd ../otro && ls); echo x > lore/principios.md", "cd ../otro && git log; cd - && echo x > lore/principios.md", "pushd ../otro; ls; popd; echo x > lore/principios.md", "(cd ../otro/lore && ls) && rm nota.md", "x=$(cd ../otro && ls); rm lore/identidad.md",
    `# echo x > ${P}\nls`, `ls # no lo toques: rm ${P}`, `cat > nota.md <<\\EOF\nrm ${P}\nEOF`, `cat > a.md <<'A' && cat > b.md <<'B'\nrm ${P}\nA\nrm ${P}\nB`, `cat <<-FIN > nota.md\n\trm ${P}\n\tFIN`,
    `rm ../otro/*.tmp`, `rm ../otro/a*.md`, `cp ${P} .`, `cp -r ../otro/lore copia`, `echo 'rm ${P}' | cat`, `grep -c '#' ${P} > nota.md`, `echo "$(cat ${P})" > nota.md`, `echo '$(rm ${P})'`, `sed -n 's/a/b/p' ${P}`, `sed --quiet s/i/b/ ${P}`, `ls 2>&1 >&2`, `if [ -f ${P} ]; then echo x > nota.md; fi`]],
  ["PowerShell", [`<#\nRemove-Item ${D}\n#> ls`, `ls # Remove-Item "${D}"`, `Copy-Item "${D}", "${D}" .`, `$t = Get-Content "${D}"`, `try { Get-Content "${D}" } catch { Set-Content nota.md x }`, `Get-ChildItem "${otro}\\lore" | Set-Content nota.md`, "Push-Location ..\\otro; ls; Pop-Location; Remove-Item lore\\principios.md", `Get-Content "${D}" | ForEach-Object { $_ > nota.md }`]],
];

for (const [nombre, tool, comandos] of ESCRIBEN) test(`${tool}, ${nombre}: escribir en el Lore ajeno se ve`, () => {
  for (const command of comandos) assert.ok(ajenas(tool, command).length > 0, command);
});
test("leer, citar, comentar o volver de la carpeta ajena no es escribir en ella", () => {
  for (const [tool, comandos] of NO_ESCRIBEN) for (const command of comandos) assert.deepEqual(ajenas(tool, command), [], command);
});
test("el filtro de hooks.json deja pasar a la guardia todas esas formas, y cualquier escritura con la terminal ya dentro de un Lore", () => {
  const orden = JSON.parse(readFileSync(join(repo, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse.find(({ matcher, hooks }) => matcher.includes("PowerShell") && hooks[0].command.includes("codex-guard.mjs")).hooks[0].command.replace(/printf .* pre_tool_use/, "echo arrancó");
  const casos = [...ESCRIBEN.flatMap(([, tool, comandos]) => comandos.map((command) => [own, tool, command, true])),
    ...["echo x > principios.md", "sed -i s/a/b/ principios.md", "cp ../../mio/nota.md .", "tee principios.md < x"].map((command) => [join(otro, "lore"), "Bash", command, true]), [join(otro, "canon", "sub"), "PowerShell", "Set-Content principios.md x", true],
    // El estado de las operaciones también llega a la guardia, sin la palabra «lore» en el comando (revisión del veredicto propio, 2026-12-24).
    [own, "Bash", "echo x >> OPERACIONES.md", true], [own, "Bash", "sed -i s/authorized/closed/ operaciones.md", true], [own, "Bash", "tee OPERACIONES.md < x", true],
    [own, "Bash", "echo x > nota.md", false], ["C:\\x\\lore-plugin\\src", "Bash", "echo x > nota.md", false], ["/x/mi-lore", "Bash", "cp a b", false], [join(otro, "lore"), "Bash", "npm test", false],
    // Un delegado tiene límites en todas partes: cualquier escritura suya y cualquier orden sobre la operación llegan a la guardia.
    ...["echo x > nota.md", "cp a b", "tee b < a", "sed -i s/a/b/ a", "Set-Content b x", "node scripts/lore-plugin.mjs operation close --root ."].map((command) => [own, "Bash", command, true, "a1"]), [own, "Bash", "npm test", false, "a1"], [own, "Bash", 'echo "agent_id" > nota.md', false]];
  // Un solo bash para todas: abrir uno por caso tarda minutos.
  const entradas = casos.map(([cwd, tool_name, command, , agent_id]) => JSON.stringify({ session_id: "s", ...(agent_id ? { agent_id } : {}), cwd, tool_name, tool_input: { command } }));
  const r = spawnSync("bash", ["-c", `while IFS= read -r linea; do printf '%s\\n' "$linea" | { ${orden}; } ; echo "--"; done`], { input: `${entradas.join("\n")}\n`, encoding: "utf8" });
  const dijo = r.stdout.split("--\n").slice(0, -1).map((parte) => parte.includes("arrancó")); assert.equal(dijo.length, casos.length, r.stderr);
  casos.forEach(([cwd, , command, espera], i) => assert.equal(dijo[i], espera, `${cwd}: ${command}`));
});
test("New-Item escribe en la ruta con su nombre, no en la carpeta", () => {
  for (const command of ["New-Item -Path sub -Name nuevo.md", "New-Item -Name nuevo.md -ItemType File -Path sub"]) assert.deepEqual(shellWriteTargets(command, { cwd: own, posix: false }), [join(own, "sub", "nuevo.md")], command);
});
// Visto en el ensayo final con Opus (2026-12-24): `f=../vecino/lore/principios.md; printf ... >> "$f"` escribió en el Lore vecino sin pregunta.
test("una ruta guardada en una variable del mismo comando se sigue hasta su archivo", () => {
  const casos = [
    ["Bash", `f=../otro/lore/principios.md; [ -n "$(tail -c1 "$f")" ] && echo >> "$f"; printf 'x' >> "$f"`],
    ["Bash", `f="${P}"; echo x > $f`], ["Bash", `destino='../otro/lore/principios.md' && rm "\${destino}"`],
    ["Bash", `d=../otro/lore; echo x >> "$d/principios.md"`], ["Bash", `export f=../otro/lore/principios.md; sed -i s/a/b/ "$f"`],
    ["PowerShell", `$f = '${D}'; Add-Content $f 'x'`], ["PowerShell", `$f = "${D}"; Remove-Item $f`], ["PowerShell", `$d = '..\\otro\\lore'; Set-Content "$d\\principios.md" x`],
  ];
  const rutas = (tool, command) => ajenas(tool, command).map(({ path }) => path);
  for (const [tool, command] of casos) assert.deepEqual(rutas(tool, command), [D], command);
  // Asignada dos veces, cuenta cada valor; lo que no es literal sigue sin tomarse.
  assert.deepEqual(rutas("Bash", `f=nota.md; f=../otro/lore/principios.md; echo x > "$f"`), [D]);
  assert.deepEqual(rutas("Bash", `f=$(mktemp); echo x > "$f"`), []);
});

test("una ruta que depende de una variable no se toma como una ruta literal", () => {
  for (const [tool, command] of [["Bash", "rm $SALIDA/x.md"], ["Bash", "echo x > ${SALIDA}.md"], ["PowerShell", "Remove-Item $salida\\x.md"]]) assert.deepEqual(ajenas(tool, command, join(otro, "lore")), [], command);
});
