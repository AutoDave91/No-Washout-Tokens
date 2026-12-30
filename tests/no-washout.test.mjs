import test from "node:test";
import assert from "node:assert/strict";

import {
  MODULE_ID,
  SETTINGS,
  COLORATION_FRAGMENT_SHADER,
  ILLUMINATION_FRAGMENT_SHADER,
  clampColorRGBA,
  clampLuminanceRGBA,
  resolveFilterBase,
  isAdditiveBlendMode,
  resolveNonStackingBlendMode,
  createController
} from "../scripts/main.js";

function approxEqual(actual, expected, epsilon = 1e-4) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `Expected ${actual} to be within ${epsilon} of ${expected}`
  );
}

function createFakeEnv({
  initialSettings = {},
  canvasReady = true,
  withAbstractBaseFilter = true,
  withPixiFilter = true,
  blendModes = { NORMAL: 0, ADD: 1, MULTIPLY: 2, SCREEN: 3, LIGHTEN: 6, ADD_NPM: 18, MAX_COLOR: 30 },
  colorationFilters = null,
  illuminationFilters = null,
  meshes = [],
  lightSources = []
} = {}) {
  const registeredSettings = new Map();
  const settingValues = new Map(Object.entries(initialSettings));
  const hooks = new Map();
  let nextHookId = 1;
  const hooksOffCalls = [];

  class FakeAbstractBaseFilter {
    constructor(uniforms = {}) {
      this.uniforms = { ...this.constructor.defaultUniforms, ...uniforms };
      this.isAbstractBase = true;
    }
    static create(initialUniforms = {}) {
      return new this(initialUniforms);
    }
  }

  class FakePixiFilter {
    constructor(_vertex, fragment, uniforms = {}) {
      this.fragment = fragment;
      this.uniforms = { ...uniforms };
      this.isPixiFilter = true;
    }
  }

  const coloration = {
    filters: colorationFilters,
    meshes: { children: meshes }
  };
  const illumination = {
    filters: illuminationFilters
  };

  const canvas = {
    ready: canvasReady,
    effects: {
      coloration,
      illumination,
      lightSources: new Map(lightSources.map((src, i) => [`light-${i}`, src]))
    }
  };

  const game = {
    settings: {
      register(moduleId, key, config) {
        assert.equal(moduleId, MODULE_ID);
        registeredSettings.set(key, config);
        if (!settingValues.has(key)) {
          settingValues.set(key, config.default);
        }
      },
      get(moduleId, key) {
        assert.equal(moduleId, MODULE_ID);
        return settingValues.get(key);
      },
      set(key, value) {
        settingValues.set(key, value);
        registeredSettings.get(key)?.onChange?.(value);
      }
    }
  };

  const Hooks = {
    on(name, fn) {
      const id = nextHookId++;
      if (!hooks.has(name)) hooks.set(name, new Map());
      hooks.get(name).set(id, fn);
      return id;
    },
    off(name, id) {
      hooksOffCalls.push([name, id]);
      hooks.get(name)?.delete(id);
    },
    call(name, ...args) {
      for (const fn of hooks.get(name)?.values() ?? []) {
        fn(...args);
      }
    }
  };

  const globalScope = {
    foundry: withAbstractBaseFilter
      ? { canvas: { rendering: { filters: { AbstractBaseFilter: FakeAbstractBaseFilter } } } }
      : undefined,
    PIXI: {
      ...(withPixiFilter ? { Filter: FakePixiFilter } : {}),
      BLEND_MODES: blendModes
    }
  };

  return {
    game,
    canvas,
    Hooks,
    globalScope,
    registeredSettings,
    hooks,
    hooksOffCalls,
    coloration,
    illumination
  };
}

