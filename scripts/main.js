export const MODULE_ID = "no-washout-tokens";

export const SETTINGS = Object.freeze([
  {
    key: "enabled",
    name: "Enable No Washout Tokens",
    hint: "Client-side opt-in. Uses dynamic hook registration so disabling incurs zero runtime overhead. Takes effect immediately without reloading.",
    scope: "client",
    config: true,
    type: Boolean,
    default: false
  },
  {
    key: "preventStacking",
    name: "Prevent Light Stacking",
    hint: "Switches compatible additive coloration light meshes to non-stacking blending (MAX_COLOR / LIGHTEN) so overlapping lights do not compound into whiteout.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  },
  {
    key: "maxColorIntensity",
    name: "Max Color Intensity",
    hint: "Caps peak colored light intensity (proportional RGB/alpha scaling so hues stay true). Set to 0.0 to remove colored tinting completely.",
    scope: "client",
    config: true,
    type: Number,
    range: { min: 0.0, max: 1.0, step: 0.05 },
    default: 0.65
  },
  {
    key: "maxLuminosity",
    name: "Max Luminosity",
    hint: "Caps peak brightness on the illumination pass without changing dim light or darkness. At 1.0, no illumination filter is attached.",
    scope: "client",
    config: true,
    type: Number,
    range: { min: 0.0, max: 1.0, step: 0.05 },
    default: 1.0
  },
  {
    key: "maxSaturation",
    name: "Max Color Saturation",
    hint: "Caps peak saturation on colored lights and animations. At 1.0, no saturation clamp is applied; lower values tame harsh neon hues.",
    scope: "client",
    config: true,
    type: Number,
    range: { min: 0.0, max: 1.0, step: 0.05 },
    default: 1.0
  }
]);

export const COLORATION_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform float uMaxIntensity;
uniform float uMaxSaturation;

void main() {
  vec4 c = texture2D(uSampler, vTextureCoord);
  if (c.a <= 0.0001 || uMaxIntensity <= 0.0001) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 rgb = c.rgb / c.a;

  if (uMaxSaturation < 1.0) {
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    float mx = max(rgb.r, max(rgb.g, rgb.b));
    float mn = min(rgb.r, min(rgb.g, rgb.b));
    float sat = mx > 0.0001 ? (mx - mn) / mx : 0.0;
    if (sat > uMaxSaturation && sat > 0.0001) {
      float satScale = uMaxSaturation / sat;
      rgb = clamp(mix(vec3(luma), rgb, satScale), 0.0, 1.0);
    }
  }

  vec3 outRgb = rgb * c.a;
  float outA = c.a;
  float peak = max(outRgb.r, max(outRgb.g, outRgb.b));
  if (peak > uMaxIntensity && peak > 0.0001) {
    float scale = uMaxIntensity / peak;
    outRgb *= scale;
    outA *= scale;
  }

  gl_FragColor = vec4(outRgb, outA);
}
`;

export const ILLUMINATION_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform float uMaxLuminosity;

void main() {
  vec4 c = texture2D(uSampler, vTextureCoord);
  float peak = max(c.r, max(c.g, c.b));
  if (peak > uMaxLuminosity && peak > 0.0001) {
    c.rgb *= uMaxLuminosity / peak;
  }
  gl_FragColor = c;
}
`;

function clamp01(value) {
  return Math.max(0.0, Math.min(1.0, value));
}

export function clampColorRGBA(r, g, b, a, maxIntensity, maxSaturation) {
  if (a <= 0.0001 || maxIntensity <= 0.0001) return [0, 0, 0, 0];

  let nr = r / a;
  let ng = g / a;
  let nb = b / a;

  if (maxSaturation < 1.0) {
    const luma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    const mx = Math.max(nr, ng, nb);
    const mn = Math.min(nr, ng, nb);
    const sat = mx > 0.0001 ? (mx - mn) / mx : 0.0;
    if (sat > maxSaturation && sat > 0.0001) {
      const satScale = maxSaturation / sat;
      nr = clamp01(luma + (nr - luma) * satScale);
      ng = clamp01(luma + (ng - luma) * satScale);
      nb = clamp01(luma + (nb - luma) * satScale);
    }
  }

  let outR = nr * a;
  let outG = ng * a;
  let outB = nb * a;
  let outA = a;

  const peak = Math.max(outR, outG, outB);
  if (peak > maxIntensity && peak > 0.0001) {
    const scale = maxIntensity / peak;
    outR *= scale;
    outG *= scale;
    outB *= scale;
    outA *= scale;
  }

  return [outR, outG, outB, outA];
}

export function clampLuminanceRGBA(r, g, b, a, maxLuminosity) {
  const peak = Math.max(r, g, b);
  if (peak > maxLuminosity && peak > 0.0001) {
    const scale = maxLuminosity / peak;
    return [r * scale, g * scale, b * scale, a];
  }
  return [r, g, b, a];
}

export function resolveFilterBase(globalScope = globalThis) {
  const foundryBase = globalScope?.foundry?.canvas?.rendering?.filters?.AbstractBaseFilter;
  if (typeof foundryBase === "function") {
    return { kind: "foundry", FilterClass: foundryBase };
  }
  const pixiFilter = globalScope?.PIXI?.Filter;
  if (typeof pixiFilter === "function") {
    return { kind: "pixi", FilterClass: pixiFilter };
  }
  return null;
}

export function createClampFilter({ fragmentShader, defaultUniforms, initialUniforms, globalScope = globalThis }) {
  const base = resolveFilterBase(globalScope);
  if (!base) return null;

  if (base.kind === "foundry") {
    const BaseClass = base.FilterClass;
    class NoWashoutFilter extends BaseClass {
      static defaultUniforms = { ...defaultUniforms };
      static fragmentShader = fragmentShader;
    }
    return typeof NoWashoutFilter.create === "function"
      ? NoWashoutFilter.create(initialUniforms)
      : new NoWashoutFilter(initialUniforms);
  }

  const PixiFilter = base.FilterClass;
  return new PixiFilter(undefined, fragmentShader, { ...defaultUniforms, ...initialUniforms });
}

export function isAdditiveBlendMode(mode, blendModes = {}) {
  if (typeof mode === "string") {
    return mode === "add" || mode === "add-npm" || mode === "screen" || mode === "screen-npm";
  }
  if (typeof mode !== "number") return false;
  return (
    mode === blendModes.ADD ||
    mode === blendModes.ADD_NPM ||
    mode === blendModes.SCREEN ||
    mode === blendModes.SCREEN_NPM
  );
}

export function resolveNonStackingBlendMode(blendModes = {}) {
  if (blendModes.MAX_COLOR !== undefined) return blendModes.MAX_COLOR;
  if (blendModes.MAX !== undefined) return blendModes.MAX;
  if (blendModes.LIGHTEN !== undefined) return blendModes.LIGHTEN;
  return null;
}

function attachFilter(layer, filter) {
  if (!layer || !filter) return;
  const existing = Array.isArray(layer.filters) ? layer.filters : [];
  if (!existing.includes(filter)) {
    layer.filters = [...existing, filter];
  }
}

function detachFilter(layer, filter) {
  if (!layer || !filter || !Array.isArray(layer.filters)) return;
  const next = layer.filters.filter((f) => f !== filter);
  layer.filters = next;
}

function collectColorationMeshes(canvas) {
  const meshes = new Set();
  const children = canvas?.effects?.coloration?.meshes?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      if (child && typeof child === "object" && "blendMode" in child) {
        meshes.add(child);
      }
    }
  }
  const lightSources = canvas?.effects?.lightSources;
  if (lightSources && typeof lightSources.values === "function") {
    for (const source of lightSources.values()) {
      const mesh = source?.layers?.coloration?.mesh;
      if (mesh && typeof mesh === "object" && "blendMode" in mesh) {
        meshes.add(mesh);
      }
    }
  }
  return meshes;
}

