# Phase 4: Jupyter Widget — Migrate to anywidget

**Date**: 2026-04-08
**Branch**: `phase4/anywidget`
**Status**: Not started

---

## Objective

Replace the broken ipywidgets + RequireJS widget with anywidget. anywidget works
natively in JupyterLab 4, VS Code notebooks, Marimo, and Colab without custom
extensions. The full COBRA model is no longer pushed to the frontend — only the
map JSON and lightweight flux dicts cross the Python/JS boundary.

---

## What I read before writing this plan

### `py/escher/plots.py`

- Base class: `widgets.DOMWidget if _has_ipywidgets else object` (Phase 1 left this conditional)
- Has a `try/except` import block + `_TraitStub` / `_noop_trait` stubs + `_has_ipywidgets` flag — **all to be deleted**
- Traitlets `_view_name`, `_model_name`, `_view_module`, `_model_module`, `_view_module_version`, `_model_module_version` — ipywidgets registration cruft, delete all
- `_loaded_map_json` (synced) and `_loaded_model_json` (synced) are the old JSON-push traitlets. In the new design only `map_json` is a traitlet; model JSON never crosses the bridge.
- Has `model`, `model_name`, `model_json` observer chain that pushes cobra JSON to `_loaded_model_json`. Keep this chain Python-side only (populates a `_loaded_model_json` instance attr for `save_html`).
- `save_html` calls `self.traits(option=True)` to gather display options. This mechanism is gone in the new design — `save_html` must be rewritten to read from a plain `_options` dict instead.
- Has ~30 `Any` option traitlets (reaction_scale, metabolite_styles, etc.) with `option=True` tag used only by `save_html` introspection and the old widget sync. In the new design these become plain instance attributes stored in `self._options`.
- `convert_data` helper (Series/DataFrame/dict → dict/list) must be kept; it's tested directly.
- `test_Builder_options` checks `b.metabolite_no_data_color == 'blue'` — attribute access must still work (satisfied by storing kwargs in a dict with `__getattr__`/`__setattr__` or by explicit properties).

### `src/widget.js` (old, to be deleted)

- ~175 lines that conditionally initialize if `@jupyter-widgets/base` is present
- Wires up `change:height`, `change:_loaded_map_json`, `change:_loaded_model_json`, and iterates `builder.settings.acceptedStreams` to sync all option traitlets
- Replacement: `src/escher-widget.js` (new ESM anywidget module)

### `src/Builder.jsx` (unchanged)

- Constructor: `new Builder(mapData, modelData, embeddedCss, selection, options)`
- Has `set_reaction_data(data)`, `set_metabolite_data(data)`, `set_gene_data(data)` methods
- `first_load_callback` option fires after initial render — good hook for wiring click callbacks
- No clean "reaction selected" callback on `map.callback_manager` — the only selection event is `select_selectable` on metabolite nodes. For now, wire `selected_metabolite` via `select_selectable`; leave `selected_reaction` wired to `null` (set by JS when a reaction tooltip fires via `show_tooltip` with type `reaction_object`).

### `package.json` scripts

- `build`: `vite build && cp dist/escher.js dist/escher.min.js`
- `copy`: copies `dist/escher.min.*`, `package.json`, `jupyter/notebook-extension.js → extension.js`, jsonschema to `py/escher/static/`

### `py/pyproject.toml`

- `ipywidgets>=7.4` is in `[dev]` optional-dependencies with comment "still needed until Phase 4"

### `jupyter/`

- `lab-extension.js` and `notebook-extension.js` — legacy JupyterLab extension files
- With anywidget, no Jupyter extension is needed — anywidget handles registration automatically
- The `copy` script copies `notebook-extension.js → extension.js` into static; this copy is dead with the new design

---

## Traitlet schema (Python ↔ JS contract)

From the master plan:

