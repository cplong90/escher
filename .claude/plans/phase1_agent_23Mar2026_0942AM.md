# Phase 1: Python Packaging Modernization — Agent Plan

**Date**: 2026-03-23
**Branch**: `phase-1/python_pkging`
**Status**: Complete — 22/22 tests passing, Python 3.13, `uv.lock` committed

---

## Objective

Replace `py/setup.py` with `py/pyproject.toml` (PEP 621), decouple the Python version from the JS build artifact, and establish a UV-based dev workflow. No behavior changes.

---

## Current State

- `py/setup.py` — ancient narrow pins, version pulled from `py/escher/static/package.json` at import time
- `py/escher/version.py` — reads `static/package.json` to set `__version__`, `__schema_version__`, `__map_model_version__`, `__post_version__`, `__full_version__`
- Version values in `static/package.json`: `version=1.7.3`, `schema_version=1-0-0`, `map_model_version=6`, `post_version=None`
- No `uv.lock`, no `pyproject.toml`

---

## Steps

### 1. Audit `version.py` callers before touching anything

Check what symbols from `version.py` are imported in `plots.py` and the test files:

```
grep -r "from.*version import\|import.*version" py/
```

Key symbols to track: `__version__`, `__schema_version__`, `__map_model_version__`, `__full_version__`, `__post_version__`, `package`.

### 2. Create `py/pyproject.toml`

Use `[build-system]` with `setuptools` and `[project]` (PEP 621).

```toml
# NOTE: If installing from source (not PyPI), run `yarn build && yarn copy` first
# to populate py/escher/static/ before `uv sync` or `pip install -e .`

[build-system]
requires = ["setuptools>=68", "wheel"]
build-backend = "setuptools.build_meta"

[project]
name = "escher"
version = "1.7.3"
description = "..."           # from package.json description
authors = [...]               # from package.json author
license = {text = "MIT"}
keywords = [...]              # from package.json keywords
classifiers = [
    "Development Status :: 5 - Production/Stable",
    "License :: OSI Approved :: MIT License",
    "Topic :: Scientific/Engineering",
    "Topic :: Scientific/Engineering :: Visualization",
    "Programming Language :: Python :: 3",
    "Operating System :: OS Independent",
]
requires-python = ">=3.8"
dependencies = [
    "Jinja2>=3.0",
    "jsonschema>=4.0",
    "pandas>=1.0",
    "cobra>=0.26",
]

[project.optional-dependencies]
dev = [
    "pytest>=7.0",
]
docs = [
    "sphinx>=5.0",
    "sphinx-rtd-theme>=1.0",
    "nbsphinx>=0.8",
]

[tool.setuptools.packages.find]
where = ["."]

[tool.setuptools.package-data]
"escher" = ["static/**/*", "templates/**/*"]
```

**Data files note**: The `data_files` in `setup.py` (nbextension registration) are not supported in PEP 621 `pyproject.toml` without a plugin. Since Phase 4 will retire the legacy nbextension entirely, skip `data_files` here — the extension registration (`escher.json`) was for Notebook classic and is already broken. If anything currently depends on it, it will be fixed in Phase 4 anyway.

### 3. Simplify `py/escher/version.py`

Replace the `package.json`-reading logic with `importlib.metadata`:

```python
from importlib.metadata import version, PackageNotFoundError

try:
    __version__ = version("escher")
except PackageNotFoundError:
    __version__ = "unknown"

# Map format constants — not tied to package version
__schema_version__ = "1-0-0"
__map_model_version__ = 6

# Aliases for backwards compatibility with any callers
__full_version__ = __version__
__post_version__ = None
```

Drop the `package` dict, `get_full_version()` helper, and the ReadTheDocs guard (no longer needed since we're not reading a file).

If callers use `package['author']` etc., those are metadata constants that can be inlined or removed — check in step 1. Note: `setup.py` itself uses `package['author']`, `package['homepage']`, `package['description']`, and `package['keywords']`, but those usages disappear when `setup.py` is deleted. The only risk is if `plots.py` or tests import `package` from `version.py` — confirm the grep result is clean before dropping the `package` dict.

### 4. Delete `py/setup.py`

Only after `pyproject.toml` is in place and `uv sync` works.

### 5. Run `uv lock`

```bash
cd py && uv lock
```

Commit `uv.lock` to the repo.

---

## Risk Notes

- `__schema_version__` and `__map_model_version__` are used by `plots.py` to stamp map JSON. Hardcoding them as static strings is correct — they are map format constants, not package version metadata.
- The `data_files` drop (nbextension static assets) is safe: the extension is already broken and Phase 4 replaces it.
- `cobra>=0.26` lower bound: the old pin was `>=0.5.0` with no upper cap — `0.26` is a safe modern lower bound. Verify against the test suite.

---

## Verification Gate

```bash
cd py
uv sync
uv run pytest
```

All existing Python tests pass. No JS tooling invoked.

---

## Files Changed

| File | Action |
|------|--------|
| `py/pyproject.toml` | Create |
| `py/escher/version.py` | Simplify |
| `py/setup.py` | Delete |
| `py/uv.lock` | Create (generated) |