test("settings metadata matches spec exactly", () => {
  const byKey = new Map(SETTINGS.map((s) => [s.key, s]));
  assert.equal(byKey.size, 5);

  assert.deepEqual(
    [
      byKey.get("enabled").default,
      byKey.get("preventStacking").default,
      byKey.get("maxColorIntensity").default,
      byKey.get("maxLuminosity").default,
      byKey.get("maxSaturation").default
    ],
    [false, true, 0.65, 1.0, 1.0]
  );

  for (const s of SETTINGS) {
    assert.equal(s.scope, "client");
    assert.equal(s.config, true);
  }

  for (const key of ["maxColorIntensity", "maxLuminosity", "maxSaturation"]) {
    assert.deepEqual(byKey.get(key).range, { min: 0.0, max: 1.0, step: 0.05 });
  }
});

test("clampColorRGBA scales premultiplied alpha proportionally without squaring or hue shift", () => {
  const out = clampColorRGBA(0.8, 0.4, 0.2, 0.8, 0.4, 1.0);
  approxEqual(out[0], 0.4);
  approxEqual(out[1], 0.2);
  approxEqual(out[2], 0.1);
  approxEqual(out[3], 0.4);
});

test("clampColorRGBA handles zero alpha, zero maxIntensity, and zero maxSaturation safely", () => {
  const zeroAlpha = clampColorRGBA(0, 0, 0, 0, 0.5, 0.5);
  assert.deepEqual(zeroAlpha, [0, 0, 0, 0]);

  const zeroIntensity = clampColorRGBA(0.9, 0.5, 0.2, 1.0, 0.0, 1.0);
  assert.deepEqual(zeroIntensity, [0, 0, 0, 0]);

  const gray = clampColorRGBA(1.0, 0.0, 0.0, 1.0, 1.0, 0.0);
  approxEqual(gray[0], 0.2126);
  approxEqual(gray[1], 0.2126);
  approxEqual(gray[2], 0.2126);
  approxEqual(gray[3], 1.0);

  // Confirm GLSL shaders guard against division by zero
  assert.match(COLORATION_FRAGMENT_SHADER, /c\.a\s*<=\s*0\.0001/);
  assert.match(COLORATION_FRAGMENT_SHADER, /sat\s*>\s*0\.0001/);
  assert.match(ILLUMINATION_FRAGMENT_SHADER, /peak\s*>\s*0\.0001/);
});

test("clampLuminanceRGBA leaves dim pixels untouched and caps bright pixels proportionally", () => {
  const dim = clampLuminanceRGBA(0.3, 0.2, 0.1, 1.0, 0.7);
  assert.deepEqual(dim, [0.3, 0.2, 0.1, 1.0]);

  const bright = clampLuminanceRGBA(1.0, 0.5, 0.25, 1.0, 0.8);
  approxEqual(bright[0], 0.8);
  approxEqual(bright[1], 0.4);
  approxEqual(bright[2], 0.2);
  approxEqual(bright[3], 1.0);
});

test("resolveFilterBase prefers AbstractBaseFilter and falls back to PIXI.Filter", () => {
  const both = createFakeEnv({ withAbstractBaseFilter: true, withPixiFilter: true });
  const chosenBoth = resolveFilterBase(both.globalScope);
  assert.equal(chosenBoth.kind, "foundry");
  assert.equal(
    chosenBoth.FilterClass,
    both.globalScope.foundry.canvas.rendering.filters.AbstractBaseFilter
  );

  const pixiOnly = createFakeEnv({ withAbstractBaseFilter: false, withPixiFilter: true });
  const chosenPixi = resolveFilterBase(pixiOnly.globalScope);
  assert.equal(chosenPixi.kind, "pixi");
  assert.equal(chosenPixi.FilterClass, pixiOnly.globalScope.PIXI.Filter);

  const neither = createFakeEnv({ withAbstractBaseFilter: false, withPixiFilter: false });
  assert.equal(resolveFilterBase(neither.globalScope), null);
});

