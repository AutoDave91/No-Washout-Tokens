# No Washout Tokens — Design

## Intent & Why
Prevent multiple overlapping light sources (and intense colored lighting animations) from washing out or over-tinting artwork in Foundry VTT **v13 and v14** — especially actor tokens — while preserving **all** native Foundry rendering features and options (Dynamic Token Rings, overhead tiles/roofs, occlusion, weather, fog of war, animated tokens, custom token shaders, and v14 Scene Levels).

The module is client-side only, opt-in (`enabled: false` by default), dependency-free, and uses dynamic hook registration so clients who leave it disabled incur zero runtime overhead.

## Goals, Non-Goals & Anti-Goals
- **Goals:**
  - Stop overlapping lights from stacking into blown-out highlights or bleached token art.
  - Give each player live, client-side maximum caps for light coloration intensity, peak luminance, and color saturation (helpful during bright/multicolored lighting animations).
  - Leave all scene, ambient light, and token `Document` data completely unmodified.
  - Keep every native Foundry canvas feature working normally with zero token cloning or layer hijacking.
  - Support Foundry VTT **v13 and v14** (`minimum: "13"`, `verified: "14"`).
- **Non-Goals:**
  - Modifying scene lighting documents, GM lighting setups, or other players' views.
  - Exempting tokens completely from single colored lights while leaving the map under them fully tinted (the module caps light/coloration across the lit canvas pass instead of splitting tokens out of `canvas.primary`).
  - Adding external dependencies (`libWrapper`, build tools, bundlers).
- **Anti-Goals (would make this a failure even if it technically worked):**
  - Drawing tokens above overhead tiles, roofs, or weather effects.
  - Breaking Dynamic Token Rings or custom token shader modules.
  - Leaving hooks, filters, or modified blend modes active after toggling `enabled` off.
  - Requiring a full canvas reload or browser refresh to toggle settings.

## Constraints
- **Versions:** Foundry VTT v13 (minimum) and v14 (verified).
- **No external dependencies:** Pure ES module (`scripts/main.js`), zero `libWrapper`.
- **Repository contents:** `module.json`, `scripts/main.js`, `README.md`, `.gitignore`, `LICENSE` (MIT). *(This design doc lives under `docs/superpowers/specs/` and can be excluded from release zips.)*
- **No live Foundry runtime in this workspace:** Implementation must use clean, defensive v13/v14 API access (`canvas.effects?.coloration`, `canvas.effects?.illumination`, namespaced Foundry filter classes with safe fallbacks) and ship with a quick in-game verification checklist.

## Approaches Considered
1. **Cap the lighting layers directly on the GPU — *Chosen***
   - Leaves tokens untouched inside `canvas.primary` and applies a tiny, reversible GPU clamp filter (plus optional non-stacking blend mode) to `canvas.effects.coloration` and `canvas.effects.illumination`.
   - *Pros:* Preserves 100% of Foundry features (Dynamic Token Rings, roofs/occlusion, weather, animations, shaders, v14 Scene Levels). Runs every frame on the GPU automatically, so animated lights of any color stay capped without JS loops.
   - *Trade-off:* Affects the lit scene uniformly (map + tokens together) rather than tokens exclusively.
2. **Token-only overlay sprite above `canvas.effects` (original Gemini prompt)**
   - Hides `token.mesh.renderable` and mirrors token textures into `canvas.interface` with manually computed neutral dimming.
   - *Pros:* Keeps map lighting untouched while removing tint strictly from token art.
   - *Cons:* Draws tokens on top of roofs/overhead tiles/weather, breaks Dynamic Token Rings and custom token shaders, and requires fragile manual lighting/movement sync across v13–v14.
3. **Token-silhouette mask punched into `canvas.effects.coloration` *(ruled out)***
   - Masks out coloration over token footprints.
   - *Cons:* Punches un-tinted holes through overhead tiles and roofs whenever a token stands underneath them.

## Decided Design

