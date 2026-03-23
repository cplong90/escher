# Phase 2: JS Build System Modernization — Agent Plan

**Date**: 2026-03-23
**Branch**: `phase2/js_build`
**Status**: In progress — build gate PASSED, test gate in progress

---

## Objective

Replace Webpack 4 + Babel 6 + mochapack with Vite + Vitest. Pure build migration — zero changes to `src/*.js` app source files. All JS behavior changes are Phase 3+.

**Amended**: Several source files required module-syntax fixes (not behavior changes) to work under Rollup's stricter ESM handling. These are documented under Implementation Learnings below.

---

## Current State (as of start of implementation)

- `webpack.common.js`, `webpack.prod.js`, `webpack.dev.js`, `webpack.test.js` — four config files
- `package.json` scripts: `build` calls `webpack --config webpack.prod.js`; `test` calls `mochapack`
- `webpack.prod.js` — UMD output (`dist/escher.js` + `dist/escher.min.js`), externalizes `@jupyter-widgets/base`
- `webpack.common.js` — `DefinePlugin` injects `ESCHER_VERSION` global from `package.json` version
- `webpack.test.js` — target `node`, `nodeExternals`, CSS stubbed via `null-loader`
- `webpack.dev.js` — dev server on port 7621, entry `dev-server/index.js`
- Tests use a mix of ES module imports (`import { describe, it } from 'mocha'`) and CJS requires (`const describe = require('mocha').describe`)
- `src/tests/helpers/d3Body.js` — manually creates a jsdom instance and assigns `global.document`/`global.window`; uses CJS `require`
- `yarn copy` script copies `dist/escher.min.js` and `dist/escher.min.*` to `py/escher/static/`

---

## Implementation Learnings

These are surprises encountered during implementation that future agents should know.

### Build surprises

**1. `!!raw-loader!./Builder-embed.css` in `src/Builder.jsx`**
Webpack-specific inline loader syntax. Vite equivalent is `?raw` suffix. Changed in `Builder.jsx`:
```js
// before
import builderEmbed from '!!raw-loader!./Builder-embed.css'
// after
import builderEmbed from './Builder-embed.css?raw'
```

**2. Six source files mix ESM `import` with CJS `module.exports`**
Webpack/Babel silently converted all `import` to `require()` before bundling, hiding the mixed syntax. Rollup is strict: files with `import` statements are classified as ESM and `module.exports` is ignored.

The six files: `CobraModel.js`, `completely.js`, `DataMenu.js`, `Draw.js`, `PlacedDiv.js`, `utils.js`.

Five of them (`CobraModel.js`, `DataMenu.js`, `Draw.js`, `PlacedDiv.js`, `utils.js`) are pure CJS (no `import` statements). These are handled by adding to `vite.config.js`:
```js
build: {
  commonjsOptions: {
    include: [/node_modules/, /src\//],
    transformMixedEsModules: true
  }
}
```

One of them (`completely.js`) has both an ESM `import * as utils from './utils'` AND `module.exports = function(...)`. Because the `import` statement makes Rollup classify it as ESM, the CJS plugin can't transform it. Fix: change `module.exports = function(...)` to `export default function(...)` in `completely.js`.

**3. `dataStyles.js` has named exports only, no default**
`main.js` had `export { default as dataStyles } from './dataStyles'` but `dataStyles.js` only has named `export function` declarations. Changed in `main.js`:
```js
// before
export { default as dataStyles } from './dataStyles'
// after
export * as dataStyles from './dataStyles'
```

**4. `output.exports: 'named'` warning**
`main.js` exports both a default and named exports. Vite/Rollup warns about this. Silenced by adding to `rollupOptions.output`:
```js
output: { exports: 'named' }
```

**5. Pre-existing `rotatenodes` typo in `Behavior.js`**
`Behavior.js:168` calls `build.rotatenodes(...)` but `build.js` only exports `rotateNodes` (camelCase). Webpack silently passed `undefined`. Rollup warns. This is a pre-existing bug — leave for Phase 3.

### Test surprises

**6. `test.alias` only intercepts ESM imports, not CJS `require()`**
The plan assumed `test.alias: { mocha: '...' }` would redirect both `import { describe } from 'mocha'` and `require('mocha').describe`. It only redirects ESM imports. CJS test files that do `require('mocha')` go through Node's native resolver, which finds no `mocha` package.

Fix: add `mocha` back to `devDependencies` as a local file package that re-exports from Vitest globals:
```json
"mocha": "file:./src/tests/__mocks__/mocha-pkg"
```
The shim at `src/tests/__mocks__/mocha-pkg/index.js` proxies `globalThis.describe` etc. (which Vitest populates when `globals: true`). Requires setting `globals: true` in test config.