test("blend mode helpers support both numeric v7 and string v8 constants", () => {
  const v7Modes = { NORMAL: 0, ADD: 1, SCREEN: 3, LIGHTEN: 6, ADD_NPM: 18, MAX_COLOR: 30 };
  assert.equal(isAdditiveBlendMode(1, v7Modes), true);
  assert.equal(isAdditiveBlendMode(18, v7Modes), true);
  assert.equal(isAdditiveBlendMode(3, v7Modes), true);
  assert.equal(isAdditiveBlendMode(0, v7Modes), false);
  assert.equal(resolveNonStackingBlendMode(v7Modes), 30);

  const v7NoMax = { NORMAL: 0, ADD: 1, LIGHTEN: 6 };
  assert.equal(resolveNonStackingBlendMode(v7NoMax), 6);

  assert.equal(isAdditiveBlendMode("add", {}), true);
  assert.equal(isAdditiveBlendMode("add-npm", {}), true);
  assert.equal(isAdditiveBlendMode("screen", {}), true);
  assert.equal(isAdditiveBlendMode("normal", {}), false);
  assert.equal(resolveNonStackingBlendMode({ MAX: "max" }), "max");
  assert.equal(resolveNonStackingBlendMode({}), null);
});

test("handleInit with enabled=false registers zero runtime hooks and attaches no filters", () => {
  const env = createFakeEnv({ initialSettings: { enabled: false } });
  const ctrl = createController({
    getGame: () => env.game,
    getCanvas: () => env.canvas,
    getHooks: () => env.Hooks,
    getGlobal: () => env.globalScope
  });

  ctrl.handleInit();

  assert.equal(env.registeredSettings.size, 5);
  assert.equal(ctrl.activeHooks.size, 0);
  assert.equal(env.coloration.filters, null);
  assert.equal(env.illumination.filters, null);
});

test("enabling toggles dynamic hooks, preserves existing filters, and skips illumination filter at 1.0", () => {
  const otherColorFilter = { id: "other-color" };
  const otherIllumFilter = { id: "other-illum" };
  const env = createFakeEnv({
    colorationFilters: [otherColorFilter],
    illuminationFilters: [otherIllumFilter]
  });
  const ctrl = createController({
    getGame: () => env.game,
    getCanvas: () => env.canvas,
    getHooks: () => env.Hooks,
    getGlobal: () => env.globalScope
  });

  ctrl.handleInit();
  env.game.settings.set("enabled", true);

  assert.deepEqual([...ctrl.activeHooks.keys()].sort(), [
    "canvasReady",
    "canvasTearDown",
    "lightingRefresh"
  ]);
  assert.equal(env.coloration.filters.length, 2);
  assert.equal(env.coloration.filters[0], otherColorFilter);
  assert.equal(env.coloration.filters[1].uniforms.uMaxIntensity, 0.65);
  assert.equal(env.coloration.filters[1].uniforms.uMaxSaturation, 1.0);

  // Illumination filter skipped when maxLuminosity === 1.0
  assert.deepEqual(env.illumination.filters, [otherIllumFilter]);

  // Live uniform update + illumination attach/detach
  env.game.settings.set("maxColorIntensity", 0.3);
  env.game.settings.set("maxSaturation", 0.5);
  assert.equal(env.coloration.filters[1].uniforms.uMaxIntensity, 0.3);
  assert.equal(env.coloration.filters[1].uniforms.uMaxSaturation, 0.5);

  env.game.settings.set("maxLuminosity", 0.75);
  assert.equal(env.illumination.filters.length, 2);
  assert.equal(env.illumination.filters[0], otherIllumFilter);
  assert.equal(env.illumination.filters[1].uniforms.uMaxLuminosity, 0.75);

  env.game.settings.set("maxLuminosity", 1.0);
  assert.deepEqual(env.illumination.filters, [otherIllumFilter]);

  // Disabling removes only our filters and unregisters all hooks
  env.game.settings.set("enabled", false);
  assert.equal(ctrl.activeHooks.size, 0);
  assert.equal(env.hooksOffCalls.length, 3);
  assert.deepEqual(env.coloration.filters, [otherColorFilter]);
  assert.deepEqual(env.illumination.filters, [otherIllumFilter]);
});

