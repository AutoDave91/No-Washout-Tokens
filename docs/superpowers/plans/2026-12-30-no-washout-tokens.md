# No Washout Tokens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a complete, GitHub-ready, dependency-free Foundry VTT v13–v14 module (`no-washout-tokens`) that stops overlapping light sources and intense colored animations from washing out artwork while preserving all native Foundry rendering features.

**Architecture:** Pure client-side ES module (`scripts/main.js`) with zero external dependencies and dynamic hook registration (`enabled: false` by default). When enabled, it attaches lightweight GPU clamp filters (extending Foundry's `AbstractBaseFilter` with a `PIXI.Filter` fallback) to `canvas.effects.coloration` and (only when `maxLuminosity < 1.0`) `canvas.effects.illumination`, and optionally switches additive coloration meshes to non-stacking blending while recording originals in a `WeakMap` for instant, reload-free teardown.

**Tech Stack:** JavaScript (ES Modules), Foundry VTT v13/v14 API (PixiJS v7 / forward-compatible v8 guards), GLSL fragment shaders, Node v22 built-in test runner (`node --test`).

**Spec:** [docs/superpowers/specs/2026-12-30-no-washout-tokens-design.md](../specs/2026-12-30-no-washout-tokens-design.md)

## Global Constraints
- Compatibility: Foundry VTT `minimum: "13"`, `verified: "14"`.
- Module id: `"no-washout-tokens"`, title: `"No Washout Tokens"`, version: `"1.0.0"`.
- Dependency-free ES module (`scripts/main.js`), zero `libWrapper`, zero build step/bundler.
- Opt-in by default (`enabled: false`, `scope: "client"`, `config: true`) with dynamic hook registration (`activeHooks` `Map`).
- Never modify scene, ambient light, or token `Document` data, and never touch `token.mesh.renderable` or create overlay token sprites.
- GitHub-ready files in repo root: `module.json`, `scripts/main.js`, `README.md`, `.gitignore`, `LICENSE` (MIT).
- All `module.json` release URLs use `YOUR_USERNAME` placeholder, with a reminder in `README.md`.
- Toggling settings updates live without requiring a canvas reload.

## Review Focus
1. **Valid premultiplied alpha without hue shift or squared attenuation:** When `maxColorIntensity` caps a bright coloration pixel `(0.8, 0.4, 0.2, 0.8)` to `0.4`, the output must scale RGB and alpha proportionally to `(0.4, 0.2, 0.1, 0.4)` — not square the attenuation or clip individual RGB channels.
2. **Zero-alpha / near-black pixels in shaders:** A pixel with `alpha = 0` must never produce `NaN`/`Infinity` from un-premultiply division, and `maxColorIntensity = 0.0` must cleanly output `(0, 0, 0, 0)`.
3. **Coexisting with Foundry and other modules' filters:** Attaching our filter must preserve existing entries in `layer.filters` (`[...existing, filter]`), and tearing down must remove **only** our filter instance (leaving other filters intact).
4. **Partial or changed v13/v14 canvas shapes & missing blend modes:** If `canvas.effects.coloration`, `meshes.children`, `lightSources`, or `MAX_COLOR`/`LIGHTEN` are absent, hooks must degrade cleanly with no thrown exceptions.
5. **Illumination filter skipped at default:** When `maxLuminosity === 1.0`, no filter should be attached to `canvas.effects.illumination`, avoiding an unnecessary full-screen GPU pass at default settings.

---

### Task 1: Project Metadata & GitHub-Ready Files

**Files:**
- Create: `module.json`
- Create: `.gitignore`
- Create: `LICENSE`
- Create: `README.md`

**Interfaces:**
- Produces: Valid `module.json` referencing `esmodules: ["scripts/main.js"]` with `compatibility: { minimum: "13", verified: "14" }`.

- [ ] **Step 1: Create `module.json`**
  Write the manifest with `"id": "no-washout-tokens"`, `"title": "No Washout Tokens"`, `"version": "1.0.0"`, description matching the GPU lighting-cap design, `"compatibility": { "minimum": "13", "verified": "14" }`, `"esmodules": ["scripts/main.js"]`, and `YOUR_USERNAME` placeholder GitHub `"url"`, `"manifest"`, and `"download"` fields.
- [ ] **Step 2: Create `.gitignore` and `LICENSE`**
  - `.gitignore`: ignore `.DS_Store`, `Thumbs.db`, `.vscode/`, `node_modules/`, `*.zip`.
  - `LICENSE`: standard MIT license (`2026 YOUR_NAME`).
- [ ] **Step 3: Create `README.md`**
  Include: overview (why it fixes overlapping light washout and intense colored animations without sacrificing Dynamic Token Rings, overhead tiles/roofs, occlusion, weather, shaders, or v14 Scene Levels), zero-overhead opt-in performance note, manual & manifest URL installation instructions, `YOUR_USERNAME` reminder, table of all 5 client settings (`enabled`, `preventStacking`, `maxColorIntensity`, `maxLuminosity`, `maxSaturation`), and a concise v13/v14 in-game verification checklist with a 1-line console probe.
- [ ] **Step 4: Validate `module.json` parses cleanly and contains required fields**
  Run: `node -e "const m = JSON.parse(require('fs').readFileSync('module.json','utf8')); console.log(m.id, m.compatibility, m.esmodules)"`
  Expected: `no-washout-tokens { minimum: '13', verified: '14' } [ 'scripts/main.js' ]`

---

### Task 2: Core Module (`scripts/main.js`) with TDD

**Files:**
- Create: `tests/no-washout.test.mjs`
- Create: `scripts/main.js`

**Interfaces:**
- Produces from `scripts/main.js`:
  - `MODULE_ID` (`"no-washout-tokens"`)
  - `SETTINGS` (setting definitions array/object matching all 5 spec keys, types, ranges, steps, defaults)
  - `COLORATION_FRAGMENT_SHADER`, `ILLUMINATION_FRAGMENT_SHADER` (GLSL strings)
  - `clampColorRGBA(r, g, b, a, maxIntensity, maxSaturation)` (JS mirror of coloration shader math for exact unit testing)
  - `clampLuminanceRGBA(r, g, b, a, maxLuminosity)` (JS mirror of illumination shader math)
  - `resolveFilterBase(globalScope)` (prefers `foundry.canvas.rendering.filters.AbstractBaseFilter`, falls back to `PIXI.Filter`)
  - `isAdditiveBlendMode(mode, blendModes)`
  - `resolveNonStackingBlendMode(blendModes)`
  - `createController(deps)` (testable controller encapsulating `activeHooks` `Map`, `originalBlendModes` `WeakMap`, `enableHooks`, `disableHooks`, `applyEffects`, `teardownEffects`, `updateUniforms`, `registerSettings`, `handleInit`)
- Safe module load in Node: `Hooks.once("init", ...)` runs only when `typeof Hooks !== "undefined"`.

- [ ] **Step 1: Write failing unit tests in `tests/no-washout.test.mjs`**
  Cover:
  1. Settings metadata matches spec (`enabled: false`, `preventStacking: true`, `maxColorIntensity: 0.65`, `maxLuminosity: 1.0`, `maxSaturation: 1.0`, all `scope: "client"`, `config: true`, exact min/max/step).
  2. `clampColorRGBA` premultiplied alpha cap: `(0.8, 0.4, 0.2, 0.8)` with `maxIntensity=0.4, maxSaturation=1.0` → `(0.4, 0.2, 0.1, 0.4)` (no squaring, no hue shift).
  3. `clampColorRGBA` zero alpha `(0, 0, 0, 0)` → `(0, 0, 0, 0)` (no NaN); `maxIntensity=0.0` → `(0, 0, 0, 0)`; `maxSaturation=0.0` turns pure red `(1, 0, 0, 1)` grayscale `(0.2126, 0.2126, 0.2126, 1)`.
  4. `clampLuminanceRGBA` leaves dim pixels (`peak <= maxLuminosity`) untouched and scales brighter pixels proportionally without shifting hue.
  5. `resolveFilterBase` prefers `foundry.canvas.rendering.filters.AbstractBaseFilter` over `PIXI.Filter`, falls back to `PIXI.Filter`, returns `null` if neither exists.
  6. `isAdditiveBlendMode` & `resolveNonStackingBlendMode` recognize Pixi v7 numeric constants (`ADD`, `ADD_NPM`, `SCREEN`, `MAX_COLOR`, `LIGHTEN`) and string constants (`"add"`, `"add-npm"`, `"screen"`, `"max"`, `"lighten"`), returning `null` if no non-stacking mode exists.
  7. Dynamic hooks: `handleInit()` with `enabled: false` registers **zero** runtime hooks and attaches **no** filters; toggling `enabled` to `true` enables `canvasReady`, `lightingRefresh`, `canvasTearDown`, applies coloration filter, skips illumination filter when `maxLuminosity === 1.0`, and preserves existing `layer.filters` entries.
  8. Live setting updates: changing `maxColorIntensity` / `maxSaturation` updates filter uniforms directly; lowering `maxLuminosity` below `1.0` attaches illumination filter; raising it back to `1.0` detaches it.
  9. Non-stacking blend mode save/restore: `preventStacking: true` switches additive coloration meshes (both `coloration.meshes.children` and `lightSources` coloration meshes), skips non-additive meshes, and toggling `preventStacking: false` or `enabled: false` restores every original `blendMode` from the `WeakMap`.
  10. Graceful degradation: calling `applyEffects()` / `teardownEffects()` with missing `canvas`, missing `canvas.effects.coloration`, missing `meshes`, missing `lightSources`, or missing non-stacking blend mode does not throw.
  11. Teardown removes only our filter instances from `layer.filters`, preserves other modules' filters, calls `Hooks.off` for every registered hook, and clears `activeHooks`.
- [ ] **Step 2: Run tests to verify they fail**
  Run: `node --test tests/no-washout.test.mjs`
  Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `scripts/main.js`).
