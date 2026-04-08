[![PyPi](https://img.shields.io/pypi/v/escher.svg)](https://pypi.python.org/pypi/Escher)
[![MIT](https://img.shields.io/pypi/l/escher.svg?color=blueviolet)](https://github.com/zakandrewking/escher/blob/master/LICENSE)

# Escher

Escher is a web-based tool to build, view, share, and embed metabolic maps. The
easiest way to use Escher is to browse or build maps on the
[Escher website](http://escher.github.io/).

Visit the [documentation](http://escher.readthedocs.org/) to get started with
Escher and explore the API.

You can help support Escher by citing our publication when you use Escher or
EscherConverter:

Zachary A. King, Andreas Dräger, Ali Ebrahim, Nikolaus Sonnenschein, Nathan
E. Lewis, and Bernhard O. Palsson (2015) *Escher: A web application for
building, sharing, and embedding data-rich visualizations of biological
pathways*, PLOS Computational Biology 11(8):
e1004321. doi:[10.1371/journal.pcbi.1004321](http://dx.doi.org/10.1371/journal.pcbi.1004321)

## Installation

```bash
pip install escher
```

No Jupyter extensions to install. Escher uses [anywidget](https://anywidget.dev)
and works out of the box in JupyterLab 4, Jupyter Notebook, VS Code, Cursor,
Google Colab, and Marimo.

## Basic usage

```python
import escher

# Display a map in a notebook
builder = escher.Builder(map_name='e_coli_core')
builder  # renders the interactive map

# Load flux data
builder.reaction_data = {'PFK': 1.5, 'PYK': 0.8}

# React to map clicks in Python
builder.observe(lambda change: print(change['new']), names='selected_reaction')
```

To overlay flux from a COBRApy model:

```python
import cobra
import escher

model = cobra.io.load_model('textbook')
solution = model.optimize()

builder = escher.Builder(
    map_name='e_coli_core',
    model=model,
    reaction_data=solution.fluxes.to_dict(),
)
builder
```

## Building and testing from source

### Requirements

- [Node.js](https://nodejs.org) 18+
- [Yarn](https://yarnpkg.com) (classic / v1)
- Python 3.8+
- [uv](https://github.com/astral-sh/uv)

### JavaScript

```bash
yarn install          # install dependencies
yarn build            # produce dist/escher.js and dist/escher-widget.js
yarn test             # run JS tests
yarn copy             # copy build artifacts to py/escher/static/
```

Escher uses [Vite](https://vitejs.dev) to manage the build process. For live
development:

```bash
yarn watch            # rebuild on source changes
yarn start            # start the Vite dev server
```

### Python

The JS build artifacts must be copied to `py/escher/static/` before installing
the Python package from source. If you just ran `yarn copy` above, you're ready:

```bash
cd py
uv sync --extra dev   # install package and dev dependencies
uv run pytest         # run Python tests
```

### Full clean build

From the repo root:

```bash
yarn install && yarn build && yarn copy
cd py && uv sync --extra dev && uv run pytest
```

## Docs

```bash
cd docs
./build_docs
cd _build/html
python -m http.server
```