test("preventStacking saves and restores original blend modes cleanly", () => {
  const additiveMesh = { blendMode: 1 };
  const addNpmMesh = { blendMode: 18 };
  const normalMesh = { blendMode: 0 };
  const sourceMesh = { blendMode: 3 };
  const lightSource = { layers: { coloration: { mesh: sourceMesh } } };

  const env = createFakeEnv({
    meshes: [additiveMesh, addNpmMesh, normalMesh],
    lightSources: [lightSource]
  });
  const ctrl = createController({
    getGame: () => env.game,
    getCanvas: () => env.canvas,
    getHooks: () => env.Hooks,
    getGlobal: () => env.globalScope
  });

  ctrl.handleInit();
  env.game.settings.set("enabled", true);

  assert.equal(additiveMesh.blendMode, 30);
  assert.equal(addNpmMesh.blendMode, 30);
  assert.equal(sourceMesh.blendMode, 30);
  assert.equal(normalMesh.blendMode, 0);

  // Turning preventStacking off restores originals immediately
  env.game.settings.set("preventStacking", false);
  assert.equal(additiveMesh.blendMode, 1);
  assert.equal(addNpmMesh.blendMode, 18);
  assert.equal(sourceMesh.blendMode, 3);
  assert.equal(normalMesh.blendMode, 0);

  // Re-enable preventStacking and then disable the entire module
  env.game.settings.set("preventStacking", true);
  assert.equal(additiveMesh.blendMode, 30);
  env.game.settings.set("enabled", false);
  assert.equal(additiveMesh.blendMode, 1);
  assert.equal(addNpmMesh.blendMode, 18);
  assert.equal(sourceMesh.blendMode, 3);
});

test("degrades gracefully when canvas parts or non-stacking blend modes are absent", () => {
  const env = createFakeEnv({
    canvasReady: false,
    blendModes: {}
  });
  const ctrl = createController({
    getGame: () => env.game,
    getCanvas: () => null,
    getHooks: () => env.Hooks,
    getGlobal: () => env.globalScope
  });

  ctrl.handleInit();
  assert.doesNotThrow(() => env.game.settings.set("enabled", true));
  assert.doesNotThrow(() => ctrl.applyEffects());
  assert.doesNotThrow(() => ctrl.teardownEffects());
  assert.doesNotThrow(() => env.Hooks.call("canvasReady"));
  assert.doesNotThrow(() => env.Hooks.call("lightingRefresh"));
  assert.doesNotThrow(() => env.Hooks.call("canvasTearDown"));

  // Missing meshes / lightSources with partial canvas
  const partialEnv = createFakeEnv({ blendModes: {} });
  delete partialEnv.canvas.effects.coloration.meshes;
  delete partialEnv.canvas.effects.lightSources;
  const ctrl2 = createController({
    getGame: () => partialEnv.game,
    getCanvas: () => partialEnv.canvas,
    getHooks: () => partialEnv.Hooks,
    getGlobal: () => partialEnv.globalScope
  });
  ctrl2.handleInit();
  assert.doesNotThrow(() => partialEnv.game.settings.set("enabled", true));
  assert.equal(partialEnv.coloration.filters.length, 1);
  assert.doesNotThrow(() => partialEnv.game.settings.set("enabled", false));
  assert.deepEqual(partialEnv.coloration.filters, []);
});

test("PIXI.Filter fallback works when AbstractBaseFilter is unavailable", () => {
  const env = createFakeEnv({
    withAbstractBaseFilter: false,
    withPixiFilter: true
  });
  const ctrl = createController({
    getGame: () => env.game,
    getCanvas: () => env.canvas,
    getHooks: () => env.Hooks,
    getGlobal: () => env.globalScope
  });

  ctrl.handleInit();
  env.game.settings.set("enabled", true);

  assert.equal(env.coloration.filters.length, 1);
  assert.equal(env.coloration.filters[0].isPixiFilter, true);
  assert.equal(env.coloration.filters[0].uniforms.uMaxIntensity, 0.65);
});