| Traitlet | Type | Direction | Notes |
|----------|------|-----------|-------|
| `map_json` | `Unicode` (JSON string) | Python → JS | Map topology; sent once on init, reloadable |
| `reaction_data` | `Unicode` (JSON string) | Python → JS | `{rxn_id: value}` serialized to JSON |
| `metabolite_data` | `Unicode` (JSON string) | Python → JS | `{met_id: value}` serialized to JSON |
| `gene_data` | `Unicode` (JSON string) | Python → JS | `{gene_id: value}` serialized to JSON |
| `height` | `Int` | Python → JS | Widget height in px |
| `selected_reaction` | `Unicode` | JS → Python | BiGG ID of last-clicked reaction |
| `selected_metabolite` | `Unicode` | JS → Python | BiGG ID of last-clicked metabolite |
| `_escher_version` | `Unicode` | Python → JS | For JS-side compat checks |

**Note**: `model_json` is intentionally NOT a traitlet. FBA stays in Python.

**Note on data traitlets**: Using `Unicode` (JSON-serialized string) rather than `Dict` avoids
traitlets deep-comparison overhead on large flux dicts and is idiomatic for anywidget.
The Python setter accepts dict/Series/DataFrame via `convert_data`, then JSON-encodes.

**Note on display options** (`reaction_scale`, `metabolite_styles`, etc.): These are
NOT individual traitlets in the new design. They are collected into a single `_options_json`
Unicode traitlet (JSON string) that the JS widget reads once on init. This avoids 30 traitlets
and keeps the interface clean.

---

## Steps

### 1. Create branch

```bash
git checkout master && git pull && git checkout -b phase4/anywidget
```

### 2. Create `src/escher-widget.js`

anywidget ESM module. Exports `render({ model, el })`. Self-contained — no
`@jupyter-widgets/base` dependency. Wires up the traitlet contract:

```js
import Builder from './Builder.jsx'
import { select as d3Select } from 'd3-selection'

export function render ({ model, el }) {
  const container = d3Select(el).append('div')
  container.style('height', model.get('height') + 'px')

  const parseJson = s => (s ? JSON.parse(s) : null)

  const optionsJson = model.get('_options_json')
  const extraOptions = optionsJson ? JSON.parse(optionsJson) : {}

  const builder = new Builder(
    parseJson(model.get('map_json')),
    null,   // model_json never crosses the bridge
    null,   // embedded_css: not a traitlet
    container,
    {
      ...extraOptions,
      reaction_data: parseJson(model.get('reaction_data')),
      metabolite_data: parseJson(model.get('metabolite_data')),
      gene_data: parseJson(model.get('gene_data')),
      first_load_callback: b => {
        // Wire click → Python callbacks
        b.map.callback_manager.set('select_selectable', (nodeCount, node) => {
          if (node && node.node_type === 'metabolite' && node.bigg_id) {
            model.set('selected_metabolite', node.bigg_id)
            model.save_changes()
          }
        })
        b.map.callback_manager.set('show_tooltip.escher_widget', (type, d) => {
          if (type === 'reaction_object' || type === 'reaction_label') {
            if (d && d.bigg_id) {
              model.set('selected_reaction', d.bigg_id)
              model.save_changes()
            }
          }
        })
      }
    }
  )

  // Reactive updates from Python
  model.on('change:height', () => {
    container.style('height', model.get('height') + 'px')
  })
  model.on('change:map_json', () => {
    builder.load_map(parseJson(model.get('map_json')))
  })
  model.on('change:reaction_data', () => {
    builder.set_reaction_data(parseJson(model.get('reaction_data')))
  })
  model.on('change:metabolite_data', () => {
    builder.set_metabolite_data(parseJson(model.get('metabolite_data')))
  })
  model.on('change:gene_data', () => {
    builder.set_gene_data(parseJson(model.get('gene_data')))
  })
}
```

**CSS note**: Do NOT set `_css` on the anywidget class. `Builder.jsx` imports its CSS
via `./Builder-embed.css?raw` — the `?raw` suffix makes Vite treat it as an inlined
string, not a CSS module. Vite only extracts CSS to a separate `.css` file for CSS
module imports; with `?raw`, no `dist/escher-widget.css` is emitted. The Builder
already injects its own CSS internally via the `?raw` string — anywidget does not
need to inject it separately. Set `_css = ""` or omit the attribute entirely. Do not
add a CSS copy step to the `copy` script for the widget build.