**7. Vitest is ESM-only — `require('vitest')` fails**
The CJS mocha shim cannot `const { describe } = require('vitest')` because Vitest only ships ESM. Instead, the shim proxies `globalThis.describe` etc. which Vitest injects when `globals: true`. The ESM mocha shim (`src/tests/__mocks__/mocha.js`) still uses `export { describe } from 'vitest'` directly.

**8. `global.navigator` is read-only in Node 18+**
`d3Body.js:15` does `global.navigator = { platform: 'node.js' }`. In Node 18+, `navigator` is a getter-only property on the global object. Fix in `d3Body.js`:
```js
// before
global.navigator = { platform: 'node.js' }
// after
Object.defineProperty(global, 'navigator', { value: { platform: 'node.js' }, writable: true, configurable: true })
```

**9. `done()` callback deprecated in Vitest**
`test_CallbackManager.js` had one test using mocha's `done` callback pattern. Vitest does not support this — throws "done() callback is deprecated". Fix: convert to synchronous assertion with a `called` flag.

**10. Vitest 1.6.1 is incompatible with Node 25**
The project runs on Node 25.8.1. Vitest 1.6.1 + Vite 5.4.21 produce `file:///...src/utils` URLs (without `.js` extension) when the SSR module runner loads CJS-required ESM source files. Node 25's native ESM loader rejects extensionless imports. Upgraded to Vite 6.4.1 + Vitest 3.2.4 which improves Node 25 compatibility, but the core issue persists.

**11. OPEN: CJS test files `require()` ESM source files → extensionless imports fail on Node 25**
The remaining 9 failing test suites all share the same root cause: CJS test files (no `import` statements) do `require('../Map')`, `require('../Canvas')`, etc. These ESM source files contain extensionless relative imports like `import * as utils from './utils'`. On Node 25, when vite-node intercepts a CJS `require()` of an ESM file, Node's native ESM loader loads that file — and native ESM on Node 25 requires explicit `.js` extensions.

The failing suites and their chains:
| Test file | Required module | Failing import |
|-----------|----------------|----------------|
| test_Map.js | Map.js | `import * as utils from './utils'` |
| test_Canvas.js | Canvas.js | `import * as utils from './utils'` |
| test_BuildInput.js | BuildInput.js | `import utils from './utils'` |
| test_CobraModel.js | CobraModel.js → dataStyles.js | `import * as utils from './utils'` |
| test_Draw.js | Draw.js → dataStyles.js | `import * as utils from './utils'` |
| test_utils.js | utils.js, dataStyles.js | `import * as utils from './utils'` |
| test_Builder.js | Builder.jsx (via ESM import d3Body) | TBD |
| test_main.js | main.js | TBD |
| test_Brush.js | Brush.js | TBD |

**Proposed fix**: Add explicit `.js` extensions to all extensionless relative imports in `src/*.js` and `src/*.jsx` files. This is:
- Required for Node.js native ESM correctness (all Node versions)
- A zero-behavior-change mechanical fix
- Comprehensive: fixes the issue for all current and future test file patterns

The ESM source files have ~60 extensionless relative imports across ~20 files. These all follow the pattern `from './ModuleName'` where `ModuleName` has no dot. A targeted sed/perl pass can add `.js` to all of them at once.

---

## Steps

### 1. Create the branch ✓

Branch: `phase2/js_build` (actual branch name differs slightly from plan)

### 2. Audit `src/tests/` import patterns ✓

Confirmed two styles. See Learning #6 for why the shim approach needed adjustment.

### 3. Update `package.json` ✓

**Actual devDependencies in place:**
```json
"@jupyter-widgets/base": "^1.1.10",
"chai": "^4.2.0",
"jsdom": "^15.1.1",
"mocha": "file:./src/tests/__mocks__/mocha-pkg",
"vite": "^6.0.0",
"vitest": "^3.0.0"
```
(Resolved to Vite 6.4.1 + Vitest 3.2.4)

### 4. Create the `mocha` shims ✓

Two shims are now in place:
- `src/tests/__mocks__/mocha.js` — ESM shim, used via `test.alias` for `import { describe } from 'mocha'`
- `src/tests/__mocks__/mocha-pkg/` — local CJS package, used via `require('mocha')` for CJS test files

### 5. Create `vite.config.js` ✓

Actual config (current state):
```js
import { defineConfig } from 'vite'
import { resolve } from 'path'
import { fileURLToPath } from 'url'
import pkg from './package.json'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  define: {
    ESCHER_VERSION: JSON.stringify(pkg.version)
  },
  build: {
    lib: {
      entry: resolve(__dirname, 'src/main.js'),
      name: 'escher',
      formats: ['umd'],
      fileName: () => 'escher.js'
    },
    rollupOptions: {
      external: ['@jupyter-widgets/base'],
      output: { exports: 'named' }
    },
    commonjsOptions: {
      include: [/node_modules/, /src\//],
      transformMixedEsModules: true
    },
    sourcemap: true
  },
  test: {
    include: ['src/tests/test_*.js'],
    environment: 'node',
    globals: true,
    css: false,
    alias: {
      mocha: resolve(__dirname, 'src/tests/__mocks__/mocha.js')
    }
  }
})
```

