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

## Execution Sequence

```
Phase 1 (Python packaging) → Phase 2 (JS build fix) → Phase 3 (drag-drop fix) → Phase 4 (anywidget)
```

- Phase 1 first: unblocks Python testing, no risk to JS or behavior
- Phase 2 next: unblocks JS editing for Phase 3
- Phase 3 next: self-contained JS fix, testable in browser
- Phase 4 last: Python-side, depends on stable JS bundle from Phases 2/3

**Hard rule: Phase 2 is a pure build migration — zero behavior changes to JS source files.** All JS source changes happen in Phase 3 and later. This keeps regressions bisectable.

---

## Phase 1: Python Packaging Modernization

**Files**: `py/setup.py`, `py/escher/version.py`, `py/escher.json`

**Problem**: `setup.py` with ancient narrow pins (`Jinja2<3`, `jsonschema<4`, `ipywidgets<8`, `pytest<5`) makes the package uninstallable in any modern Python environment. No lockfile means no reproducible installs. No virtual environment tooling is configured.

**Version coupling caveat**: `py/escher/version.py` currently reads the package version from `py/escher/static/package.json`, which is a JS build artifact. This means the Python package can't be installed without first running the JS build. Phase 1 should decouple these: the Python version becomes a static string in `pyproject.toml`, kept in sync with `package.json` manually (or via a small release script). They should match but don't need to be dynamically linked.