### 3. Create `vite.widget.config.js`

Separate Vite config for the ESM widget bundle. Must be self-contained (no externals).
CSS is extracted to a separate file (anywidget loads it via `_css`).

```js
import { defineConfig } from 'vite'
import { resolve } from 'path'
import { fileURLToPath } from 'url'
import pkg from './package.json'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  define: { ESCHER_VERSION: JSON.stringify(pkg.version) },
  build: {
    lib: {
      entry: resolve(__dirname, 'src/escher-widget.js'),
      formats: ['es'],
      fileName: () => 'escher-widget.js'
    },
    // No externals — anywidget loads this as a standalone URL
    outDir: 'dist',
    emptyOutDir: false,   // don't wipe escher.js from a previous build
    commonjsOptions: {
      include: [/node_modules/, /src\//],
      transformMixedEsModules: true
    },
    sourcemap: true
  }
})
```

### 4. Update `package.json` scripts

Add `build:widget` and chain it into `build`:

```json
"build": "vite build && cp dist/escher.js dist/escher.min.js && vite build --config vite.widget.config.js",
"build:widget": "vite build --config vite.widget.config.js",
"copy": "cp dist/escher.min.js dist/index.js && cp package.json py/escher/static/ && cp dist/escher.min.* py/escher/static/ && cp dist/escher-widget.js py/escher/static/ && mkdir -p py/escher/static/jsonschema && cp jsonschema/* py/escher/static/jsonschema/"
```

Note: Remove `cp jupyter/notebook-extension.js py/escher/static/extension.js` from copy — that file is being retired.

### 5. Rewrite `Builder` class in `plots.py`

Full rewrite of the class definition. Keep all module-level helpers unchanged
(`_load_resource`, `convert_data`, `server_index`, `map_json_for_name`, etc.).

Key design decisions:

**a) Phase 1 cleanup (delete)**:
- The `try/except` ipywidgets import block
- `_TraitStub`, `_noop_trait`, `_has_ipywidgets`
- `_BuilderBase = widgets.DOMWidget if _has_ipywidgets else object`

**b) New imports**:
```python
import anywidget
import traitlets
import pathlib
import json
```

**c) New base class and `_esm` / `_css`**:
```python
class Builder(anywidget.AnyWidget):
    _esm = traitlets.Unicode(read_text=True).tag(sync=True)
    _css = traitlets.Unicode(read_text=True).tag(sync=True)
```

Actually, anywidget handles `_esm` and `_css` as class variables (not traitlets directly).
The canonical anywidget pattern:
```python
class Builder(anywidget.AnyWidget):
    _esm = pathlib.Path(__file__).parent / 'static' / 'escher-widget.js'
    _css = traitlets.Unicode('').tag(sync=True)  # Builder injects its own CSS via ?raw; no separate file
```
anywidget reads the `_esm` path and inlines the content. `_css` is left empty — the
Builder already handles CSS injection internally. Do NOT point `_css` at a `.css` file
path; no such file is produced by the widget build. This is correct for distribution.

**d) Traitlets per schema**:
```python
    # Synced traitlets (Python ↔ JS)
    map_json            = traitlets.Unicode('').tag(sync=True)
    reaction_data       = traitlets.Unicode('null').tag(sync=True)
    metabolite_data     = traitlets.Unicode('null').tag(sync=True)
    gene_data           = traitlets.Unicode('null').tag(sync=True)
    height              = traitlets.Int(500).tag(sync=True)
    selected_reaction   = traitlets.Unicode('').tag(sync=True)
    selected_metabolite = traitlets.Unicode('').tag(sync=True)
    _escher_version     = traitlets.Unicode(__version__).tag(sync=True)
    _options_json       = traitlets.Unicode('{}').tag(sync=True)
```

**e) `__init__` signature** (backwards-compatible):
```python
def __init__(
    self,
    map_name=None,
    map_json=None,
    model=None,
    model_name=None,
    model_json=None,
    height=500,
    embedded_css=None,
    **kwargs
):
```

