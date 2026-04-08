# Phase 2: JS Build System Modernization — Agent Plan

**Date**: 2026-03-23
**Branch**: `phase2/js_build`
**Status**: COMPLETE — build gate PASSED, test gate PASSED (19/19 suites)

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

**11. RESOLVED: CJS test files `require()` ESM source files → extensionless imports fail on Node 25**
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

**Caution**: The regex `[^'.]+` stops at the first dot, so imports like `./Builder-embed.css?raw` are untouched. But `.jsx` file imports (e.g. `./Builder`) get `.js` appended, becoming `./Builder.js` — which breaks the build since the file is `Builder.jsx`. Fix: run a second pass to replace `./SomeName.js` with `./SomeName.jsx` for all files that exist as `.jsx`. See Step 9 for the exact commands used.

**12. `mousetrap` IIFE crashes in Node when `window` is not defined globally**
`mousetrap.js` does `window.Mousetrap = Mousetrap` (using the bare global `window`, not the IIFE parameter `win`). In Node, `window` is not defined as a global, so this line throws — and `module.exports = Mousetrap` is never reached. `require('mousetrap')` returns `{}`, so `new Mousetrap()` fails with "not a constructor."

Fix: add `setupFiles: ['./src/tests/helpers/d3Body.js']` to the Vitest test config. d3Body sets `global.window` before any test module loads, so mousetrap's IIFE finds `window` defined. This also eliminates the need to import d3Body in test_main.js.

**13. `mocha-pkg` shim: `it.skip` and `describe.skip` are not forwarded**
The original mocha-pkg shim wrapped `it` as `(...args) => globalThis.it(...args)` — a plain arrow function. Arrow functions have no `.skip` property. Any test file using `it.skip(...)` gets "is not a function."

Fix: use named proxy functions with explicit `.skip` and `.only` properties:
```js
function makeProxy (name) {
  function proxy (...args) { return globalThis[name](...args) }
  proxy.skip = function (...args) { return globalThis[name].skip(...args) }
  proxy.only = function (...args) { return globalThis[name].only(...args) }
  return proxy
}
```

**Important**: `mocha-pkg` is installed as a `file:` package. Yarn copies the source into `node_modules/mocha/` at install time — it is NOT symlinked. Changes to `src/tests/__mocks__/mocha-pkg/index.js` require a `yarn install` to take effect in `node_modules/mocha/index.js`.

**14. Three test files had no test suites: `test_Brush.js`, `test_BuildInput.js`, `test_Canvas.js`**
`test_Brush.js` had all tests commented out ("waiting on fix for d3 + jsdom issue"). `test_BuildInput.js` and `test_Canvas.js` were one-line stubs (`var X = require('../X')`). Vitest (unlike mocha) requires at least one `it`/`test` call per file, even inside a `describe`. Empty `describe` blocks also fail with "No test found in suite."

Fix: added a minimal `describe` + `it.skip` placeholder to each file. This required the Learning #13 mocha-pkg shim fix as well.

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

### 9. Add `.js` extensions to extensionless relative imports ✓

Fix the remaining 9 test failures (Learning #11). All extensionless relative `import`/`export` statements in `src/*.js` and `src/*.jsx` need explicit `.js` extensions.

**Scope**: 90 instances across 30 files (60 in `.js`, 30 in `.jsx`).

**Do not use an inline perl one-liner** — the shell quoting required to pass `?` as an unescaped quantifier (not a literal) inside a bash double-quoted string is error-prone. The previous plan's regex was bugged: `\?` in a bash double-quoted string passes through as the two characters `\?`, which perl interprets as a literal question mark rather than the optional quantifier. The pattern `\.\.\?\/` would match the string `..?/` — which doesn't exist in this codebase — and silently fix nothing.

Instead, write the perl script to a file first:

```bash
cat > fix-extensions.pl << 'EOF'
s/from '(\.\.?\/[^'.]+)'/from '$1.js'/g;
s/from "(\.\.?\/[^".]+)"/from "$1.js"/g;
EOF

find src \( -name "*.js" -o -name "*.jsx" \) | xargs perl -i -p fix-extensions.pl
rm fix-extensions.pl
```

The regex `\.\.?\/` matches `./` (dot-slash) and `../` (dot-dot-slash) — the `?` is an optional quantifier on the second dot. `[^'.]+` (one or more non-quote, non-dot characters) stops before any existing extension like `.css` or `.json`, preventing false matches on `./Builder-embed.css?raw` and similar.

After applying:
1. Verify `yarn build` still passes — Vite/Rollup resolve `.js`-extended imports identically
2. Run `yarn test` and confirm the 9 failing suites now pass

---

## Verification Gates

### Build gate ✓ PASSED

```
yarn build → dist/escher.js (375 kB), dist/escher.min.js
```
One non-fatal warning: `build.rotatenodes` typo in Behavior.js (pre-existing bug, Phase 3).

### Test gate ✓ PASSED

19/19 test suites pass (3 are pending/skipped stubs). 159 tests pass, 3 skipped.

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
| test_Map.js | ✓ pass | 17 tests (fixed: extensionless + mousetrap/setupFiles) |
| test_Canvas.js | ✓ pass | 0 tests (stub, 1 skipped — no tests existed) |
| test_BuildInput.js | ✓ pass | 0 tests (stub, 1 skipped — no tests existed) |
| test_CobraModel.js | ✓ pass | 4 tests |
| test_Draw.js | ✓ pass | 1 test |
| test_utils.js | ✓ pass | 34 tests |
| test_Builder.js | ✓ pass | 11 tests |
| test_main.js | ✓ pass | 4 tests |
| test_Brush.js | ✓ pass | 0 tests (stub, 1 skipped — tests commented out pending d3/jsdom fix) |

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
| `src/tests/__mocks__/mocha-pkg/index.js` | Modified — added `.skip`/`.only` forwarding on `it` and `describe` proxies |
| `src/tests/test_Brush.js` | Modified — added `describe`+`it.skip` placeholder (tests previously commented out) |
| `src/tests/test_BuildInput.js` | Modified — added `describe`+`it.skip` placeholder (was a one-line stub) |
| `src/tests/test_Canvas.js` | Modified — added `describe`+`it.skip` placeholder (was a one-line stub) |
| `src/*.js`, `src/*.jsx` | Modified — all extensionless relative imports got explicit `.js`/`.jsx` extensions (~30 files) |
| `webpack.common.js` | Deleted |
| `webpack.prod.js` | Deleted |
| `webpack.dev.js` | Deleted |
| `webpack.test.js` | Deleted |
| `yarn.lock` | Replaced (regenerated) |
