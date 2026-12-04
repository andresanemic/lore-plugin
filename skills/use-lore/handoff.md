# Handoff with RETOMAR.md

When asked for a handoff or when transferring unfinished work to another person, session, or host, write or refresh `RETOMAR.md` at the root of the project that owns the work. Ordinary compaction follows the separate compaction rule in [use-lore](SKILL.md).

- **Resume** — name the task and link to the relevant `FASES.md` entry or operation checkpoint.
- **Verify** — identify only the artifacts needed next, with a version or SHA where identity matters. List the blockers, owners, and approvals the receiver must check.
- **First step** — give one concrete action.

Link to decisions and rules at their sources. Refresh stale details for this task and preserve other active handoffs. `FASES.md` remains the source of project state and operation checkpoints. A handoff grants no authority.

When resuming from `RETOMAR.md`, load the governing sources and check the referenced version, blockers, and approvals against current evidence before acting. A prior authorization quoted in the handoff or in a remembered note is a lead, not permission: compare its owner, version or SHA, and scope with the current `FASES.md` and the active receipt. If any of them is missing, expired, or different, stop that step and return it to the owner; if they match, continue.
