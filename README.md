
<p align="center">
  <img src="https://i.imgur.com/DWYL7vz.png" alt="Lore Plugin" width="100%">
</p>

<h1 align="center">Lore Plugin</h1>

<p align="center">
  <a href="#installation"><img src="https://img.shields.io/badge/version-2.6.3-FF557A?style=for-the-badge&labelColor=0B0B12" alt="Install Lore Plugin"></a>
  <a href="#installation"><img src="https://img.shields.io/badge/AI_provider-neutral-22D9EE?style=for-the-badge&labelColor=0B0B12" alt="AI provider: neutral"></a>
  <a href="./docs/SPEC_KIT_en.md"><img src="https://img.shields.io/badge/spec--kit-compatible-F94F79?style=for-the-badge&labelColor=0B0B12" alt="spec-kit compatible"></a>
  <a href="#the-research-behind-it"><img src="https://img.shields.io/badge/research-active-00DFF5?style=for-the-badge&labelColor=0B0B12" alt="Active research: how Lore Plugin started"></a>
</p>

**Correct your AI once. Keep it for every session, project and model.**
Lore Plugin turns a correction into a short rule you approve, saved as Markdown on your computer. Your agents read it before they start.

**It cannot guarantee that an agent gets it right.** It asks for proof: when you hand work to an agent, Vespi writes down what you asked for and has the agent show how the result was checked.

