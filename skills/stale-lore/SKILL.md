---
name: stale-lore
description: >-
  Use when published skills may be unused or the kit’s published surface no longer matches actual use in the user’s tree. Trigger on “stale-lore,” “retira capacidades,” “capacidades sin ejercicio,” “purge unused skills,” or refactoring that renames or replaces published capabilities. Not yours: project criteria belong to transmute-lore; saving one lesson belongs to save-to-lore.
---

# stale-lore — Assisted review of capabilities without a trace

> Invoke with the Skill tool as `stale-lore`, or with the phrases «retira capacidades» / «capacidades sin ejercicio» when the published kit surface must be reconciled against actual usage.

> **This is an assisted review: nothing here runs on its own and nothing is withdrawn.** There is no command and no schedule. The agent produces a report, the person decides, and whatever they decide is done by hand, elsewhere. This skill writes no changelog, marks no receipt, deletes no skill and touches no tree.

The kit announces capabilities — nine skills and their contracts — and those promises accumulate. Some get exercised daily; others were written for a problem that no longer exists. This skill puts each promise beside the evidence a tree holds, and says plainly which ones it cannot measure.

> **Language rule:** write the report in the language the target uses.

> Tell the person what comes next and why, never that a skill or the kit requires it.
>
> **External artifacts:** before delivering a user artifact, replace every internal label with the audience's language while preserving its meaning; the final report or document contains zero internal labels.

## Two roots, always

| Root | What comes from it |
|---|---|
| the kit | the list of capabilities: every `skills/<name>/SKILL.md` on disk, never a hardcoded list |
| the person's tree | the traces: the artifacts those capabilities left where the person works |

With only one of the two there is no report: say which one is missing. Measuring the kit against itself proves nothing about use.

## What proves exercise

A capability is exercised when it leaves **the artifact it produces** in the person's tree. A mention is not an artifact: a `FASES.md` that names every skill may have exercised none, and the kit's README names all nine.

| Capability | The artifact that proves it was exercised |
|---|---|
| `save-to-lore` | a clue in `lore/` with its `evidencia:` line, or the older `**Pista` mark |
| `use-lore` | the `<!-- lore:always-on -->` block in `CLAUDE.md` or `AGENTS.md` |
| `transmute-lore` | a file in `cristalizaciones/`, or a `.lore-mycelium` receipt of type `full` |
| `create-area` | a tree with `lore/` and `proyectos/` or `projects/` |
| `create-bot` | a tree with `canon/`, `lore/` and a `CLAUDE.md` or `AGENTS.md` |
| `vespi` | a receipt in `.lore/receipts/`, a readable operation in `OPERACIONES.md` or `FASES.md`, or a `recibo` in `operations/`; with neither file and no receipt, no detector |
| `brainstorming-lore` | **no detector** — it leaves no file by default |
| `create-project` | **no detector** |
| `stale-lore` | **no detector** — it measures; it is not measured |

A receipt of type `bootstrap` is left when a session opens, and a `structural` one records no full sweep: neither proves anybody ran `transmute-lore`.

## The review

1. **Name the two roots** to the person and confirm the tree is the one they mean. One tree is one sample: a capability with no trace here may be in daily use elsewhere.
2. **Get the report.** `informeStaleLore({ kit, arbol })` in this skill's `scripts/stale-lore.mjs` returns one entry per capability: `encontrado`, `fuentes`, `sinDetector`. It only reads. Without Node, walk the table above by hand.
3. **Tell the three results apart:**
   - *trace found* — name the source;
   - *no trace in this tree* — the detector looked and found nothing. That is not «unused», and there is no date: no detector carries one, so never state how long;
   - *no detector* — nobody decided what this capability leaves behind. Never report it as unused.
4. **Hand it over.** For each capability without a trace, say what would be lost if it left the kit and what replaces it, if anything. The person decides. Removing or renaming a published skill is ordinary work on the kit's repository, with its own review and release note.

## When to use

- Before a release, or after a refactoring that renamed or replaced capabilities.
- When the kit grows and nobody can say who uses a part of it.

## Boundaries

- It does not edit the person's `lore/` (`transmute-lore`), save lessons (`save-to-lore`) or edit contracts; it only reads them.
- It judges traces, not quality: a skill with no trace is not a broken skill.
