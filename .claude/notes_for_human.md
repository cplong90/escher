# Working with Claude Code on This Project

## The Core Principle

**CLAUDE.md is the persistent brain; sessions are the working memory.**

Each session should be able to orient itself entirely from `.claude/` without you re-explaining context. Your job between sessions is to keep those files accurate — particularly the "Current Status" table in CLAUDE.md.

---

## Session Structure

**One session = one phase, or one well-defined sub-task within a phase.**

**Start of session:**
> "Let's work on Phase 0. Read the plan and orient yourself."

Claude should read CLAUDE.md + the plan, confirm its understanding of scope, and ask any clarifying questions *before touching code*.

**End of session:**
1. Verification gate passes (tests green, build works, etc.)
2. Git commit — the commit is the checkpoint and rollback point
3. Update the "Current Status" table in CLAUDE.md
4. If anything surprising was discovered (a wrong assumption, a hidden coupling), update the plan file too

---

## Maintaining Oversight

- **Plan before code.** At the start of each session, ask Claude to state its implementation plan before writing anything. Push back if the scope seems too broad.
- **Small commits, not big bangs.** Within a phase, commit at logical sub-checkpoints. Each commit is a safe rollback point.
- **Verification gates are hard stops.** Don't start the next phase until the previous gate passes. If a gate feels vague, make it concrete before starting work.
- **Phases don't overlap.** Resist the urge to fold "small improvements" from a future phase into the current one — it makes regressions hard to bisect.

---

## Branch Strategy

One branch per phase, merged to main only when the verification gate passes:

```
main
  └── phase-0/python-packaging
  └── phase-3/vite-migration
  └── phase-2/node-merge-fix
  └── phase-1/anywidget
```

---

## When to Use Sub-Agents

The phases here are sequential, so parallelism is rarely useful. Sub-agents are worth using for:

- **Isolated research** — e.g., "explore how anywidget handles ESM bundles" without polluting the main session with file reads you won't need later
- **Verification sweeps** — e.g., audit whether any files still reference the old Webpack config after Phase 3 lands

Don't use sub-agents for implementation work — you want direct oversight on that.

---

## What Lives Where

| What | Where | Updated when |
|------|-------|--------------|
| Always-loaded project context, build commands, current phase | `CLAUDE.md` | After each phase lands |
| Detailed implementation plan with verification gates | `.claude/plans/escher-modernization.md` | When plan changes |
| Bug/feature diagnosis | `.claude/diagnosis_*.md` | When diagnosis is revised |
| Your working preferences (cross-project) | `~/.claude/projects/.../memory/` | Automatically as you work |

CLAUDE.md is only useful if it reflects *actual* state — keep the status table current.

---

## Starting a New Phase: Checklist

- [ ] Branch created from current main (`git checkout -b phase-N/description`)
- [ ] Tell Claude: "Read CLAUDE.md and the plan, then describe your approach for Phase N before touching any files"
- [ ] Agree on scope before any edits happen
- [ ] Work in sub-steps with commits at each checkpoint
- [ ] Verification gate passes
- [ ] CLAUDE.md status table updated
- [ ] Branch merged to main