**Approach**:
1. Replace `py/setup.py` with `py/pyproject.toml` using the `[project]` table (PEP 621)
2. Set version as a static string in `pyproject.toml`; simplify `version.py` to read from `importlib.metadata` instead of the JS build artifact
3. Loosen all pins to `>=` lower bounds compatible with modern Python (drop upper bounds unless there's a known breaking change):
   - `Jinja2>=3.0`
   - `jsonschema>=4.0`
   - `pandas>=1.0`
   - `cobra>=0.26`
   - Remove `ipywidgets` (replaced in Phase 4)
4. Move `pytest` and other test/docs deps to `[project.optional-dependencies]` dev/docs groups — not `install_requires`
5. Add a `uv.lock` by running `uv lock` from `py/`
6. Document the two-step dev setup in a comment at the top of `pyproject.toml` (JS build must run before Python install if building from source; not needed when installing from PyPI)

**JS tooling is unaffected** — Yarn + `package.json` remain the JS dependency system. UV has no role there.

**Verification**: `uv sync` from `py/` installs the package and all dev deps cleanly on Python 3.11+; `uv run pytest` passes all existing Python tests

**Status: COMPLETE** — 22/22 tests passing on Python 3.13. `uv.lock` committed.

**Completion notes (for Phase 4 agent)**:

- `ipywidgets` was removed from `install_requires` but added to `[project.optional-dependencies] dev` with comment "still needed until Phase 4". Phase 4 must remove it from there.
- `py/escher/plots.py` now has a soft-import shim at the top: `_has_ipywidgets` flag, no-op `_TraitStub` stubs for `Unicode`/`Int`/`Instance`/`Any`/`observe`/`validate`/`default`, and `_BuilderBase = widgets.DOMWidget if _has_ipywidgets else object`. Phase 4 should delete all of this scaffolding when rewriting `Builder` on `anywidget.AnyWidget`.
- `py/escher/version.py` no longer reads `static/package.json`. It uses `importlib.metadata.version("escher")` for `__version__` and has `__schema_version__` / `__map_model_version__` as static strings. `__full_version__` and `__post_version__` were dropped (no callers outside `setup.py`, which is gone).

---

## Phase 2: JS Build System Modernization (Enabler)

**Files**: `package.json`, `webpack.common.js`, `webpack.prod.js`, `webpack.dev.js`, `webpack.test.js`

**Problem**: Webpack 4 + Babel 6 have security vulnerabilities, fail to install cleanly on Node 18+, and block any JS changes. The test runner `mochapack` is also Webpack-coupled and must be replaced.

**Approach**:
1. Replace Webpack + `mochapack` with **Vite** + **Vitest** — native ESM, works with modern Node, far simpler config
2. Replicate the `ESCHER_VERSION` global (currently injected by Webpack `DefinePlugin`) in Vite config via `define: { ESCHER_VERSION: JSON.stringify(version) }`
3. Audit `src/widget.js` — it uses a try/catch `require('@jupyter-widgets/base')` which is CommonJS-style; wrap in a Vite-compatible dynamic import or keep as a legacy CJS interop shim (this file will be deleted in Phase 4 anyway)
4. Migrate `src/tests/*.js` from Mocha/mochapack assertions to Vitest equivalents (API is largely compatible; `describe`/`it`/`assert` should map directly)
5. Update the `copy` yarn script if the output path or filenames change from `dist/escher.min.js`
6. Pin D3 dependencies to current patch versions of D3 v4 modules (full D3 v7 upgrade is future work — too large scope)

**Vite migration checklist**:
- [ ] `ESCHER_VERSION` global defined in `vite.config.js`
- [ ] `src/widget.js` CJS require handled (dynamic import or externalized)
- [ ] All `src/tests/*.js` run under Vitest
- [ ] `yarn build` produces `dist/escher.js` (and `.min.js` if needed by copy script)
- [ ] `yarn copy` still correctly populates `py/escher/static/`

**Verification** (two gates):
1. Build gate: `yarn install` completes without errors on Node 18+; `yarn build` produces `dist/escher.js`
2. Test gate: `yarn test` runs all tests in `src/tests/` under Vitest and passes

---

## Phase 3: Fix Node Merge (Drag-Drop)

**Files**: `src/Behavior.js`, `src/Draw.js`

**Problem**: Dragging a metabolite onto an identical metabolite (same BiGG ID) should merge them. The feature is silently broken in all modern browsers.

**Corrected root cause** (from reading `Behavior.js`):

The merge flow has two parts:
1. During drag, `mouseover.combine` fires on target nodes → adds CSS class `node-to-combine`
2. On drag end, queries `.node-to-combine` → merges if found

The drag-end handler (lines ~631–688) is structurally correct. The real failure is in step 1: **D3 drag uses `setPointerCapture` internally (a D3 v5+ behavior), which causes the pointer to be captured by the dragged element — so `mouseover` events never fire on other elements during a drag.** The `.node-to-combine` class is therefore never set, and the merge never triggers. This is not a `mouseup` vs `pointerup` issue.

**Approach**:
1. Remove the `mouseover.combine` / `mouseout.combine` listeners from the drag `start` handler — they don't fire during pointer-captured drags
2. In the `drag` handler (`behavior.on('drag', ...)`), after updating position, call `document.elementFromPoint(event.sourceEvent.clientX, event.sourceEvent.clientY)` to manually detect if the cursor is over a `.metabolite-circle` with matching `bigg_id`
3. Apply/remove `node-to-combine` class from within the `drag` handler based on that hit-test result
4. The existing `end` handler already reads `.node-to-combine` and merges correctly — leave it unchanged
5. Add `data-bigg-id` attributes to `.metabolite-circle` elements (in `Draw.js`) so the hit-test can check merge eligibility without traversing D3 datum

**Verification**: Drag a duplicated metabolite node onto its counterpart → `node-to-combine` highlight appears on hover target → release merges nodes into one; Ctrl+Z undoes correctly

---

## Phase 4: Jupyter Widget — Migrate to `anywidget`

**Files**: `py/escher/plots.py`, `py/pyproject.toml`, `jupyter/`, `src/widget.js`

**Problem**: ipywidgets + RequireJS AMD loader fails in JupyterLab 3/4, VS Code, Marimo. Embedding full COBRA model (20MB+) in HTML output causes freezes and hard output-size crashes.

**Approach**:
1. Replace `ipywidgets` with [`anywidget`](https://anywidget.dev) — works natively in JupyterLab, Notebook classic, VS Code, Colab, Marimo without custom extensions
2. Decouple data: send only `map_json` on init; push lightweight flux dicts `{reaction_id: value}` as traitlet updates instead of full model JSON
3. Expose JS click callbacks back to Python via traitlets (reaction/metabolite clicks → Python handler)

**Traitlet schema** (Python ↔ JS contract):

| Traitlet | Type | Direction | Notes |
|----------|------|-----------|-------|
| `map_json` | `Unicode` (JSON string) | Python → JS | Map topology; sent once on init |
| `reaction_data` | `Dict` / `Unicode` | Python → JS | Lightweight flux dict `{rxn_id: value}` |
| `metabolite_data` | `Dict` / `Unicode` | Python → JS | `{met_id: value}` |
| `gene_data` | `Dict` / `Unicode` | Python → JS | `{gene_id: value}` |
| `height` | `Int` | Python → JS | Widget height in px |
| `selected_reaction` | `Unicode` | JS → Python | BiGG ID of last-clicked reaction |
| `selected_metabolite` | `Unicode` | JS → Python | BiGG ID of last-clicked metabolite |
| `_escher_version` | `Unicode` | Python → JS | For JS-side compat checks |

Note: `model_json` (the full COBRA model) is intentionally **not** a traitlet — it must never be pushed to the frontend. FBA optimization stays in Python; only the resulting flux dict crosses the bridge.

**Key changes**:
- `py/escher/plots.py`: Rewrite `Builder` class widget integration using `anywidget.AnyWidget` with the traitlet schema above
- `py/pyproject.toml`: Replace `ipywidgets>=7.4.0` dep with `anywidget>=0.9`
- `jupyter/`: Retire legacy JupyterLab extension (no longer needed with anywidget)
- `src/widget.js`: Delete (replaced by new `escher-widget.js` ESM bundle that anywidget loads, wrapping the existing `Builder` entry point from `src/main.js`)

**Verification**:
- `builder = escher.Builder(map_name='e_coli_core'); builder` renders in JupyterLab 4 and VS Code notebook
- Updating `builder.reaction_data = {...}` re-colors map edges without page reload
- Clicking a reaction node updates `builder.selected_reaction` in Python

---

## Critical Files

- `py/setup.py` → `py/pyproject.toml` — Python packaging (Phase 1)
- `py/escher/plots.py` — Python Builder class / widget API (Phase 4)
- `package.json` + `webpack.*.js` → `vite.config.js` — JS build (Phase 2)
- `src/Behavior.js` — drag-drop and merge event logic (Phase 3)
- `src/Draw.js` — node DOM rendering, needs `data-bigg-id` attributes (Phase 3)
- `src/Map.js` — map state + merge logic
- `src/widget.js` — legacy widget, to be deleted in Phase 4