Inside:
1. Call `super().__init__(height=height)` first (anywidget needs this)
2. Resolve map → set `self.map_json`
3. Resolve model → store `self._loaded_model_json` (plain attr, Python-only)
4. Collect display options from `kwargs` into `self._opts` dict
5. Set `self._options_json = json.dumps(self._opts)`

**f) Attribute access for display options** (to keep `test_Builder_options` passing):

Option A: Store kwargs in `self._opts` and implement `__getattr__`/`__setattr__` to
proxy attribute access to `self._opts`. Complex and fragile.

Option B: Keep the ~30 known option names as plain Python properties on the class,
each storing into `self._opts`. Verbose but explicit.

Option C: In `__init__`, set each known option as an instance attribute directly
(`self.metabolite_no_data_color = kwargs.get('metabolite_no_data_color', None)`),
and rebuild `_options_json` on each attribute set via `__setattr__`. Simpler than A.

**Recommended: Option C with a known options list**. Define `_KNOWN_OPTIONS` as a
module-level set of all valid display option kwarg names. In `__init__`, set each from
kwargs. Override `__setattr__` to detect known option keys and trigger `_options_json`
rebuild (but only after the object is initialized, not during `super().__init__`).

```python
_KNOWN_OPTIONS = frozenset([
    'menu', 'scroll_behavior', 'use_3d_transform', 'enable_editing',
    'enable_keys', 'enable_search', 'zoom_to_element', 'full_screen_button',
    'disabled_buttons', 'semantic_zoom', 'starting_reaction',
    'never_ask_before_quit', 'primary_metabolite_radius',
    'secondary_metabolite_radius', 'marker_radius', 'gene_font_size',
    'hide_secondary_metabolites', 'show_gene_reaction_rules', 'hide_all_labels',
    'canvas_size_and_loc', 'reaction_styles', 'reaction_compare_style',
    'reaction_scale', 'reaction_no_data_color', 'reaction_no_data_size',
    'and_method_in_gene_reaction_rule', 'metabolite_styles',
    'metabolite_compare_style', 'metabolite_scale', 'metabolite_no_data_color',
    'metabolite_no_data_size', 'identifiers_on_map', 'highlight_missing',
    'allow_building_duplicate_reactions', 'cofactors', 'enable_tooltips',
    'enable_keys_with_tooltip', 'reaction_scale_preset', 'metabolite_scale_preset',
    'reaction_no_data_size', 'metabolite_no_data_size',
])
```

**g) `save_html` rewrite**:

Current code calls `self.traits(option=True)` — gone in new design. New code builds
`options` dict directly from `self._opts` (filtering out None values), then proceeds
with the same Jinja2 template rendering. Model JSON for the standalone template comes
from `self._loaded_model_json`.

The `save_html` template (`standalone.html`) is unchanged — it still calls
`escher.Builder(map_data, model_data, embedded_css, container, options)` which uses
the old UMD bundle, not the anywidget bundle. So `save_html` continues working
completely independently.

**h) Data traitlets — setter helpers**:

`reaction_data`, `metabolite_data`, `gene_data` accept dict/Series/DataFrame but store
as JSON Unicode strings. Implement setters that call `convert_data` then `json.dumps`:

```python
@property
def reaction_data(self):
    return json.loads(self._reaction_data_json)

@reaction_data.setter
def reaction_data(self, value):
    self._reaction_data_json = json.dumps(convert_data(value))
```

Wait — this conflicts with anywidget's traitlet `reaction_data`. Better approach:
keep `reaction_data` as a Unicode traitlet and use a `@traitlets.validate` method
to intercept assignments and convert:

```python
reaction_data = traitlets.Unicode('null').tag(sync=True)

@traitlets.validate('reaction_data')
def _validate_reaction_data(self, proposal):
    v = proposal['value']
    if v is None or v == 'null':
        return 'null'   # explicit None guard — convert_data(None) may raise
    if isinstance(v, str):
        return v        # already JSON
    return json.dumps(convert_data(v))
```

