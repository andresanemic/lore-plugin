import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// Acuerdo 3.7: las cifras de alcance del README se calculan desde la serie diaria hasta el corte que summary.json declara.
// traffic.yml agrega días a clones.json después del corte: no cuentan y no ponen roja la prueba.
const root = join(import.meta.dirname, "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const json = (rel) => JSON.parse(read(rel));
const day = (entry) => entry.timestamp.slice(0, 10);
const en = (n) => n.toLocaleString("en-US");
const es = (n) => n.toLocaleString("en-US").replaceAll(",", ".");

test("alcance: serie, resumen, fuentes y README dicen lo mismo hasta el corte declarado", () => {
  const summary = json("data/traffic/summary.json");
  const days = json("data/traffic/clones.json");
  const cut = summary.dailySeriesThrough;
  const stamps = days.map((d) => d.timestamp);
  assert.deepEqual(stamps, [...new Set(stamps)].sort(), "la serie tiene días repetidos o desordenados");
  const gap = summary.unobservedDailyPeriod;
  assert.deepEqual(days.filter((d) => day(d) >= gap.from && day(d) <= gap.through), [], "hay días dentro del hueco declarado");
  const counted = days.filter((d) => day(d) <= cut); // lo que traffic.yml agregue después del corte no cuenta ni rompe
  const between = (from, through) => counted.filter((d) => (!from || day(d) >= from) && day(d) <= through).reduce((s, d) => s + d.count, 0);
  const total = between(null, cut);
  assert.equal(summary.recordedMinimum, total);
  assert.equal(summary.latestApiDay, cut);
  assert.equal(day(counted.at(-1)), cut);
  assert.equal(summary.message, `${total}+`);
  assert.equal(summary.segments.reduce((s, x) => s + x.count, 0), total, "los segmentos no suman el mínimo");
  for (const seg of summary.segments) {
    assert.equal(between(seg.from, seg.through), seg.count, `segmento hasta ${seg.through}`);
    if (!/^source-/.test(seg.source)) continue;
    for (const obs of json(`data/traffic/${seg.source}`).clones.filter((c) => day(c) >= seg.from && day(c) <= seg.through)) {
      assert.deepEqual(days.find((d) => day(d) === day(obs)), obs, `${seg.source} y la serie difieren el ${day(obs)}`);
    }
  }
  const readme = read("README.md");
  const api = total - summary.segments[0].count;
  // El tramo del pico de diciembre, que no es siempre el último: después de él se siguen sumando días.
  const last = summary.segments.find((seg) => seg.from <= "2026-12-04" && seg.through >= "2026-12-06");
  const burst = counted.filter((d) => day(d) >= "2026-12-04" && day(d) <= "2026-12-06");
  const burstSum = burst.reduce((s, d) => s + d.count, 0), lo = Math.min(...burst.map((d) => d.uniques)), hi = Math.max(...burst.map((d) => d.uniques));
  for (const phrase of [
    `**At least ${en(total)} recorded clones since launch through ${cut} (UTC)**`,
    `**Al menos ${es(total)} clonaciones registradas desde el lanzamiento hasta el ${cut} (UTC)**`,
    // 2026-12-25: el badge de clonaciones salió de la sección de alcance por decisión de Andrés («es redundante»); la cifra vive además en la línea bajo el hero, y se comprueba ahí.
    `at least ${en(total)} recorded clones through ${cut}`, `al menos ${es(total)} clonaciones registradas hasta el ${cut}`,
    `plus ${en(api)} from the GitHub traffic API`, `más ${es(api)} de la API de tráfico`,
    `Of the ${en(last.count)} clones of December 4–11, ${en(burstSum)} fall on December 4–6`, `De las ${es(last.count)} clonaciones del 4 al 11 de diciembre, ${es(burstSum)} caen del 4 al 6 de diciembre`,
    `with ${lo} to ${hi} unique cloners per day`, `con ${lo} a ${hi} clonadores únicos por día`,
  ]) assert.ok(readme.includes(phrase), `el README no dice: ${phrase}`);
  assert.equal(readme.match(/label=\d+%2B/g), null, "el badge de clonaciones se retiró: la cifra va en el texto y en la imagen");
});
