# Escher — Project Context for Claude

## What This Is

Escher is a mature, MIT-licensed web tool for visualizing genome-scale metabolic maps. It has not been actively maintained since ~2019 and is breaking in modern environments. Chris is modernizing it to support his science and business work.

The codebase has two independent parts:
- **Python package** (`py/`) — installs as `escher`, provides the `Builder` API for use in Jupyter notebooks
- **JS frontend** (`src/`) — D3-based SVG map renderer, built with Webpack/Yarn, output copied to `py/escher/static/`

The JS build must run before the Python package is installed from source. PyPI installs don't require this.

## Current Status

**Active phase: none started yet — ready to begin Phase 1**

See `.claude/plans/escher-modernization.md` for the full plan.

| Phase | Description | Status |
|-------|-------------|--------|
| 1 | Python packaging: setup.py → pyproject.toml + UV | Not started |
| 2 | JS build: Webpack → Vite, mochapack → Vitest | Not started |
| 3 | Fix node merge drag-drop in Behavior.js | Not started |
| 4 | Jupyter widget: ipywidgets → anywidget | Not started |

Update this table when a phase completes.

## Build & Test Commands

**Python:**
```bash
cd py
uv sync                  # install deps (after Phase 0; before: pip install -e .)
uv run pytest            # run Python tests
```

**JavaScript:**
```bash
yarn install             # install JS deps
yarn build               # produce dist/escher.js
yarn test                # run JS tests
yarn copy                # copy build artifacts to py/escher/static/
```

Note: `yarn` is the JS package manager (not npm) — there is a `yarn.lock`.

## Conventions

- **One branch per phase**: `phase-0/python-packaging`, `phase-3/vite-migration`, etc.
- **No behavior changes in Phase 3** — it is a pure build migration; all JS source changes are Phase 2+
- Each phase ends when its verification gate passes; commit then, not before
- If a plan assumption turns out to be wrong, update the plan file before continuing

## Key Files

- `.claude/plans/escher-modernization.md` — full implementation plan with verification gates
- `.claude/diagnosis_ui.md` — diagnosis of Jupyter widget breakage
- `.claude/diagnosis_graphics.md` — diagnosis of node merge drag-drop breakage
- `src/Behavior.js` — drag-drop and merge logic (Phase 2)
- `src/Draw.js` — node DOM rendering (Phase 2)
- `py/escher/plots.py` — Python Builder class (Phase 1)
- `py/setup.py` — to be replaced in Phase 0
- `package.json` + `webpack.*.js` — to be replaced in Phase 3