Apply the same `None` guard to the `metabolite_data` and `gene_data` validators.
In `__init__`, `self.reaction_data = kwargs.get('reaction_data', None)` triggers the
validator with `None` when no data is passed — the guard ensures it returns `'null'`
cleanly rather than falling through to `convert_data`.

### 6. Update `py/pyproject.toml`

- Remove `ipywidgets>=7.4` from `[dev]` dependencies
- Add `anywidget>=0.9` to `[project.dependencies]`
- Run `uv lock` to update `uv.lock`

### 7. Delete dead files

- `src/widget.js` — replaced by `src/escher-widget.js`
- `jupyter/lab-extension.js` — anywidget handles this
- `jupyter/notebook-extension.js` — anywidget handles this

The `jupyter/` directory may have other files. Check before deleting.

### 8. Update Python tests

Existing tests to verify still pass after rewrite:
- `test_save_html` — checks HTML output. Template is unchanged; `save_html` logic
  changes but the rendered HTML should be identical. **Likely needs update** if
  base64 encoding of map/model data changes (it shouldn't).
- `test_Builder_options` — checks `b.metabolite_no_data_color == 'blue'`. Must pass.
- `test_handling_cobra_fluxes` — checks data conversion. The `convert_data` path is
  now in `@validate` — should still work, but test may need to account for data now
  being stored as JSON string instead of dict. **Update test assertions** accordingly.

New tests to add:
- `test_builder_traitlets` — verify `map_json`, `height`, `selected_reaction` etc.
  are accessible as traitlets
- `test_builder_data_as_json` — verify `reaction_data = {'R1': 1.0}` stores as JSON
- `test_builder_anywidget_base` — verify `isinstance(b, anywidget.AnyWidget)`

### 9. Verification gate

```bash
# Build both bundles
yarn build
# Copy to static
yarn copy
# Install Python deps (picks up anywidget)
cd py && uv sync --extra dev
# Run Python tests
uv run pytest
```

All 22 Python tests must pass.

Functional (manual) verification:
- `builder = escher.Builder(map_name='e_coli_core'); builder` renders in JupyterLab 4 or VS Code
- `builder.reaction_data = {'PFK': 1.5}` re-colors the map
- Clicking a reaction updates `builder.selected_reaction`

---

## Implementation order

1. JS: write `src/escher-widget.js`
2. JS: write `vite.widget.config.js`
3. JS: update `package.json` scripts
4. JS: `yarn build` — verify both bundles build
5. JS: `yarn copy` — verify `py/escher/static/escher-widget.js` appears
6. Python: rewrite `plots.py`
7. Python: update `pyproject.toml` + `uv lock`
8. Python: `uv sync --extra dev && uv run pytest`
9. Fix any test failures
10. Delete `src/widget.js`, `jupyter/lab-extension.js`, `jupyter/notebook-extension.js`
11. Commit, push, open PR

---

## Risk areas

**Risk 1**: anywidget's `_esm` as `pathlib.Path` requires anywidget ≥ 0.9 and works by
inlining file content. If this causes issues, fallback: read the file in `__init__` and
assign as a string class variable. Verify with `uv run python -c "import anywidget; print(anywidget.__version__)"` after adding dep.

**Risk 2**: The widget build bundles all of D3, preact, underscore — expect ~600KB ESM
bundle. This is acceptable; it's loaded once and cached by the browser.

**Risk 3**: `test_save_html` checks specific base64 strings. If `save_html` changes how
options or data are serialized, these strings change. Check test carefully.

**Risk 4**: The `selected_reaction` traitlet depends on the `show_tooltip` callback
firing reliably. The tooltip fires on hover, not click — this means `selected_reaction`
tracks the last-hovered reaction, not the last-clicked one. The plan spec says
"last-clicked reaction" — this may require a different hook. Investigate during
implementation; if no clean click callback exists, document the behavior difference.

**Risk 5**: `__setattr__` override for known options must not interfere with anywidget's
internal attribute setting during `__init__`. Guard with `hasattr(self, '_initialized')`
or set options directly in `__init__` without going through `__setattr__`.