export function createController({
  getGame = () => globalThis.game,
  getCanvas = () => globalThis.canvas,
  getHooks = () => globalThis.Hooks,
  getGlobal = () => globalThis
} = {}) {
  const activeHooks = new Map();
  const originalBlendModes = new WeakMap();
  const modifiedMeshes = new Set();

  let colorationFilter = null;
  let illuminationFilter = null;
  let attachedColorationLayer = null;
  let attachedIlluminationLayer = null;

  function getSetting(key) {
    const game = getGame();
    return game?.settings?.get(MODULE_ID, key);
  }

  function restoreBlendModes() {
    for (const mesh of modifiedMeshes) {
      if (originalBlendModes.has(mesh)) {
        mesh.blendMode = originalBlendModes.get(mesh);
        originalBlendModes.delete(mesh);
      }
    }
    modifiedMeshes.clear();
  }

  function applyBlendModes(canvas) {
    const preventStacking = Boolean(getSetting("preventStacking"));
    if (!preventStacking) {
      restoreBlendModes();
      return;
    }

    const blendModes = getGlobal()?.PIXI?.BLEND_MODES ?? {};
    const targetMode = resolveNonStackingBlendMode(blendModes);
    if (targetMode === null) return;

    for (const mesh of collectColorationMeshes(canvas)) {
      if (!originalBlendModes.has(mesh) && isAdditiveBlendMode(mesh.blendMode, blendModes)) {
        originalBlendModes.set(mesh, mesh.blendMode);
        modifiedMeshes.add(mesh);
      }
      if (modifiedMeshes.has(mesh)) {
        mesh.blendMode = targetMode;
      }
    }
  }

  function syncFilters(canvas) {
    const effects = canvas?.effects;
    const colorationLayer = effects?.coloration ?? null;
    const illuminationLayer = effects?.illumination ?? null;
    const maxIntensity = Number(getSetting("maxColorIntensity") ?? 0.65);
    const maxSaturation = Number(getSetting("maxSaturation") ?? 1.0);
    const maxLuminosity = Number(getSetting("maxLuminosity") ?? 1.0);
    const globalScope = getGlobal();

    if (colorationLayer) {
      if (attachedColorationLayer && attachedColorationLayer !== colorationLayer) {
        detachFilter(attachedColorationLayer, colorationFilter);
      }
      if (!colorationFilter) {
        colorationFilter = createClampFilter({
          fragmentShader: COLORATION_FRAGMENT_SHADER,
          defaultUniforms: { uMaxIntensity: 0.65, uMaxSaturation: 1.0 },
          initialUniforms: { uMaxIntensity: maxIntensity, uMaxSaturation: maxSaturation },
          globalScope
        });
      }
      if (colorationFilter) {
        colorationFilter.uniforms.uMaxIntensity = maxIntensity;
        colorationFilter.uniforms.uMaxSaturation = maxSaturation;
        attachFilter(colorationLayer, colorationFilter);
        attachedColorationLayer = colorationLayer;
      }
    }

    if (illuminationLayer) {
      if (attachedIlluminationLayer && attachedIlluminationLayer !== illuminationLayer) {
        detachFilter(attachedIlluminationLayer, illuminationFilter);
      }
      if (maxLuminosity < 1.0) {
        if (!illuminationFilter) {
          illuminationFilter = createClampFilter({
            fragmentShader: ILLUMINATION_FRAGMENT_SHADER,
            defaultUniforms: { uMaxLuminosity: 1.0 },
            initialUniforms: { uMaxLuminosity: maxLuminosity },
            globalScope
          });
        }
        if (illuminationFilter) {
          illuminationFilter.uniforms.uMaxLuminosity = maxLuminosity;
          attachFilter(illuminationLayer, illuminationFilter);
          attachedIlluminationLayer = illuminationLayer;
        }
      } else if (illuminationFilter) {
        detachFilter(attachedIlluminationLayer ?? illuminationLayer, illuminationFilter);
        attachedIlluminationLayer = null;
      }
    }
  }

  function applyEffects() {
    const canvas = getCanvas();
    if (!canvas?.ready || !canvas.effects) return;
    syncFilters(canvas);
    applyBlendModes(canvas);
  }

  function updateUniforms() {
    const canvas = getCanvas();
    if (!canvas?.ready || !canvas.effects) return;
    syncFilters(canvas);
  }

  function teardownEffects() {
    if (attachedColorationLayer && colorationFilter) {
      detachFilter(attachedColorationLayer, colorationFilter);
    }
    if (attachedIlluminationLayer && illuminationFilter) {
      detachFilter(attachedIlluminationLayer, illuminationFilter);
    }
    attachedColorationLayer = null;
    attachedIlluminationLayer = null;
    colorationFilter = null;
    illuminationFilter = null;
    restoreBlendModes();
  }

  function registerHook(name, fn) {
    const Hooks = getHooks();
    if (!Hooks || activeHooks.has(name)) return;
    const id = Hooks.on(name, fn);
    activeHooks.set(name, id);
  }

  function enableHooks() {
    registerHook("canvasReady", () => applyEffects());
    registerHook("lightingRefresh", () => applyEffects());
    registerHook("canvasTearDown", () => teardownEffects());
  }

  function disableHooks() {
    const Hooks = getHooks();
    if (Hooks) {
      for (const [name, id] of activeHooks.entries()) {
        Hooks.off(name, id);
      }
    }
    activeHooks.clear();
  }

  function registerSettings() {
    const game = getGame();
    if (!game?.settings?.register) return;

    for (const def of SETTINGS) {
      const { key, ...config } = def;
      let onChange;

      if (key === "enabled") {
        onChange = (value) => {
          if (value) {
            enableHooks();
            if (getCanvas()?.ready) applyEffects();
          } else {
            disableHooks();
            teardownEffects();
          }
        };
      } else if (key === "preventStacking") {
        onChange = () => {
          if (getSetting("enabled") && getCanvas()?.ready) {
            applyBlendModes(getCanvas());
          }
        };
      } else {
        onChange = () => {
          if (getSetting("enabled") && getCanvas()?.ready) {
            updateUniforms();
          }
        };
      }

      game.settings.register(MODULE_ID, key, { ...config, onChange });
    }
  }

  function handleInit() {
    registerSettings();
    if (getSetting("enabled")) {
      enableHooks();
    }
  }

  return {
    activeHooks,
    enableHooks,
    disableHooks,
    applyEffects,
    teardownEffects,
    updateUniforms,
    registerSettings,
    handleInit
  };
}

if (typeof Hooks !== "undefined") {
  const controller = createController();
  Hooks.once("init", () => controller.handleInit());
}