### 6. Fix source files for Rollup/ESM compatibility ✓

These changes were necessary for the build to work:

| File | Change |
|------|--------|
| `src/Builder.jsx` | `!!raw-loader!./Builder-embed.css` → `./Builder-embed.css?raw` |
| `src/completely.js` | `module.exports = function(...)` → `export default function(...)` |
| `src/main.js` | `export { default as dataStyles }` → `export * as dataStyles` |

### 7. Fix test infrastructure for Node 18+/Vitest compatibility ✓

| File | Change |
|------|--------|
| `src/tests/helpers/d3Body.js` | `global.navigator = ...` → `Object.defineProperty(...)` |
| `src/tests/test_CallbackManager.js` | `done()` callback → synchronous assertion |

### 8. Delete webpack config files ✓

`webpack.common.js`, `webpack.prod.js`, `webpack.dev.js`, `webpack.test.js` deleted via `git rm`.

### 9. Add `.js` extensions to extensionless relative imports ← NEXT

Fix the remaining 9 test failures (Learning #11). All extensionless relative `import`/`export` statements in `src/*.js` and `src/*.jsx` need explicit `.js` extensions.

Use a targeted perl/sed pass — something like:
```bash
find src -name "*.js" -o -name "*.jsx" | xargs perl -i -pe \
  "s/from '(\\.\\.\?\\/[^'.]*)'/from '\$1.js'/g"
```

This matches `from './ModuleName'` or `from '../ModuleName'` where the module name has no dot, and adds `.js`. Does NOT match paths that already have an extension (`.css`, `.js`, `.json`, `?raw`).

After applying, verify `yarn build` still passes (it should — Vite/Rollup handle `.js` extensions identically).

---

## Verification Gates

### Build gate ✓ PASSED

```
yarn build → dist/escher.js (375 kB), dist/escher.min.js
```
One non-fatal warning: `build.rotatenodes` typo in Behavior.js (pre-existing bug, Phase 3).

### Test gate — IN PROGRESS

Current: 10/19 test files pass, 88 tests pass.

| Test file | Status | Notes |
|-----------|--------|-------|
| test_SearchIndex.js | ✓ pass | 5 tests |
| test_CallbackManager.js | ✓ pass | 3 tests (was 2, fixed done() callback) |
| test_Scale.js | ✓ pass | 1 test |
| test_dataStyles.js | ✓ pass | 51 tests |
| test_Settings.js | ✓ pass | 1 test |
| test_UndoStack.js | ✓ pass | 2 tests |
| test_Behavior.js | ✓ pass | 6 tests |
| test_ZoomContainer.js | ✓ pass | 2 tests |
| test_KeyManager.js | ✓ pass | 16 tests |
| test_DataMenu.js | ✓ pass | 1 test |
| test_Map.js | ✗ fail | extensionless import (Learning #11) |
| test_Canvas.js | ✗ fail | extensionless import |
| test_BuildInput.js | ✗ fail | extensionless import |
| test_CobraModel.js | ✗ fail | extensionless import (via dataStyles) |
| test_Draw.js | ✗ fail | extensionless import (via dataStyles) |
| test_utils.js | ✗ fail | extensionless import (via dataStyles) |
| test_Builder.js | ✗ fail | TBD after extensionless fix |
| test_main.js | ✗ fail | TBD after extensionless fix |
| test_Brush.js | ✗ fail | TBD after extensionless fix |

---

## Files Changed

| File | Action |
|------|--------|
| `package.json` | Modified — webpack/babel removed, vite/vitest added, scripts updated |
| `vite.config.js` | Created |
| `src/tests/__mocks__/mocha.js` | Created — ESM mocha shim |
| `src/tests/__mocks__/mocha-pkg/package.json` | Created — CJS mocha shim package |
| `src/tests/__mocks__/mocha-pkg/index.js` | Created — CJS mocha shim implementation |
| `src/Builder.jsx` | Modified — raw-loader syntax → `?raw` |
| `src/completely.js` | Modified — `module.exports` → `export default` |
| `src/main.js` | Modified — `export { default as dataStyles }` → `export * as dataStyles` |
| `src/tests/helpers/d3Body.js` | Modified — `global.navigator` setter → `Object.defineProperty` |
| `src/tests/test_CallbackManager.js` | Modified — `done()` → synchronous assertion |
| `webpack.common.js` | Deleted |
| `webpack.prod.js` | Deleted |
| `webpack.dev.js` | Deleted |
| `webpack.test.js` | Deleted |
| `yarn.lock` | Replaced (regenerated) |
