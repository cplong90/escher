Here is a concise, technical brief formatted specifically for a senior engineer looking to fork and modernize the Escher codebase.

---

# Escher Webtool Bug Report & Modernization Brief

**Feature:** UI Node Merging (Drag-and-Drop)
**Status:** Broken across all modern browser environments.

### 1. Desired Behavior

Escher maps frequently generate duplicate metabolite nodes when adding new reactions. To clean up the map, the UI should allow a user to click, drag, and drop one metabolite node directly onto another identical metabolite node (matching BiGG ID and compartment). Upon releasing the mouse (`mouseup` / `dragend`), the application should detect the coordinate overlap, merge the two entities into a single node, and reroute the connected reaction edges accordingly.

### 2. Identified Issues & Symptoms

* **Silent Failure:** Dragging one node over a valid target node does not trigger the merge logic. The dragged node simply drops in place on top of the target.
* **Environment Agnostic:** This bug is present in the official Escher web application, local Python/Jupyter-generated standalone HTML files, and modern reactive notebooks (Marimo).
* **Version Agnostic:** We tested generating the map using the modern Python backend (1.8.1) while explicitly patching the HTML to fetch the older `escher-vis@1.7.3` JavaScript bundle via CDN (prompted by a user report in OpenCOBRA issue #22 claiming 1.8 broke the feature). **The 1.7.3 downgrade did not fix the issue**, ruling out a simple 1.8.x regression.

### 3. Diagnosis: Frontend Software Rot

The issue lies entirely in the JavaScript frontend, specifically the intersection of legacy D3.js event listeners and modern browser rendering engines (Chrome, Safari, Firefox).

* **The Root Cause:** Browsers have heavily aggressively shifted away from legacy `MouseEvent` APIs in favor of unified `PointerEvent` APIs (for touch/stylus compatibility). Escher is built on a very old version of D3.js. The D3 behavior responsible for the drop event is either having its `mouseup` swallowed by the browser, or the coordinate system math used to calculate the overlap (SVG intersection) is failing in modern DOM layouts.
* **What is *Not* Broken:** The Python backend is fully functional. The data models, BiGG ID lookups, and HTML string generation work perfectly.

### 4. Next Steps for Modernization (The "Fork" Roadmap)

If an engineer is stepping in to modernize this, the roadmap should look like this:

1. **Build Tooling Overhaul (The Hardest Part):** The repository relies on severely outdated NPM packages, Webpack configs, and Babel loaders. Simply getting `npm install` and `npm run build` to compile the `escher.js` bundle on a modern OS without critical vulnerability failures will be the first major hurdle.
2. **Locate the Drag Behavior:** Investigate the D3 event bindings, likely located in `src/Behavior.js`, `src/Map.js`, or the node-drawing logic.
3. **Refactor the Drop Logic:** * Determine if the `dragend` event is actually firing.
* If it is firing, fix the collision detection. A modern, brute-force fallback is to use `document.elementFromPoint(x, y)` on the drop coordinates to manually check if the mouse is hovering over a valid SVG target node, bypassing D3's internal coordinate math.


4. **Long-term:** Upgrading D3.js to a modern version (v7) would future-proof the tool, but given how deeply D3 binds to Escher's SVG generation, this would effectively require rewriting the entire rendering engine.

---

This brief should give any frontend or full-stack engineer exactly what they need to know before they clone the repo. It highlights the exact blast radius of the bug and saves them from wasting time debugging the Python package!