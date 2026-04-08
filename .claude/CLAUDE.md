# Escher — Project Context for Claude

## What This Is

Escher is a MIT-licensed web tool for visualizing genome-scale metabolic maps. Chris modernized it in 2026 to work in modern environments after it had been unmaintained since ~2019.

The codebase has two independent parts:
- **Python package** (`py/`) — installs as `escher`, provides the `Builder` API for use in Jupyter notebooks via anywidget
- **JS frontend** (`src/`) — D3-based SVG map renderer, built with Vite, output copied to `py/escher/static/`

The JS build must run before the Python package is installed from source. PyPI installs don't require this.

## Current Status

**Modernization complete. Phase 4 PR open, pending merge to master.**

| Phase | Description | Status |
|-------|-------------|--------|
| 1 | Python packaging: setup.py → pyproject.toml + UV | Merged |
| 2 | JS build: Webpack → Vite, mochapack → Vitest | Merged |
| 3 | Fix node merge drag-drop in Behavior.js | Merged |
| 4 | Jupyter widget: ipywidgets → anywidget | PR open (cplong90/escher#4) |

Phase 4 also includes smoke-test fixes discovered during JupyterLab testing:
- `enable_keys: false` — disables Escher keyboard shortcuts that interfere with JupyterLab
- Explicit pixel height on the widget container div (not `height: 100%`) — `100%` doesn't resolve reliably in anywidget's DOM context
- `requestAnimationFrame` + `zoom_extent_canvas()` in `first_load_callback` — defers zoom-to-fit until after browser layout so `getBoundingClientRect()` returns the actual size
- CSS delivery via `_css = pathlib.Path(...escher.css)` — Vite extracts CSS to `dist/escher.css`; anywidget serves it with proper CSP nonce for JupyterLab

## Build & Test Commands

**Python:**
```bash
cd py
uv sync --extra dev   # install package + dev deps
uv run pytest         # run Python tests (22 tests)
```

**JavaScript:**
```bash
yarn install          # install JS deps
yarn build            # produce dist/escher.js + dist/escher-widget.js
yarn test             # run JS tests (19 suites, 159 tests)
yarn copy             # copy build artifacts to py/escher/static/
```

**Full source build** (required before `uv sync` on a clean checkout):
```bash
yarn install && yarn build && yarn copy
cd py && uv sync --extra dev
```

Note: `yarn` is the JS package manager — there is a `yarn.lock`. Do not use `npm`.

## Key Architecture Notes

- **Widget**: `Builder` inherits from `anywidget.AnyWidget`. No Jupyter extensions needed — works in JupyterLab 4, VS Code, Colab, Marimo out of the box.
- **Widget bundle**: `src/escher-widget.js` → `dist/escher-widget.js` (built by `vite.widget.config.js`, separate from the main UMD bundle)
- **CSS delivery**: Vite extracts all CSS to `dist/escher.css`; `yarn copy` copies it to `py/escher/static/`; `plots.py` sets `_css = pathlib.Path(...escher.css)` so anywidget injects it with the JupyterLab CSP nonce. The SVG-scoped styles (`Builder-embed.css`) are imported as `?raw` and embedded in SVG `<defs>` separately.
- **Data flow**: only `map_json` and lightweight flux dicts cross the Python/JS bridge. The COBRA model never leaves Python.
- **Node merge fix**: drag-drop merge detection uses `document.elementFromPoint` + `data-bigg-id` attributes; `mouseover.combine` listeners removed (were suppressed by D3 pointer capture).

## Key Files

- `py/escher/plots.py` — Python Builder class (anywidget-based)
- `py/pyproject.toml` — Python packaging + dependencies
- `src/escher-widget.js` — anywidget ESM render function
- `vite.config.js` — main JS build (UMD bundle)
- `vite.widget.config.js` — widget ESM build
- `src/Behavior.js` — drag-drop and node merge logic
- `src/Draw.js` — node DOM rendering
- `.claude/plans/escher-modernization.md` — full modernization plan with implementation learnings
