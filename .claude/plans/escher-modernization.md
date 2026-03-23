# Escher Modernization Plan

## Context

Escher is a mature, MIT-licensed web tool for visualizing genome-scale metabolic maps. It has not been maintained since 2019 and is falling apart in modern environments. The two `.claude/diagnosis_*.md` files identify specific failure modes. Chris wants to modernize it to support his science and business work.

---

## Issue Summary

Two diagnosed problems, plus underlying infrastructure rot:

| Priority | Issue | Severity |
|----------|-------|----------|
| 1 | **Jupyter widget integration broken** | Blocks all programmatic/notebook use |
| 2 | **Node merge drag-drop broken** | Blocks map editing workflows |
| 3 | **Build system rot** (Webpack 4, Babel 6, D3 v4) | Underlying risk to all fixes |

---

## Phase 1: Jupyter Widget — Migrate to `anywidget`

**Files**: `py/escher/`, `py/setup.py`, `jupyter/`

**Problem**: ipywidgets + RequireJS AMD loader fails in JupyterLab 3/4, VS Code, Marimo. Embedding 20MB model in HTML output causes freezes.

**Approach**:
1. Replace ipywidgets with [`anywidget`](https://anywidget.dev) — works natively in JupyterLab, Notebook classic, VS Code, Colab, Marimo without custom extensions
2. Decouple data: send only `map_json` on init; push lightweight flux dicts `{reaction_id: value}` as traitlet updates instead of full model JSON
3. Expose JS click callbacks back to Python via traitlets (reaction/metabolite clicks → Python handler)

**Key changes**:
- `py/escher/plots.py`: Rewrite `Builder` class widget integration using `anywidget.AnyWidget`
- `py/setup.py`: Replace `ipywidgets>=7.4.0` dep with `anywidget>=0.9`
- `jupyter/`: Retire legacy JupyterLab extension (no longer needed with anywidget)
- JS side: Write a small ESM bundle (`escher-widget.js`) that anywidget loads — wraps existing `Builder` entry point

**Verification**: `builder = escher.Builder(map_name='e_coli_core'); builder` renders in JupyterLab 4 + VS Code notebook

---

## Phase 2: Fix Node Merge (Drag-Drop)

**Files**: `src/Behavior.js`, `src/Map.js`, `src/Draw.js`

**Problem**: Dragging a metabolite onto an identical metabolite (same BiGG ID + compartment) should merge them. In modern browsers, `mouseup` events are swallowed or SVG hit-testing via `document.elementFromPoint` returns wrong results due to pointer event changes.

**Approach**:
1. Audit `Behavior.js` drag handlers — replace `mouseup`-based merge detection with `pointerup` events
2. Replace SVG spatial intersection math with `document.elementFromPoint(event.clientX, event.clientY)` for robust modern hit-testing
3. Add a data attribute (`data-bigg-id`, `data-compartment`) to node DOM elements so merge eligibility can be checked without traversing D3 datum

**Verification**: Drag a duplicated metabolite node onto its counterpart → nodes merge into one; undo works

---

## Phase 3: Build System Modernization (Enabler)

**Files**: `package.json`, `webpack.*.js`, `babel.config.js` (or `.babelrc`)

**Problem**: Webpack 4 + Babel 6 have security vulnerabilities, fail to install cleanly on Node 18+, and block any JS changes.

**Approach** (do this before/alongside Phase 2 JS work):
1. Upgrade to **Vite** (replaces Webpack) — far simpler config, native ESM, works with modern Node
2. Upgrade Babel to current or switch to `@vitejs/plugin-legacy` for any needed transpilation
3. Pin D3 dependencies to current patch versions of D3 v4 modules (full D3 v7 upgrade is future work — too large scope)
4. Confirm existing test suite (`src/tests/`) still passes after build upgrade

**Verification**: `npm install` completes without errors on Node 18+; `npm run build` produces `dist/escher.js`; existing tests pass

---

## Sequencing Recommendation

```
Phase 3 (build fix) → Phase 2 (drag-drop fix) → Phase 1 (anywidget)
```

- Phase 3 first: unblocks JS editing for Phase 2
- Phase 2 next: self-contained JS fix, testable in browser
- Phase 1 last: Python-side, depends on stable JS bundle from Phase 2/3

---

## Critical Files

- `src/Behavior.js` — drag-drop event logic
- `src/Map.js` — map state + merge logic
- `py/escher/plots.py` — Python Builder class / widget API
- `py/setup.py` — Python dependencies
- `package.json` — JS dependencies and build scripts
- `webpack.config.js` (to be replaced) — build config