[See it work](#what-it-looks-like-in-practice) · [Install](#installation) · [What it leaves out](#what-exists-today-and-what-it-leaves-out) · [The research behind it](#the-research-behind-it) · [README en español](#español)

```text
› save to lore

  Clue ······ put the main button where people see it
              without scrolling, and write the headline
              around the result, not the feature
  → projects/client-a/lore/landing.md

  Write it?
› yes
```

Three months later a sibling project ships a landing page. Its `CLAUDE.md` or `AGENTS.md`, the file the agent reads on its own, points to the shared Lore, so the agent starts out knowing about that mistake.

<p align="center">
  <img src="./assets/readme/tira-en.jpg" alt="A four-panel strip. One: at night, a tired girl looks at a web page her robot shows her, with the main button lost at the bottom. Two: she writes a single line in a notebook while a robot bee waits with a stamp. Three: the bee stamps the page and files it on a shelf of notebooks. Four: three months later, in daylight, the robot hands her a page with the button at the top, and she smiles." width="100%">
</p>

**Not sure whether to try it?** Share this repository's link with your AI agent, ask what Lore Plugin and Vespi are, and let it tell you whether it recommends installing them in one of your projects.

Works with Claude Code, Codex and OpenCode · at least 7,384 recorded clones through 2026-12-22, a reach signal and not a user count

---

<details>
<summary><b>Read in English</b></summary>

<a id="english"></a>

## The problem

In *Groundhog Day* (Harold Ramis, 1993), Phil Connors wakes up again and again on the same February 2nd. He remembers everything; the rest of the town starts the day from zero. With an agent you are in Phil's place: you remember what was already solved, and for the agent every session is the first.

So you go back to explaining the project and turning down the same solution you rejected last week. The facts may survive in a chat history, but the lesson never became something the next session can use.

Most tools answer this with memory. Lore Plugin answers it with criteria:

| | Chat memory, as most tools ship it | Lore Plugin |
|---|---|---|
| What it keeps | What was said | Rules you approved |
| Who decides what stays | The tool | You, one rule at a time |
| Where it lives | In the provider's account | In Markdown files in your project |
| When you change model or tool | It usually stays behind | The files go with you |
| When a rule stops being true | Hard to find, hard to remove | You open the file and delete the line |

You could write these rules yourself in a `CLAUDE.md`, and for one project that works. Lore Plugin is for when they outgrow one file: a rule approved in one project can be inherited by the next, each one is proposed and read before it is written, and the ones that stop applying get pruned.

## Where to read next

| If you… | Start with |
|---|---|
| Work with an agent every day and keep correcting the same things | [See it work](#what-it-looks-like-in-practice), then [Install](#installation) |
| Are new to AI and have a project of your own | [See it work](#what-it-looks-like-in-practice): the first example starts from “I don't know how” |
| Want to know what is proven before you try anything | [What exists today, and what it leaves out](#what-exists-today-and-what-it-leaves-out), then the [case studies](./docs/CASES_en.md) |
| Already use spec-kit or another workflow | [`SPEC_KIT_en.md`](./docs/SPEC_KIT_en.md): Lore Plugin runs next to it and does not replace it |
| Hand work to subagents and want to know what was checked | [Vespi](#vespi) and [which guards run in each host](#which-guards-run-in-each-host) |
| Came for the research | [The research behind it](#the-research-behind-it). [LUS explains the research questions and their evidence boundaries](./docs/LUS_en.md) |

## What exists today, and what it leaves out

| State | What it covers |
|---|---|
| **Works today** | Nine skills that create, save, reorganize and prune Lore, in your language. Vespi, which writes down what you asked an agent to do and has it show how the result was checked. Installers for Claude Code, Codex and OpenCode. |
| **Works, with limits you should read** | The guards. They differ by host, and [the table says which run where](#which-guards-run-in-each-host). In Codex they run only after you approve them. |
| **Not promised** | That the work comes out right. That an agent cannot get around a guard: the guards are not a security boundary. An external security audit of the kernel: there has been none. Independent validation: 18 of the 19 case studies come from the same researcher. A system that learns on its own: nothing enters your Lore unless you approve it. |

Keeping criteria does not guarantee getting it right: it leaves fewer ways to be wrong. Albert Camus, in *The Myth of Sisyphus* (1942), wrote that the absurd is not solved, that one learns to live with it. Lore Plugin takes that idea for something modest. It does not promise the work comes out right. It does leave decided in advance, calmly, what to do on the morning something fails.

Accumulating rules also has a cost, and it is better to say so. Karl Weick, in “Drop Your Tools” (1996), studied why a crew of firefighters died in the 1949 Mann Gulch fire without dropping their tools. Something similar happens with rules: the more you have, the harder it is to let them go when the situation has changed. Pruning exists for that: it retires the ones that no longer help. But pruning takes time, and nothing in the kit knows how to drop everything at once.

### Where the pieces fit

| Project | Its focus | Lore Plugin + Vespi today |
|---|---|---|
| [TencentDB Agent Memory](https://github.com/TencentCloud/TencentDB-Agent-Memory) | Shared, governed agent memory, skills, wiki and code graphs | Human-approved project criteria plus bounded operations and receipts |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | An agent runtime with persistent memory and skills | Criteria carried across supported hosts; operation authority outside any one agent runtime |
| [Obsidian](https://obsidian.md/help/data-storage) | Local Markdown notes and linked knowledge | A workflow for promoting experience into agent-readable criteria with approval |
| [Graphify](https://github.com/Graphify-Labs/graphify) / [CodeGraph](https://github.com/colbymchenry/codegraph/blob/main/site/src/content/docs/getting-started/introduction.md) | Queryable code structure; Graphify also maps documents | Maintained project criteria and authority for concrete operations |

This compares current scope, not head-to-head results.

## What is Lore Plugin?

In video games, *lore* is the accumulated story and rules that keep a universe coherent: what can and cannot happen next. That is where the name comes from, with one change: the specific events are forgotten, and **what remains is the criteria** that keeps the next piece of work coherent.

The design of Lore Plugin and Vespi is also inspired by universes with their own lore: the anime style by ***Tales of Berseria*** (Bandai Namco, 2016), and part of the colors by ***THE GHOST IN THE SHELL*** (Science SARU, 2026).

In practice, Lore Plugin is a provider-neutral kit of nine skills and a simple structure for project criteria. You decide what gets written, and the kit makes approved criteria available before later work. It does not train a model, and it does not learn on its own.

**What you get:**

- **Skills to create Lore and work with it,** for your projects and your agents. *Lore* is your criteria in Markdown: what you decided, what you do not want and how you work.
- **A way to carry tasks through:** an agreement at the start, a written commission for each job you delegate, a separate review and a receipt at the end.
- **A place for your mistakes,** so the next project does not start from zero. What was hard to fix becomes a short rule that you approve and your agents can read.
- **Vespi, a guardrail** that keeps the agent on what you asked for and has it show how the work was checked. [How it works, and where it stops](#vespi).

**In plain words.** *Save to Lore*: turn a correction you made into a criterion for next time. *Prune*: retire rules that no longer apply. *Graft*: bring in an idea from outside only after checking where it loses against your criteria. *Transmute*: reorganize or migrate a Lore tree. *Crystallize*: pack a bot's criteria into one file to carry it elsewhere.

### What it keeps

Every solved problem contains two things: the solution, and the reason that solution exists. Documentation keeps the first. **Lore keeps the second**, as an **Invariant Clue**: a short rule that stays useful long after the original context is gone.

| Instead of remembering | Lore keeps |
|---|---|
| “The AI wrote a report that was too technical for the reader” | “Before drafting, identify who will read it and explain every unfamiliar term in plain language” |
| “A meeting summary omitted who was responsible for each task” | “Every meeting summary ends with each task, its owner and its deadline” |

A real one, from a web project:

> **Elements flash before the animation starts.** *Context:* entrance animations on a server-rendered page. *Root cause:* the initial state was created by the animation library, which runs after hydration, so the browser paints the final state first. *Clue:* **the initial state goes in the markup; the library confirms it, it never creates it.** *Confidence:* `confirmed`.

### How something gets in

<p align="center">
  <img src="./assets/readme/deck-9-en.jpg" alt="From experience to criteria: friction, distillation, future constraint" width="100%">
</p>

Each lesson is proposed, read and approved before it is written, and what you approved is already loaded when work begins. Nothing reaches your Lore that you did not read first.

### What stays out

Lore does not try to describe everything. That is what documentation is for. Gregory Bateson, in *Steps to an Ecology of Mind* (1972), defined information as **“a difference that makes a difference”**, and Lore applies that test to experience: what happened yesterday becomes criteria only if it would change what you do tomorrow. The rest is a log.

<p align="center">
  <img src="./assets/readme/deck-5-en.jpg" alt="If it does not constrain a future decision, it is not Lore" width="100%">
</p>

### Start from what you already have

`transmute-lore` can read project folders, documents, exported chat summaries, and notes to help organize criteria already in use. Your files stay as they are; nothing becomes Lore until you read and approve the result.

When criteria need to travel, **CRYSTALLIZE** creates a traceable Markdown snapshot that can move between models and return to a working folder. It omits sensitive filenames and rejects secret markers. It never replaces live Lore.

## What you can do fast with Lore Plugin and Vespi

You can start with a small, concrete job and pick it up again in the next session.

- **Build a project of your own with AI,** for example an app, a website, writing or research, and keep what you decide for next time.
- **Hand a job to an agent with its limits in writing,** and see on its return what was checked and what was not.
- **Leave a record of what an agent did:** a receipt with a SHA-256 digest, the authority used and the checks. If someone changes it later, the digest no longer matches; the kit compares it when it closes the work, and so can you.
- **Move work to another session or another host** with a `RETOMAR.md` that says where it stands.

## The research behind it

Lore Plugin was born from **LUS (Lore User System)**, a research program that studies what happens when a person and an AI work together over a long time and what they learn is kept to decide better later. It does not study the person or the model separately, but what the two build between them. One idea links the research and the kit:

> **Experience only creates value when it can participate in a future decision.**

That relation, where one side's decisions change the other's possibilities, is what LUS calls the **Between**. Those of us who tend it are **gardeners of the Between**: we keep what was learned that helps decide again, and retire what no longer helps.

Lore Plugin is one working architecture produced by that research. It is not a demonstration of it. A product observation does not become a scientific result on its own, and a hypothesis does not become a rule in a skill without evidence and review. The claim that accumulated experience changes later decisions is a research hypothesis, not a demonstrated mechanism, and [LUS documents that boundary](./docs/LUS_en.md).

### Not all of it came from books

<p align="center">
  <img src="./assets/readme/deck-11-en.jpg" alt="Not all of it came from books: Fire by Waxahatchee, Loving by Land of Talk, Groundhog Day, 50 First Dates. None of them proves anything. All of them help you see it." width="100%">
</p>

Some of what shaped this work is a song about moving without the full picture, or a film where a man wakes into the same morning until what he learned finally stays. They prove nothing, and the kit claims nothing from them. They are kept in a separate record, the [affective genealogy](./docs/GENEALOGY_en.md), so that taste never passes for evidence.

Read the [LUS research overview](./docs/LUS_en.md), its [conceptual bibliography](./docs/BIBLIOGRAPHY_en.md), where Buber, Simondon, Clark and Chalmers each have their entry, with what they contribute and what they do not explain, and the [affective genealogy](./docs/GENEALOGY_en.md) itself.

---

## What it looks like in practice

You want a website for your pottery workshop and have never made one. You say it plainly:

```text
› I want to make a website for my workshop and don't know how
```

Before writing a line, Lore Plugin proposes an agreement:

```text
  Before we start, let's agree on a few things. It's short,
  and you can change it whenever you want.

  What it's for ············· people see your pieces and
                             message you to order
  I need your word to change your photos and prices
  Where I have room ········· design and layout
  What we try ··············· a gallery per collection;
                             if you don't like it, we change it
  Room to surprise you ······ how each piece is presented
  How I speak to you ········ warmly, at a normal pace
  I'll ask again ············ before publishing

  Does that work for you?
```

You say yes, and it is written down. The agreement travels with the work, and the agent is told to bring you anything new that falls outside it.

Later you want to move faster and ask another agent for help:

```text
› ask another agent to build the gallery
```

Before launching it, Vespi writes the commission down:

```text
  Commission for the agent

  What it does ············ the gallery, one per collection
  Where it may write ······ only in the gallery/ folder
  What it leaves alone ···· your photos and your prices
  How it is checked ······· it opens on a phone and every
                            photo loads
```

And when the agent comes back saying it is done:

```text
  The agent says it is done. Another agent reviewed it, not this one:

  Checked ················· the gallery opens on a phone
  Did not pass ············ two photos in “Autumn” do not load

  Shall I send it back to be fixed?
```

You decide. And when something goes wrong and you fix it, what you learned can be saved too. You just shipped a landing page and the feedback is: "I didn't know what to do on the page." The CTA was below the fold and the headline talked about the product, not the outcome. You fixed it. Instead of closing the tab:

```text
› save to lore
```

```text
  Distilled this:

  [cta] CTA not visible — headline without outcome

  Context ······· landing page had the CTA below the fold
  Root cause ···· headline described the product, not the
                  result for the reader
  Clue ·········· place the main CTA above the fold and
                  write the headline around the outcome,
                  not the feature
  Confidence ···· confirmed — fixed on live page

  → projects/client-a/lore/cta.md
  → this clue is generic and confirmed: promote it to the Area
    so the other 3 projects see it?

  Write it?
```

Three months later, another project in the same Area ships a landing page. The criteria is already loaded, so the agent starts out knowing about that mistake.

> None of it was written without a human saying yes. The same gate governs all nine skills.

---

## Installation

Pick your host: the program where you work with your AI agent. The commands below install the plugin. They need [Node.js](https://nodejs.org), a free program, on your computer.

**Claude Code** (inside Claude Code):

```bash
/plugin marketplace add andresanemic/lore-plugin
/plugin install lore@lore-plugin
```

**Codex** (in your terminal; then open `/hooks` in Codex and approve the Lore Plugin guards):

```bash
codex plugin marketplace add andresanemic/lore-plugin
codex plugin add lore@lore-plugin
```

**OpenCode** (it has no marketplace, so this one uses a clone and Git):

```bash
git clone https://github.com/andresanemic/lore-plugin.git
cd lore-plugin
node scripts/lore-plugin.mjs install --target opencode
opencode service restart
```

Then open a new session and write *“I want to start using Lore Plugin, help me”*.

In Claude Code and Codex there is one more step, once: a command that leaves the local helper several skills call. It needs the installed version number, so it lives in the first box below with the full steps.

<details>
<summary><b>Full steps for each host, the clone route and the local command</b></summary>

<br>

### The clone route

You need Git and Node.js. [GitHub Releases](https://github.com/andresanemic/lore-plugin/releases/latest) lists the latest public version.

**Only using Claude Code?** Skip the clone: [the commands below](#claude-code) are enough. The clone adds a status mark.

```bash
git clone https://github.com/andresanemic/lore-plugin.git
cd lore-plugin
```

To stay on the latest [published version](https://github.com/andresanemic/lore-plugin/releases), open that page, copy the tag marked “Latest” (it looks like `v2.6.3`) and run `git checkout <tag>` inside the clone.

| Your host | Run from the clone |
|---|---|
| Codex | `node scripts/lore-plugin.mjs install --target codex` |
| OpenCode | `node scripts/lore-plugin.mjs install --target opencode` |
| Claude Code | `node scripts/lore-plugin.mjs install --target claude` |

After installing, open a new session. In Codex, approve the guards in `/hooks`; in OpenCode, run `opencode service restart` first.

Use `--target all` if you want to set up all three. With `--target claude`, the installer also adds the plugin from Claude Code's marketplace for you. You can also [use the project files with Grok Bot](#no-plugin-your-lore-still-works).

### Claude Code

Run these commands inside Claude Code:

```bash
/plugin marketplace add andresanemic/lore-plugin
/plugin install lore@lore-plugin
```

Or run their CLI equivalents from a terminal:

```bash
claude plugin marketplace add andresanemic/lore-plugin
claude plugin install lore@lore-plugin
```

The third command runs once, in the terminal, and leaves the [local command](#the-local-command) that several skills call. `claude plugin list` tells you the `<version>`:

```bash
node ~/.claude/plugins/cache/lore-plugin/lore/<version>/scripts/lore-plugin.mjs install --target claude --entry-only
```

To check it, run `/plugin`: `lore` appears among the installed plugins. To connect the visible status mark after installing through Claude's plugin manager, run from the repository clone:

```bash
node scripts/lore-plugin.mjs statusline install
```

### Codex CLI

Run these commands in your terminal:

```bash
codex plugin marketplace add andresanemic/lore-plugin
codex plugin add lore@lore-plugin
```

Then, once, the [local command](#the-local-command). `codex plugin list` tells you the `<version>`:

```bash
node ~/.codex/plugins/cache/lore-plugin/lore/<version>/scripts/lore-plugin.mjs install --target codex --entry-only
```

Open `/hooks` in Codex and approve the Lore Plugin guards: Codex runs none you have not approved.

### OpenCode

Install Lore Plugin's skills, hooks and TUI mark globally:

```bash
node scripts/lore-plugin.mjs install --target opencode
```

Restart OpenCode's background service with `opencode service restart`: it keeps running after you close the window, and it is what loads the kit. Then open OpenCode again. The status mark works only in OpenCode 1; OpenCode 2 ignores that entry, and everything else works. By default, OpenCode 2 reads and edits outside the project without asking; to limit that, see the permissions in the reference. Existing `tui.json` entries are preserved. If you use `tui.jsonc`, the installer does not touch it and leaves out the status mark; everything else is installed. For one project, use `.opencode/skills/` instead.

- For non-interactive delegates, `node "$LORE_CLI" opencode-permissions --project <dir> --from-routing [--write]` lets them read the routed trees; `--allow <path>` also lets them edit one. `node "$LORE_CLI" opencode-sandbox <dir>` writes a list of denied commands and an `AGENTS.md` and isolates nothing: a program of its own still gets out. The delegate's terminal is outside the edit rules of `opencode-permissions`. The reference explains stdin, attaching files with `-f` and temporary-directory requirements.

### The local command

Installing leaves a copy of the kit's command in `~/.lore-plugin/entry/<host>/`, where `<host>` is `claude`, `codex` or `opencode`. Several skills call it, and so do the commands in this document that start with `node "$LORE_CLI"`. Tell your terminal where it is first:

```bash
LORE_CLI=~/.lore-plugin/entry/<host>/scripts/lore-cli.mjs
```

In PowerShell: `$env:LORE_CLI = "$HOME/.lore-plugin/entry/<host>/scripts/lore-cli.mjs"`, and then `node "$env:LORE_CLI"`.

`node "$LORE_CLI" doctor <host>` says whether everything is in place. It ends with code 0 only if it is; otherwise with 1, and its last line says what is missing or out of date.

</details>

<details>
<summary><b>What the installer touches, on your machine and in your project</b></summary>

<br>

`install` writes to your user directory, never to your projects. To see it first, run it with a throwaway home: `HOME=$(mktemp -d) node scripts/lore-plugin.mjs install --target opencode` (on Windows, point `HOME` and `USERPROFILE` at an empty folder).

- **OpenCode:** `~/.config/opencode/skills/` (the Lore Plugin skills), `plugin/` and `plugins/` (the hook and the status mark), `lore-plugin.json` and one entry in `tui.json`; plus `~/.lore-plugin/`.
- **Codex:** `~/.agents/plugins/plugins/lore/`, an entry in `~/.agents/plugins/marketplace.json` and `~/.lore-plugin/`. The installer refreshes Codex. If it reports the refresh failed, run `codex plugin add lore@personal`.
- **Claude Code:** the plugin goes through Claude Code's own marketplace; remove it with Claude Code's plugin commands.

`install --target claude` (also included in `all`) installs the local CLI under `~/.lore-plugin/` and sets `~/.claude/settings.json` keys `statusLine.type` and `statusLine.command`. It also runs Claude Code's marketplace add/install commands. There is no general uninstaller: Claude Code's plugin commands remove the marketplace plugin, while `node "$LORE_CLI" statusline uninstall` removes only Lore Plugin's matching `statusLine` entry (and deletes `settings.json` only if that leaves it empty).

**While you use it,** the kit does write inside your project. When you delegate to an agent, it adds a line to `.lore-deliveries.jsonl` in the project root, with fingerprints and the path of the session transcript, never the text of the commission. It also adds that filename to `.git/info/exclude` so it stays out of your commits. Opening a session in a folder that has Lore also creates `.lore-mycelium` in its root: a small receipt with the size and fingerprint of your Lore at that moment, how it was recorded and whether you were asked. The kit does not hide that file from git: commit it or ignore it, as you prefer. An operation leaves more, also visible to git: `OPERACIONES.md` with its state, a `HOJA-<operation>.md` sheet, and `.lore-verification/<operation>/` with what the verifier receives and answers; a finished operation with a sheet goes to `FASES-archivo/`. Outside the project it keeps the last state it wrote of each operation in the system temp folder (`lore-plugin-operaciones/`) and the verification key in `~/.lore-plugin/verification/`.

</details>

<details>
<summary><b>Update, or go back to an earlier version</b></summary>

<br>

### Update

**Claude Code.** It does not update this plugin on its own unless you turn that on in `/plugin`. Restart it after running:

```bash
claude plugin marketplace update lore-plugin
claude plugin update lore@lore-plugin
```

**Codex,** if you added it from the marketplace. Then open a new session and approve in `/hooks` the guards that changed:

```bash
codex plugin marketplace upgrade lore-plugin
codex plugin add lore@lore-plugin
```

**From the clone:** OpenCode always, and Codex if you installed it that way. For OpenCode, first run `opencode service stop`: it keeps a background service open after you close the window, and on Windows that service holds the skills folder, so the install stops and puts back what you had. Use the tag of the version you want:

```bash
git fetch --tags
git checkout <tag>
node scripts/lore-plugin.mjs install --target opencode
```

Then open OpenCode again: it loads the new guards.

The two marketplaces update the plugin and leave the local command as it was. From the clone, at the same version, this renews only the command:

| Host | Run from the clone |
|---|---|
| Claude Code | `node scripts/lore-plugin.mjs install --target claude --entry-only` |
| Codex | `node scripts/lore-plugin.mjs install --target codex --entry-only` |
| OpenCode | `node scripts/lore-plugin.mjs install --target opencode --entry-only` |

Without a clone, repeat the last command of [Claude Code](#claude-code) or [Codex](#codex-cli) with the new version. If the two versions differ, `doctor` prints the full command that fixes it.

### Go back to an earlier version

These are the commands for 2.6.1.

**Claude Code:**

```bash
claude plugin uninstall lore@lore-plugin
claude plugin marketplace remove lore-plugin
claude plugin marketplace add andresanemic/lore-plugin#v2.6.1
claude plugin install lore@lore-plugin
```

**Codex,** from the marketplace:

```bash
codex plugin marketplace remove lore-plugin
codex plugin marketplace add andresanemic/lore-plugin --ref v2.6.1
codex plugin add lore@lore-plugin
```

**OpenCode,** from the clone (for a Codex installed from the clone, change the host):

```bash
git checkout v2.6.1
node scripts/lore-plugin.mjs install --target opencode
```

With a marketplace you stay on that version until you remove it and add it again without the tag.

In Codex, open a new session and approve the guards again in `/hooks`.

What going back leaves behind:

- **In Claude Code and in a Codex installed from the marketplace,** the local command in `~/.lore-plugin/entry/` stays at the version you came from. It still answers what the earlier skills ask of it. To put back the one from 2.6.1, run this from the clone at that tag; for Codex, change `claude` to `codex`:

  ```bash
  node -e "import('./scripts/installer.mjs').then((m) => m.installLocalEntry({ home: require('os').homedir(), packageRoot: process.cwd(), host: 'claude' }))"
  ```

- **In OpenCode,** run `opencode service restart` so it stops using the newer guards. Also, the 2.6.1 installer does not know what 2.6.2 added. It leaves five unused files in `~/.config/opencode/plugin/` (`codex-agents.mjs`, `hook-log.mjs`, `protected-files.mjs`, `reopen-payload.mjs` and `shell-words.mjs`), the folder `~/.lore-plugin/kit/opencode/` and the newer package in `~/.lore-plugin/p/`. None of it runs. You can delete the five files and the folder. From 2.6.2 on, the installer removes what another version left and keeps a copy in `~/.lore-plugin/retirados/`.
- **In your projects,** nothing is undone. An operation saved with a command the earlier version does not have stays as it is, and that version may not know how to continue it.

</details>

<details>
<summary><b>Remove it</b></summary>

<br>

**To remove it.** In Claude Code, first `node "$LORE_CLI" statusline uninstall` and then `claude plugin uninstall lore@lore-plugin`: the other way round, the first one no longer runs. In OpenCode, `~/.config/opencode/lore-plugin.json` lists every skill folder and every file of `plugin/` that Lore Plugin installed: delete those, `plugins/opencode-statusline.tui.tsx` with its entry in `tui.json`, and then that list. In Codex, run `codex plugin remove lore@personal`, then delete `~/.agents/plugins/plugins/lore/` and its entry in `marketplace.json`; if you added it from the marketplace, `codex plugin remove lore@lore-plugin` is enough. Last, once no host uses Lore Plugin, delete `~/.lore-plugin/`: all three share it.

</details>

<details>
<summary><b>Other hosts: Cursor and Google Antigravity</b></summary>

<br>

### Cursor

Cursor reads skills from its global directory. From the clone, copy them there and restart Cursor:

```bash
mkdir -p ~/.cursor/skills
cp -R skills/* ~/.cursor/skills/
```

### Google Antigravity

Antigravity loads global skills from `~/.gemini/config/skills/` and workspace skills from
`.agents/skills/`. From a local clone:

```bash
mkdir -p ~/.gemini/config/skills
cp -R skills/* ~/.gemini/config/skills/
```

Restart Antigravity after copying them.

Your host's own permissions decide what an agent may write outside your project. The kit adds one check: writing in Lore, another project's or your own. [What it asks, what it sees and which guards run in each host](#which-guards-run-in-each-host).

</details>

Then open a new CLI session. **If this is your first time, you need no command.** Write *«I want to start using Lore Plugin, help me»* and the kit opens a brainstorming, not a menu: it receives you first, then looks at your tree, asks one question at a time, and ends with your first artifact created, never with a recommendation. It also offers a collaboration agreement: choose a more reserved or warmer tone, a slow, normal or fast pace (warm and normal by default), and your usage limits: which model families or effort levels must never be used. Families are named without version numbers so a provider update does not tie you to an old model. If you already know what you want, `use-lore` routes you.

If you used an earlier version, the update brings one short message, once: Vespi has arrived, what it can do for you, and an invitation to set your limits.

It asks one question at a time, although a form would be faster. That gives you time to think, and an answer can appear that neither you nor the model had at the start.

## No plugin? Your Lore still works

Your criteria are plain files. Point any agent that can read a folder at your project and give it this:

> “In this project folder, read `AGENTS.md` or `CLAUDE.md`, then `lore/index.md` and `FASES.md`. Open the Lore that applies to my task. If I'm picking up another session's work, start with `RETOMAR.md`.”

That is how we work with Grok Bot in the Vespi project: give the bot the project folder's path in the desktop app, and approve local execution for that request if asked. [Grok Bot's local access settings](https://docs.grok.com/grok-bot/approvals-security-and-privacy)

Without the plugin you keep the criteria. You do not get the skills or the guards.

---

## Architecture

### The six pieces

Every project organizes its criteria and state into six structural pieces. They are not necessarily six files: thematic modules are one piece, implemented across as many focused files as the work requires.

| Piece | What it holds | Where |
|---|---|---|
| `identidad.md` | What the project is, its purpose and its **quality floor** | `lore/` |
| `principios.md` | Invariant laws, technical and business: prohibitions and imperatives | `lore/` |
| Thematic modules | Technical lessons by topic (animation, layout, scroll…) | `lore/` |
| `index.md` | Navigation map: one line per pattern | `lore/` |
| `FASES.md` | State and roadmap: current phase, focus | root |
| `CLAUDE.md` **or** `AGENTS.md` | One collaboration contract, selected by primary host and slimmed to **pointers** | root |

Each has one responsibility. None duplicates another.

> **Lore is criteria (it persists); `FASES.md` is state (it advances).** They never mix, and `FASES.md` never lives inside `lore/`.

They are kept apart because they change at different rates: who you are and how you work stay true next month; which phase the project is in does not. If you mix them, you end up re-reading a document where half is no longer true and you cannot tell which half.

The canonical names are Spanish; in your language they are localized.

#### The always-on block

The contract is the only artifact **both** hosts load without being asked, which is why Lore Plugin stamps
a delimited pointer section into it: the kit's always-on channel to the session.

<details>
<summary><b>The exact mechanics</b> (ceiling, variants, how it gets stamped)</summary>

<br>

```markdown
<!-- lore:always-on -->
…what Lore governs here · where it lives · where the state lives · when to invoke instead of writing by hand…
<!-- /lore:always-on -->
```

Four items and no more, under a hard ceiling of **25 lines**, pointing to `lore/` and to `FASES.md`: criteria and state live apart, but a session that receives the criteria without the phase proposes the right thing at the wrong time. There are three variants: an **area** points to its own `lore/`, a **project** to its own layer and its mother area's, and a **bot** to `canon/` and its **routing table**, never to the federated Lores one by one, which is why a bot reaching twenty bodies of criteria still fits. The block never reproduces a clue; the owning skills stamp it idempotently, and a hand-edited divergence is reported, never overwritten.

</details>

### Area → Project inheritance

Lore scales through **Areas**. An Area is a mother folder with its own Lore, and projects inherit it instead of copying it:

```text
web-development/
│
├── lore/                      ← general criteria lives ONCE
│     identity · principles · index · animation · scroll · layout
│
├── FASES.md                   ← the Area's project registry
├── CLAUDE.md or AGENTS.md     ← the Area's one host-selected contract
│
└── projects/
    ├── client-a/
    │   └── lore/              ← only its own; the index points at the Area
    ├── client-b/
    │   └── lore/
    └── client-c/
        └── lore/
```

Fix a generic clue once in the Area and every project sees it. Each project keeps only what is truly its own, so the system stays DRY without losing accumulated experience.

### The third shape: a bot

| | Area | Project | **Bot** |
|---|---|---|---|
| Holds | projects | one piece of work | **a work session** |
| Its Lore governs | the domain's method | that work | **how the agent behaves** |
| Opened to | see the registry | advance that work | **work on any of several projects** |

Areas and projects are places where work lives; **a bot is a way of working that you take to several of them.** If an Area gathers rules that did not come from its own work, it ends up receiving the ones that belong somewhere else.

---

## The nine skills

**We check skills against Superpowers' `writing-skills` discipline.** The [record for this version](./bench/writing-skills-2.6.2/) says, skill by skill, what changed and which scenarios have not been run.

> **The skills are written in English; the Lore they produce is not**: its content and filenames are in your language. Do not open one to explain a mode to someone (we learned this in Case 12, live); that is what the table and the two docs below are for.

| Skill | What for | When |
|---|---|---|
| `use-lore` | Entry point: explains the model and routes you to the right skill | first, always |
| `brainstorming-lore` | Designs Lore artifacts, or deliverables governed by routed process modules, without taking over generic ideation; keeps a recognizable continuity with what you already had | before a material Lore change or governed design |
| `create-area` | Creates an Area with its shared Lore | opening a new domain |
| `create-project` | Creates a project that inherits from the Area | starting a piece of work |
| `save-to-lore` | Distills a lesson, or mines a loose-notes inbox, and decides whether it rises to the Area | every day |
| `transmute-lore` | Migrates, cleans, translates, upgrades, prunes or exports a safe snapshot of Lore | inheriting, maintaining, updating or sharing Lore |
| `create-bot` | One place to open a session and work across several Areas at once | from zero, or once there is Lore to federate |
| `vespi` | Keeps a bounded operation alive across sessions: continues, moves laterally, revalidates before continuing | whenever an operation must stay alive; pressure is one case, not the gate |
| `stale-lore` | Assisted, read-only review: which published kit capabilities left a trace in your tree, which did not, and which cannot be measured. It withdraws nothing | reconciling promise against evidence before the kit's published surface shrinks |

**Day one needs two of these:** `use-lore` routes you to whatever comes next, and `save-to-lore` is the one you will type yourself: *"save to lore"*, after solving something that cost you. **Getting started, day-to-day use and the full mechanism for every skill and mode** live in one place: [`REFERENCE_en.md`](./docs/REFERENCE_en.md).

---

## Vespi

**Vespi is a guardrail for work you hand to an agent: it writes down what you asked for, and has the agent show how the result was checked.** It records and compares; it cannot stop someone with access to your computer from changing a file.

<p align="center">
  <img src="./assets/vespi-B.png" alt="Vespi" width="100%">
</p>

Before an agent starts, the task is written as a commission: what to do, the authority it carries and what must be checked. If an operation is open, a launch without its commission is blocked. While the agent works, the kit only limits where it writes, if the task names its folders; it does not judge what it does. When the work comes back, the kit does not accept its author as the reviewer, and any check that was not done stays in view. The choice is always yours.

To move the work to another session or host, Vespi uses a `RETOMAR.md`. A permission quoted there still has to be confirmed with you. [Execution and limits](./docs/VERIFICATION-EXECUTION.md).

### Which guards run in each host

A guard is a check the host runs without being asked. They are not the same everywhere:

| What it does | Claude Code | Codex | OpenCode |
|---|---|---|---|
| Blocks a delegation that has no registered commission | Yes | Yes | Yes |
| Stops an agent writing outside its task's folders, if the task names them | Yes | Yes | No |
| Records that a commission reached the agent | Yes | Yes | Yes |
| Checks that files were reopened after compaction | Yes | Yes | No |
| Warns when Lore was written and not yet checked | Yes | Yes | Yes |
| Asks you before writing in another project's Lore | Yes | Yes | Yes |
| Asks you before saving criteria in this project's Lore | Yes | Yes | Yes |
| Names changes in another project's Lore that it did not see you approve | Yes | Yes | Yes |
| Names the files to open when a session starts | Yes | Yes | Yes |
| Repeats a short reminder during the session | No | No | Yes |

In OpenCode, the kit delivers the files to reopen after compaction and does not check that they were read. In Codex, the guards run only after you approve them in `/hooks`; in its non-interactive mode, `codex exec`, the plugin's guards have not been seen running, so do not count on them there; the check after compaction has not been observed in a live Codex session yet. A test compares this table with the code that connects each guard.

<details>
<summary><b>What each guard looks at, and what it does not</b></summary>

<br>

With an operation open, the delegation gate lets through only the text the kit generated for a task, or an order to read that task’s commission file (`Read commission.md`); a paused or unauthorized operation launches nothing. It looks at:

- the host's agent tool (Agent, Task, spawn_agent, subagent).
- codex exec, claude -p and opencode run in the terminal, also inside bash, PowerShell or cmd.
- a .sh, .ps1, .cmd or .bat file, or a node script, that launches one of them.
- a later message to a running agent (SendMessage in Claude Code, send_message or send_input in Codex): it has to name its task.
- in Codex, the name of the subagent, because the host encrypts the text: it has to be the task's (`codex_task_name` in `operation prompt`), and the kit hands over the commission when the subagent starts.

It does not look at:

- launches with no operation open.
- what a launcher file, or the text you pass it, adds to the commission: only which commission it is given is checked.
- Start-Process, xargs, a command held in a variable, a script without an extension, Python or other programs, imported modules, test runs, aliases, background services, other agent CLIs and the text of a continued session when it comes from a heredoc or a pipe.
- in Codex, what the launch text or a message to a subagent says: it arrives encrypted.
- whether a later message contradicts the commission, structured messages, and any later message in OpenCode.

**Saving in your own Lore.** Before the first write of a turn inside this project's `lore/` or `canon/`, you are asked as described below. One yes to save covers the turn, up to 30 minutes, or less if a guard sends the agent back to work before it ends; deleting or moving is asked separately. Deleting a folder that holds a project with Lore asks too. `FASES.md`, files that are not Markdown, notes outside `lore/` and code never ask. Each subagent asks on its own; in Codex it cannot, so whoever coordinates asks you and writes. Commands are recognized as in the next paragraph; one it does not recognize, or a link under another name used in the terminal, does not ask, and only the receipt shows the change.

**Writing in another project's Lore.** Claude Code and OpenCode ask you, and a yes covers that project until your next message. A yes to save does not cover deleting or moving: that is asked separately. Codex does not let the kit ask, so there it stops the write, the agent asks you in the chat, and only your reply with the number it gives you («sí 4821» or “yes 4821”) lets it through for that turn; if nobody answers, it stays stopped. `opencode run --standalone`, where OpenCode has nobody to ask, works the same way; answer in that same conversation, with `--continue`. A Codex or OpenCode opened from another agent's terminal gives no number, because there the kit cannot tell your yes from the agent's. Neither does `opencode run` through OpenCode's shared service: approve it in the OpenCode window. It recognizes file edits and these commands: output redirection (> and >>), `tee`, `cp`, `mv`, `sed -i`, `rm`, `unlink`, `truncate`, `git rm`, `git mv`, `Set-Content`, `Add-Content`, `Clear-Content`, `Out-File`, `Tee-Object`, `Copy-Item`, `Move-Item`, `Rename-Item`, `New-Item` and `Remove-Item`. It also compares the Lore of the projects your routing table names after each tool that can write, and has the agent report once what changed without your approval. The question does not come up for other ways of writing (`git checkout`, `touch`, `mkdir`, `ln`, `dd`, `xargs`, `node -e`, a path built by the command or held in a variable that another command fills): there, only that comparison remains. It misses a change undone between two looks, one made later by a program left running, and what an interrupted command had already written.

**What you see in the terminal.** When a guard needs one more step before a turn ends, the agent goes on working and Claude Code shows no error (from version 2.1.163). When a guard stops a tool, Claude Code itself labels the reason “hook error”: nothing broke, and the reason says what to do instead. In OpenCode nothing is written over the screen; failures go to the log.

Each guard run leaves a line in `~/.lore-plugin/hooks.jsonl`, with the folder it ran in and without your text or commands; `node "$LORE_CLI" doctor <host>` reads it. The one-time update notice leaves `aviso.json` in the same folder.

**A reader with no context.** Sometimes you want an agent to read a document without knowing anything about your project. The kit has no switch for that, but outside a tree with Lore it delivers nothing when a session opens. Copy the document into an empty folder that is not inside any project with `CLAUDE.md` or `AGENTS.md`, and open the agent there. Your own global instructions still load. To check, search that session's log for `Lore`.

</details>

### The kernel

Vespi's rules live in a separate kernel. Kernel 0.1.8 is pinned at commit `77bceb0582aa021320c4632bee590a76ef7a6646`, and its eleven copied modules are checked against that source. We have reviewed it ourselves; it has had no external security audit. The guards keep delegated work honest and traceable. They are not a security boundary: they run as your own user, and containing an agent that means harm is the job of your system’s isolation. The kernel, and the apps built on it, are in [andresanemic/vespi](https://github.com/andresanemic/vespi).

---

## Loose notes

Create a `notes/`, `notas/`, or `apuntes/` folder in the project, Area or bot where you work; any editor works. To have the AI read it, ask:

> “Review my notes and check whether anything can be saved to my Lore.”

`save-to-lore` loads its notes procedure, reviews the whole folder, separates criteria from tasks and noise, proposes the owning Lore and waits for your approval. It marks each mined note with its date and destination and never deletes it. **A note is a source, never criteria**: nothing crosses without explicit distillation and an approved diff.

The kit also leaves notes: what it offers to save is first written outside your Lore; if it later proves useful, the kit proposes bringing it in with `save-to-lore`, which remains the only gate. Vespi does the same. If its suggestion is technical (a hook, a cron or a handoff), it first asks whether you know what that is and explains it plainly if you do not.

---

## Shared invariants

All nine skills follow the same rules:

- Lore is written **in your language**.
- **Criteria is never invented.** It comes from real experience.
- **A note is a source, never criteria.**
- **Discarded noise is reported**, never silently deleted.
- Every change passes a **threshold** before it is written.
- **Nothing commits automatically.** You review the final diff.

Those last two rules are what sets Lore Plugin apart. More and more agent frameworks keep a memory of their own successes and failures and generate skills on their own. That is a real capability, and it is the opposite choice: there, the agent gets better; here, **the person does**. If you are looking for a system that learns without asking you, this is not it.

Your criteria stays in files you own. The skills write it only after you approve the text, and commit it only if you ask. [The guards](#vespi) say what they can catch when an agent skips that.

---

## Documentation

This README covers motivation and architecture. Everything else lives in its own document:

| Document | What it's for |
|---|---|
| [`REFERENCE_en.md`](./docs/REFERENCE_en.md) | **The technical document.** Getting started, day-to-day use, core concepts, the exact spec for each skill, mode and artifact, and how to migrate an existing project. |
| [`MANUAL_OPENCODE_en.md`](./docs/MANUAL_OPENCODE_en.md) | A guided path for a new Windows machine: OpenCode first, then the other hosts and your first project. |
| [`CASES_en.md`](./docs/CASES_en.md) | The nineteen case studies, each with its declared boundary. |
| [`SPEC_KIT_en.md`](./docs/SPEC_KIT_en.md) | Lore Plugin alongside GitHub's spec-kit: who governs what. Optional: Lore Plugin never depends on it. |
| [`LUS_en.md`](./docs/LUS_en.md) | The research program behind Lore Plugin, its current hypotheses and evidence boundaries. |
| [`GENEALOGY_en.md`](./docs/GENEALOGY_en.md) | Affective genealogy: cultural provenance kept separate from theory and product rules. |
| [`BIBLIOGRAPHY_en.md`](./docs/BIBLIOGRAPHY_en.md) | Conceptual sources: the entry rule, and where each one loses. |
| [`OBSERVER_en.md`](./docs/OBSERVER_en.md) | Observer provenance: the third registry. Its method is published; its content stays private. |
| [`CONTRIBUTING_en.md`](./docs/CONTRIBUTING_en.md) | How to contribute product changes, cases, refutations and research questions. |
| [`CODE_OF_CONDUCT.md`](./docs/CODE_OF_CONDUCT.md) | Participation standards and reporting route. |
| [`LICENSE`](./LICENSE) · [`NOTICE`](./NOTICE) | Apache License 2.0, and it stays open source: the commitment is in `NOTICE`, with authorship. |
| [Read the benchmark →](./bench/effect-2.3.2/) | Method, evidence, limits, and reviewable results. |

---

## Case studies

Lore Plugin was not designed ahead of time: every decision came from applying it to real projects and watching what broke. That is documented as **nineteen case studies**, each with its declared boundary. **Case 12 is the first install run by someone who is not the author.**

> **Status:** cases, not proofs: small n, and **eighteen of the nineteen come from the same researcher**. The measured claim belongs to Case 08; the rest are qualitative evidence.

**[Read the nineteen case studies →](./docs/CASES_en.md)**

---

## Reach

<p align="center">
  <img src="./assets/reach-en.png" alt="Lore Plugin: 7,000+ recorded clones" width="100%">
</p>

**At least 7,384 recorded clones since launch through 2026-12-22 (UTC)**: 5,855 preserved through November 9 plus 1,529 from the GitHub traffic API for [November 16–29](./data/traffic/source-2026-11-30.json), [November 30–December 3](./data/traffic/source-2026-12-04.json), [December 4–11](./data/traffic/source-2026-12-13.json) and [December 12–22](./data/traffic/source-2026-12-24.json). No aggregate observation survives for November 10–15, so this is a lower bound, not a count of unique people. The [daily series](./data/traffic/clones.json) has the same gap. Days after December 22 are not included. Of the 613 clones of December 4–11, 578 fall on December 4–6, around the release of 2.6.0 and 2.6.1 (December 4 and 5, UTC), with 14 to 23 unique cloners per day, so a good part may be our own traffic.

Lore Plugin is the technical part of LUS: the research came first, and the tool came out of it. The product measure tests a narrow claim; it does not validate LUS as a whole. [The research boundary is explicit here.](./docs/LUS_en.md)

There is also an ethical wager behind this work. Edgar Morin, in UNESCO's [*Seven Complex Lessons in Education for the Future*](https://unesdoc.unesco.org/ark:/48223/pf0000378091), writes that “the notion of wager should be generalized to every faith” (our translation): working toward something without being certain it will happen. [Where those questions come from is told in the genealogy.](./docs/GENEALOGY_en.md)

> **A reach signal, not a demonstration.** Nobody knows what anyone did with their copy: installed, distilled, opened once? It is no case, and answers none of the questions the [case studies](./docs/CASES_en.md) do. And the API's "unique cloners" are unique **per day**, not people: they cannot be summed into a headcount.

### Built in 2026

<table>
<tr>
<td width="25%"><img src="./assets/readme/deck-1-en.jpg" alt="Cover of the Lore Plugin talk" width="100%"></td>
<td width="25%"><img src="./assets/readme/garden.webp" alt="The garden of the Vespi site, with its wordmark" width="100%"></td>
<td width="25%"><img src="./assets/readme/faena-al-dia.webp" alt="Vespi Mining: an operator in a hard hat at an open-pit mine" width="100%"></td>
<td width="25%"><img src="./assets/readme/campana-notice-board.jpg" alt="Art from the December campaign: the girl reads a notice board at night" width="100%"></td>
</tr>
<tr>
<td valign="top">The talk</td>
<td valign="top">The Vespi site</td>
<td valign="top">Vespi Mining</td>
<td valign="top">The December campaign</td>
</tr>
</table>

---

## Author

**Andrés Peña Mellado** — principal researcher of LUS, the program Lore Plugin came out of.

- **CEO of [Vespi](https://vespi.xyz)** on Stellar: apps built on the same kernel this kit uses.
- **Community Lead at Tellus Cooperative / Stellar Chile**, in charge of its hub in Santiago.
- **CMO of [HealthProof](https://www.healthproof.cl)**, a verification layer for clinical documents.

Before that: the editorial teams of **Polkadot Español** and **BeInCrypto**, and UTEM's **Design Thinking** course, first on the team that set its bibliography and method (2023) and then teaching it until 2025. **Speaker at [KCD El Salvador 2023](https://www.credly.com/badges/ad17002a-16be-474b-ada4-d7ba0df3a0fd)**.

<p>
  <a href="https://github.com/andresanemic"><img src="https://img.shields.io/badge/GitHub-andresanemic-0B1320?style=for-the-badge&logo=github&logoColor=F4F0E8&labelColor=0B0B12" alt="GitHub"></a>
  <a href="https://x.com/andresanemic"><img src="https://img.shields.io/badge/X-@andresanemic-FF557A?style=for-the-badge&logo=x&logoColor=0B0B12&labelColor=0B0B12" alt="X"></a>
  <a href="https://www.linkedin.com/in/andresanemic/"><img src="https://img.shields.io/badge/LinkedIn-Andrés%20Peña%20Mellado-00DFF5?style=for-the-badge&logo=linkedin&logoColor=0B0B12&labelColor=0B0B12" alt="LinkedIn"></a>
  <a href="https://t.me/andresanemic"><img src="https://img.shields.io/badge/Telegram-@andresanemic-22D9EE?style=for-the-badge&logo=telegram&logoColor=0B0B12&labelColor=0B0B12" alt="Telegram"></a>
  <img src="https://img.shields.io/badge/Discord-andresanemic-F94F79?style=for-the-badge&logo=discord&logoColor=0B0B12&labelColor=0B0B12" alt="Discord">
  <a href="mailto:a.leonardopm@gmail.com"><img src="https://img.shields.io/badge/Email-a.leonardopm@gmail.com-35E5F5?style=for-the-badge&logo=gmail&logoColor=0B0B12&labelColor=0B0B12" alt="Email"></a>
</p>

</details>

---

<details>
<summary><b>Leer en español</b></summary>

<a id="español"></a>

<p align="center">
  <img src="https://i.imgur.com/AKHwfNa.png" alt="Lore Plugin" width="100%">
</p>

<h1 align="center">Lore Plugin</h1>

**Corrige a tu IA una vez. Consérvalo en cada sesión, proyecto y modelo.**
Lore Plugin convierte una corrección en una regla corta que tú apruebas, guardada como Markdown en tu computador. Tus agentes la leen antes de empezar.

**No garantiza que un agente acierte.** Pide pruebas: cuando le entregas un trabajo a un agente, Vespi deja escrito lo que pediste y le hace mostrar cómo se comprobó el resultado.

[Míralo funcionar](#así-se-ve-en-la-práctica) · [Instalar](#instalación) · [Qué deja fuera](#qué-existe-hoy-y-qué-deja-fuera) · [La investigación detrás](#la-investigación-detrás) · [README in English](#english)

```text
› guarda en lore

  Pista ····· poner el botón principal a la vista, sin
              bajar, y escribir el titular alrededor del
              resultado, no de la funcionalidad
  → proyectos/cliente-a/lore/landing.md

  ¿Escribo?
› sí
```

Tres meses después, un proyecto hermano publica una landing. Su `CLAUDE.md` o `AGENTS.md`, el archivo que el agente lee por su cuenta, apunta al Lore compartido, así que el agente parte sabiendo de ese error.

<p align="center">
  <img src="./assets/readme/tira-es.jpg" alt="Una tira de cuatro cuadros. Uno: de noche, una chica cansada mira una página web que le muestra su robot, con el botón principal perdido al fondo. Dos: escribe una sola línea en un cuaderno mientras una abeja robot espera con un timbre. Tres: la abeja timbra la hoja y la guarda en un estante de cuadernos. Cuatro: tres meses después, de día, el robot le entrega una página con el botón arriba, y ella sonríe." width="100%">
</p>

**¿No sabes si probarlo?** Comparte el enlace de este repositorio con tu agente de IA, pregúntale de qué tratan Lore Plugin y Vespi y deja que te diga si te recomienda instalarlos en alguno de tus proyectos.

Funciona con Claude Code, Codex y OpenCode · al menos 7.384 clonaciones registradas hasta el 2026-12-22, una señal de alcance y no una cuenta de personas

---

## El problema

En *El día de la marmota* (Harold Ramis, 1993), Phil Connors despierta una y otra vez en el mismo 2 de febrero. Él recuerda todo; el resto del pueblo empieza el día de cero. Con un agente te pasa lo mismo que a Phil: tú recuerdas lo que ya se resolvió, y para el agente cada sesión es la primera.

Así que vuelves a explicar el proyecto y a rechazar la misma solución que ya habías descartado la semana pasada. Los datos pueden sobrevivir en el historial de un chat, pero la lección nunca se convirtió en algo que la próxima sesión pueda usar.

La mayoría de las herramientas responde a esto con memoria. Lore Plugin responde con criterio:

| | La memoria del chat, como viene en la mayoría de las herramientas | Lore Plugin |
|---|---|---|
| Qué guarda | Lo que se dijo | Reglas que tú aprobaste |
| Quién decide qué queda | La herramienta | Tú, una regla a la vez |
| Dónde vive | En la cuenta del proveedor | En archivos Markdown de tu proyecto |
| Si cambias de modelo o de herramienta | Suele quedarse atrás | Los archivos se van contigo |
| Cuando una regla deja de ser cierta | Cuesta encontrarla y cuesta sacarla | Abres el archivo y borras la línea |

Podrías escribir estas reglas tú mismo en un `CLAUDE.md`, y para un solo proyecto funciona. Lore Plugin sirve cuando ya no caben en un archivo: una regla aprobada en un proyecto la puede heredar el siguiente, cada una se propone y se lee antes de escribirse, y las que dejan de aplicar se podan.

## Dónde seguir leyendo

| Si tú… | Empieza por |
|---|---|
| Trabajas con un agente todos los días y le corriges siempre lo mismo | [Míralo funcionar](#así-se-ve-en-la-práctica) y después [Instalar](#instalación) |
| Recién empiezas con IA y tienes un proyecto propio | [Míralo funcionar](#así-se-ve-en-la-práctica): el primer ejemplo parte de «no sé cómo» |
| Quieres saber qué está probado antes de probar nada | [Qué existe hoy y qué deja fuera](#qué-existe-hoy-y-qué-deja-fuera), y después los [casos de estudio](./docs/CASES_es.md) |
| Ya usas spec-kit u otra forma de ordenar el trabajo | [`SPEC_KIT_es.md`](./docs/SPEC_KIT_es.md): Lore Plugin corre al lado y no lo reemplaza |
| Delegas trabajo en subagentes y quieres saber qué se comprobó | [Vespi](#vespi-1) y [qué guardia corre en cada host](#qué-guardia-corre-en-cada-host) |
| Vienes por la investigación | [La investigación detrás](#la-investigación-detrás). [LUS explica sus preguntas y los límites de su evidencia](./docs/LUS_es.md) |

## Qué existe hoy y qué deja fuera

| Estado | Qué cubre |
|---|---|
| **Funciona hoy** | Nueve skills que crean, guardan, reorganizan y podan Lore, en tu idioma. Vespi, que deja escrito lo que le pediste a un agente y le hace mostrar cómo se comprobó el resultado. Instaladores para Claude Code, Codex y OpenCode. |
| **Funciona, con límites que conviene leer** | Las guardias. Cambian según el host, y [la tabla dice cuál corre dónde](#qué-guardia-corre-en-cada-host). En Codex corren solo después de que las apruebas. |
| **No se promete** | Que el trabajo salga bien. Que un agente no pueda rodear una guardia: las guardias no son una frontera de seguridad. Una auditoría externa de seguridad del kernel: no la ha tenido. Validación independiente: 18 de los 19 casos de estudio vienen del mismo investigador. Un sistema que aprende solo: nada entra a tu Lore si no lo apruebas. |

Guardar criterio no asegura acertar: deja menos formas de equivocarse. Albert Camus, en *El mito de Sísifo* (1942), escribió que el absurdo no se resuelve, que se aprende a vivir con él. Lore Plugin toma esa idea para algo modesto. No promete que el trabajo salga bien. Sí deja decidido de antemano, con calma, qué hacer la mañana en que algo falle.

Acumular reglas también tiene un costo, y es mejor decirlo. Karl Weick, en «Drop Your Tools» (1996), estudió por qué una brigada de bomberos murió en el incendio de Mann Gulch, en 1949, sin soltar sus herramientas. Con las reglas pasa algo parecido: mientras más tienes, más cuesta dejarlas cuando la situación cambió. Para eso existe la poda, que retira las que ya no sirven. Pero la poda necesita tiempo, y nada en el kit sabe soltarlo todo de golpe.

### Cómo encajan las piezas

| Proyecto | Su foco | Lore Plugin + Vespi hoy |
|---|---|---|
| [TencentDB Agent Memory](https://github.com/TencentCloud/TencentDB-Agent-Memory) | Memoria, skills, wiki y grafos de código compartidos y gobernados | Criterio de proyecto aprobado por la persona, más operaciones acotadas y recibos |
| [Hermes Agent](https://github.com/NousResearch/hermes-agent) | Un agente con memoria persistente y skills | Criterio portable entre hosts compatibles; autoridad de operación fuera de un agente concreto |
| [Obsidian](https://obsidian.md/help/data-storage) | Notas Markdown locales y conocimiento enlazado | Un flujo que convierte experiencia en criterio legible por agentes, con aprobación |
| [Graphify](https://github.com/Graphify-Labs/graphify) / [CodeGraph](https://github.com/colbymchenry/codegraph/blob/main/site/src/content/docs/getting-started/introduction.md) | Estructura de código consultable; Graphify también mapea documentos | Criterio de proyecto mantenido y autoridad para operaciones concretas |

La tabla compara alcances actuales, no resultados de una prueba cara a cara.

## ¿Qué es Lore Plugin?

En los videojuegos, el *lore* es la historia y las reglas acumuladas que mantienen coherente un universo: qué puede y qué no puede pasar después. De ahí tomamos el nombre, con un cambio: los hechos puntuales se olvidan, y **lo que queda es el criterio** que mantiene coherente el próximo trabajo.

El diseño de Lore Plugin y de Vespi también se inspira en universos con su propio lore: el estilo anime, en ***Tales of Berseria*** (Bandai Namco, 2016), y parte de los colores, en ***THE GHOST IN THE SHELL*** (Science SARU, 2026).

En la práctica, Lore Plugin es un kit de nueve skills, neutral al proveedor, y una estructura sencilla para el criterio de un proyecto. Tú decides qué se escribe, y el kit deja el criterio aprobado disponible antes del trabajo siguiente. No entrena un modelo ni aprende solo.

**Qué trae:**

- **Skills para crear Lore y trabajar con él,** en tus proyectos y en tus agentes. *Lore* es tu criterio en Markdown: lo que decidiste, lo que no quieres y cómo trabajas.
- **Una forma de llevar las tareas:** un acuerdo al empezar, un encargo escrito por cada trabajo que delegas, una revisión aparte y un recibo al terminar.
- **Un lugar para tus errores,** para que el próximo proyecto no parta de cero. Lo que costó arreglar queda como una regla corta que tú apruebas y tus agentes pueden leer.
- **Vespi, un guardarraíl** para que el agente haga lo que le pediste y muestre cómo se comprobó. [Cómo funciona y hasta dónde llega](#vespi-1).

**En palabras simples.** *Guardar en Lore*: convertir una corrección tuya en un criterio para la próxima vez. *Podar*: retirar reglas que ya no aplican. *Injertar*: traer una idea de afuera solo después de ver dónde pierde frente a tus criterios. *Transmutar*: reorganizar o migrar un árbol de Lore. *Cristalizar*: empacar los criterios de un bot en un solo archivo para llevarlo a otro lado.

### Qué guarda

Todo problema resuelto contiene dos cosas: la solución, y la razón por la que esa solución existe. La documentación conserva la primera. **Lore conserva la segunda**, como una **Pista Invariante**: una regla corta que sigue sirviendo mucho después de que el contexto original desapareció.

| En vez de recordar | Lore guarda |
|---|---|
| «La IA escribió un informe demasiado técnico para quien debía leerlo» | «Antes de redactar, identifica quién lo leerá y explica en lenguaje simple cada término poco familiar» |
| «El resumen de una reunión omitió quién era responsable de cada tarea» | «Todo resumen de reunión termina con cada tarea, su responsable y su fecha límite» |

Una real, de un proyecto web:

> **Los elementos parpadean antes de que empiece la animación.** *Contexto:* animaciones de entrada en una página renderizada en el servidor. *Causa raíz:* el estado inicial lo creaba la librería de animación, que corre después de la hidratación, así que el navegador pinta primero el estado final. *Pista:* **el estado inicial va en el marcado; la librería lo confirma, nunca lo crea.** *Confianza:* `confirmed`.

### Cómo entra algo

<p align="center">
  <img src="./assets/readme/deck-9-es.jpg" alt="De la experiencia al criterio: fricción, destilación, restricción futura" width="100%">
</p>

Cada lección se propone, se lee y se aprueba antes de escribirse, y el criterio aprobado ya está cargado cuando empieza el trabajo. Nada llega a tu Lore sin que lo hayas leído.

### Qué queda fuera

Lore no intenta describirlo todo. Para eso está la documentación. Gregory Bateson, en *Pasos hacia una ecología de la mente* (1972), definió la información como **«una diferencia que hace una diferencia»**, y Lore le aplica esa prueba a la experiencia: lo que pasó ayer se vuelve criterio solo si cambiaría lo que haces mañana. El resto es un registro.

<p align="center">
  <img src="./assets/readme/deck-5-es.jpg" alt="Si no restringe una decisión futura, no es Lore" width="100%">
</p>

### Puedes empezar desde lo que ya tienes

`transmute-lore` puede leer carpetas, documentos, resúmenes de chats exportados y notas para ordenar criterios que ya usas. Tus archivos siguen como están: nada se vuelve Lore hasta que lees y apruebas el resultado.

Cuando el criterio necesita viajar, **CRYSTALLIZE** crea una fotografía trazable en Markdown, portable entre modelos y recuperable en una carpeta de trabajo. Omite nombres de archivo sensibles, rechaza marcadores de secretos y nunca reemplaza el Lore vivo.

## Lo que puedes hacer rápido con Lore Plugin y Vespi

Puedes empezar con un trabajo pequeño y concreto, y retomarlo en la sesión siguiente.

- **Construye un proyecto propio con IA,** por ejemplo una app, un sitio, escritura o investigación, y guarda lo que decides para la próxima vez.
- **Encarga un trabajo a un agente con sus límites por escrito,** y al volver mira qué se comprobó y qué no.
- **Deja un registro de lo que hizo un agente:** un recibo con huella SHA-256, la autoridad usada y las comprobaciones. Si alguien lo cambia después, la huella deja de coincidir; el kit la compara al cerrar el trabajo, y tú también puedes hacerlo.
- **Lleva el trabajo a otra sesión o a otro host** con un `RETOMAR.md` que dice en qué quedó.

## La investigación detrás

Lore Plugin nació de **LUS (Lore User System)**, un programa de investigación que estudia qué pasa cuando una persona y una IA trabajan juntas durante mucho tiempo y lo aprendido se guarda para decidir mejor después. No estudia a la persona ni al modelo por separado, sino lo que construyen entre los dos. Una idea conecta la investigación con el kit:

> **La experiencia solo crea valor cuando puede volver a participar en una decisión futura.**

A esa relación, en la que las decisiones de una parte cambian las posibilidades de la otra, LUS la llama el **Entre**. Quienes la cuidamos somos **jardineros del Entre**: guardamos lo aprendido que sirve para decidir de nuevo y retiramos lo que ya no sirve.

Lore Plugin es una arquitectura operativa producida por esa investigación. No es una demostración de ella. Una observación de producto no se vuelve por sí sola un resultado científico, y una hipótesis no se vuelve regla de una skill sin evidencia y revisión. La afirmación de que la experiencia acumulada cambia las decisiones posteriores es una hipótesis de investigación, no un mecanismo demostrado, y [LUS documenta esa frontera](./docs/LUS_es.md).

### No todo salió de los libros

<p align="center">
  <img src="./assets/readme/deck-11-es.jpg" alt="No todo salió de libros: Fire de Waxahatchee, Loving de Land of Talk, El día de la marmota, 50 First Dates. Ninguna prueba nada. Todas ayudan a verlo." width="100%">
</p>

Parte de lo que le dio forma a este trabajo es una canción sobre avanzar sin ver el cuadro completo, o una película en la que un hombre despierta en la misma mañana hasta que lo aprendido por fin se queda. No prueban nada, y el kit no afirma nada desde ellas. Se guardan en un registro aparte, la [genealogía afectiva](./docs/GENEALOGY_es.md), para que el gusto nunca pase por evidencia.

Lee la [presentación de LUS](./docs/LUS_es.md), su [bibliografía conceptual](./docs/BIBLIOGRAPHY_es.md), donde Buber, Simondon y Clark y Chalmers tienen cada uno su entrada, con lo que aportan y lo que no explican, y la [genealogía afectiva](./docs/GENEALOGY_es.md) misma.

---

## Así se ve en la práctica

Quieres hacer la web de tu taller de cerámica y nunca has hecho una. Lo dices tal cual:

```text
› quiero hacer la web de mi taller y no sé cómo
```

Antes de escribir una sola línea, Lore Plugin te propone ponerse de acuerdo:

```text
  Antes de empezar, pongámonos de acuerdo. Es corto y lo
  puedes cambiar cuando quieras.

  Para qué es ·················· que la gente vea tus piezas
                                 y te escriba para encargar
  No lo muevo sin tu palabra ··· tus fotos y tus precios
  Aquí tengo margen ············ el diseño y el orden
  Lo que probamos ·············· una galería por colección;
                                 si no te gusta, se cambia
  Para sorprenderte ············ cómo se presenta cada pieza
  Cómo te hablo ················ cercano, a ritmo normal
  Te vuelvo a preguntar ········ antes de publicar

  ¿Así está bien?
```

Dices que sí y queda escrito. Lo acordado viaja con el trabajo, y el agente tiene la indicación de traerte cualquier cosa nueva que quede fuera.

Más adelante quieres avanzar más rápido y le pides ayuda a otro agente:

```text
› pídele a otro agente que arme la galería
```

Antes de lanzarlo, Vespi deja escrito el encargo:

```text
  Encargo para el agente

  Qué hace ················ la galería, una por colección
  Dónde puede escribir ···· solo en la carpeta galeria/
  Qué no toca ············· tus fotos ni tus precios
  Cómo se comprueba ······· abre en el celular y cada
                            foto carga
```

Y cuando el agente vuelve diciendo que terminó:

```text
  El agente dice que terminó. Lo revisó otro agente, no él:

  Se comprobó ············· la galería abre en el celular
  No pasó ················· dos fotos de «Otoño» no cargan

  ¿Se lo devuelvo para que lo corrija?
```

Tú decides. Y cuando algo sale mal y lo arreglas, lo que aprendiste también se guarda. Acabas de publicar una landing y el feedback es: "No sabía qué hacer en la página". El CTA quedaba abajo y el titular hablaba del producto, no del resultado. Lo corregiste. En vez de cerrar la pestaña:

```text
› guarda en lore
```

```text
  Destilé esto:

  [cta] CTA poco visible — titular sin resultado

  Contexto ······ la landing tenía el CTA debajo del pliegue
  Causa raíz ···· el titular describía el producto, no el
                  resultado para quien lee
  Pista ········· poner el CTA principal arriba del pliegue y
                  escribir el titular alrededor del resultado,
                  no de la funcionalidad
  Confianza ····· confirmada — corregido en la página publicada

  → proyectos/cliente-a/lore/cta.md
  → esta pista es genérica y confirmada: ¿la promuevo al Área
    para que la vean los otros 3 proyectos?

  ¿Escribo?
```

Tres meses después, otro proyecto del Área publica una landing. El criterio ya está cargado y el agente parte sabiendo de ese error.

> Nada se escribió sin que una persona dijera que sí. La misma puerta gobierna las nueve skills.

---

## Instalación

Elige tu host: el programa donde trabajas con tu agente de IA. Los comandos de abajo instalan el plugin. Necesitan [Node.js](https://nodejs.org), un programa gratuito, en tu computador.

**Claude Code** (dentro de Claude Code):

```bash
/plugin marketplace add andresanemic/lore-plugin
/plugin install lore@lore-plugin
```

**Codex** (en tu terminal; después abre `/hooks` en Codex y aprueba las guardias de Lore Plugin):

```bash
codex plugin marketplace add andresanemic/lore-plugin
codex plugin add lore@lore-plugin
```

**OpenCode** (no tiene marketplace, así que este usa un clon y Git):

```bash
git clone https://github.com/andresanemic/lore-plugin.git
cd lore-plugin
node scripts/lore-plugin.mjs install --target opencode
opencode service restart
```

Después abre una sesión nueva y escribe *«quiero comenzar a usar Lore Plugin, ayúdame»*.

En Claude Code y Codex hay un paso más, una sola vez: un comando que deja el ayudante local que llaman varias skills. Necesita el número de la versión instalada, así que vive en el primer desplegable de abajo, con los pasos completos.

<details>
<summary><b>Los pasos completos por host, la ruta del clon y el comando local</b></summary>

<br>

### La ruta del clon

Necesitas Git y Node.js. Consulta la [última versión pública](https://github.com/andresanemic/lore-plugin/releases/latest).

**¿Solo usas Claude Code?** No necesitas clonar: bastan [los comandos de más abajo](#claude-code-1). El clon agrega una marca de estado.

```bash
git clone https://github.com/andresanemic/lore-plugin.git
cd lore-plugin
```

Para quedarte en la última [versión publicada](https://github.com/andresanemic/lore-plugin/releases), abre esa página, copia el tag marcado como «Latest» (se ve como `v2.6.3`) y ejecuta `git checkout <tag>` dentro del clon.

| Tu host | Ejecuta desde el clon |
|---|---|
| Codex | `node scripts/lore-plugin.mjs install --target codex` |
| OpenCode | `node scripts/lore-plugin.mjs install --target opencode` |
| Claude Code | `node scripts/lore-plugin.mjs install --target claude` |

Después de instalar, abre una sesión nueva. En Codex, aprueba las guardias en `/hooks`; en OpenCode, corre antes `opencode service restart`.

Usa `--target all` para preparar los tres. Con `--target claude`, el instalador agrega también el plugin desde el marketplace de Claude Code. También puedes [usar los archivos del proyecto con Grok Bot](#sin-plugin-tu-lore-funciona-igual).

### Claude Code

Ejecuta estos comandos dentro de Claude Code:

```bash
/plugin marketplace add andresanemic/lore-plugin
/plugin install lore@lore-plugin
```

O ejecuta sus equivalentes desde una terminal:

```bash
claude plugin marketplace add andresanemic/lore-plugin
claude plugin install lore@lore-plugin
```

El tercer comando se ejecuta una vez, en la terminal, y deja el [comando local](#el-comando-local) que varias skills llaman. `claude plugin list` te dice la `<version>`:

```bash
node ~/.claude/plugins/cache/lore-plugin/lore/<version>/scripts/lore-plugin.mjs install --target claude --entry-only
```

Para comprobarlo, ejecuta `/plugin`: `lore` aparece entre los plugins instalados. Para conectar la marca visible después de instalar desde el gestor de Claude, ejecútalo desde el clon del repositorio:

```bash
node scripts/lore-plugin.mjs statusline install
```

### Codex CLI

Ejecuta estos comandos en tu terminal:

```bash
codex plugin marketplace add andresanemic/lore-plugin
codex plugin add lore@lore-plugin
```

Después, una vez, el [comando local](#el-comando-local). `codex plugin list` te dice la `<version>`:

```bash
node ~/.codex/plugins/cache/lore-plugin/lore/<version>/scripts/lore-plugin.mjs install --target codex --entry-only
```

Abre `/hooks` en Codex y aprueba las guardias de Lore Plugin: Codex no corre ninguna que no hayas aprobado.

### OpenCode

Instala las skills, hooks y marca TUI de Lore Plugin en OpenCode:

```bash
node scripts/lore-plugin.mjs install --target opencode
```

Reinicia el servicio de fondo de OpenCode con `opencode service restart`: sigue corriendo aunque cierres la ventana, y es el que carga el kit. Después vuelve a abrir OpenCode. La marca de estado funciona solo en OpenCode 1; OpenCode 2 no toma en cuenta esa entrada, y lo demás funciona. De fábrica, OpenCode 2 lee y edita fuera del proyecto sin preguntar; para limitarlo, mira los permisos en la referencia. Conserva otras entradas de `tui.json`. Si usas `tui.jsonc`, el instalador no lo toca y deja fuera la marca de estado; todo lo demás se instala. Para un solo proyecto usa `.opencode/skills/`.

- Para delegados sin interacción, `node "$LORE_CLI" opencode-permissions --project <dir> --from-routing [--write]` les permite leer los árboles enrutados; `--allow <ruta>` permite además editar uno. `node "$LORE_CLI" opencode-sandbox <dir>` escribe una lista de comandos denegados y un `AGENTS.md` y no aísla nada: un programa propio igual sale. La terminal del delegado queda fuera de las reglas de edición de `opencode-permissions`. La referencia explica el cierre de stdin, cómo adjuntar archivos con `-f` y la carpeta de temporales.

### El comando local

Al instalar queda una copia del comando del kit en `~/.lore-plugin/entry/<host>/`, donde `<host>` es `claude`, `codex` u `opencode`. Varias skills lo llaman, y también las órdenes de este documento que empiezan con `node "$LORE_CLI"`. Primero dile a tu terminal dónde está:

```bash
LORE_CLI=~/.lore-plugin/entry/<host>/scripts/lore-cli.mjs
```

En PowerShell: `$env:LORE_CLI = "$HOME/.lore-plugin/entry/<host>/scripts/lore-cli.mjs"`, y después `node "$env:LORE_CLI"`.

`node "$LORE_CLI" doctor <host>` dice si todo está en su lugar. Termina con código 0 solo si lo está; si no, con 1, y su última línea nombra qué falta o qué quedó atrasado.

</details>

<details>
<summary><b>Qué toca el instalador, en tu máquina y en tu proyecto</b></summary>

<br>

`install` escribe en tu directorio de usuario, nunca en tus proyectos. Para verlo antes, corre con un home desechable: `HOME=$(mktemp -d) node scripts/lore-plugin.mjs install --target opencode` (en Windows, apunta `HOME` y `USERPROFILE` a una carpeta vacía).

- **OpenCode:** `~/.config/opencode/skills/` (las skills de Lore Plugin), `plugin/` y `plugins/` (el hook y la marca de estado), `lore-plugin.json` y una entrada en `tui.json`; más `~/.lore-plugin/`.
- **Codex:** `~/.agents/plugins/plugins/lore/`, una entrada en `~/.agents/plugins/marketplace.json` y `~/.lore-plugin/`. El instalador actualiza la copia de Codex. Si indica que falló, ejecuta `codex plugin add lore@personal`.
- **Claude Code:** el plugin entra por el marketplace de Claude Code; se quita con los comandos de plugins de Claude Code.

`install --target claude` (también dentro de `all`) instala el comando local en `~/.lore-plugin/` y cambia dos valores de `~/.claude/settings.json`: `statusLine.type` y `statusLine.command`. También ejecuta los comandos del marketplace de Claude Code que agregan e instalan el plugin. No hay un desinstalador general. Los comandos de plugins de Claude Code quitan el plugin, y `node "$LORE_CLI" statusline uninstall` quita solo la marca de Lore Plugin (y borra `settings.json` solo si queda vacío).

**Mientras lo usas,** el kit sí escribe dentro de tu proyecto. Cuando delegas a un agente, agrega una línea a `.lore-deliveries.jsonl` en la raíz, con huellas y la ruta de la transcripción de la sesión, nunca el texto del encargo. También agrega ese nombre a `.git/info/exclude` para que no entre en tus commits. Abrir una sesión en una carpeta con Lore crea además `.lore-mycelium` en su raíz: un recibo pequeño con el tamaño y la huella de tu Lore en ese momento, cómo se registró y si se te preguntó. El kit no oculta ese archivo de git: puedes commitearlo o ignorarlo. Una operación deja más cosas, también visibles para git: `OPERACIONES.md` con su estado, una hoja `HOJA-<operación>.md`, y `.lore-verification/<operación>/` con lo que recibe y responde quien verifica; una operación terminada con hoja pasa a `FASES-archivo/`. Fuera del proyecto guarda lo último que escribió de cada operación en la carpeta temporal del sistema (`lore-plugin-operaciones/`) y la clave de verificación en `~/.lore-plugin/verification/`.

</details>

<details>
<summary><b>Actualizar, o volver a una versión anterior</b></summary>

<br>

### Actualizar

**Claude Code.** No actualiza este plugin por su cuenta, salvo que lo actives en `/plugin`. Reinícialo después de correr:

```bash
claude plugin marketplace update lore-plugin
claude plugin update lore@lore-plugin
```

**Codex,** si lo agregaste desde el marketplace. Después abre una sesión nueva y aprueba en `/hooks` las guardias que cambiaron:

```bash
codex plugin marketplace upgrade lore-plugin
codex plugin add lore@lore-plugin
```

**Desde el clon:** OpenCode siempre, y Codex si lo instalaste así. Para OpenCode, corre antes `opencode service stop`: deja un servicio abierto aunque cierres la ventana, y en Windows ese servicio retiene la carpeta de skills, así que la instalación se detiene y repone lo que tenías. Usa el tag de la versión que quieres:

```bash
git fetch --tags
git checkout <tag>
node scripts/lore-plugin.mjs install --target opencode
```

Después vuelve a abrir OpenCode: carga las guardias nuevas.

Los dos marketplaces actualizan el plugin y dejan el comando local como estaba. Desde el clon, en la misma versión, esto renueva solo el comando:

| Host | Ejecuta desde el clon |
|---|---|
| Claude Code | `node scripts/lore-plugin.mjs install --target claude --entry-only` |
| Codex | `node scripts/lore-plugin.mjs install --target codex --entry-only` |
| OpenCode | `node scripts/lore-plugin.mjs install --target opencode --entry-only` |

Sin clon, repite el último comando de [Claude Code](#claude-code-1) o de [Codex](#codex-cli-1) con la versión nueva. Si las dos versiones difieren, `doctor` imprime el comando completo que lo arregla.

### Volver a una versión anterior

Estos son los comandos para la 2.6.1.

**Claude Code:**

```bash
claude plugin uninstall lore@lore-plugin
claude plugin marketplace remove lore-plugin
claude plugin marketplace add andresanemic/lore-plugin#v2.6.1
claude plugin install lore@lore-plugin
```

**Codex,** desde el marketplace:

```bash
codex plugin marketplace remove lore-plugin
codex plugin marketplace add andresanemic/lore-plugin --ref v2.6.1
codex plugin add lore@lore-plugin
```

**OpenCode,** desde el clon (para un Codex instalado desde el clon, cambia el host):

```bash
git checkout v2.6.1
node scripts/lore-plugin.mjs install --target opencode
```

Con un marketplace te quedas en esa versión hasta que lo quites y lo agregues de nuevo sin el tag.

En Codex, abre una sesión nueva y aprueba otra vez las guardias en `/hooks`.

Lo que queda después de volver:

- **En Claude Code y en un Codex instalado desde el marketplace,** el comando local de `~/.lore-plugin/entry/` sigue en la versión de la que vienes. Responde igual a lo que le piden las skills anteriores. Para dejar el de la 2.6.1, corre esto desde el clon en ese tag; para Codex, cambia `claude` por `codex`:

  ```bash
  node -e "import('./scripts/installer.mjs').then((m) => m.installLocalEntry({ home: require('os').homedir(), packageRoot: process.cwd(), host: 'claude' }))"
  ```

- **En OpenCode,** corre `opencode service restart` para que deje de usar las guardias más nuevas. Además, el instalador de la 2.6.1 no sabe qué agregó la 2.6.2. Deja cinco archivos sin uso en `~/.config/opencode/plugin/` (`codex-agents.mjs`, `hook-log.mjs`, `protected-files.mjs`, `reopen-payload.mjs` y `shell-words.mjs`), la carpeta `~/.lore-plugin/kit/opencode/` y el paquete más nuevo en `~/.lore-plugin/p/`. Nada de eso corre. Puedes borrar los cinco archivos y la carpeta. Desde la 2.6.2, el instalador retira lo que dejó otra versión y guarda una copia en `~/.lore-plugin/retirados/`.
- **En tus proyectos** no se deshace nada. Una operación guardada con un comando que la versión anterior no tiene queda como está, y esa versión puede no saber continuarla.

</details>

<details>
<summary><b>Quitarlo</b></summary>

<br>

**Para quitarlo.** En Claude Code, primero `node "$LORE_CLI" statusline uninstall` y después `claude plugin uninstall lore@lore-plugin`: al revés, la primera ya no corre. En OpenCode, `~/.config/opencode/lore-plugin.json` nombra cada carpeta de skill y cada archivo de `plugin/` que instaló Lore Plugin: borra esos, `plugins/opencode-statusline.tui.tsx` con su entrada en `tui.json`, y al final esa lista. En Codex, corre `codex plugin remove lore@personal` y después borra `~/.agents/plugins/plugins/lore/` y su entrada en `marketplace.json`; si lo agregaste desde el marketplace, basta con `codex plugin remove lore@lore-plugin`. Al final, cuando ningún host use Lore Plugin, borra `~/.lore-plugin/`: lo comparten los tres.

</details>

<details>
<summary><b>Otros hosts: Cursor y Google Antigravity</b></summary>

<br>

### Cursor

Cursor lee skills desde su directorio global. Desde el clon, cópialas ahí y reinicia Cursor:

```bash
mkdir -p ~/.cursor/skills
cp -R skills/* ~/.cursor/skills/
```

### Google Antigravity

Antigravity carga skills globales desde `~/.gemini/config/skills/` y skills del proyecto desde
`.agents/skills/`. Desde un clon local:

```bash
mkdir -p ~/.gemini/config/skills
cp -R skills/* ~/.gemini/config/skills/
```

Reinicia Antigravity después de copiarlas.

Los permisos de tu host deciden qué puede escribir un agente fuera de tu proyecto. El kit agrega una comprobación: escribir en un Lore, sea de otro proyecto o el tuyo. [Qué pregunta, qué ve y qué guardia corre en cada host](#qué-guardia-corre-en-cada-host).

</details>

Después abre una sesión nueva en la CLI. **Si es tu primera vez no necesitas comandos.** Escribe *«quiero comenzar a usar Lore Plugin, ayúdame»* y el kit abre un **brainstorming, no un menú**: primero te recibe y ve qué vienes a hacer, después mira tu árbol, pregunta de a una cosa por vez y termina con **tu primer artefacto creado**, nunca con una recomendación. También te ofrece el acuerdo, y ahí eliges cómo quieres que te hablen —más sobrio o más cercano; despacio, normal o rápido; si no dices nada, cercano y a ritmo normal— y tus límites de uso: qué modelos o niveles no se usan nunca. Se nombran por familia, no por número de versión, para que una actualización del proveedor no te deje atado a un modelo viejo. Si ya sabes qué quieres, `use-lore` te enruta.

Si ya usabas una versión anterior, al actualizar recibes una sola vez un mensaje corto: llegó Vespi, qué puede hacer por ti y la invitación a fijar tus límites.

Pregunta de a una cosa por vez, aunque un formulario sería más rápido. Así tienes tiempo de pensar, y puede aparecer una respuesta que ni tú ni el modelo tenían al comienzo.

## ¿Sin plugin? Tu Lore funciona igual

Tu criterio son archivos de texto. Apunta a tu proyecto cualquier agente que pueda leer una carpeta y dale esto:

> «En esta carpeta de proyecto, lee `AGENTS.md` o `CLAUDE.md`, luego `lore/index.md` y `FASES.md`. Abre el Lore que corresponda a mi tarea. Si estoy retomando el trabajo de otra sesión, empieza por `RETOMAR.md`».

Así trabajamos con Grok Bot en el proyecto Vespi: se le da al bot la ruta de la carpeta del proyecto en la app de escritorio y, si lo pide, se aprueba la ejecución local para esa solicitud. [Ajustes de acceso local de Grok Bot](https://docs.grok.com/grok-bot/approvals-security-and-privacy)

Sin el plugin conservas el criterio. No tienes las skills ni las guardias.

---

## Arquitectura

### Las seis piezas

Cada proyecto organiza su criterio y su estado en seis piezas estructurales. No son necesariamente seis archivos: los módulos temáticos son una sola pieza, repartida en tantos archivos enfocados como el trabajo requiera.

| Pieza | Qué guarda | Dónde |
|---|---|---|
| `identidad.md` | Qué es el proyecto, su propósito y su **piso de calidad** | `lore/` |
| `principios.md` | Leyes invariantes, técnicas y de negocio: prohibiciones e imperativos | `lore/` |
| Módulos temáticos | Lecciones técnicas por tema (animación, layout, scroll…) | `lore/` |
| `index.md` | Mapa de navegación: una línea por patrón | `lore/` |
| `FASES.md` | Estado y hoja de ruta: fase actual y foco | raíz |
| `CLAUDE.md` **o** `AGENTS.md` | Un contrato de colaboración, elegido por host principal y reducido a **punteros** | raíz |

Cada uno tiene una responsabilidad. Ninguno duplica a otro.

> **El Lore es criterio (persiste); `FASES.md` es estado (avanza).** Nunca se mezclan, y `FASES.md` nunca vive dentro de `lore/`.

Se guardan aparte porque cambian a ritmos distintos: quién eres y cómo trabajas sigue siendo cierto el mes que viene; en qué fase está el proyecto, no. Si se mezclan, terminas releyendo un documento donde la mitad ya no es cierta y no sabes cuál.

#### El bloque siempre-activo

El contrato es el único artefacto que **los dos** hosts cargan sin que nadie se lo pida, y por eso
Lore Plugin le estampa una sección de punteros delimitada: el canal siempre activo del kit hacia la sesión.

<details>
<summary><b>La mecánica exacta</b> (techo, variantes, cómo se estampa)</summary>

<br>

```markdown
<!-- lore:always-on -->
…qué Lore gobierna acá · dónde vive · dónde vive el estado · cuándo invocar en vez de escribir a mano…
<!-- /lore:always-on -->
```

Cuatro elementos y no más, con un techo duro de **25 líneas**, apuntando a `lore/` y a `FASES.md`: el criterio y el estado viven separados, pero una sesión que recibe el criterio sin la fase propone lo correcto en el momento equivocado. Tres variantes: un **área** a su propio `lore/`, un **proyecto** al suyo y al del área madre, un **bot** a `canon/` y a su **tabla de enrutamiento**, nunca a los Lore federados uno por uno, y por eso un bot que alcanza veinte cuerpos de criterio sigue entrando. El bloque nunca reproduce una pista; las skills dueñas lo estampan de forma idempotente, y una divergencia editada a mano se reporta sin sobrescribirse.

</details>

### Herencia Área → Proyecto

```text
desarrollo-web/
│
├── lore/                      ← el criterio general vive UNA sola vez
│     identidad · principios · index · animacion · scroll · layout
│
├── FASES.md                   ← registro de proyectos del Área
├── CLAUDE.md o AGENTS.md      ← contrato único del Área, elegido por host
│
└── proyectos/
    ├── cliente-a/
    │   └── lore/              ← solo lo propio; el index apunta al Área
    ├── cliente-b/
    │   └── lore/
    └── cliente-c/
        └── lore/
```

Arreglas una Pista genérica una vez, en el Área, y todos los proyectos la ven.

### La tercera forma: un bot

| | Área | Proyecto | **Bot** |
|---|---|---|---|
| Contiene | proyectos | un trabajo | **una sesión de trabajo** |
| Su Lore gobierna | el método del dominio | ese trabajo | **cómo se comporta el agente** |
| Se abre para | ver el registro | avanzar eso | **trabajar en varios proyectos** |

Las Áreas y los proyectos son lugares donde vive el trabajo; **un bot es una forma de trabajar que llevas a varios de ellos.** Si un Área junta reglas que no salieron de su propio trabajo, termina recibiendo las que pertenecen a otro lugar.

---

## Las nueve skills

**Revisamos las skills con la disciplina `writing-skills` de Superpowers.** El [registro de esta versión](./bench/writing-skills-2.6.2/) dice, skill por skill, qué cambió y qué escenarios no se han corrido.

> **Las skills están escritas en inglés y el Lore que producen, no**: ese va en tu idioma, contenido y nombres de archivo incluidos. No abras uno para explicarle a alguien qué hace un modo (lo aprendimos en el Caso 12, en vivo): para eso está la tabla y los dos docs de abajo.

| Skill | Para qué | Cuándo |
|---|---|---|
| `use-lore` | Punto de entrada: explica el modelo y te manda a la skill correcta | primero, siempre; y cuando dices «quiero hacer esto y no sé cómo», te ofrece el acuerdo |
| `brainstorming-lore` | Diseña artefactos Lore, o entregables gobernados por módulos de proceso enrutados, sin apropiarse de la ideación genérica; cuida una continuidad reconocible con lo que ya tenías | antes de un cambio Lore material o un diseño gobernado; o cuando dices «ayúdame a pensar el diseño» |
| `create-area` | Crea un Área con su Lore compartido | al abrir un dominio nuevo |
| `create-project` | Crea un proyecto que hereda del Área | al empezar un trabajo |
| `save-to-lore` | Destila una lección, o mina una bandeja de notas sueltas, y decide si sube al Área | todos los días |
| `transmute-lore` | Migra, limpia, traduce, actualiza, poda o exporta una fotografía segura del Lore | al heredar, mantener, actualizar o compartir Lore |
| `create-bot` | Un lugar donde abrir sesión y trabajar sobre varias Áreas a la vez | desde cero, o cuando ya hay Lore que federar |
| `vespi` | Cuida que lo acordado siga en pie. Operación acotada bajo autoridad: continúa entre sesiones, se mueve lateralmente y revalida antes de seguir | cuando dices «esto me está complicando», «se está perdiendo lo que decidimos» o «sigamos mañana», y siempre que un trabajo tenga que seguir vivo entre sesiones |
| `stale-lore` | Revisión asistida y de solo lectura: qué capacidades publicadas del kit dejaron rastro en tu árbol, cuáles no y cuáles no se pueden medir. No retira nada | al reconciliar promesa con evidencia, antes de reducir la superficie publicada del kit |

**El primer día necesitas dos de estas:** `use-lore` te enruta hacia lo que sigue, y `save-to-lore` es la que vas a escribir de verdad: *"guarda en lore"*, después de resolver algo que te costó. **Cómo empezar, el uso cotidiano y el mecanismo completo de cada skill y modo** viven en un solo lugar: [`REFERENCE_es.md`](./docs/REFERENCE_es.md).

---

## Vespi

**Vespi es un guardarraíl para el trabajo que le entregas a un agente: deja escrito lo que pediste y hace que el agente muestre cómo se comprobó el resultado.** Registra y compara; no puede impedir que alguien con acceso a tu computador cambie un archivo.

<p align="center">
  <img src="./assets/vespi-B.png" alt="Vespi" width="100%">
</p>

Antes de que un agente empiece, la tarea se escribe como un encargo: qué hacer, la autoridad que lleva y qué hay que comprobar. Si hay una operación abierta, un lanzamiento sin su encargo se bloquea. Mientras el agente trabaja, el kit solo limita dónde escribe, si la tarea nombra sus carpetas; no juzga lo que hace. Cuando el trabajo vuelve, el kit no acepta como revisor a quien lo hizo, y la comprobación que faltó queda a la vista. La decisión siempre es tuya.

Para llevar el trabajo a otra sesión u otro host, Vespi usa un `RETOMAR.md`. Un permiso citado ahí todavía hay que confirmarlo contigo. [Ejecución y límites](./docs/VERIFICATION-EXECUTION.md).

### Qué guardia corre en cada host

Una guardia es una comprobación que el host corre sin que nadie se la pida. No son las mismas en todos:

| Qué hace | Claude Code | Codex | OpenCode |
|---|---|---|---|
| Bloquea una delegación sin encargo registrado | Sí | Sí | Sí |
| Frena a un agente que escribe fuera de las carpetas de su tarea, si la tarea las nombra | Sí | Sí | No |
| Registra que el encargo le llegó al agente | Sí | Sí | Sí |
| Comprueba que se reabrieron los archivos tras compactar | Sí | Sí | No |
| Avisa si se escribió Lore y falta revisarlo | Sí | Sí | Sí |
| Te pregunta antes de escribir en el Lore de otro proyecto | Sí | Sí | Sí |
| Te pregunta antes de guardar criterio en el Lore de este proyecto | Sí | Sí | Sí |
| Nombra los cambios en el Lore de otro proyecto que no te vio aprobar | Sí | Sí | Sí |
| Nombra los archivos que hay que abrir al empezar | Sí | Sí | Sí |
| Repite un recordatorio breve durante la sesión | No | No | Sí |

En OpenCode, el kit entrega los archivos que hay que reabrir tras compactar y no comprueba que se hayan leído. En Codex, las guardias corren solo después de que las apruebas en `/hooks`; en su modo sin interacción, `codex exec`, no se ha visto correr las del plugin, así que no cuentes con ellas ahí; la comprobación tras compactar todavía no se ha observado en una sesión real de Codex. Una prueba compara esta tabla con el código que conecta cada guardia.

<details>
<summary><b>Qué mira cada guardia, y qué no</b></summary>

<br>

Con una operación abierta, la puerta de delegación solo deja pasar el texto que el kit generó para una tarea, o la orden de leer el archivo de su encargo (`Lee encargo.md`); en pausa o sin autorizar no se lanza nada. Mira:

- la herramienta de agentes del host (Agent, Task, spawn_agent, subagent).
- codex exec, claude -p y opencode run en la terminal, también dentro de bash, PowerShell o cmd.
- un archivo .sh, .ps1, .cmd o .bat, o un guion de node, que lanza uno de ellos.
- un mensaje posterior a un agente en marcha (SendMessage en Claude Code, send_message o send_input en Codex): tiene que nombrar su tarea.
- en Codex, el nombre del subagente, porque el host cifra el texto: tiene que ser el de la tarea (`codex_task_name` en `operation prompt`), y el kit entrega el encargo cuando el subagente empieza.

No mira:

- los lanzamientos sin una operación abierta.
- lo que un archivo lanzador, o el texto que recibe, le agrega al encargo: solo se mira qué encargo nombra.
- Start-Process, xargs, un comando guardado en una variable, un guion sin extensión, Python u otros programas, módulos importados, corridas de pruebas, alias, servicios en segundo plano, otros CLI de agentes y el texto con que se continúa una sesión cuando llega por un heredoc o una tubería.
- en Codex, qué dice el texto del lanzamiento o de un mensaje a un subagente: llega cifrado.
- si un mensaje posterior contradice el encargo, los mensajes con estructura y todo mensaje posterior en OpenCode.

**Guardar en tu propio Lore.** Antes de la primera escritura de un turno dentro del `lore/` o el `canon/` de este proyecto, se te pregunta como se explica abajo. Un sí a guardar cubre el turno, hasta 30 minutos, o menos si una guardia devuelve al agente al trabajo antes de que termine; borrar o mover se pregunta aparte. Borrar una carpeta que contiene un proyecto con Lore también pregunta. `FASES.md`, los archivos que no son Markdown, las notas fuera de `lore/` y el código no preguntan nunca. Cada subagente pregunta por su cuenta; en Codex no puede, así que quien coordina te pregunta y escribe. Los comandos se reconocen como en el párrafo siguiente; uno que no reconoce, o un enlace con otro nombre usado en la terminal, no pregunta, y solo el recibo muestra el cambio.

**Escribir en el Lore de otro proyecto.** Claude Code y OpenCode te preguntan, y un sí vale para ese proyecto hasta tu mensaje siguiente. Un sí a guardar no alcanza para borrar o mover: eso se pregunta aparte. Codex no deja que el kit pregunte: ahí frena la escritura, el agente te pregunta en el chat y solo tu respuesta con el número que te da («sí 4821») la habilita por ese turno; si nadie responde, queda frenada. `opencode run --standalone`, donde OpenCode no tiene a quién preguntarle, funciona igual; contesta en esa misma conversación, con `--continue`. Un Codex o un OpenCode abiertos desde la terminal de otro agente no dan número, porque ahí el kit no distingue tu sí del suyo. Tampoco `opencode run` por el servicio compartido: apruébalo en la ventana de OpenCode. Reconoce las ediciones de archivos y estos comandos: la redirección de salida (> y >>), `tee`, `cp`, `mv`, `sed -i`, `rm`, `unlink`, `truncate`, `git rm`, `git mv`, `Set-Content`, `Add-Content`, `Clear-Content`, `Out-File`, `Tee-Object`, `Copy-Item`, `Move-Item`, `Rename-Item`, `New-Item` y `Remove-Item`. También compara el Lore de los proyectos que nombra tu tabla de enrutamiento después de cada herramienta que puede escribir, y hace que el agente informe una vez lo que cambió sin tu aprobación. La pregunta no aparece con otras formas de escribir (`git checkout`, `touch`, `mkdir`, `ln`, `dd`, `xargs`, `node -e`, una ruta armada por el comando o guardada en una variable que llena otro comando): ahí solo queda esa comparación. No ve un cambio deshecho entre dos miradas, el que haga después un programa que quedó corriendo, ni lo que alcanzó a escribir un comando interrumpido.

**Lo que ves en la terminal.** Cuando una guardia necesita un paso más antes de que termine el turno, el agente sigue trabajando y Claude Code no muestra un error (desde la versión 2.1.163). Cuando una guardia frena una herramienta, es Claude Code quien rotula el motivo como «hook error»: no se rompió nada, y el motivo dice qué hacer en su lugar. En OpenCode no se escribe nada sobre la pantalla; las fallas van al registro.

Cada guardia que corre deja una línea en `~/.lore-plugin/hooks.jsonl`, con la carpeta donde corrió y sin tu texto ni tus comandos; `node "$LORE_CLI" doctor <host>` la lee. El aviso de actualización, que sale una sola vez, deja `aviso.json` en la misma carpeta.

**Un lector sin contexto.** A veces quieres que un agente lea un documento sin saber nada de tu proyecto. El kit no tiene un interruptor para eso, pero fuera de un árbol con Lore no entrega nada al abrir la sesión. Copia el documento a una carpeta vacía que no esté dentro de ningún proyecto con `CLAUDE.md` o `AGENTS.md`, y abre ahí al agente. Tus propias instrucciones globales se cargan igual. Para comprobarlo, busca `Lore` en el registro de esa sesión.

</details>

### El kernel

Las reglas de Vespi viven en un kernel aparte. El kernel 0.1.8 está fijado en el commit `77bceb0582aa021320c4632bee590a76ef7a6646`, y sus once módulos copiados se comprueban contra esa fuente. Lo revisamos nosotros; no tiene auditoría de seguridad externa. Las guardias hacen que el trabajo delegado sea honesto y se pueda reconstruir. No son una frontera de seguridad: corren con tu usuario, y contener a un agente que quiera hacer daño es tarea del aislamiento de tu sistema. El kernel y las apps construidas sobre él están en [andresanemic/vespi](https://github.com/andresanemic/vespi).

---

## Notas sueltas

Agrega una carpeta `notas/`, `notes/` o `apuntes/` dentro del proyecto, Área o bot donde estés trabajando; cualquier editor sirve. Para que la IA la lea, pide:

> «revisa mis notas y checa si algo se puede guardar en mi lore»

`save-to-lore` carga su procedimiento de notas, hace el barrido completo, separa criterio de tareas y ruido, propone el Lore dueño y espera tu aprobación, marca cada nota minada con fecha y destino y nunca la borra. **Una nota es fuente, nunca criterio**: nada cruza sin destilación explícita y un diff aprobado.

El kit también deja notas: lo que se ofrece guardar primero se anota fuera de tu Lore, y si después resulta útil, te propone incorporarlo con `save-to-lore`, que sigue siendo la única puerta. Vespi hace lo mismo y, si lo que sugiere es técnico —un hook, un cron, un traspaso—, antes te pregunta si sabes qué es y, si no, te lo explica en llano.

---

## Invariantes compartidas

Las nueve skills siguen las mismas reglas:

- El Lore se escribe **en tu idioma**.
- **El criterio no se inventa:** sale de la experiencia.
- **Una nota es fuente, nunca criterio.**
- **El ruido descartado se informa**, nunca se elimina en silencio.
- Todo cambio pasa por un **umbral** antes de escribirse.
- **Nada hace commit automáticamente.** Tú revisas el diff final.

Esas dos últimas reglas son lo que distingue a Lore Plugin. Cada vez más frameworks de agentes guardan memoria de sus propios aciertos y errores y generan skills solos. Es una capacidad real, y es la elección contraria: ahí mejora el agente; aquí **mejoras tú**. Si buscas un sistema que aprenda sin preguntarte, este no es.

El criterio queda en tus archivos. Las skills lo escriben solo después de que apruebas el texto, y hacen commit solo si lo pides. [Las guardias](#vespi-1) dicen qué alcanzan a ver cuando un agente se lo salta.

---

## Documentación

| Documento | Para qué sirve |
|---|---|
| [`REFERENCE_es.md`](./docs/REFERENCE_es.md) | **El documento técnico.** Cómo empezar, uso cotidiano, conceptos, la especificación exacta de cada *skill*, modo y artefacto, y cómo migrar un proyecto existente. |
| [`MANUAL_OPENCODE_es.md`](./docs/MANUAL_OPENCODE_es.md) | Un recorrido guiado para un equipo nuevo con Windows: primero OpenCode, después los otros hosts y tu primer proyecto. |
| [`CASES_es.md`](./docs/CASES_es.md) | Los diecinueve casos de estudio, cada uno con su frontera declarada. |
| [`SPEC_KIT_es.md`](./docs/SPEC_KIT_es.md) | Lore Plugin junto a spec-kit de GitHub: quién gobierna qué. Opcional: Lore Plugin no depende de él. |
| [`LUS_es.md`](./docs/LUS_es.md) | El programa de investigación detrás de Lore Plugin, sus hipótesis vigentes y fronteras de evidencia. |
| [`GENEALOGY_es.md`](./docs/GENEALOGY_es.md) | Genealogía afectiva: procedencia cultural separada de la teoría y las reglas de producto. |
| [`BIBLIOGRAPHY_es.md`](./docs/BIBLIOGRAPHY_es.md) | Fuentes conceptuales: la regla de entrada, y dónde pierde cada una. |
| [`OBSERVER_es.md`](./docs/OBSERVER_es.md) | Procedencia del observador, el tercer registro: se publica su método; su contenido queda privado. |
| [`CONTRIBUTING_es.md`](./docs/CONTRIBUTING_es.md) | Cómo contribuir cambios de producto, casos, refutaciones y preguntas de investigación. |
| [`CODE_OF_CONDUCT.md`](./docs/CODE_OF_CONDUCT.md) | Normas de participación y vía de reporte. |
| [`LICENSE`](./LICENSE) · [`NOTICE`](./NOTICE) | Licencia Apache 2.0, y seguirá siendo de código abierto: el compromiso está en `NOTICE`, con la autoría. |
| [Lee el benchmark →](./bench/effect-2.3.2/) | Método, evidencia, límites y resultados revisables. |

---

## Casos de estudio

Lore Plugin no se diseñó de antemano: cada decisión salió de aplicarlo a proyectos reales y mirar qué se rompía. Son **diecinueve casos de estudio**, cada uno con su frontera declarada. El **Caso 12 es la primera instalación hecha por alguien que no es el autor**.

> **Estatus:** casos, no demostraciones: n pequeño, y **dieciocho de los diecinueve vienen del mismo investigador**. La afirmación medida pertenece al Caso 08; los demás aportan evidencia cualitativa.

**[Leer los diecinueve casos de estudio →](./docs/CASES_es.md)**

---

## Alcance

<p align="center">
  <img src="./assets/reach-es.png" alt="Lore Plugin: más de 7.000 clonaciones registradas" width="100%">
</p>

**Al menos 7.384 clonaciones registradas desde el lanzamiento hasta el 2026-12-22 (UTC)**: 5.855 preservadas hasta el 9 de noviembre más 1.529 de la API de tráfico de GitHub para el [16–29 de noviembre](./data/traffic/source-2026-11-30.json), el [30 de noviembre–3 de diciembre](./data/traffic/source-2026-12-04.json), el [4–11 de diciembre](./data/traffic/source-2026-12-13.json) y el [12–22 de diciembre](./data/traffic/source-2026-12-24.json). No se preservó una observación agregada del 10–15 de noviembre: la cifra es un mínimo, no personas únicas. La [serie diaria](./data/traffic/clones.json) tiene el mismo hueco. Los días posteriores al 22 de diciembre no están incluidos. De las 613 clonaciones del 4 al 11 de diciembre, 578 caen del 4 al 6 de diciembre, en torno a la publicación de 2.6.0 y 2.6.1 (4 y 5 de diciembre, UTC), con 14 a 23 clonadores únicos por día, así que buena parte puede ser tráfico propio.

Lore Plugin es la parte técnica de LUS: primero vino la investigación, y de ella salió la herramienta. La medición del producto prueba una afirmación acotada; no valida LUS como conjunto. [La frontera de investigación está explícita acá.](./docs/LUS_es.md)

Detrás hay también una apuesta ética. Edgar Morin, en la edición de UNESCO de [*Los siete saberes necesarios para la educación del futuro*](https://unesdoc.unesco.org/ark:/48223/pf0000378091), escribe que «la noción de apuesta se debe generalizar para cualquier fe»: trabajar por algo sin tener la certeza de que resulte. [De dónde vienen esas preguntas se cuenta en la genealogía.](./docs/GENEALOGY_es.md)

> **Una señal de alcance, no una demostración.** Nadie sabe qué hizo cada quien con su copia: ¿instalada, destilada, abierta una vez? No es un caso y no responde lo que responden los [casos de estudio](./docs/CASES_es.md). Y los «clonadores únicos» de la API son únicos **por día**, no personas: no se pueden sumar para contar cabezas.

### Construido en 2026

<table>
<tr>
<td width="25%"><img src="./assets/readme/deck-1-es.jpg" alt="Portada de la charla de Lore Plugin" width="100%"></td>
<td width="25%"><img src="./assets/readme/garden.webp" alt="El jardín del sitio de Vespi, con su wordmark" width="100%"></td>
<td width="25%"><img src="./assets/readme/faena-al-dia.webp" alt="Vespi Mining: una operadora con casco en una mina a rajo abierto" width="100%"></td>
<td width="25%"><img src="./assets/readme/campana-notice-board.jpg" alt="Arte de la campaña de diciembre: la chica lee un tablón de avisos de noche" width="100%"></td>
</tr>
<tr>
<td valign="top">La charla</td>
<td valign="top">El sitio de Vespi</td>
<td valign="top">Vespi Mining</td>
<td valign="top">La campaña de diciembre</td>
</tr>
</table>

---

## Autor

**Andrés Peña Mellado** — investigador principal de LUS, el programa del que salió Lore Plugin.

- **CEO de [Vespi](https://vespi.xyz)** en Stellar: apps construidas sobre el mismo kernel que usa este kit.
- **Lead Comunitario de Tellus Cooperative / Stellar Chile**, a cargo de su hub en Santiago.
- **CMO de [HealthProof](https://www.healthproof.cl)**, una capa de verificación para documentos clínicos.

Antes: los equipos editoriales de **Polkadot Español** y **BeInCrypto**, y la asignatura **Design Thinking** de la Escuela de Ingeniería en Informática de la UTEM, primero en el equipo que estableció sus bases bibliográficas y metodológicas (2023) y después dictándola hasta 2025. **Speaker en [KCD El Salvador 2023](https://www.credly.com/badges/ad17002a-16be-474b-ada4-d7ba0df3a0fd)**.

<p>
  <a href="https://github.com/andresanemic"><img src="https://img.shields.io/badge/GitHub-andresanemic-0B1320?style=for-the-badge&logo=github&logoColor=F4F0E8&labelColor=0B0B12" alt="GitHub"></a>
  <a href="https://x.com/andresanemic"><img src="https://img.shields.io/badge/X-@andresanemic-FF557A?style=for-the-badge&logo=x&logoColor=0B0B12&labelColor=0B0B12" alt="X"></a>
  <a href="https://www.linkedin.com/in/andresanemic/"><img src="https://img.shields.io/badge/LinkedIn-Andrés%20Peña%20Mellado-00DFF5?style=for-the-badge&logo=linkedin&logoColor=0B0B12&labelColor=0B0B12" alt="LinkedIn"></a>
  <a href="https://t.me/andresanemic"><img src="https://img.shields.io/badge/Telegram-@andresanemic-22D9EE?style=for-the-badge&logo=telegram&logoColor=0B0B12&labelColor=0B0B12" alt="Telegram"></a>
  <img src="https://img.shields.io/badge/Discord-andresanemic-F94F79?style=for-the-badge&logo=discord&logoColor=0B0B12&labelColor=0B0B12" alt="Discord">
  <a href="mailto:a.leonardopm@gmail.com"><img src="https://img.shields.io/badge/Email-a.leonardopm@gmail.com-35E5F5?style=for-the-badge&logo=gmail&logoColor=0B0B12&labelColor=0B0B12" alt="Email"></a>
</p>

</details>