- [ ] **Step 3: Implement `scripts/main.js`**
  Implement all exported helpers, GLSL shaders (`COLORATION_FRAGMENT_SHADER`, `ILLUMINATION_FRAGMENT_SHADER`), `createClampFilter` supporting both `AbstractBaseFilter.create()` and `new PIXI.Filter()`, `createController`, and guarded Foundry `Hooks.once("init", ...)`.
- [ ] **Step 4: Run tests to verify they pass**
  Run: `node --test tests/no-washout.test.mjs`
  Expected: All tests PASS.

---

### Task 3: Final Verification & Repository Readiness Check

**Files:**
- Verify: `module.json`, `scripts/main.js`, `README.md`, `.gitignore`, `LICENSE`, `tests/no-washout.test.mjs`

- [ ] **Step 1: Run full automated checks**
  Run: `node --check scripts/main.js; node --test tests/no-washout.test.mjs; Get-ChildItem -Force`
  Expected: Zero syntax errors, all tests passing, all required files present.
- [ ] **Step 2: Check code against spec & Review Focus**
  Confirm: no references to `token.mesh.renderable`, `libWrapper`, `noWashoutTokens`, or Foundry v12-only compatibility claims; all 5 settings present with exact defaults/ranges; GLSL shaders contain no division-by-zero risks (`a > 0.0001`, `sat > 0.0001`, `peak > 0.0001`).
- [ ] **Step 3: Summarize results and in-game test steps for the user**
  Provide a crisp summary of all created files, test results, and the quick v13/v14 Foundry test-world checklist.