### 1. Client-Scoped Settings (registered in `init`, all `scope: "client"`, `config: true`)
| Key | Type | Default | Range / Step | Purpose |
|---|---|---|---|---|
| `enabled` | Boolean | `false` | — | Enables/disables dynamic hooks, GPU filters, and non-stacking blending live. |
| `preventStacking` | Boolean | `true` | — | Switches compatible overlapping coloration light meshes away from harsh additive stacking so multiple lights don't compound toward whiteout (with safe fallback if unsupported by the active renderer). |
| `maxColorIntensity` | Number | `0.65` | `0.0`–`1.0` / `0.05` | Caps peak colored light intensity (RGB/alpha ceiling) on `canvas.effects.coloration`, keeping animated color spikes in check. `0.0` removes colored tint completely. |
| `maxLuminosity` | Number | `1.0` | `0.0`–`1.0` / `0.05` | Caps peak brightness on `canvas.effects.illumination` to rein in overexposed highlights without altering darkness/dim light floors. |
| `maxSaturation` | Number | `1.0` | `0.0`–`1.0` / `0.05` | Caps peak color saturation on `canvas.effects.coloration` (at `1.0` no saturation clamp is applied; lowering tames neon/garish animated light colors). |

Changing any numeric setting while enabled updates the active filter uniforms directly (instant GPU feedback, no canvas reload).

### 2. Zero-Overhead Dynamic Hooks
- Only `Hooks.once("init", ...)` runs unconditionally (to register settings and call `enableHooks()` only if `enabled` is already `true`).
- An `activeHooks` `Map` tracks all runtime hook IDs (`canvasReady`, `lightingRefresh`, `canvasTearDown`).
- `disableHooks()` calls `Hooks.off(name, id)` for every tracked entry and clears the map.
- Disabling `enabled` removes attached filters, restores any original blend modes saved in a `WeakMap`, calls `disableHooks()`, and triggers no canvas reload.

### 3. GPU Clamp Filter & Non-Stacking Blending
- **Filter class:** Single lightweight `AbstractBaseFilter`-compatible fragment filter (with safe fallback to `PIXI.Filter`) attached to `canvas.effects.coloration` (and a luminance-cap instance on `canvas.effects.illumination` only when `maxLuminosity < 1.0`, avoiding unnecessary passes at default).
- **Coloration shader math:**
  - Converts linear/premultiplied RGB to un-premultiplied RGB safely when `alpha > 0.0`.
  - Optionally caps saturation toward the pixel's luminance (`dot(rgb, vec3(0.2126, 0.7152, 0.0722))`) based on `uMaxSaturation`.
  - Caps peak channel intensity via soft/hard clamp (`max(r, max(g, b))` scaled down proportionally to `uMaxIntensity` so hues don't clip and shift toward yellow/cyan/magenta!).
  - Re-premultiplies alpha before output.
- **Illumination shader math:**
  - Scales brightness down proportionally if peak channel exceeds `uMaxLuminosity`, preserving hues and leaving dim/dark areas untouched.
- **Non-stacking mode (`preventStacking`):**
  - Inspects coloration light meshes cleanly during `canvasReady` and `lightingRefresh`, saves each mesh's original `blendMode` in a `WeakMap`, and switches additive coloration meshes to a non-stacking mode when supported (restoring originals cleanly when toggled off).
  - Never assumes undocumented internal properties blindly; guards every lookup with optional chaining so v13 and v14 variations degrade gracefully to the GPU clamp filter.

### 4. Files & GitHub Readiness
- `module.json` — id `no-washout-tokens`, version `1.0.0`, `compatibility: { "minimum": "13", "verified": "14" }`, placeholder `url`/`manifest`/`download` with `YOUR_USERNAME`.
- `scripts/main.js` — dependency-free ES module implementing settings, dynamic hooks, filters, and non-stacking blend helper.
- `README.md` — what it does, why it preserves Foundry features, zero-overhead note, installation (manual + manifest URL), `YOUR_USERNAME` reminder, all 5 client settings, and a short v13/v14 in-game verification checklist.
- `.gitignore` — `.DS_Store`, `Thumbs.db`, `.vscode/`, `node_modules/`, `*.zip`.
- `LICENSE` — MIT.

## Left to the Builder
- Exact PixiJS v7/v8 / Foundry v13–v14 filter class resolution helper (`foundry.canvas.rendering.filters.AbstractBaseFilter` vs fallback `PIXI.Filter`) and uniform binding syntax (supporting both `uniforms` object and v8-style `resources` only if needed — keep it minimal and clear).
- Exact blend-mode constant check across PixiJS versions when applying `preventStacking`.
- Code structure/organization inside the single `scripts/main.js` file (keeping it concise, readable, and easy to inspect).
- Choosing the copyright year/holder placeholder in `LICENSE`.
