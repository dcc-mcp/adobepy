#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const bundlePath = path.join(root, "bridges", "cep", "after-effects", "dist", "main.js");
const illustratorBundlePath = path.join(root, "bridges", "cep", "illustrator", "dist", "main.js");
const afterEffectsDispatcherPath = path.join(root, "bridges", "cep", "after-effects", "host", "dispatcher.jsx");
const illustratorDispatcherPath = path.join(root, "bridges", "cep", "illustrator", "host", "dispatcher.jsx");
const illustratorManifestPath = path.join(root, "bridges", "cep", "illustrator", "CSXS", "manifest.xml");

function waitForMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function main() {
  testCepSystemPaths();
  testAfterEffectsHostScriptsPureAscii();
  assert.ok(fs.existsSync(bundlePath), `missing CEP bundle: ${bundlePath}`);
  const sent = [];
  const evalScripts = [];
  const loadedScripts = [];
  const runtimeChecks = [];
  let socketInstance = null;

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.listeners = {};
      socketInstance = this;
      setImmediate(() => { this.readyState = 1; this.emit("open", {}); });
    }
    addEventListener(name, listener) {
      this.listeners[name] = this.listeners[name] || [];
      this.listeners[name].push(listener);
    }
    send(payload) {
      sent.push(JSON.parse(payload));
    }
    emit(name, event) {
      if (this[`on${name}`]) this[`on${name}`](event);
      for (const listener of this.listeners[name] || []) listener(event);
    }
  }

  const fakeCep = {
    getSystemPath() { return "file:///C:/extension"; },
    evalScript(script, callback) {
      if (script.startsWith("$.evalFile(")) { loadedScripts.push(script); callback("true"); return; }
      if (script.endsWith('? "ready" : "missing"')) { runtimeChecks.push(script); callback("ready"); return; }
      if (script.includes("typeof app === \"object\"")) { callback("25.0.0"); return; }
      evalScripts.push(script);
      const match = script.match(/^adobepyDispatch\((.*)\)$/) || script.match(/return adobepyDispatch\((.*)\);\}\)\(\)$/);
      assert.ok(match, `unexpected evalScript payload: ${script}`);
      const request = JSON.parse(JSON.parse(match[1]));
      if (request.namespace === "empty") {
        callback("");
        return;
      }
      if (request.namespace === "eval-error") {
        callback("EvalScript error.");
        return;
      }
      if (request.namespace === "bad") {
        callback(JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "unsupported" } }));
        return;
      }
      if (request.namespace === "raw") {
        callback(JSON.stringify({ jsonrpc: "2.0", id: request.id }));
      } else {
        callback(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { namespace: request.namespace } }));
      }
    }
  };

  const context = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    WebSocket: FakeWebSocket,
    __adobe_cep__: fakeCep,
    document: {
      currentScript: { src: "file:///C:/extension/dist/main.js" },
      getElementById() { return { textContent: "", addEventListener() {} }; }
    },
    __ADOBEPY_TOKEN: "test-token",
    __ADOBEPY_BROKER_URL: "ws://127.0.0.1:47391/v1/bridge/after-effects/ws",
  };
  context.globalThis = undefined;
  context.window = context;
  runCepPanel(bundlePath, context);
  await waitForMicrotasks();
  await waitForMicrotasks();

  assert.ok(socketInstance);
  assert.ok(loadedScripts[0].includes("/dist/json.jsx"));
  assert.ok(loadedScripts[1].includes("/dist/dom.jsx"));
  assert.ok(loadedScripts[2].includes("/host/dispatcher.jsx"));
  assert.strictEqual(runtimeChecks.length, 1);
  assert.ok(runtimeChecks[0].includes("typeof adobepyDomHasMethod"));
  assert.strictEqual(sent[0].type, "hello");
  assert.strictEqual(sent[0].capabilities.host, "after-effects");
  assert.strictEqual(sent[0].identity.bridge.installedPluginRoot, "C:/extension");
  assert.strictEqual(sent[0].identity.bridge.moduleOrigin, "C:/extension/dist/main.js");
  assert.ok(sent[0].capabilities.methods.dom.includes("snapshot"));
  assert.ok(sent[0].capabilities.methods.app.includes("getFonts"));
  assert.ok(sent[0].capabilities.methods.app.includes("getEffects"));
  assert.ok(sent[0].capabilities.methods.layer.includes("listProperties"));
  assert.ok(sent[0].capabilities.methods.text.includes("setSourceTextStyle"));
  assert.deepStrictEqual(sent[0].capabilities.methods.raw, ["evalExtendScript"]);
  await testIllustratorIdentityHello();
  await testAfterEffectsIdentityHello();
  testIllustratorBackgroundLifecycle();

  const edgeCaseArgument = `quote ' " ${String.fromCharCode(0x2028)}`;
  socketInstance.emit("message", { data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id: "broker_1", host: "after-effects", namespace: "app", method: "getVersion", args: [edgeCaseArgument] } }) });
  await waitForMicrotasks();
  assert.strictEqual(sent[1].response.id, "broker_1");
  assert.ok(evalScripts[0].includes("adobepyDispatch("));
  assert.ok(!evalScripts[0].includes("decodeURIComponent"));

  socketInstance.emit("message", { data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id: "broker_2", host: "after-effects", namespace: "raw", method: "evalExtendScript", args: ["undefined"] } }) });
  await waitForMicrotasks();
  assert.strictEqual(sent[2].response.result, null);

  socketInstance.emit("message", { data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id: "broker_3", host: "after-effects", namespace: "bad", method: "missing", args: [] } }) });
  await waitForMicrotasks();
  assert.strictEqual(sent[3].type, "error");
  assert.strictEqual(sent[3].error.error.code, -32601);

  socketInstance.emit("message", { data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id: "broker_4", host: "after-effects", namespace: "empty", method: "missingResult", args: [] } }) });
  await waitForMicrotasks();
  assert.strictEqual(sent[4].type, "error");
  assert.strictEqual(sent[4].error.error.code, -32004);

  socketInstance.emit("message", { data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id: "broker_5", host: "after-effects", namespace: "eval-error", method: "fails", args: [] } }) });
  await waitForMicrotasks();
  assert.strictEqual(sent[5].type, "error");
  assert.strictEqual(sent[5].error.error.code, -32004);

  testExtendScriptDispatchers();
  testAfterEffectsPropertiesAndEffects();
  testAfterEffectsDiscovery();
  await testAfterEffectsPropertyPathKeyframes();
  testAfterEffectsFontsAndTextStyles();
  testAfterEffectsProjectEdits();
  testAfterEffectsCompositionOperations();
  console.log("CEP bridge protocol test passed");
}

async function testIllustratorIdentityHello() {
  assert.ok(fs.existsSync(illustratorBundlePath), `missing CEP bundle: ${illustratorBundlePath}`);
  const sent = [];
  class FakeWebSocket {
    constructor() {
      this.readyState = 0;
      setImmediate(() => {
        this.readyState = 1;
        this.onopen?.({});
      });
    }
    send(payload) {
      sent.push(JSON.parse(payload));
    }
  }
  const fakeCep = {
    getSystemPath(name) {
      assert.strictEqual(name, "extension");
      return "file:///C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.illustrator";
    },
    evalScript(script, callback) {
      if (script.startsWith("$.evalFile(")) {
        callback("true");
        return;
      }
      if (script.includes("typeof adobepyDispatch")) {
        callback("ready");
        return;
      }
      if (script.includes("app.version")) {
        callback("28.2.0");
        return;
      }
      assert.fail(`unexpected Illustrator evalScript payload: ${script}`);
    }
  };
  const context = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    WebSocket: FakeWebSocket,
    __adobe_cep__: fakeCep,
    __ADOBEPY_TOKEN: "PRIVATE_TEST_TOKEN",
    __ADOBEPY_TARGET: "illustration",
    __ADOBEPY_BOOTSTRAP_NONCE: "a".repeat(64),
    document: {
      currentScript: {
        src: "file:///C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.illustrator/dist/main.js"
      }
    },
    __ADOBEPY_HOST_IDENTITY: {
      pid: 4242,
      processStartIdentity: "windows-filetime:133700000000000100",
      executablePath: "C:/Program Files/Adobe/Adobe Illustrator 2026/Support Files/Contents/Windows/Illustrator.exe",
      profileId: "illustrator-production"
    },
    crypto: { randomUUID: () => "9d31eb71-26cb-4c87-8b5a-4cadcc8e2f99" }
  };
  context.globalThis = undefined;
  context.window = context;
  runCepPanel(illustratorBundlePath, context);
  await waitForMicrotasks();
  await waitForMicrotasks();

  assert.strictEqual(sent.length, 1);
  const hello = sent[0];
  assert.strictEqual(hello.type, "hello");
  assert.strictEqual(hello.capabilities.bridgeVersion, "0.1.0");
  assert.strictEqual(hello.capabilities.hostVersion, "28.2.0");
  assert.strictEqual(hello.bootstrapNonce, "a".repeat(64));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(hello.identity)), {
    host: {
      pid: 4242,
      processStartIdentity: "windows-filetime:133700000000000100",
      executablePath: "C:/Program Files/Adobe/Adobe Illustrator 2026/Support Files/Contents/Windows/Illustrator.exe",
      hostVersion: "28.2.0",
      profileId: "illustrator-production"
    },
    bridge: {
      instanceId: "9d31eb71-26cb-4c87-8b5a-4cadcc8e2f99",
      installedPluginRoot: "C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.illustrator",
      moduleOrigin: "C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.illustrator/dist/main.js"
    }
  });
  assert.ok(!JSON.stringify(hello.identity).includes("PRIVATE_TEST_TOKEN"));
}

async function testAfterEffectsIdentityHello() {
  assert.ok(fs.existsSync(bundlePath), `missing CEP bundle: ${bundlePath}`);
  const sent = [];
  class FakeWebSocket {
    constructor() {
      this.readyState = 0;
      setImmediate(() => {
        this.readyState = 1;
        this.onopen?.({});
      });
    }
    send(payload) {
      sent.push(JSON.parse(payload));
    }
  }
  const fakeCep = {
    getSystemPath(name) {
      assert.strictEqual(name, "extension");
      return "file:///C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.after-effects";
    },
    evalScript(script, callback) {
      if (script.startsWith("$.evalFile(")) {
        callback("true");
        return;
      }
      if (script.includes("typeof adobepyDispatch")) {
        callback("ready");
        return;
      }
      if (script.includes("app.version")) {
        callback("25.0.0");
        return;
      }
      assert.fail(`unexpected After Effects evalScript payload: ${script}`);
    }
  };
  const context = {
    console,
    setTimeout,
    clearTimeout,
    setImmediate,
    WebSocket: FakeWebSocket,
    __adobe_cep__: fakeCep,
    document: {
      currentScript: {
        src: "file:///C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.after-effects/dist/main.js"
      },
      getElementById() { return { textContent: "", addEventListener() {} }; }
    },
    __ADOBEPY_TOKEN: "PRIVATE_TEST_TOKEN",
    __ADOBEPY_TARGET: "retouch",
    // AE CEP has no broker-owned bootstrap: the generated adobepy.config.js
    // never injects __ADOBEPY_BOOTSTRAP_NONCE, so a real AE hello must not
    // carry bootstrapNonce (see docs §3.2). Presenting one is rejected
    // fail-closed by the broker instead of being an AE-specific field.
    __ADOBEPY_HOST_IDENTITY: {
      pid: 4200,
      processStartIdentity: "windows-filetime:133700000000000100",
      executablePath: "C:/Program Files/Adobe/Adobe After Effects 2026/Support Files/AfterFX.exe",
      profileId: "after-effects-production"
    },
    crypto: { randomUUID: () => "9d31eb71-26cb-4c87-8b5a-4cadcc8e2f99" }
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(bundlePath, "utf8"), context, {
    filename: bundlePath
  });
  await waitForMicrotasks();
  await waitForMicrotasks();

  assert.strictEqual(sent.length, 1);
  const hello = sent[0];
  assert.strictEqual(hello.type, "hello");
  assert.strictEqual(hello.capabilities.host, "after-effects");
  assert.strictEqual(hello.capabilities.bridgeKind, "cep");
  assert.strictEqual(hello.capabilities.hostVersion, "25.0.0");
  assert.ok(!("bootstrapNonce" in hello), "AE CEP must not emit a bootstrap nonce");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(hello.identity)), {
    host: {
      pid: 4200,
      processStartIdentity: "windows-filetime:133700000000000100",
      executablePath: "C:/Program Files/Adobe/Adobe After Effects 2026/Support Files/AfterFX.exe",
      hostVersion: "25.0.0",
      profileId: "after-effects-production"
    },
    bridge: {
      instanceId: "9d31eb71-26cb-4c87-8b5a-4cadcc8e2f99",
      installedPluginRoot: "C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.after-effects",
      moduleOrigin: "C:/Users/Public/Adobe/CEP/extensions/com.adobepy.bridge.after-effects/dist/main.js"
    }
  });
  assert.ok(!JSON.stringify(hello.identity).includes("PRIVATE_TEST_TOKEN"));
  assert.ok(!JSON.stringify(hello.identity).includes("adapterOwnedLaunchReceipt"));
}

function testIllustratorBackgroundLifecycle() {
  const manifest = fs.readFileSync(illustratorManifestPath, "utf8");
  assert.match(manifest, /<AutoVisible>false<\/AutoVisible>/);
  assert.match(manifest, /<Type>Custom<\/Type>/);
  assert.match(manifest, /<StartOn>[\s\S]*<Event>applicationActivate<\/Event>/);
  assert.match(manifest, /<StartOn>[\s\S]*<Event>com\.adobe\.csxs\.events\.ApplicationActivate<\/Event>/);
  assert.ok(!manifest.includes("<Menu>"));
}

function testExtendScriptDispatchers() {
  const aeFolder = { id: 3, name: "Plates", typeName: "Folder", numItems: 1, selected: false };
  const aeComp = {
    id: 1,
    name: "Main Comp",
    typeName: "Composition",
    width: 1920,
    height: 1080,
    duration: 12.5,
    frameRate: 24,
    numLayers: 3,
    workAreaStart: 0,
    workAreaDuration: 10,
    selected: true,
  };
  const aeTextDocument = {
    text: "Hello",
    font: "ArialMT",
    fontSize: 48,
    fillColor: [1, 1, 1],
    strokeColor: [0, 0, 0],
    applyFill: false,
    applyStroke: false,
    strokeWidth: 6,
    strokeOverFill: false,
    tracking: 10,
    justification: "center",
  };
  const aeTextProperty = {
    value: aeTextDocument,
    setValue(value) {
      this.value = value;
    },
  };
  const aeTextGroup = {
    property(name) {
      return name === "ADBE Text Document" ? aeTextProperty : null;
    },
  };
  const aeMask = {
    id: "mask-1",
    name: "Mask 1",
    maskMode: "add",
    inverted: false,
    locked: false,
    rotoBezier: true,
    property(name) {
      return {
        "ADBE Mask Opacity": { value: 100 },
        "ADBE Mask Feather": { value: [2, 2] },
        "ADBE Mask Expansion": { value: 0 },
      }[name] || null;
    },
  };
  const aeMaskGroup = {
    numProperties: 1,
    property(index) {
      return index === 1 ? aeMask : null;
    },
  };
  const aeEffect = {
    id: "fx-1",
    name: "Gaussian Blur",
    matchName: "ADBE Gaussian Blur 2",
    enabled: true,
    active: true,
    selected: false,
    numProperties: 2,
  };
  const aeEffectGroup = {
    numProperties: 1,
    property(index) {
      return index === 1 ? aeEffect : null;
    },
  };
  const aeTransformValues = {};
  const aeTransformKeyframes = {};
  const aeTransformPropMeta = {
    "ADBE Opacity": { valueType: "OneD" },
    "ADBE Rotate Z": { valueType: "OneD" },
    "ADBE Position": { valueType: "ThreeD_SPATIAL" },
    "ADBE Anchor Point": { valueType: "ThreeD_SPATIAL" },
    "ADBE Scale": { valueType: "ThreeD" },
  };
  const aeLayerMoves = [];
  const aeCameraCalls = [];
  const aeLightCalls = [];
  let aeNextLayerId = 40;
  let aeNullCount = 0;
  let aeShapeCount = 0;
  function easeDimsFor(valueType) {
    if (valueType === "TwoD") return 2;
    if (valueType === "ThreeD") return 3;
    return 1;
  }
  const aeTransformProps = {};
  const aeTransformGroup = {
    property(name) {
      if (aeTransformProps[name]) return aeTransformProps[name];
      const valueType = (aeTransformPropMeta[name] || { valueType: "OneD" }).valueType;
      const dims = easeDimsFor(valueType);
      const list = (aeTransformKeyframes[name] ||= []);
      aeTransformProps[name] = {
        propertyValueType: valueType,
        isSpatial: valueType.endsWith("_SPATIAL"),
        keyRoving(index) { return !!list[index - 1].roving; },
        get numKeys() { return list.length; },
        setValue(value) {
          aeTransformValues[name] = value;
        },
        setValueAtTime(time, value) {
          const existing = list.find((k) => Math.abs(k.time - time) <= 1e-4);
          if (existing) {
            existing.value = value;
            return;
          }
          const defaultEase = () => Array.from({ length: dims }, () => ({ speed: 0, influence: 33.333 }));
          list.push({
            time,
            value,
            inInterpolation: "LINEAR",
            outInterpolation: "LINEAR",
            inEase: defaultEase(),
            outEase: defaultEase(),
          });
          list.sort((a, b) => a.time - b.time);
        },
        keyTime(index) { return list[index - 1].time; },
        keyValue(index) { return list[index - 1].value; },
        nearestKeyIndex(time) {
          let best = 0;
          let bestDiff = Infinity;
          for (let i = 0; i < list.length; i += 1) {
            const diff = Math.abs(list[i].time - time);
            if (diff < bestDiff) { bestDiff = diff; best = i + 1; }
          }
          return best;
        },
        keyInInterpolationType(index) { return list[index - 1].inInterpolation; },
        keyOutInterpolationType(index) { return list[index - 1].outInterpolation; },
        setInterpolationTypeAtKey(index, inType, outType) {
          list[index - 1].inInterpolation = inType;
          list[index - 1].outInterpolation = outType;
        },
        keyInTemporalEase(index) { return list[index - 1].inEase; },
        keyOutTemporalEase(index) { return list[index - 1].outEase; },
        setTemporalEaseAtKey(index, inEase, outEase) {
          // AE can retime a roving middle key when only the first key's ease changes.
          if (index === 1 && list[1]?.roving) list[1].time = 1.5;
          if (inEase.length !== dims || outEase.length !== dims) {
            throw new Error(`Expected ${dims} ease entries, got ${inEase.length}/${outEase.length}`);
          }
          list[index - 1].inEase = inEase.map((e) => ({ speed: e.speed, influence: e.influence }));
          list[index - 1].outEase = outEase.map((e) => ({ speed: e.speed, influence: e.influence }));
          // Simulate AE switching interpolation to BEZIER when ease is applied.
          list[index - 1].inInterpolation = "BEZIER";
          list[index - 1].outInterpolation = "BEZIER";
        },
      };
      return aeTransformProps[name];
    },
  };
  const aeTextLayer = {
    id: 11,
    index: 1,
    name: "Title",
    typeName: "TextLayer",
    selected: true,
    enabled: true,
    solo: false,
    locked: false,
    shy: false,
    threeDLayer: false,
    nullLayer: false,
    parent: null,
    startTime: 0,
    inPoint: 0,
    outPoint: 12.5,
    stretch: 100,
    width: 1920,
    height: 1080,
    hasVideo: true,
    hasAudio: false,
    moveToBeginning() { aeLayerMoves.push(["moveToBeginning", this.id]); },
    moveToEnd() { aeLayerMoves.push(["moveToEnd", this.id]); },
    moveBefore(target) { aeLayerMoves.push(["moveBefore", this.id, target.id]); },
    moveAfter(target) { aeLayerMoves.push(["moveAfter", this.id, target.id]); },
    duplicate() { return duplicateAeLayer(this); },
    remove() { removeAeLayer(this); },
    property(name) {
      return {
        "ADBE Text Properties": aeTextGroup,
        "ADBE Mask Parade": aeMaskGroup,
        "ADBE Effect Parade": aeEffectGroup,
        "ADBE Transform Group": aeTransformGroup,
      }[name] || null;
    },
  };
  const aePlateLayer = {
    ...aeTextLayer,
    id: 12,
    index: 2,
    name: "Plate",
    typeName: "AVLayer",
    selected: false,
    source: { id: 2, name: "plate.mov" },
    property(name) {
      return name === "ADBE Effect Parade" ? aeEffectGroup : null;
    },
  };
  const aeFootage = {
    id: 2,
    name: "plate.mov",
    typeName: "Footage",
    width: 1920,
    height: 1080,
    duration: 12.5,
    frameRate: 24,
    hasVideo: true,
    hasAudio: false,
    parentFolder: aeFolder,
    mainSource: { file: { fsName: "C:/plates/plate.mov" }, missingFootage: false },
    selected: false,
  };
  const aeItems = [aeComp, aeFootage, aeFolder];
  const aeLayers = [aeTextLayer, aePlateLayer];
  function duplicateAeLayer(layer) {
    const copy = { ...layer, id: aeNextLayerId++, name: `${layer.name} 2` };
    return addAeLayer(copy, true);
  }
  function removeAeLayer(layer) {
    const position = aeLayers.indexOf(layer);
    if (position < 0) throw new Error("After Effects layer unavailable");
    aeLayers.splice(position, 1);
    for (let index = 0; index < aeLayers.length; index += 1) aeLayers[index].index = index + 1;
    aeComp.numLayers = aeLayers.length;
  }
  function defineAeLayerTiming(layer) {
    let startTime = Number(layer.startTime) || 0;
    let inPoint = Number(layer.inPoint) || 0;
    let outPoint = typeof layer.outPoint === "number" ? layer.outPoint : aeComp.duration;
    Object.defineProperty(layer, "startTime", {
      enumerable: true,
      configurable: true,
      get() { return startTime; },
      set(value) {
        // After Effects shifts both endpoints by the startTime delta.
        const delta = Number(value) - startTime;
        startTime = Number(value);
        inPoint += delta;
        outPoint += delta;
      },
    });
    Object.defineProperty(layer, "inPoint", {
      enumerable: true,
      configurable: true,
      get() { return inPoint; },
      set(value) {
        const nextInPoint = Number(value);
        const delta = nextInPoint - inPoint;
        inPoint = nextInPoint;
        // Native AE auto-extends outPoint when inPoint advances; the observed
        // transition (1, 3, 3.5) --inPoint=4--> (1, 4, 5.5) is modeled here.
        outPoint += 2 * delta;
      },
    });
    Object.defineProperty(layer, "outPoint", {
      enumerable: true,
      configurable: true,
      get() { return outPoint; },
      set(value) { outPoint = Number(value); },
    });
  }
  function addAeLayer(layer, preserveState = false) {
    layer.id ||= 10 + aeLayers.length + 1;
    layer.index = aeLayers.length + 1;
    if (!preserveState) {
      layer.selected = false;
      layer.enabled = true;
      layer.solo = false;
      layer.locked = false;
      layer.shy = false;
      layer.startTime = 0;
      layer.inPoint = 0;
      layer.outPoint ||= aeComp.duration;
      layer.stretch = 100;
    }
    if (typeof layer.threeDLayer === "undefined") layer.threeDLayer = false;
    if (typeof layer.nullLayer === "undefined") layer.nullLayer = false;
    if (typeof layer.parent === "undefined") layer.parent = null;
    layer.property ||= layer.typeName === "TextLayer" ? aeTextLayer.property : () => null;
    layer.duplicate ||= aeTextLayer.duplicate;
    layer.remove ||= aeTextLayer.remove;
    defineAeLayerTiming(layer);
    aeLayers.push(layer);
    aeComp.numLayers = aeLayers.length;
    return layer;
  }
  const aeOutputModule = {
    name: "Lossless",
    file: { fsName: "C:/renders/Main Comp.mov", fullName: "C:/renders/Main Comp.mov", name: "Main Comp.mov" },
    includeSourceXMP: true,
    postRenderAction: "NONE",
    templates: ["Lossless", "H.264"],
    settings: { Format: "QuickTime" },
    applyTemplate(name) {
      this.name = name;
    },
    getSettings() {
      return this.settings;
    },
    setSettings(settings) {
      this.settings = settings;
      const outputInfo = settings["Output File Info"];
      if (outputInfo && outputInfo["Full Flat Path"]) {
        this.file = { fsName: outputInfo["Full Flat Path"], fullName: outputInfo["Full Flat Path"], name: outputInfo["Full Flat Path"].split(/[\\/]/).pop() };
      }
    },
    saveAsTemplate(name) {
      this.templates.push(name);
    },
  };
  const aeRenderQueueItems = [];
  function createRenderQueueItem(comp) {
    const item = {
      id: `rq-${aeRenderQueueItems.length + 1}`,
      index: aeRenderQueueItems.length + 1,
      comp,
      elapsedSeconds: null,
      outputModules: { length: 1 },
      queueItemNotify: false,
      render: true,
      skipFrames: 0,
      status: "QUEUED",
      templates: ["Best Settings"],
      timeSpanStart: 0,
      timeSpanDuration: comp.duration,
      settings: { Quality: "Best" },
      applyTemplate(name) {
        this.settings = { template: name };
      },
      getSettings() {
        return this.settings;
      },
      setSettings(settings) {
        this.settings = settings;
      },
      outputModule(index) {
        return index === 1 ? aeOutputModule : null;
      },
    };
    aeRenderQueueItems.push(item);
    return item;
  }
  createRenderQueueItem(aeComp);
  const aeRenderQueue = {
    canQueueInAME: true,
    queueNotify: false,
    rendering: false,
    get numItems() {
      return aeRenderQueueItems.length;
    },
    item(index) {
      return aeRenderQueueItems[index - 1] || null;
    },
    items: {
      add(comp) {
        return createRenderQueueItem(comp);
      },
    },
    render() {
      this.rendering = false;
    },
    pauseRendering(pause) {
      this.rendering = Boolean(pause);
    },
    stopRendering() {
      this.rendering = false;
    },
    showWindow() {},
    queueInAME() {},
  };
  aeComp.numLayers = aeLayers.length;
  aeComp.selectedLayers = [aeTextLayer];
  aeComp.layer = (index) => aeLayers[index - 1];
  aeComp.layers = {
    addText(text) {
      return addAeLayer({ name: text, typeName: "TextLayer", width: 1920, height: 1080, hasVideo: true, hasAudio: false });
    },
    addSolid(color, name, width, height, pixelAspect, duration) {
      return addAeLayer({ name, typeName: "AVLayer", width, height, pixelAspect, duration, color, hasVideo: true, hasAudio: false });
    },
    add(item, duration) {
      return addAeLayer({ name: item.name, typeName: "AVLayer", source: item, duration, width: item.width, height: item.height, hasVideo: item.hasVideo, hasAudio: item.hasAudio });
    },
    addNull(duration) {
      return addAeLayer({ name: `Null ${++aeNullCount}`, typeName: "AVLayer", nullLayer: true, width: 1920, height: 1080, hasVideo: true, hasAudio: false, outPoint: duration === undefined ? aeComp.duration : duration });
    },
    addCamera(name, centerPoint) {
      aeCameraCalls.push({ name, centerPoint });
      return addAeLayer({ name, typeName: "CameraLayer", threeDLayer: true, width: 1920, height: 1080, hasVideo: false, hasAudio: false, centerPoint });
    },
    addLight(name, centerPoint) {
      aeLightCalls.push({ name, centerPoint });
      return addAeLayer({ name, typeName: "LightLayer", threeDLayer: true, width: 1920, height: 1080, hasVideo: false, hasAudio: false, centerPoint });
    },
    addShape() {
      return addAeLayer({ name: `Shape Layer ${++aeShapeCount}`, typeName: "ShapeLayer", hasVideo: true, hasAudio: false });
    },
  };
  const aeProject = {
    file: { name: "demo.aep", fsName: "C:/demo.aep" },
    numItems: aeItems.length,
    activeItem: aeComp,
    renderQueue: aeRenderQueue,
    item(index) {
      return aeItems[index - 1];
    },
    importFile(importOptions) {
      const item = { ...aeFootage, id: aeItems.length + 1, name: importOptions.file.name, mainSource: { file: importOptions.file, missingFootage: false } };
      aeItems.push(item);
      this.numItems = aeItems.length;
      return item;
    },
    items: {
      addComp(name, width, height, pixelAspect, duration, frameRate) {
        const comp = { ...aeComp, id: aeItems.length + 1, name, width, height, pixelAspect, duration, frameRate, selected: false };
        aeItems.push(comp);
        aeProject.numItems = aeItems.length;
        return comp;
      },
    },
  };
  const aeApp = {
    version: "24.4.1",
    project: aeProject,
    open(file) {
      aeProject.file = file;
      return aeProject;
    },
    beginUndoGroup(name) {
      aeUndoGroups.push(["begin", name]);
    },
    endUndoGroup() {
      aeUndoGroups.push(["end"]);
    },
  };
  const aeUndoGroups = [];
  const ae = loadDispatcher(afterEffectsDispatcherPath, {
    app: aeApp,
    File: function File(filePath) {
      return { fsName: filePath, fullName: filePath, name: String(filePath).split(/[\\/]/).pop() };
    },
    ImportOptions: function ImportOptions(file) {
      this.file = file;
    },
    TextDocument: function TextDocument(text) {
      this.text = text;
      // Match After Effects 2025 ExtendScript: style writes fail on an unassociated TextDocument.
      for (const key of ["font", "fontSize", "fillColor", "strokeColor", "applyFill", "applyStroke", "strokeWidth", "strokeOverFill", "tracking", "justification"]) {
        Object.defineProperty(this, key, {
          enumerable: true,
          get() { return undefined; },
          set() { throw new Error("After Effects error: Unable to set value as it is not associated with a layer."); }
        });
      }
    },
    GetSettingsFormat: { STRING: "STRING", STRING_SETTABLE: "STRING_SETTABLE", NUMBER: "NUMBER", NUMBER_SETTABLE: "NUMBER_SETTABLE" },
    PropertyValueType: { OneD: "OneD", TwoD: "TwoD", ThreeD: "ThreeD", TwoD_SPATIAL: "TwoD_SPATIAL", ThreeD_SPATIAL: "ThreeD_SPATIAL" },
    KeyframeInterpolationType: { LINEAR: "LINEAR", BEZIER: "BEZIER", HOLD: "HOLD" },
    KeyframeEase: function KeyframeEase(speed, influence) {
      this.speed = speed;
      this.influence = influence;
    },
  });
  const collidingLayers = [{ id: 10, index: 1 }, { id: 11, index: 2 }, { id: 2, index: 3 }];
  assert.strictEqual(ae.adobepyAfterEffectsFindLayer({ numLayers: 3, layer: (i) => collidingLayers[i - 1] }, 2), collidingLayers[2]);
  ae.adobepyAfterEffectsSetSourceText(aeTextLayer, { text: "Hello" });
  assert.strictEqual(aeTextProperty.value, aeTextDocument, "text update must mutate the layer-associated TextDocument in place");
  for (const key of ["applyFill", "applyStroke", "strokeWidth", "strokeOverFill"]) {
    assert.strictEqual(aeTextProperty.value[key], aeTextDocument[key], `text update lost ${key}`);
  }
  assert.deepStrictEqual(dispatch(ae, "ae_app", "app", "getVersion").result, "24.4.1");
  assert.strictEqual(dispatch(ae, "ae_open", "app", "openProject", ["C:/templates/intro.aep"]).result.path, "C:/templates/intro.aep");
  assert.deepStrictEqual(dispatch(ae, "ae_project", "project", "getActive").result, { name: "intro.aep", path: "C:/templates/intro.aep", itemCount: 3, dirty: null });
  assert.strictEqual(dispatch(ae, "ae_items", "project", "getItems").result[0].itemType, "composition");
  assert.strictEqual(dispatch(ae, "ae_comps", "project", "getCompositions").result[0].numLayers, 2);
  assert.strictEqual(dispatch(ae, "ae_footage", "project", "getFootageItems").result[0].filePath, "C:/plates/plate.mov");
  assert.strictEqual(dispatch(ae, "ae_folders", "project", "getFolders").result[0].itemCount, 1);
  assert.strictEqual(dispatch(ae, "ae_active_item", "project", "getActiveItem").result.isActive, true);
  assert.strictEqual(dispatch(ae, "ae_selected", "project", "getSelectedItems").result[0].name, "Main Comp");
  assert.strictEqual(dispatch(ae, "ae_by_id", "item", "getById", [2]).result.name, "plate.mov");
  assert.strictEqual(dispatch(ae, "ae_by_name", "item", "getByName", ["Main Comp"]).result[0].id, 1);
  assert.strictEqual(dispatch(ae, "ae_layers", "layer", "getLayers", [1]).result[0].layerType, "text");
  assert.strictEqual(dispatch(ae, "ae_selected_layers", "layer", "getSelected", [1]).result[0].name, "Title");
  assert.strictEqual(dispatch(ae, "ae_layer_by_id", "layer", "getById", [1, 11]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_masks", "mask", "getMasks", [1, 11]).result[0].maskMode, "add");
  assert.strictEqual(dispatch(ae, "ae_effects", "effect", "getEffects", [1, 11]).result[0].matchName, "ADBE Gaussian Blur 2");
  assert.strictEqual(dispatch(ae, "ae_effect_by_name", "effect", "getByName", [1, 11, "Gaussian Blur"]).result.id, "fx-1");
  assert.strictEqual(dispatch(ae, "ae_source_text", "text", "getSourceText", [1, 11]).result.text, "Hello");
  assert.strictEqual(dispatch(ae, "ae_set_text", "text", "setSourceText", [1, 11, { text: "World", fontSize: 36 }]).result.text, "World");
  assert.strictEqual(aeTextProperty.value.fontSize, 36);
  assert.strictEqual(dispatch(ae, "ae_missing_text", "text", "setSourceText", [1, 12, { text: "Nope" }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "ae_import", "project", "importFile", [{ path: "C:/media/logo.png" }]).result.name, "logo.png");
  assert.strictEqual(dispatch(ae, "ae_create_comp", "project", "createComposition", [{ name: "Intro", width: 1280, height: 720, duration: 5, frameRate: 30 }]).result.name, "Intro");
  assert.strictEqual(dispatch(ae, "ae_create_text", "layer", "createText", [1, { text: "DCC-MCP", name: "Headline" }]).result.name, "Headline");
  assert.strictEqual(dispatch(ae, "ae_create_solid", "layer", "createSolid", [1, { name: "Background", color: [0.1, 0.2, 0.3] }]).result.name, "Background");
  assert.strictEqual(dispatch(ae, "ae_create_footage", "layer", "createFootage", [1, { item: 2 }]).result.sourceId, 2);
  assert.strictEqual(dispatch(ae, "ae_transform", "layer", "setTransform", [1, 11, { position: [960, 540], opacity: 80 }]).result.name, "Title");
  assert.deepStrictEqual(normalizeVmValue(aeTransformValues["ADBE Position"]), [960, 540]);
  assert.strictEqual(dispatch(ae, "ae_keyframes", "layer", "setKeyframes", [1, 11, { property: "scale", keyframes: [{ time: 0, value: [0, 0] }, { time: 1, value: [100, 100] }] }]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_move_beginning", "layer", "moveToBeginning", [1, 11]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_move_end", "layer", "moveToEnd", [1, 11]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_move_before", "layer", "moveBefore", [1, 11, 12]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_move_after", "layer", "moveAfter", [1, 11, 12]).result.name, "Title");
  assert.deepStrictEqual(aeLayerMoves, [["moveToBeginning", 11], ["moveToEnd", 11], ["moveBefore", 11, 12], ["moveAfter", 11, 12]]);
  const scaleReadback = dispatch(ae, "ae_get_scale_kf", "layer", "getKeyframes", [1, 11, "scale"]).result;
  assert.strictEqual(scaleReadback.length, 2);
  assert.strictEqual(scaleReadback[0].time, 0);
  assert.deepStrictEqual(scaleReadback[0].value, [0, 0]);
  assert.strictEqual(scaleReadback[0].inInterpolation, "LINEAR");
  assert.strictEqual(scaleReadback[0].outInterpolation, "LINEAR");
  assert.strictEqual(scaleReadback[0].inEase.length, 3);
  // Asymmetric interpolation on opacity: update only outInterpolation on first keyframe without duplicating keys.
  assert.strictEqual(dispatch(ae, "ae_op_kf", "layer", "setKeyframes", [1, 11, { property: "opacity", keyframes: [{ time: 0, value: 0, interpolation: "LINEAR" }, { time: 1, value: 100, interpolation: "LINEAR" }] }]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_op_hold", "layer", "setKeyframes", [1, 11, { property: "opacity", keyframes: [{ time: 0, outInterpolation: "HOLD" }] }]).result.name, "Title");
  const opacityReadback = dispatch(ae, "ae_get_op_kf", "layer", "getKeyframes", [1, 11, "opacity"]).result;
  assert.strictEqual(opacityReadback.length, 2);
  assert.strictEqual(opacityReadback[0].inInterpolation, "LINEAR");
  assert.strictEqual(opacityReadback[0].outInterpolation, "HOLD");
  assert.strictEqual(opacityReadback[1].inInterpolation, "LINEAR");
  // Spatial position (ThreeD_SPATIAL) requires 1 ease entry; omitting outEase preserves it; outInterpolation stays HOLD after ease write.
  assert.strictEqual(dispatch(ae, "ae_pos_kf", "layer", "setKeyframes", [1, 11, { property: "position", keyframes: [{ time: 0, value: [0, 0, 0], inInterpolation: "BEZIER", outInterpolation: "HOLD", inEase: { speed: 12, influence: 60 }, outEase: { speed: 0, influence: 40 } }, { time: 1, value: [100, 50, 0], interpolation: "BEZIER", inEase: [{ speed: 0, influence: 85 }] }] }]).result.name, "Title");
  const posReadback = dispatch(ae, "ae_get_pos_kf", "layer", "getKeyframes", [1, 11, "position"]).result;
  assert.strictEqual(posReadback[0].inInterpolation, "BEZIER");
  assert.strictEqual(posReadback[0].outInterpolation, "HOLD");
  assert.deepStrictEqual(posReadback[0].inEase, [{ speed: 12, influence: 60 }]);
  assert.deepStrictEqual(posReadback[0].outEase, [{ speed: 0, influence: 40 }]);
  assert.deepStrictEqual(posReadback[1].inEase, [{ speed: 0, influence: 85 }]);
  assert.strictEqual(posReadback[1].outEase[0].influence, 33.333);
  // Roving spatial keys can be retimed onto later target times by an earlier value write.
  const position = aeTransformKeyframes["ADBE Position"];
  const writePosition = (keyframes) => dispatch(ae, "ae_roving", "layer", "setKeyframesWithOptions",
    [1, 11, { property: "position", keyframes }]);
  // Reproduce the Codex P2 scenario: (0,0), (1,100; roving), (2,200), then batch
  // (2s: 400) followed by (0.5s: 200 + outEase). The first value write slides the
  // roving key to 0.5s; the second would collide with it and retime it again.
  position.length = 0;
  position.push({
    time: 0, value: [0, 0, 0], inInterpolation: "LINEAR", outInterpolation: "LINEAR",
    inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }], roving: false,
  });
  position.push({
    time: 1, value: [100, 0, 0], inInterpolation: "LINEAR", outInterpolation: "LINEAR",
    inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }], roving: true,
  });
  position.push({
    time: 2, value: [200, 0, 0], inInterpolation: "LINEAR", outInterpolation: "LINEAR",
    inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }], roving: false,
  });
  const valueAt = (time) => {
    const k = position.find((item) => Math.abs(item.time - time) <= 1e-4);
    return k ? k.value[0] : 0;
  };
  const simulateRovingSlide = (valueKey) => {
    // Straight constant-speed path: editing a value slides the roving middle key
    // to the midpoint of the new segment, then back to 1s after the later edit.
    const left = valueKey.time < 1 ? valueKey.time : 0;
    const right = valueKey.time < 1 ? 1 : valueKey.time;
    const leftValue = valueKey.time < 1 ? valueKey.value[0] : valueAt(0);
    const rightValue = valueKey.time < 1 ? valueAt(1) : valueKey.value[0];
    const targetSlide = ((leftValue + rightValue) / 2 - leftValue) / (rightValue - leftValue);
    position[1].time = left + (right - left) * targetSlide;
  };
  const rovingPositions = aeTransformGroup.property("ADBE Position");
  const originalSetValueAtTime = rovingPositions.setValueAtTime;
  let rovingSlideCalls = 0;
  rovingPositions.setValueAtTime = function (time, value) {
    originalSetValueAtTime.call(this, time, value);
    if (position[1].roving) {
      rovingSlideCalls += 1;
      simulateRovingSlide({ time, value });
    }
  };
  const afterRovingSlide = JSON.stringify(position);
  assert.match(writePosition([
    { time: 2, value: [400, 0, 0] },
    { time: 0.5, value: [200, 0, 0], outEase: { speed: 75, influence: 60 } },
  ]).error.message, /roving/i);
  assert.strictEqual(JSON.stringify(position), afterRovingSlide, "unsafe roving batch must not write any values");
  assert.strictEqual(rovingSlideCalls, 0, "unsafe batch must never invoke the roving retime hook");
  // A value write followed by a curve edit, a curve on a roving target, or a
  // subsequent value targeting a roving or newly created key is rejected preflight.
  const endpoint = { time: 2, value: [900, 50, 0] };
  const curve = { time: 1, outEase: { speed: 75, influence: 60 } };
  for (const batch of [[endpoint, curve], [curve, endpoint], [endpoint, { ...curve, value: [100, 50, 0] }],
    [endpoint, { time: 1, value: [220, 50, 0] }], [endpoint, { time: 3, value: [1000, 0, 0] }]]) {
    assert.match(writePosition(batch).error.message, /roving/i);
    assert.strictEqual(JSON.stringify(position), afterRovingSlide);
  }
  assert.strictEqual(rovingSlideCalls, 0, "rejected batches must not run any value write");
  // A single value write or a curve-only batch remains allowed while roving keys exist.
  assert.strictEqual(writePosition([endpoint]).result.name, "Title");
  assert.strictEqual(valueAt(2), 900);
  assert.ok(rovingSlideCalls > 0, "value writes must trigger the roving retime hook");
  assert.strictEqual(writePosition([curve]).result.name, "Title");
  assert.strictEqual(position.find((k) => Math.abs(k.time - 1) <= 1e-4).outEase[0].speed, 75);
  assert.strictEqual(writePosition([{ ...endpoint, inInterpolation: "BEZIER" }]).result.name, "Title");
  const firstEase = { time: 0, outEase: { speed: 0, influence: 75 } };
  assert.strictEqual(writePosition([firstEase, { time: 1, out_ease: { speed: 42, influence: 55 } }]).result.name, "Title");
  assert.strictEqual(position[1].outEase[0].speed, 42);
  assert.strictEqual(position[1].time, 1.5);
  assert.strictEqual(position[1].roving, true);
  assert.strictEqual(position.length, 3);
  // Pure value batch on existing non-roving keys stays allowed (no regression on main/b2f15532).
  assert.strictEqual(writePosition([{ time: 0, value: [20, 0, 0] }, { time: 2, value: [950, 50, 0] }]).result.name, "Title");
  assert.strictEqual(valueAt(0), 20);
  assert.strictEqual(valueAt(2), 950);
  assert.deepStrictEqual(position.map((k) => k.time), [0, 1, 2], "fixed keys must keep their times");
  // A single leading value-only write may insert a new key or update a roving key.
  assert.strictEqual(writePosition([{ time: 0.5, value: [50, 25, 0] }]).result.name, "Title");
  assert.ok(position.some((k) => Math.abs(k.time - 0.5) <= 1e-4 && k.value[0] === 50), "single leading value write must insert the new key");
  assert.strictEqual(writePosition([{ time: 1, value: [220, 50, 0] }]).result.name, "Title");
  assert.ok(position.some((k) => Math.abs(k.time - 1) <= 1e-4 && k.value[0] === 220), "single value write must update the roving key");
  // A value write after the first cannot target a roving or newly created key.
  const beforeUnsafeValueBatch = JSON.stringify(position);
  assert.strictEqual(writePosition([{ time: 2, value: [950, 50, 0] }, { time: 1, value: [220, 50, 0] }]).error.code, -32004);
  assert.strictEqual(JSON.stringify(position), beforeUnsafeValueBatch, "batch with a new key after a value write must be rejected before any write");
  // ThreeD scale accepts 3-element ease array and rejects wrong lengths / invalid interpolation / out-of-range influence.
  assert.strictEqual(dispatch(ae, "ae_scale_ease", "layer", "setKeyframes", [1, 11, { property: "scale", keyframes: [{ time: 1, value: [100, 100, 100], inEase: [{ speed: 0, influence: 70 }, { speed: 5, influence: 80 }, { speed: 0, influence: 50 }] }] }]).result.name, "Title");
  assert.deepStrictEqual(dispatch(ae, "ae_get_scale_ease", "layer", "getKeyframes", [1, 11, "scale"]).result[1].inEase, [{ speed: 0, influence: 70 }, { speed: 5, influence: 80 }, { speed: 0, influence: 50 }]);
  assert.strictEqual(dispatch(ae, "ae_bad_ease_len", "layer", "setKeyframes", [1, 11, { property: "scale", keyframes: [{ time: 1, value: [100, 100, 100], inEase: [{ speed: 0, influence: 50 }, { speed: 0, influence: 50 }] }] }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "ae_bad_interp", "layer", "setKeyframes", [1, 11, { property: "opacity", keyframes: [{ time: 0, value: 0, interpolation: "EASE_MAGIC" }] }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "ae_bad_inf", "layer", "setKeyframes", [1, 11, { property: "opacity", keyframes: [{ time: 0, value: 0, inEase: { speed: 0, influence: 150 } }] }]).error.code, -32004);
  // Updating one side's ease keeps the other side's interpolation even though the host resets both when ease is applied.
  assert.strictEqual(dispatch(ae, "ae_rot_kf", "layer", "setKeyframes", [1, 11, { property: "rotation", keyframes: [{ time: 0, value: 0 }, { time: 1, value: 50, inInterpolation: "LINEAR", outInterpolation: "HOLD" }, { time: 2, value: 100 }] }]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_rot_in_ease", "layer", "setKeyframes", [1, 11, { property: "rotation", keyframes: [{ time: 1, inInterpolation: "BEZIER", inEase: { speed: 0, influence: 65 } }] }]).result.name, "Title");
  const rotReadback = dispatch(ae, "ae_get_rot_kf", "layer", "getKeyframes", [1, 11, "rotation"]).result;
  assert.strictEqual(rotReadback.length, 3);
  assert.strictEqual(rotReadback[1].inInterpolation, "BEZIER");
  assert.strictEqual(rotReadback[1].outInterpolation, "HOLD");
  assert.deepStrictEqual(rotReadback[1].inEase, [{ speed: 0, influence: 65 }]);
  // A curve-only entry whose key is missing rejects the whole batch before any value is written.
  assert.strictEqual(dispatch(ae, "ae_rot_missing", "layer", "setKeyframes", [1, 11, { property: "rotation", keyframes: [{ time: 0, value: 55 }, { time: 1.5, outInterpolation: "HOLD" }] }]).error.code, -32004);
  const rotAfterMissing = dispatch(ae, "ae_get_rot_missing", "layer", "getKeyframes", [1, 11, "rotation"]).result;
  assert.strictEqual(rotAfterMissing.length, 3);
  assert.strictEqual(rotAfterMissing[0].value, 0);
  // A curve-only entry may target a key created earlier in the same batch.
  assert.strictEqual(dispatch(ae, "ae_rot_same_batch", "layer", "setKeyframes", [1, 11, { property: "rotation", keyframes: [{ time: 3, value: 120 }, { time: 3, outInterpolation: "HOLD" }] }]).result.name, "Title");
  const rotSameBatch = dispatch(ae, "ae_get_rot_same_batch", "layer", "getKeyframes", [1, 11, "rotation"]).result;
  assert.strictEqual(rotSameBatch.length, 4);
  assert.strictEqual(rotSameBatch[3].outInterpolation, "HOLD");
  // Ease alone selects Bezier on its own side, including when creating a key.
  const easeOnly = [
    { time: 1, outEase: { speed: 0, influence: 65 } },
    { time: 2, value: 0, inEase: { speed: 0, influence: 55 } },
  ];
  assert.strictEqual(dispatch(ae, "ae_ease_only", "layer", "setKeyframes",
    [1, 11, { property: "opacity", keyframes: easeOnly }]).result.name, "Title");
  const eased = dispatch(ae, "ae_get_ease_only", "layer", "getKeyframes", [1, 11, "opacity"]).result;
  assert.strictEqual(eased.length, 3);
  assert.strictEqual(eased[1].inInterpolation, "LINEAR");
  assert.strictEqual(eased[1].outInterpolation, "BEZIER");
  assert.strictEqual(eased[1].outEase[0].influence, 65);
  assert.strictEqual(eased[2].inInterpolation, "BEZIER");
  assert.strictEqual(eased[2].outInterpolation, "LINEAR");
  assert.strictEqual(eased[2].inEase[0].influence, 55);
  // A null camelCase curve field falls through to the snake_case alias.
  assert.strictEqual(dispatch(ae, "ae_null_alias", "layer", "setKeyframesWithOptions",
    [1, 11, { property: "opacity", keyframes: [{ time: 1, inInterpolation: null, in_interpolation: "HOLD" }] }]).result.name, "Title");
  assert.strictEqual(dispatch(ae, "ae_get_null_alias", "layer", "getKeyframes", [1, 11, "opacity"]).result[1].inInterpolation, "HOLD");
  // Ease-only edits still infer Bezier when KeyframeInterpolationType is unavailable.
  const aeNoInterpType = loadDispatcher(afterEffectsDispatcherPath, {
    app: aeApp,
    File: function File(filePath) { return { fsName: filePath, fullName: filePath, name: String(filePath).split(/[\\/]/).pop() }; },
    ImportOptions: function ImportOptions(file) { this.file = file; },
    TextDocument: function TextDocument(text) { this.text = text; },
    GetSettingsFormat: { STRING: "STRING", STRING_SETTABLE: "STRING_SETTABLE", NUMBER: "NUMBER", NUMBER_SETTABLE: "NUMBER_SETTABLE" },
    PropertyValueType: { OneD: "OneD", TwoD: "TwoD", ThreeD: "ThreeD", TwoD_SPATIAL: "TwoD_SPATIAL", ThreeD_SPATIAL: "ThreeD_SPATIAL" },
    KeyframeEase: function KeyframeEase(speed, influence) { this.speed = speed; this.influence = influence; },
  });
  assert.strictEqual(dispatch(aeNoInterpType, "ae_no_interp_type", "layer", "setKeyframes",
    [1, 11, { property: "opacity", keyframes: [{ time: 0, value: 0, outEase: { speed: 0, influence: 65 } }, { time: 1, value: 100 }] }]).result.name, "Title");
  assert.strictEqual(aeTransformKeyframes["ADBE Opacity"][0].outInterpolation, "BEZIER");
  assert.strictEqual(dispatch(ae, "ae_render_queue", "renderQueue", "get").result.numItems, 1);
  assert.strictEqual(dispatch(ae, "ae_render_items", "renderQueue", "getItems").result[0].compName, "Main Comp");
  assert.strictEqual(dispatch(ae, "ae_render_item", "renderQueue", "getItemByIndex", [1]).result.status, "QUEUED");
  assert.strictEqual(dispatch(ae, "ae_add_comp", "renderQueue", "addComposition", [{ comp: 1, outputPath: "C:/renders/added.mov", outputModuleTemplate: "H.264" }]).result.compId, 1);
  assert.strictEqual(aeOutputModule.file.fsName, "C:/renders/added.mov");
  assert.strictEqual(aeOutputModule.name, "H.264");
  assert.strictEqual(dispatch(ae, "ae_queue_selected", "renderQueue", "queueSelectedCompositions", [{ outputDirectory: "C:/renders/selected" }]).result[0].compName, "Main Comp");
  assert.strictEqual(dispatch(ae, "ae_rq_item_template", "renderQueueItem", "applyTemplate", [1, "Draft Settings"]).result.settings.template, "Draft Settings");
  assert.deepStrictEqual(dispatch(ae, "ae_rq_item_settings", "renderQueueItem", "setSettings", [1, { Quality: "Draft" }]).result.settings, { Quality: "Draft" });
  assert.strictEqual(dispatch(ae, "ae_rq_item_render", "renderQueueItem", "setRender", [1, false]).result.render, false);
  assert.strictEqual(dispatch(ae, "ae_rq_item_notify", "renderQueueItem", "setQueueItemNotify", [1, true]).result.queueItemNotify, true);
  assert.strictEqual(dispatch(ae, "ae_output_modules", "outputModule", "getModules", [1]).result[0].outputPath, "C:/renders/selected/added.mov");
  assert.strictEqual(dispatch(ae, "ae_output_module", "outputModule", "getByIndex", [1, 1]).result.name, "H.264");
  assert.strictEqual(dispatch(ae, "ae_output_template", "outputModule", "applyTemplate", [1, 1, "Lossless"]).result.name, "Lossless");
  assert.deepStrictEqual(dispatch(ae, "ae_output_settings", "outputModule", "setSettings", [1, 1, { Crop: true }]).result.settings, { Crop: true });
  assert.strictEqual(dispatch(ae, "ae_output_path", "outputModule", "setOutputPath", [1, 1, "C:/renders/final.mov"]).result.outputPath, "C:/renders/final.mov");
  assert.ok(dispatch(ae, "ae_output_save", "outputModule", "saveAsTemplate", [1, 1, "Review"]).result.templates.includes("Review"));
  assert.strictEqual(dispatch(ae, "ae_missing_output", "outputModule", "getByIndex", [1, 99]).result, null);
  assert.strictEqual(dispatch(ae, "ae_render", "renderQueue", "render").result.rendering, false);
  assert.strictEqual(dispatch(ae, "ae_pause", "renderQueue", "pauseRendering", [true]).result.rendering, true);
  assert.strictEqual(dispatch(ae, "ae_queue_notify", "renderQueue", "setQueueNotify", [true]).result.queueNotify, true);
  assert.strictEqual(dispatch(ae, "ae_raw", "raw", "evalExtendScript", ["app.version"]).result, "24.4.1");
  assert.strictEqual(dispatch(ae, "ae_missing", "layer", "getActive").error.code, -32601);
  // B1 layer creation primitives return readback data for type and key fields.
  const aeNull = dispatch(ae, "ae_create_null", "layer", "createNull", [1, { name: "Controller", duration: 5 }]).result;
  assert.strictEqual(aeNull.name, "Controller");
  assert.strictEqual(aeNull.typeName, "AVLayer");
  assert.strictEqual(aeNull.typename, "Layer");
  assert.strictEqual(aeNull.nullLayer, true);
  assert.strictEqual(aeNull.threeDLayer, false);
  assert.strictEqual(aeNull.outPoint, 5);
  assert.strictEqual(aeNull.enabled, true);
  assert.strictEqual(aeNull.locked, false);
  assert.strictEqual(aeNull.parentId, null);
  assert.strictEqual(aeNull.parentName, null);
  const aeNullDefault = dispatch(ae, "ae_create_null_default", "layer", "createNull", [1]).result;
  assert.strictEqual(aeNullDefault.name, "Null 2");
  assert.strictEqual(aeNullDefault.nullLayer, true);
  assert.strictEqual(aeNullDefault.outPoint, 12.5);
  const aeCamera = dispatch(ae, "ae_create_camera", "layer", "createCamera", [1]).result;
  assert.strictEqual(aeCamera.name, "Camera");
  assert.strictEqual(aeCamera.typeName, "CameraLayer");
  assert.strictEqual(aeCamera.typename, "CameraLayer");
  assert.strictEqual(aeCamera.layerType, "camera");
  assert.strictEqual(aeCamera.threeDLayer, true);
  assert.deepStrictEqual(normalizeVmValue(aeCameraCalls[0]), { name: "Camera", centerPoint: [960, 540] });
  const aeLight = dispatch(ae, "ae_create_light", "layer", "createLight", [1, { name: "Key", centerPoint: [100, 200] }]).result;
  assert.strictEqual(aeLight.name, "Key");
  assert.strictEqual(aeLight.typeName, "LightLayer");
  assert.strictEqual(aeLight.typename, "LightLayer");
  assert.strictEqual(aeLight.layerType, "light");
  assert.strictEqual(aeLight.threeDLayer, true);
  assert.deepStrictEqual(normalizeVmValue(aeLightCalls[0]), { name: "Key", centerPoint: [100, 200] });
  const aeShape = dispatch(ae, "ae_create_shape", "layer", "createShape", [1, { name: "FX Shape" }]).result;
  assert.strictEqual(aeShape.name, "FX Shape");
  assert.strictEqual(aeShape.typeName, "ShapeLayer");
  assert.strictEqual(aeShape.typename, "ShapeLayer");
  assert.strictEqual(aeShape.layerType, "shapelayer");
  assert.strictEqual(aeShape.threeDLayer, false);
  const aeShapeDefault = dispatch(ae, "ae_create_shape_default", "layer", "createShape", [1]).result;
  assert.strictEqual(aeShapeDefault.name, "Shape Layer 2");
  assert.strictEqual(aeShapeDefault.typeName, "ShapeLayer");
  // Real After Effects 25.6 layers have no usable typeName/typename strings; the
  // host classes are still distinguishable through their native prototypes.
  const aeHostClasses = loadDispatcher(afterEffectsDispatcherPath, {
    AVLayer: function AVLayer() {},
    CameraLayer: function CameraLayer() {},
    LightLayer: function LightLayer() {},
    ShapeLayer: function ShapeLayer() {},
    TextLayer: function TextLayer() {},
  });
  for (const [className, layerType, threeD] of [
    ["AVLayer", "avlayer", undefined],
    ["CameraLayer", "camera", true],
    ["LightLayer", "light", true],
    ["ShapeLayer", "shapelayer", false],
    ["TextLayer", "text", undefined],
  ]) {
    const layer = new aeHostClasses[className]();
    layer.id = 101;
    layer.name = `Host ${className}`;
    layer.typeName = undefined;
    layer.typename = undefined;
    if (threeD !== undefined) layer.threeDLayer = undefined;
    const readback = JSON.parse(JSON.stringify(aeHostClasses.adobepyAfterEffectsLayer(layer, { id: 1 })));
    assert.strictEqual(readback.typeName, className);
    assert.strictEqual(readback.layerType, layerType);
    if (layerType === "camera" || layerType === "light") assert.strictEqual(readback.threeDLayer, true);
  }
  const aeLayerCountBeforeInvalid = aeComp.numLayers;
  assert.match(dispatch(ae, "ae_bad_null_duration", "layer", "createNull", [1, { duration: 0 }]).error.message, /duration/);
  assert.match(dispatch(ae, "ae_bad_null_name", "layer", "createNull", [1, { name: "" }]).error.message, /name/);
  assert.match(dispatch(ae, "ae_bad_camera_options", "layer", "createCamera", [1, "bad"]).error.message, /options/);
  assert.match(dispatch(ae, "ae_bad_camera_point", "layer", "createCamera", [1, { centerPoint: [1, 2, 3] }]).error.message, /centerPoint/);
  assert.strictEqual(aeCameraCalls.length, 1);
  assert.match(dispatch(ae, "ae_bad_light_point", "layer", "createLight", [1, { centerPoint: [1, "x"] }]).error.message, /centerPoint/);
  assert.strictEqual(aeLightCalls.length, 1);
  assert.strictEqual(aeComp.numLayers, aeLayerCountBeforeInvalid);
  // Missing host methods fail clearly before any layer is created.
  const aeOriginalAddShape = aeComp.layers.addShape;
  aeComp.layers.addShape = undefined;
  assert.match(dispatch(ae, "ae_missing_add_shape", "layer", "createShape", [1]).error.message, /LayerCollection\.addShape unavailable/);
  aeComp.layers.addShape = aeOriginalAddShape;
  const aeOriginalAddCamera = aeComp.layers.addCamera;
  aeComp.layers.addCamera = undefined;
  assert.match(dispatch(ae, "ae_missing_add_camera", "layer", "createCamera", [1]).error.message, /LayerCollection\.addCamera unavailable/);
  aeComp.layers.addCamera = aeOriginalAddCamera;
  assert.match(dispatch(ae, "ae_bad_create_comp", "layer", "createNull", [999, {}]).error.message, /composition unavailable/);
  assert.strictEqual(aeComp.numLayers, aeLayerCountBeforeInvalid);
  // A multi-property update validates everything before writing and reads back.
  const aeUpdatedNull = dispatch(ae, "ae_update_null", "layer", "updateLayer", [1, aeNull.id, {
    threeDLayer: true, parent: aeShape.id, inPoint: 1, outPoint: 6, startTime: 0.5, enabled: false, locked: true,
  }]).result;
  assert.strictEqual(aeUpdatedNull.threeDLayer, true);
  assert.strictEqual(aeUpdatedNull.parentId, aeShape.id);
  assert.strictEqual(aeUpdatedNull.parentName, "FX Shape");
  assert.strictEqual(aeUpdatedNull.inPoint, 1);
  assert.strictEqual(aeUpdatedNull.outPoint, 6);
  assert.strictEqual(aeUpdatedNull.startTime, 0.5);
  assert.strictEqual(aeUpdatedNull.enabled, false);
  assert.strictEqual(aeUpdatedNull.locked, true);
  const aeReadNull = dispatch(ae, "ae_read_null", "layer", "getById", [1, aeNull.id]).result;
  assert.strictEqual(aeReadNull.parentId, aeShape.id);
  assert.strictEqual(aeReadNull.parentName, "FX Shape");
  assert.strictEqual(aeReadNull.threeDLayer, true);
  const aeUnboundNull = dispatch(ae, "ae_unbind_null", "layer", "updateLayer", [1, aeNull.id, { parent: null, locked: false }]).result;
  assert.strictEqual(aeUnboundNull.parentId, null);
  assert.strictEqual(aeUnboundNull.parentName, null);
  assert.strictEqual(aeUnboundNull.locked, false);
  const aeSnakeNull = dispatch(ae, "ae_snake_null", "layer", "updateLayer", [1, aeNull.id, {
    three_d_layer: false, in_point: 2, out_point: 4, start_time: 1,
  }]).result;
  assert.strictEqual(aeSnakeNull.threeDLayer, false);
  assert.strictEqual(aeSnakeNull.inPoint, 2);
  assert.strictEqual(aeSnakeNull.outPoint, 4);
  assert.strictEqual(aeSnakeNull.startTime, 1);
  const aeNullStateBefore = JSON.stringify(dispatch(ae, "ae_read_null_before", "layer", "getById", [1, aeNull.id]).result);
  const aeRejectedUpdates = [
    ["ae_bad_bool", { enabled: false, locked: "yes" }, /boolean value for After Effects layer property locked/],
    ["ae_bad_unknown", { enabled: false, id: 99 }, /Unsupported or read-only After Effects layer property: id/],
    ["ae_bad_readonly", { enabled: false, typeName: "Other" }, /Unsupported or read-only After Effects layer property: typeName/],
    ["ae_bad_constructor", { enabled: false, constructor: 123 }, /Unsupported or read-only After Effects layer property: constructor/],
    ["ae_bad_to_string", { enabled: false, toString: "x" }, /Unsupported or read-only After Effects layer property: toString/],
    ["ae_bad_has_own_property", { enabled: false, hasOwnProperty: 1 }, /Unsupported or read-only After Effects layer property: hasOwnProperty/],
    ["ae_bad_value_of", { enabled: false, valueOf: 1 }, /Unsupported or read-only After Effects layer property: valueOf/],
    ["ae_bad_index", { enabled: false, index: 1 }, /Unsupported or read-only After Effects layer property: index/],
    ["ae_bad_duplicate_key", { enabled: false, startTime: 1, start_time: 2 }, /Duplicate After Effects layer property: startTime/],
    ["ae_bad_parent", { enabled: false, parent: 99999 }, /parent layer unavailable/],
    ["ae_bad_parent_type", { enabled: false, parent: true }, /Invalid parent for After Effects layer/],
    ["ae_bad_self_parent", { enabled: false, parent: aeNull.id }, /cannot be parented to itself/],
    ["ae_bad_time_range", { enabled: false, inPoint: 20000 }, /out of range/],
    ["ae_bad_start_range", { enabled: false, startTime: 10801 }, /out of range/],
    ["ae_bad_out_low", { enabled: false, outPoint: -10801 }, /out of range/],
    ["ae_bad_time_type", { enabled: false, startTime: "x" }, /Invalid numeric value/],
    ["ae_bad_time_order", { enabled: false, inPoint: 7, outPoint: 6 }, /inPoint must be less than outPoint/],
    ["ae_bad_in_point", { enabled: false, inPoint: 5 }, /inPoint must be less than outPoint/],
    ["ae_bad_out_point", { enabled: false, outPoint: 2 }, /outPoint must be greater than inPoint/],
  ];
  for (const [id, values, pattern] of aeRejectedUpdates) {
    const rejected = dispatch(ae, id, "layer", "updateLayer", [1, aeNull.id, values]);
    assert.strictEqual(rejected.error && rejected.error.code, -32004, `${id} must fail`);
    assert.match(rejected.error.message, pattern);
  }
  assert.match(dispatch(ae, "ae_bad_update_values", "layer", "updateLayer", [1, aeNull.id, "bad"]).error.message, /must be an object/);
  assert.match(dispatch(ae, "ae_bad_update_missing", "layer", "updateLayer", [1, aeNull.id]).error.message, /must be an object/);
  assert.match(dispatch(ae, "ae_bad_update_layer", "layer", "updateLayer", [1, 99999, { enabled: false }]).error.message, /layer unavailable/);
  const aeProtoPayload = JSON.parse('{"__proto__": 123, "enabled": false}');
  let aeProtoError = null;
  try {
    ae.adobepyAfterEffectsUpdateLayer(aeProject, 1, aeNull.id, aeProtoPayload);
  } catch (error) {
    aeProtoError = error;
  }
  assert.ok(aeProtoError, "own __proto__ property must be rejected");
  assert.match(String(aeProtoError.message || aeProtoError), /Unsupported or read-only After Effects layer property: __proto__/);
  assert.strictEqual(JSON.stringify(dispatch(ae, "ae_read_null_after", "layer", "getById", [1, aeNull.id]).result), aeNullStateBefore, "rejected updates must not change any layer field");
  // Parent cycles and camera/light 3D switches are rejected without writes.
  const aeCycleA = aeNullDefault;
  const aeCycleB = dispatch(ae, "ae_cycle_b", "layer", "createNull", [1, { name: "Cycle B" }]).result;
  assert.strictEqual(dispatch(ae, "ae_cycle_parent", "layer", "updateLayer", [1, aeCycleA.id, { parent: aeCycleB.id }]).result.parentId, aeCycleB.id);
  const aeCycleRejected = dispatch(ae, "ae_cycle_reject", "layer", "updateLayer", [1, aeCycleB.id, { parent: aeCycleA.id }]);
  assert.strictEqual(aeCycleRejected.error.code, -32004);
  assert.match(aeCycleRejected.error.message, /cycle/i);
  assert.strictEqual(dispatch(ae, "ae_cycle_read", "layer", "getById", [1, aeCycleB.id]).result.parentId, null);
  const aeCameraBefore = JSON.stringify(dispatch(ae, "ae_read_camera", "layer", "getById", [1, aeCamera.id]).result);
  const aeCamera3d = dispatch(ae, "ae_camera_3d", "layer", "updateLayer", [1, aeCamera.id, { threeDLayer: false }]);
  assert.strictEqual(aeCamera3d.error.code, -32004);
  assert.match(aeCamera3d.error.message, /always 3D/);
  assert.strictEqual(JSON.stringify(dispatch(ae, "ae_read_camera_after", "layer", "getById", [1, aeCamera.id]).result), aeCameraBefore);
  const aeLight3d = dispatch(ae, "ae_light_3d", "layer", "updateLayer", [1, aeLight.id, { threeDLayer: false }]);
  assert.match(aeLight3d.error.message, /always 3D/);
  // Host write failures and silently ignored writes must be reported as errors.
  const aeRejectLayer = dispatch(ae, "ae_create_reject_layer", "layer", "createNull", [1, { name: "Reject Write" }]).result;
  const aeRejectHostLayer = aeLayers.find((layer) => layer.id === aeRejectLayer.id);
  Object.defineProperty(aeRejectHostLayer, "locked", {
    configurable: true,
    get() { return false; },
    set() { throw new Error("simulated host rejection"); },
  });
  const aeRejectResult = dispatch(ae, "ae_reject_write", "layer", "updateLayer", [1, aeRejectLayer.id, { locked: true }]);
  assert.strictEqual(aeRejectResult.error.code, -32004);
  assert.match(aeRejectResult.error.message, /Failed to set After Effects layer property locked: simulated host rejection/);
  delete aeRejectHostLayer.locked;
  aeRejectHostLayer.locked = false;
  const aePartialLayer = dispatch(ae, "ae_create_partial_layer", "layer", "createNull", [1, { name: "Partial Write" }]).result;
  const aePartialHostLayer = aeLayers.find((layer) => layer.id === aePartialLayer.id);
  Object.defineProperty(aePartialHostLayer, "locked", {
    configurable: true,
    get() { return false; },
    set() { throw new Error("simulated late failure"); },
  });
  const aePartialResult = dispatch(ae, "ae_partial_write", "layer", "updateLayer", [1, aePartialLayer.id, { enabled: false, locked: true }]);
  assert.strictEqual(aePartialResult.error.code, -32004);
  assert.match(aePartialResult.error.message, /simulated late failure/);
  assert.match(aePartialResult.error.message, /already applied: enabled/);
  assert.strictEqual(aePartialHostLayer.enabled, false);
  delete aePartialHostLayer.locked;
  aePartialHostLayer.locked = false;
  const aeSilentLayer = dispatch(ae, "ae_create_silent_layer", "layer", "createNull", [1, { name: "Silent Ignore" }]).result;
  const aeSilentHostLayer = aeLayers.find((layer) => layer.id === aeSilentLayer.id);
  Object.defineProperty(aeSilentHostLayer, "enabled", {
    configurable: true,
    get() { return true; },
    set() { /* Simulate a host that silently ignores the write. */ },
  });
  const aeSilentResult = dispatch(ae, "ae_silent_write", "layer", "updateLayer", [1, aeSilentLayer.id, { enabled: false }]);
  assert.strictEqual(aeSilentResult.error.code, -32004);
  assert.match(aeSilentResult.error.message, /enabled readback mismatch/);
  assert.match(aeSilentResult.error.message, /\(already applied: enabled\)/);
  assert.match(aeSilentResult.error.message, /Some properties may already have taken effect/);
  assert.match(aeSilentResult.error.message, /re-query the layer by its stable id to inspect its current state before retrying/);
  delete aeSilentHostLayer.enabled;
  aeSilentHostLayer.enabled = true;
  // A batch that writes a real property before a later verification failure reports both.
  const aeBatchLayer = dispatch(ae, "ae_create_batch_layer", "layer", "createNull", [1, { name: "Batch Verify" }]).result;
  const aeBatchHostLayer = aeLayers.find((layer) => layer.id === aeBatchLayer.id);
  Object.defineProperty(aeBatchHostLayer, "enabled", {
    configurable: true,
    get() { return true; },
    set() { /* Simulate a host that silently ignores the write. */ },
  });
  const aeBatchResult = dispatch(ae, "ae_batch_readback_failure", "layer", "updateLayer", [1, aeBatchLayer.id, { threeDLayer: true, enabled: false }]);
  assert.strictEqual(aeBatchResult.error.code, -32004);
  assert.strictEqual(aeBatchHostLayer.threeDLayer, true);
  assert.match(aeBatchResult.error.message, /enabled readback mismatch: expected false, got true/);
  assert.match(aeBatchResult.error.message, /\(already applied: threeDLayer, enabled\)/);
  assert.match(aeBatchResult.error.message, /Some properties may already have taken effect/);
  assert.match(aeBatchResult.error.message, /re-query the layer by its stable id to inspect its current state before retrying/);
  // Time readback failures use the same applied-properties guidance.
  const aeTimeSilentLayer = dispatch(ae, "ae_create_time_silent", "layer", "createNull", [1, { name: "Time Silent" }]).result;
  const aeTimeSilentHostLayer = aeLayers.find((layer) => layer.id === aeTimeSilentLayer.id);
  Object.defineProperty(aeTimeSilentHostLayer, "startTime", {
    configurable: true,
    enumerable: true,
    get() { return 0; },
    set() { /* Simulate a host that silently ignores the write. */ },
  });
  const aeTimeSilentResult = dispatch(ae, "ae_time_readback_failure", "layer", "updateLayer", [1, aeTimeSilentLayer.id, { startTime: 1 }]);
  assert.strictEqual(aeTimeSilentResult.error.code, -32004);
  assert.match(aeTimeSilentResult.error.message, /startTime readback mismatch: expected 1, got 0/);
  assert.match(aeTimeSilentResult.error.message, /\(already applied: startTime\)/);
  assert.match(aeTimeSilentResult.error.message, /Some properties may already have taken effect/);
  assert.match(aeTimeSilentResult.error.message, /re-query the layer by its stable id to inspect its current state before retrying/);
  // Both parent verification branches name the parent property and report applied writes.
  const aeParentSilentLayer = dispatch(ae, "ae_create_parent_silent", "layer", "createNull", [1, { name: "Parent Silent" }]).result;
  const aeParentSilentHostLayer = aeLayers.find((layer) => layer.id === aeParentSilentLayer.id);
  const aeShapeHostLayer = aeLayers.find((layer) => layer.id === aeShape.id);
  Object.defineProperty(aeParentSilentHostLayer, "parent", {
    configurable: true,
    enumerable: true,
    get() { return aeShapeHostLayer; },
    set() { /* Simulate a host that silently ignores the write. */ },
  });
  const aeParentNullResult = dispatch(ae, "ae_parent_null_readback_failure", "layer", "updateLayer", [1, aeParentSilentLayer.id, { parent: null }]);
  assert.strictEqual(aeParentNullResult.error.code, -32004);
  assert.match(aeParentNullResult.error.message, /parent readback mismatch: expected null/);
  assert.match(aeParentNullResult.error.message, /\(already applied: parent\)/);
  assert.match(aeParentNullResult.error.message, /Some properties may already have taken effect/);
  const aeParentMismatchResult = dispatch(ae, "ae_parent_readback_failure", "layer", "updateLayer", [1, aeParentSilentLayer.id, { parent: aeLight.id }]);
  assert.strictEqual(aeParentMismatchResult.error.code, -32004);
  assert.match(aeParentMismatchResult.error.message, /After Effects layer parent readback mismatch \(already applied: parent\)/);
  assert.match(aeParentMismatchResult.error.message, /re-query the layer by its stable id to inspect its current state before retrying/);
  // Duplicate and remove return the new layer or confirm the layer count changed.
  const aeCopiedNull = dispatch(ae, "ae_duplicate_null", "layer", "duplicate", [1, aeNull.id]).result;
  assert.notStrictEqual(aeCopiedNull.id, aeNull.id);
  assert.strictEqual(aeCopiedNull.name, "Controller 2");
  assert.strictEqual(aeCopiedNull.threeDLayer, false);
  assert.strictEqual(aeCopiedNull.inPoint, 2);
  assert.strictEqual(aeCopiedNull.outPoint, 4);
  assert.ok(aeLayers.some((layer) => layer.id === aeCopiedNull.id));
  const aeCountBeforeRemove = aeComp.numLayers;
  assert.strictEqual(dispatch(ae, "ae_remove_copy", "layer", "remove", [1, aeCopiedNull.id]).result, true);
  assert.strictEqual(aeComp.numLayers, aeCountBeforeRemove - 1);
  assert.ok(!aeLayers.some((layer) => layer.id === aeCopiedNull.id));
  assert.match(dispatch(ae, "ae_remove_copy_again", "layer", "remove", [1, aeCopiedNull.id]).error.message, /layer unavailable/);
  assert.match(dispatch(ae, "ae_duplicate_missing_layer", "layer", "duplicate", [1, 99999]).error.message, /layer unavailable/);
  const aeStuckLayer = dispatch(ae, "ae_create_stuck_layer", "layer", "createNull", [1, { name: "Stuck" }]).result;
  const aeStuckHostLayer = aeLayers.find((layer) => layer.id === aeStuckLayer.id);
  const aeOriginalRemove = aeStuckHostLayer.remove;
  aeStuckHostLayer.remove = undefined;
  assert.match(dispatch(ae, "ae_remove_missing", "layer", "remove", [1, aeStuckLayer.id]).error.message, /Layer\.remove unavailable/);
  aeStuckHostLayer.remove = function () {};
  assert.match(dispatch(ae, "ae_remove_stuck", "layer", "remove", [1, aeStuckLayer.id]).error.message, /removal did not take effect/);
  aeStuckHostLayer.remove = aeOriginalRemove;
  const aeCameraHostLayer = aeLayers.find((layer) => layer.id === aeCamera.id);
  const aeSavedDuplicate = aeCameraHostLayer.duplicate;
  aeCameraHostLayer.duplicate = undefined;
  assert.match(dispatch(ae, "ae_duplicate_missing", "layer", "duplicate", [1, aeCamera.id]).error.message, /Layer\.duplicate unavailable/);
  aeCameraHostLayer.duplicate = aeSavedDuplicate;
  assert.strictEqual(aeComp.numLayers, aeLayers.length);

  // B1 review follow-up: create options only default for undefined/null.
  const aeLayerCountBeforeBadOptions = aeComp.numLayers;
  const aeCameraCallsBeforeBadOptions = aeCameraCalls.length;
  const aeLightCallsBeforeBadOptions = aeLightCalls.length;
  for (const method of ["createNull", "createCamera", "createLight", "createShape"]) {
    for (const badOptions of [false, 0, ""]) {
      const bad = dispatch(ae, `ae_bad_${method}_options`, "layer", method, [1, badOptions]);
      assert.strictEqual(bad.error && bad.error.code, -32004, `${method} must reject ${JSON.stringify(badOptions)} options`);
      assert.match(bad.error.message, /options must be an object/);
    }
  }
  assert.strictEqual(aeComp.numLayers, aeLayerCountBeforeBadOptions);
  assert.strictEqual(aeCameraCalls.length, aeCameraCallsBeforeBadOptions);
  assert.strictEqual(aeLightCalls.length, aeLightCallsBeforeBadOptions);
  assert.strictEqual(dispatch(ae, "ae_null_options_create", "layer", "createNull", [1, null]).result.nullLayer, true);
  // B1 review follow-up: projected endpoints make startTime + one-sided bounds atomic.
  const aeProjected = dispatch(ae, "ae_create_projected", "layer", "createNull", [1, { name: "Projected Timing", duration: 5 }]).result;
  const aeReadProjected = () => dispatch(ae, "ae_read_projected", "layer", "getById", [1, aeProjected.id]).result;
  const aeProjectedBefore = JSON.stringify(aeReadProjected());
  const aeProjectedInvalidTiming = [
    ["ae_projected_late_in", { startTime: 1, inPoint: 7 }, /inPoint must be less than outPoint/],
    ["ae_projected_early_out", { startTime: 1, outPoint: 0.5 }, /outPoint must be greater than inPoint/],
    ["ae_projected_in_boundary", { startTime: 1, inPoint: 6 }, /inPoint must be less than outPoint/],
    ["ae_projected_out_boundary", { startTime: 1, outPoint: 1 }, /outPoint must be greater than inPoint/],
    ["ae_projected_negative_in", { startTime: -1, inPoint: 5 }, /inPoint must be less than outPoint/],
    ["ae_projected_negative_out", { startTime: -1, outPoint: -1.5 }, /outPoint must be greater than inPoint/],
    ["ae_projected_null_in", { startTime: 1, inPoint: null }, /Invalid numeric value/],
    ["ae_projected_null_out", { startTime: 1, outPoint: null }, /Invalid numeric value/],
  ];
  for (const [id, values, pattern] of aeProjectedInvalidTiming) {
    const rejected = dispatch(ae, id, "layer", "updateLayer", [1, aeProjected.id, values]);
    assert.strictEqual(rejected.error && rejected.error.code, -32004, `${id} must fail`);
    assert.match(rejected.error.message, pattern);
  }
  const aeDirectUpdateError = (values) => {
    try {
      ae.adobepyAfterEffectsUpdateLayer(aeProject, 1, aeProjected.id, values);
      return null;
    } catch (error) {
      return error;
    }
  };
  for (const [field, value] of [["startTime", Infinity], ["inPoint", NaN], ["outPoint", -Infinity]]) {
    const directError = aeDirectUpdateError({ [field]: value });
    assert.ok(directError, `${field} non-finite input must throw`);
    assert.match(String(directError.message || directError), new RegExp(`Invalid numeric value for ${field}`));
  }
  assert.strictEqual(JSON.stringify(aeReadProjected()), aeProjectedBefore, "invalid projected timing must not write anything");
  const aeProjectedOut = dispatch(ae, "ae_projected_valid_out", "layer", "updateLayer", [1, aeProjected.id, { startTime: 1, outPoint: 4 }]).result;
  assert.strictEqual(aeProjectedOut.startTime, 1);
  assert.strictEqual(aeProjectedOut.inPoint, 1);
  assert.strictEqual(aeProjectedOut.outPoint, 4);
  const aeProjectedIn = dispatch(ae, "ae_projected_valid_in", "layer", "updateLayer", [1, aeProjected.id, { startTime: 0, inPoint: 0.5 }]).result;
  assert.strictEqual(aeProjectedIn.startTime, 0);
  assert.strictEqual(aeProjectedIn.inPoint, 0.5);
  // Setting inPoint auto-extends outPoint in native AE; only the requested side is asserted.
  assert.strictEqual(aeProjectedIn.outPoint, 4);
  const aeProjectedBoth = dispatch(ae, "ae_projected_valid_both", "layer", "updateLayer", [1, aeProjected.id, { startTime: 0.25, inPoint: 1.5, outPoint: 2.5 }]).result;
  assert.strictEqual(aeProjectedBoth.startTime, 0.25);
  assert.strictEqual(aeProjectedBoth.inPoint, 1.5);
  assert.strictEqual(aeProjectedBoth.outPoint, 2.5);
  assert.strictEqual(JSON.stringify(aeReadProjected()), JSON.stringify(aeProjectedBoth));
  const aeMalformedLayer = dispatch(ae, "ae_create_malformed_timing", "layer", "createNull", [1, { name: "Malformed Timing" }]).result;
  const aeMalformedHost = aeLayers.find((layer) => layer.id === aeMalformedLayer.id);
  Object.defineProperty(aeMalformedHost, "inPoint", { configurable: true, enumerable: true, get() { return Number.NaN; }, set() {} });
  const aeMalformedStartBefore = aeMalformedHost.startTime;
  const aeMalformedResult = dispatch(ae, "ae_projected_unreadable", "layer", "updateLayer", [1, aeMalformedLayer.id, { startTime: 1, enabled: false }]);
  assert.strictEqual(aeMalformedResult.error.code, -32004);
  assert.match(aeMalformedResult.error.message, /not finite/);
  assert.strictEqual(aeMalformedHost.startTime, aeMalformedStartBefore);
  assert.strictEqual(aeMalformedHost.enabled, true);
  Object.defineProperty(aeMalformedHost, "inPoint", { configurable: true, enumerable: true, get() { return 0; }, set() {} });
  Object.defineProperty(aeMalformedHost, "outPoint", { configurable: true, enumerable: true, get() { throw new Error("outPoint read failed"); }, set() {} });
  const aeMalformedThrowing = dispatch(ae, "ae_projected_throwing", "layer", "updateLayer", [1, aeMalformedLayer.id, { outPoint: 2, enabled: false }]);
  assert.strictEqual(aeMalformedThrowing.error.code, -32004);
  assert.match(aeMalformedThrowing.error.message, /not finite/);
  assert.strictEqual(aeMalformedHost.enabled, true);
  // B1 follow-up: host timing reads are strict numbers (no null/string coercion).
  const aeRawHostCases = [
    ["null_in", "inPoint", null],
    ["string_out", "outPoint", "4"],
    ["undefined_start", "startTime", undefined],
    ["boolean_in", "inPoint", true],
    ["nan_out", "outPoint", Number.NaN],
  ];
  for (const [label, property, brokenValue] of aeRawHostCases) {
    const brokenLayer = dispatch(ae, `ae_create_raw_${label}`, "layer", "createNull", [1, { name: `Raw ${label}` }]).result;
    const brokenHost = aeLayers.find((layer) => layer.id === brokenLayer.id);
    Object.defineProperty(brokenHost, "inPoint", { configurable: true, enumerable: true, get() { return 1; }, set() {} });
    Object.defineProperty(brokenHost, "outPoint", { configurable: true, enumerable: true, get() { return 5; }, set() {} });
    Object.defineProperty(brokenHost, "startTime", { configurable: true, enumerable: true, get() { return 0; }, set() {} });
    Object.defineProperty(brokenHost, property, { configurable: true, enumerable: true, get() { return brokenValue; }, set() {} });
    const brokenEnabledBefore = brokenHost.enabled;
    const brokenOutBefore = brokenHost.outPoint;
    const rejectedRaw = dispatch(ae, `ae_raw_${label}`, "layer", "updateLayer", [1, brokenLayer.id, { outPoint: 4, enabled: false }]);
    assert.strictEqual(rejectedRaw.error && rejectedRaw.error.code, -32004, `${label} must be rejected`);
    assert.match(rejectedRaw.error.message, /not finite numbers/);
    assert.strictEqual(brokenHost.enabled, brokenEnabledBefore, `${label} must not change enabled`);
    assert.strictEqual(brokenHost.outPoint, brokenOutBefore, `${label} must not change outPoint`);
  }
  // PR #144 CodeRabbit followup (mock-only): reject null post-write timing readback instead of coercing Number(null) to 0, while keeping numeric 0 valid.
  for (const [label, timingKey] of [["post_null_start", "startTime"], ["post_null_in", "inPoint"]]) {
    const nullPostLayer = dispatch(ae, `ae_create_${label}`, "layer", "createNull", [1, { name: `NullPost ${label}` }]).result;
    const nullPostHost = aeLayers.find((layer) => layer.id === nullPostLayer.id);
    let postState = { startTime: 1, inPoint: 1, outPoint: 5 };
    for (const k of ["startTime", "inPoint", "outPoint"]) {
      Object.defineProperty(nullPostHost, k, {
        configurable: true,
        enumerable: true,
        get() { return postState[k]; },
        set(value) { postState[k] = k === timingKey ? null : value; },
      });
    }
    const nullPostRes = dispatch(ae, `ae_${label}`, "layer", "updateLayer", [1, nullPostLayer.id, { [timingKey]: 0 }]);
    assert.strictEqual(nullPostRes.error && nullPostRes.error.code, -32004, `${label} must reject null readback`);
    assert.match(nullPostRes.error.message, new RegExp(`already applied: ${timingKey}`));
  }
  const zeroPostLayer = dispatch(ae, "ae_create_zero_post", "layer", "createNull", [1, { name: "ZeroPost" }]).result;
  const zeroPostRes = dispatch(ae, "ae_zero_post", "layer", "updateLayer", [1, zeroPostLayer.id, { startTime: 0, inPoint: 0 }]);
  assert.strictEqual(zeroPostRes.result.startTime, 0);
  assert.strictEqual(zeroPostRes.result.inPoint, 0);
  // PR #144 CodeRabbit followup (mock-only): do not swallow a throwing parent getter on post-write verification; keep null/undefined valid.
  const parentTargetLayer = dispatch(ae, "ae_create_parent_target", "layer", "createNull", [1, { name: "ParentTarget" }]).result;
  const parentTargetHost = aeLayers.find((layer) => layer.id === parentTargetLayer.id);
  for (const [label, requestedParent] of [["unparent_throw", null], ["parent_throw", parentTargetLayer.id]]) {
    const childLayer = dispatch(ae, `ae_create_${label}`, "layer", "createNull", [1, { name: `Child ${label}` }]).result;
    const childHost = aeLayers.find((layer) => layer.id === childLayer.id);
    let throwParent = false;
    Object.defineProperty(childHost, "parent", {
      configurable: true,
      enumerable: true,
      get() { if (throwParent) throw new Error("parent getter failed"); return requestedParent === null ? parentTargetHost : null; },
      set() { throwParent = true; },
    });
    const parentErrRes = dispatch(ae, `ae_${label}`, "layer", "updateLayer", [1, childLayer.id, { parent: requestedParent }]);
    assert.strictEqual(parentErrRes.error && parentErrRes.error.code, -32004, `${label} must reject throwing parent getter`);
    assert.match(parentErrRes.error.message, /parent readback failed: parent getter failed/);
    assert.match(parentErrRes.error.message, /already applied: parent/);
  }
  for (const [label, emptyParent] of [["unparent_null", null], ["unparent_undefined", undefined]]) {
    const emptyLayer = dispatch(ae, `ae_create_${label}`, "layer", "createNull", [1, { name: `Empty ${label}` }]).result;
    const emptyHost = aeLayers.find((layer) => layer.id === emptyLayer.id);
    let currentParent = parentTargetHost;
    Object.defineProperty(emptyHost, "parent", {
      configurable: true,
      enumerable: true,
      get() { return currentParent; },
      set() { currentParent = emptyParent; },
    });
    const emptyRes = dispatch(ae, `ae_${label}`, "layer", "updateLayer", [1, emptyLayer.id, { parent: null }]);
    assert.strictEqual(emptyRes.result.parentId, null);
  }
  // B1 follow-up: dual endpoints write inPoint before outPoint, matching native AE auto-extension.
  const aeTransferHost = addAeLayer({
    name: "Dual Response Transfer", typeName: "AVLayer", id: 980, nullLayer: true,
    startTime: 1, inPoint: 3, outPoint: 3.5, enabled: true, locked: false,
  }, true);
  const aeTransferWrites = [];
  for (const timingKey of ["inPoint", "outPoint"]) {
    const descriptor = Object.getOwnPropertyDescriptor(aeTransferHost, timingKey);
    Object.defineProperty(aeTransferHost, timingKey, {
      configurable: true,
      enumerable: true,
      get: descriptor.get,
      set(value) { aeTransferWrites.push([timingKey, value]); descriptor.set.call(this, value); },
    });
  }
  const aeTransferResult = dispatch(ae, "ae_dual_endpoint_in_then_out", "layer", "updateLayer", [1, 980, { inPoint: 4, outPoint: 6 }]).result;
  assert.strictEqual(aeTransferResult.startTime, 1);
  assert.strictEqual(aeTransferResult.inPoint, 4);
  assert.strictEqual(aeTransferResult.outPoint, 6);
  assert.deepStrictEqual(aeTransferWrites, [["inPoint", 4], ["outPoint", 6]]);
  const aeTransferLockedHost = addAeLayer({
    name: "Dual Locked Transfer", typeName: "AVLayer", id: 981, nullLayer: true,
    startTime: 1, inPoint: 3, outPoint: 3.5, enabled: true, locked: true,
  }, true);
  let aeTransferLockedState = true;
  const aeTransferLockedWrites = [];
  Object.defineProperty(aeTransferLockedHost, "locked", {
    configurable: true,
    enumerable: true,
    get() { return aeTransferLockedState; },
    set(value) { aeTransferLockedWrites.push(["locked", value]); aeTransferLockedState = value; },
  });
  for (const timingKey of ["inPoint", "outPoint"]) {
    const descriptor = Object.getOwnPropertyDescriptor(aeTransferLockedHost, timingKey);
    Object.defineProperty(aeTransferLockedHost, timingKey, {
      configurable: true,
      enumerable: true,
      get: descriptor.get,
      set(value) { aeTransferLockedWrites.push([timingKey, value]); descriptor.set.call(this, value); },
    });
  }
  const aeTransferLockedResult = dispatch(ae, "ae_dual_endpoint_locked", "layer", "updateLayer", [1, 981, { locked: false, inPoint: 4, outPoint: 6 }]).result;
  assert.strictEqual(aeTransferLockedResult.locked, false);
  assert.strictEqual(aeTransferLockedResult.inPoint, 4);
  assert.strictEqual(aeTransferLockedResult.outPoint, 6);
  assert.deepStrictEqual(aeTransferLockedWrites, [["locked", false], ["inPoint", 4], ["outPoint", 6]]);
  // Host endpoints may exceed the raw input range when AE extends them natively.
  const aeHighStart = dispatch(ae, "ae_create_high_start", "layer", "createNull", [1, { name: "High Start", duration: 5 }]).result;
  const aeHighStartResult = dispatch(ae, "ae_high_start_10800", "layer", "updateLayer", [1, aeHighStart.id, { startTime: 10800 }]).result;
  assert.strictEqual(aeHighStartResult.startTime, 10800);
  assert.strictEqual(aeHighStartResult.inPoint, 10800);
  assert.strictEqual(aeHighStartResult.outPoint, 10805);
  const aeHighCombo = dispatch(ae, "ae_create_high_combo", "layer", "createNull", [1, { name: "High Combo", duration: 5 }]).result;
  const aeHighComboResult = dispatch(ae, "ae_high_combo", "layer", "updateLayer", [1, aeHighCombo.id, { startTime: 10799, inPoint: 10799.5, outPoint: 10800 }]).result;
  assert.strictEqual(aeHighComboResult.startTime, 10799);
  assert.strictEqual(aeHighComboResult.inPoint, 10799.5);
  assert.strictEqual(aeHighComboResult.outPoint, 10800);
  const aeLowBoundary = dispatch(ae, "ae_create_low_boundary", "layer", "createNull", [1, { name: "Low Boundary", duration: 5 }]).result;
  const aeLowBoundaryResult = dispatch(ae, "ae_low_boundary", "layer", "updateLayer", [1, aeLowBoundary.id, { inPoint: -10800, outPoint: -10799 }]).result;
  assert.strictEqual(aeLowBoundaryResult.inPoint, -10800);
  assert.strictEqual(aeLowBoundaryResult.outPoint, -10799);
  // B1 review follow-up: locked layers need an explicit unlock and ordered writes.
  const aeLockLayer = dispatch(ae, "ae_create_lock_layer", "layer", "createNull", [1, { name: "Lock Order" }]).result;
  const aeLockHost = aeLayers.find((layer) => layer.id === aeLockLayer.id);
  let aeLockState = false;
  let aeLockEnabled = true;
  const aeLockWrites = [];
  Object.defineProperty(aeLockHost, "locked", {
    configurable: true,
    enumerable: true,
    get() { return aeLockState; },
    set(value) { aeLockWrites.push(["locked", value]); aeLockState = value; },
  });
  Object.defineProperty(aeLockHost, "enabled", {
    configurable: true,
    enumerable: true,
    get() { return aeLockEnabled; },
    set(value) { aeLockWrites.push(["enabled", value]); aeLockEnabled = value; },
  });
  const aeLockedResult = dispatch(ae, "ae_lock_with_enabled", "layer", "updateLayer", [1, aeLockLayer.id, { enabled: false, locked: true }]).result;
  assert.strictEqual(aeLockedResult.locked, true);
  assert.strictEqual(aeLockedResult.enabled, false);
  assert.deepStrictEqual(aeLockWrites, [["enabled", false], ["locked", true]]);
  aeLockWrites.length = 0;
  const aeLockRejected = dispatch(ae, "ae_locked_without_unlock", "layer", "updateLayer", [1, aeLockLayer.id, { enabled: true, threeDLayer: true }]);
  assert.strictEqual(aeLockRejected.error.code, -32004);
  assert.match(aeLockRejected.error.message, /layer is locked/);
  assert.match(aeLockRejected.error.message, /locked: false/);
  assert.deepStrictEqual(aeLockWrites, []);
  assert.strictEqual(aeLockEnabled, false);
  assert.strictEqual(aeLockState, true);
  const aeLockExplicitTrueRejected = dispatch(ae, "ae_locked_explicit_true", "layer", "updateLayer", [1, aeLockLayer.id, { enabled: true, locked: true }]);
  assert.strictEqual(aeLockExplicitTrueRejected.error.code, -32004);
  assert.match(aeLockExplicitTrueRejected.error.message, /layer is locked/);
  assert.deepStrictEqual(aeLockWrites, []);
  const aeUnlockedResult = dispatch(ae, "ae_unlock_with_enabled", "layer", "updateLayer", [1, aeLockLayer.id, { locked: false, enabled: true }]).result;
  assert.strictEqual(aeUnlockedResult.locked, false);
  assert.strictEqual(aeUnlockedResult.enabled, true);
  assert.deepStrictEqual(aeLockWrites, [["locked", false], ["enabled", true]]);
  aeLockState = true;
  aeLockEnabled = true;
  aeLockWrites.length = 0;
  const aeLockBadTiming = dispatch(ae, "ae_unlock_invalid_timing", "layer", "updateLayer", [1, aeLockLayer.id, { locked: false, startTime: 1, outPoint: 0.5 }]);
  assert.strictEqual(aeLockBadTiming.error.code, -32004);
  assert.match(aeLockBadTiming.error.message, /outPoint must be greater than inPoint/);
  assert.deepStrictEqual(aeLockWrites, []);
  assert.strictEqual(aeLockState, true);
  aeLockWrites.length = 0;
  const aeLockRangeRejected = dispatch(ae, "ae_unlock_out_of_range", "layer", "updateLayer", [1, aeLockLayer.id, { locked: false, outPoint: 10801 }]);
  assert.strictEqual(aeLockRangeRejected.error.code, -32004);
  assert.match(aeLockRangeRejected.error.message, /out of range/);
  assert.deepStrictEqual(aeLockWrites, []);
  assert.strictEqual(aeLockState, true);
  // B1 review follow-up: stale stable IDs, index/name collisions, and expired parents.
  const aeSnapshotLayers = () => JSON.stringify(dispatch(ae, "ae_snapshot_layers", "layer", "getLayers", [1]).result);
  let aeStaleId = aeLayers.length + 5;
  while (aeLayers.some((layer) => String(layer.id) === String(aeStaleId))) aeStaleId += 1;
  addAeLayer({ name: "Stale Victim", typeName: "AVLayer", id: aeStaleId, nullLayer: true });
  const aeIndexTrap = addAeLayer({ name: "Index Trap", typeName: "AVLayer", id: 900, nullLayer: true });
  while (aeLayers.length < aeStaleId + 1) {
    addAeLayer({ name: `Collision Filler ${aeLayers.length}`, typeName: "AVLayer", id: 1000 + aeLayers.length, nullLayer: true });
  }
  const aeTrapPosition = aeLayers.indexOf(aeIndexTrap);
  aeLayers.splice(aeTrapPosition, 1);
  aeLayers.splice(aeStaleId, 0, aeIndexTrap);
  aeLayers.forEach((layer, index) => { layer.index = index + 1; });
  aeComp.numLayers = aeLayers.length;
  assert.strictEqual(aeIndexTrap.index, aeStaleId + 1);
  assert.strictEqual(dispatch(ae, "ae_remove_stale_victim", "layer", "remove", [1, aeStaleId]).result, true);
  assert.ok(!aeLayers.some((layer) => layer.id === aeStaleId));
  assert.strictEqual(aeIndexTrap.index, aeStaleId);
  addAeLayer({ name: "Old Parent", typeName: "AVLayer", id: 950, nullLayer: true });
  addAeLayer({ name: "Old Child", typeName: "AVLayer", id: 951, nullLayer: true });
  assert.strictEqual(dispatch(ae, "ae_remove_stale_parent", "layer", "remove", [1, 950]).result, true);
  const aeAfterStaleRemoval = aeSnapshotLayers();
  const aeStaleChecks = [
    ["remove", [1, aeStaleId], /layer unavailable/],
    ["remove", [1, String(aeStaleId)], /layer unavailable/],
    ["updateLayer", [1, aeStaleId, { enabled: false, locked: false }], /layer unavailable/],
    ["duplicate", [1, aeStaleId], /layer unavailable/],
    ["updateLayer", [1, 951, { parent: aeStaleId, enabled: false, locked: false }], /parent layer unavailable/],
    ["updateLayer", [1, 951, { parent: 950, enabled: false, locked: false }], /parent layer unavailable/],
  ];
  for (const [method, args, pattern] of aeStaleChecks) {
    const rejected = dispatch(ae, `ae_stale_${method}`, "layer", method, args);
    assert.strictEqual(rejected.error && rejected.error.code, -32004, `stale ${method} must fail`);
    assert.match(rejected.error.message, pattern);
    assert.strictEqual(aeSnapshotLayers(), aeAfterStaleRemoval, `stale ${method} must not change any layer`);
  }
  const aeNameStaleId = 970;
  addAeLayer({ name: "Name Victim", typeName: "AVLayer", id: aeNameStaleId, nullLayer: true });
  addAeLayer({ name: String(aeNameStaleId), typeName: "AVLayer", id: 971, nullLayer: true });
  assert.strictEqual(dispatch(ae, "ae_remove_name_victim", "layer", "remove", [1, aeNameStaleId]).result, true);
  const aeAfterNameRemoval = aeSnapshotLayers();
  const aeNameStale = dispatch(ae, "ae_stale_name_update", "layer", "updateLayer", [1, aeNameStaleId, { enabled: false }]);
  assert.strictEqual(aeNameStale.error.code, -32004);
  assert.match(aeNameStale.error.message, /layer unavailable/);
  assert.strictEqual(aeSnapshotLayers(), aeAfterNameRemoval);
  const aeTrapUpdate = dispatch(ae, "ae_update_index_trap_by_id", "layer", "updateLayer", [1, 900, { enabled: false }]);
  assert.strictEqual(aeTrapUpdate.result.id, 900);
  assert.strictEqual(aeTrapUpdate.result.index, aeStaleId);
  assert.strictEqual(aeTrapUpdate.result.enabled, false);
  assert.strictEqual(dispatch(ae, "ae_get_by_name_fallback", "layer", "getById", [1, "Index Trap"]).result.id, 900);
  assert.strictEqual(aeComp.numLayers, aeLayers.length);

  const aeAppRef = dispatch(ae, "ae_dom_app", "dom", "root", ["app"]).result;
  const aeProjectRef = dispatch(ae, "ae_dom_project", "dom", "root", ["project"]).result;
  assert.strictEqual(dispatch(ae, "ae_dom_get_project", "dom", "get", [aeAppRef, "project"]).result.$adobepyRef, aeProjectRef.$adobepyRef);
  assert.ok(dispatch(ae, "ae_dom_project_keys", "dom", "keys", [aeProjectRef]).result.includes("importFile"));
  assert.strictEqual(dispatch(ae, "ae_dom_snapshot", "dom", "snapshot", [aeProjectRef, ["numItems"]]).result.numItems, aeProject.numItems);
  assert.strictEqual(dispatch(ae, "ae_dom_set", "dom", "set", [aeProjectRef, "label", "Automated"], { commandName: "Label project", modal: true }).result, "Automated");

  const aeGlobalRef = dispatch(ae, "ae_dom_global", "dom", "root", ["global"]).result;
  const aeFileRef = dispatch(ae, "ae_dom_file", "dom", "construct", [aeGlobalRef, "File", ["C:/media/dom.png"]]).result;
  const aeImportOptionsRef = dispatch(ae, "ae_dom_import_options", "dom", "construct", [aeGlobalRef, "ImportOptions", [aeFileRef]]).result;
  const aeImportedRef = dispatch(ae, "ae_dom_import", "dom", "call", [aeProjectRef, "importFile", [aeImportOptionsRef]], { commandName: "Import via DOM", modal: true }).result;
  assert.strictEqual(dispatch(ae, "ae_dom_imported", "dom", "snapshot", [aeImportedRef, ["name"]]).result.name, "dom.png");
  assert.ok(aeUndoGroups.some((entry) => entry[0] === "begin" && entry[1] === "Import via DOM"));
  assert.strictEqual(dispatch(ae, "ae_dom_blocked", "dom", "get", [aeGlobalRef, "Function"]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "ae_dom_release", "dom", "release", [aeFileRef]).result, true);
  assert.strictEqual(dispatch(ae, "ae_dom_stale", "dom", "get", [aeFileRef, "fullName"]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "ae_dom_missing", "dom", "missing", []).error.code, -32601);

  const aiArtboards = [
    { name: "Artboard 1", artboardRect: [0, 500, 500, 0], rulerOrigin: [0, 0], rulerPAR: 1, showCenter: true, showCrossHairs: false, showSafeAreas: false },
    { name: "Artboard 2", artboardRect: [500, 500, 1000, 0], rulerOrigin: [0, 0], rulerPAR: 1, showCenter: false, showCrossHairs: true, showSafeAreas: true },
  ];
  aiArtboards.getActiveArtboardIndex = () => 1;
  const aiLayer = {
    name: "Artwork",
    visible: true,
    locked: false,
    printable: true,
    preview: true,
    opacity: 85,
    hasSelectedArtwork: true,
    typename: "Layer",
  };
  const aiChildLayer = {
    name: "Icons",
    visible: true,
    locked: false,
    printable: true,
    preview: true,
    opacity: 100,
    hasSelectedArtwork: false,
    typename: "Layer",
  };
  const aiPageItem = {
    uuid: "item-1",
    name: "Logo",
    typename: "PathItem",
    hidden: false,
    locked: false,
    selected: true,
    editable: true,
    sliced: false,
    position: [10, 490],
    geometricBounds: [10, 490, 110, 390],
    visibleBounds: [8, 492, 112, 388],
    controlBounds: [5, 495, 115, 385],
    width: 100,
    height: 100,
    opacity: 100,
    note: "brand",
    uRL: "https://example.com",
    layer: aiLayer,
    parent: aiLayer,
  };
  const aiPathMutations = [];
  const aiPathItem = {
    ...aiPageItem,
    uuid: "path-1",
    name: "Logo Path",
    area: 1024.5,
    closed: true,
    clipping: false,
    evenodd: true,
    filled: true,
    fillColor: { typename: "RGBColor", red: 255, green: 0, blue: 0 },
    fillOverprint: false,
    stroked: true,
    strokeColor: { typename: "CMYKColor", cyan: 0, magenta: 0, yellow: 0, black: 100 },
    strokeWidth: 2,
    strokeCap: "RoundEndCap",
    strokeJoin: "RoundEndJoin",
    strokeDashes: [4, 2],
    strokeDashOffset: 1,
    strokeMiterLimit: 10,
    strokeOverprint: false,
    guides: false,
    length: 128.5,
    pathPoints: [{}, {}, {}, {}],
    selectedPathPoints: [{}, {}],
    pixelAligned: true,
    polarity: "Positive",
    setEntirePath(points) {
      aiPathMutations.push(["setEntirePath", points]);
      this.pathPoints = points.map(() => ({}));
    },
    translate() {
      aiPathMutations.push(["translate", Array.prototype.slice.call(arguments)]);
    },
    resize() {
      aiPathMutations.push(["resize", Array.prototype.slice.call(arguments)]);
    },
    rotate() {
      aiPathMutations.push(["rotate", Array.prototype.slice.call(arguments)]);
    },
  };
  const aiCompoundChildPath = {
    ...aiPathItem,
    uuid: "path-2",
    name: "Compound Child",
    parent: null,
    selected: false,
    fillColor: { typename: "GrayColor", gray: 50 },
    stroked: false,
    pathPoints: [{}, {}, {}],
    selectedPathPoints: [],
  };
  const aiCompoundPathItem = {
    ...aiPageItem,
    uuid: "compound-1",
    name: "Compound Logo",
    typename: "CompoundPathItem",
    selected: true,
    note: "compound",
    pathItems: [aiCompoundChildPath],
  };
  aiCompoundChildPath.parent = aiCompoundPathItem;
  const aiPlacedItem = {
    ...aiPageItem,
    uuid: "placed-1",
    name: "Placed",
    typename: "PlacedItem",
    selected: false,
    file: { fsName: "C:/assets/logo.pdf", name: "logo.pdf" },
    boundingBox: [100, 400, 260, 240],
    matrix: { mValueA: 1, mValueD: 1, mValueTX: 0, mValueTY: 0 },
  };
  const aiRasterItem = {
    ...aiPageItem,
    uuid: "raster-1",
    name: "Raster",
    typename: "RasterItem",
    selected: true,
    file: { fsName: "C:/assets/photo.png", name: "photo.png" },
    boundingBox: [300, 300, 500, 100],
    matrix: { mValueA: 1, mValueD: 1 },
    embedded: false,
    bitsPerChannel: 8,
    channels: 4,
    colorants: ["Cyan", "Magenta", "Yellow", "Black"],
    colorizedGrayscale: false,
    imageColorSpace: "CMYK",
    overprint: true,
  };
  const aiTextFrame = {
    ...aiPageItem,
    uuid: "text-1",
    name: "Headline",
    typename: "TextFrame",
    selected: true,
    contents: "Hello Illustrator",
    kind: "PointText",
    orientation: "Horizontal",
    position: [120, 480],
    geometricBounds: [120, 480, 320, 430],
    visibleBounds: [118, 482, 322, 428],
    width: 200,
    height: 50,
    characters: [{}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}],
    words: [{}, {}],
    paragraphs: [{}],
  };
  const aiStory = {
    id: "story-1",
    name: "Story 1",
    length: 17,
    textRange: { contents: "Hello Illustrator" },
    textFrames: [aiTextFrame],
    words: [{}, {}],
    paragraphs: [{}],
    typename: "Story",
  };
  const aiSwatch = {
    name: "Brand Red",
    color: { typename: "RGBColor", red: 255, green: 12, blue: 24 },
    typename: "Swatch",
  };
  aiLayer.layers = [aiChildLayer];
  aiLayer.pageItems = [aiPathItem, aiCompoundPathItem, aiPlacedItem, aiRasterItem];
  aiLayer.pathItems = [aiPathItem];
  aiLayer.compoundPathItems = [aiCompoundPathItem];
  aiLayer.placedItems = [aiPlacedItem];
  aiLayer.rasterItems = [aiRasterItem];
  aiLayer.parent = { name: "poster.ai", typename: "Document" };
  aiChildLayer.layers = [];
  aiChildLayer.pageItems = [aiPathItem];
  aiChildLayer.pathItems = [aiPathItem];
  aiChildLayer.compoundPathItems = [];
  aiChildLayer.placedItems = [];
  aiChildLayer.rasterItems = [];
  aiChildLayer.parent = aiLayer;
  const aiDocument = {
    name: "poster.ai",
    fullName: { fsName: "C:/poster.ai" },
    width: 800,
    height: 600,
    artboards: aiArtboards,
    layers: [aiLayer],
    pageItems: [aiPathItem, aiCompoundPathItem, aiPlacedItem, aiRasterItem],
    pathItems: [aiPathItem],
    compoundPathItems: [aiCompoundPathItem],
    placedItems: [aiPlacedItem],
    rasterItems: [aiRasterItem],
    textFrames: [aiTextFrame],
    stories: [aiStory],
    swatches: [aiSwatch],
    selection: [aiPathItem, aiCompoundPathItem, aiRasterItem, aiTextFrame],
    typename: "Document",
    save() {
      aiExports.push({ kind: "save" });
    },
    saveAs(file, options) {
      aiExports.push({ kind: "saveAs", path: file.fsName, options });
    },
    exportFile(file, exportType, options) {
      aiExports.push({ kind: "exportFile", path: file.fsName, exportType, options });
    },
  };
  aiDocument.swatches.getByName = (name) => (name === "Brand Red" ? aiSwatch : null);
  const aiExports = [];
  const ai = loadDispatcher(illustratorDispatcherPath, {
    app: {
      version: "28.2.0",
      documents: { length: 1 },
      activeDocument: aiDocument,
    },
    File: function File(filePath) {
      return { fsName: filePath, fullName: filePath, name: String(filePath).split(/[\\/]/).pop() };
    },
    ExportType: { PNG24: "PNG24", JPEG: "JPEG", SVG: "SVG" },
    ExportOptionsPNG24: function ExportOptionsPNG24() {},
    ExportOptionsJPEG: function ExportOptionsJPEG() {},
    ExportOptionsSVG: function ExportOptionsSVG() {},
    PDFSaveOptions: function PDFSaveOptions() {},
    IllustratorSaveOptions: function IllustratorSaveOptions() {},
  });
  assert.deepStrictEqual(dispatch(ai, "ai_app", "app", "getVersion").result, "28.2.0");
  assert.deepStrictEqual(dispatch(ai, "ai_doc", "document", "getActive").result, {
    name: "poster.ai",
    path: "C:/poster.ai",
    width: 800,
    height: 600,
    artboardCount: 2,
    layerCount: 1,
    pageItemCount: 4,
    pathItemCount: 1,
    compoundPathItemCount: 1,
    placedItemCount: 1,
    rasterItemCount: 1,
    textFrameCount: 1,
    storyCount: 1,
    swatchCount: 1,
    selectionCount: 4,
    typename: "Document",
  });
  assert.strictEqual(dispatch(ai, "ai_artboards", "artboard", "getArtboards").result[0].name, "Artboard 1");
  assert.strictEqual(dispatch(ai, "ai_active_artboard", "artboard", "getActive").result.name, "Artboard 2");
  assert.strictEqual(dispatch(ai, "ai_active_artboard_index", "artboard", "getActiveIndex").result, 1);
  assert.strictEqual(dispatch(ai, "ai_layers", "layer", "getLayers").result[0].pageItemCount, 4);
  assert.strictEqual(dispatch(ai, "ai_layer_by_name", "layer", "getByName", ["Artwork"]).result.name, "Artwork");
  assert.strictEqual(dispatch(ai, "ai_layer_children", "layer", "getChildren", ["Artwork"]).result[0].name, "Icons");
  assert.strictEqual(dispatch(ai, "ai_page_items", "pageItem", "getPageItems").result[0].typename, "PathItem");
  assert.strictEqual(dispatch(ai, "ai_selected_items", "pageItem", "getSelected").result[0].selected, true);
  assert.strictEqual(dispatch(ai, "ai_page_item_by_name", "pageItem", "getByName", ["Logo Path"]).result.layerName, "Artwork");
  assert.strictEqual(dispatch(ai, "ai_layer_page_items", "pageItem", "getLayerItems", ["Artwork"]).result[0].name, "Logo Path");
  assert.strictEqual(dispatch(ai, "ai_path_items", "pathItem", "getPathItems").result[0].fillColor.red, 255);
  assert.strictEqual(dispatch(ai, "ai_selected_path_items", "pathItem", "getSelected").result[0].pathPointCount, 4);
  assert.strictEqual(dispatch(ai, "ai_path_item_by_name", "pathItem", "getByName", ["Logo Path"]).result.strokeWidth, 2);
  assert.strictEqual(dispatch(ai, "ai_layer_path_items", "pathItem", "getLayerItems", ["Artwork"]).result[0].strokeDashes[1], 2);
  assert.strictEqual(dispatch(ai, "ai_compound_items", "compoundPath", "getCompoundPathItems").result[0].pathItemCount, 1);
  assert.strictEqual(dispatch(ai, "ai_selected_compound_items", "compoundPath", "getSelected").result[0].name, "Compound Logo");
  assert.strictEqual(dispatch(ai, "ai_compound_by_name", "compoundPath", "getByName", ["Compound Logo"]).result.typename, "CompoundPathItem");
  assert.strictEqual(dispatch(ai, "ai_layer_compound_items", "compoundPath", "getLayerItems", ["Artwork"]).result[0].name, "Compound Logo");
  assert.strictEqual(dispatch(ai, "ai_compound_path_items", "compoundPath", "getPathItems", ["Compound Logo"]).result[0].fillColor.typename, "GrayColor");
  assert.strictEqual(dispatch(ai, "ai_placed_items", "placedItem", "getPlacedItems").result[0].filePath, "C:/assets/logo.pdf");
  assert.deepStrictEqual(dispatch(ai, "ai_selected_placed_items", "placedItem", "getSelected").result, []);
  assert.strictEqual(dispatch(ai, "ai_placed_by_name", "placedItem", "getByName", ["Placed"]).result.fileName, "logo.pdf");
  assert.strictEqual(dispatch(ai, "ai_layer_placed_items", "placedItem", "getLayerItems", ["Artwork"]).result[0].boundingBox[2], 260);
  assert.strictEqual(dispatch(ai, "ai_raster_items", "rasterItem", "getRasterItems").result[0].bitsPerChannel, 8);
  assert.strictEqual(dispatch(ai, "ai_selected_raster_items", "rasterItem", "getSelected").result[0].name, "Raster");
  assert.strictEqual(dispatch(ai, "ai_raster_by_name", "rasterItem", "getByName", ["Raster"]).result.filePath, "C:/assets/photo.png");
  assert.strictEqual(dispatch(ai, "ai_layer_raster_items", "rasterItem", "getLayerItems", ["Artwork"]).result[0].imageColorSpace, "CMYK");
  assert.strictEqual(dispatch(ai, "ai_text_frames", "textFrame", "getTextFrames").result[0].contents, "Hello Illustrator");
  assert.strictEqual(dispatch(ai, "ai_selected_text_frames", "textFrame", "getSelected").result[0].characterCount, 17);
  assert.strictEqual(dispatch(ai, "ai_text_frame_by_name", "textFrame", "getByName", ["Headline"]).result.kind, "PointText");
  aiDocument.textFrames.push({ ...aiTextFrame, uuid: "numeric-name", name: "0" });
  assert.strictEqual(dispatch(ai, "ai_numeric_frame_name", "textFrame", "getByName", ["0"]).result.name, "0");
  aiDocument.textFrames.pop();
  assert.strictEqual(dispatch(ai, "ai_set_text_frame", "textFrame", "setContents", ["Headline", "Updated"]).result.contents, "Updated");
  assert.strictEqual(aiTextFrame.contents, "Updated");
  assert.strictEqual(dispatch(ai, "ai_stories", "story", "getStories").result[0].textFrameCount, 1);
  assert.strictEqual(dispatch(ai, "ai_story_by_name", "story", "getByName", ["Story 1"]).result.contents, "Hello Illustrator");
  assert.strictEqual(dispatch(ai, "ai_swatches", "swatch", "getSwatches").result[0].color.red, 255);
  assert.strictEqual(dispatch(ai, "ai_swatch_by_name", "swatch", "getByName", ["Brand Red"]).result.colorTypename, "RGBColor");
  assert.strictEqual(dispatch(ai, "ai_save", "export", "save").result.preset, "save");
  assert.strictEqual(aiExports[0].kind, "save");
  assert.strictEqual(dispatch(ai, "ai_save_as", "export", "saveAs", [{ path: "C:/out/poster.pdf", format: "pdf", options: { preserveEditability: false } }]).result.format, "pdf");
  assert.strictEqual(aiExports[1].options.preserveEditability, false);
  assert.strictEqual(dispatch(ai, "ai_export_png", "export", "exportFile", [{ path: "C:/out/poster", format: "png24", options: { artBoardClipping: true } }]).result.options.artBoardClipping, true);
  assert.strictEqual(aiExports[2].exportType, "PNG24");
  assert.strictEqual(dispatch(ai, "ai_export_svg", "export", "exportFile", [{ path: "C:/out/poster-svg", format: "svg", options: { coordinatePrecision: 2 } }]).result.format, "svg");
  assert.strictEqual(aiExports[3].exportType, "SVG");
  assert.strictEqual(dispatch(ai, "ai_missing_export_path", "export", "exportFile", [{ format: "png24" }]).error.code, -32004);
  assert.strictEqual(dispatch(ai, "ai_set_entire_path", "pathItem", "setEntirePath", ["path-1", [[0, 0], [10, 10]]]).result.pathPointCount, 2);
  assert.deepStrictEqual(normalizeVmValue(aiPathMutations[0]), ["setEntirePath", [[0, 0], [10, 10]]]);
  assert.strictEqual(dispatch(ai, "ai_translate_path", "pathItem", "translate", ["path-1", { deltaX: 10, deltaY: 20, transformFillPatterns: false }]).result.name, "Logo Path");
  assert.deepStrictEqual(normalizeVmValue(aiPathMutations[1]), ["translate", [10, 20, undefined, false]]);
  assert.strictEqual(dispatch(ai, "ai_resize_path", "pathItem", "resize", ["path-1", { scaleX: 150, scaleY: 125, changePositions: true, changeLineWidths: 50 }]).result.name, "Logo Path");
  assert.deepStrictEqual(normalizeVmValue(aiPathMutations[2]), ["resize", [150, 125, true, undefined, undefined, undefined, 50]]);
  assert.strictEqual(dispatch(ai, "ai_rotate_path", "pathItem", "rotate", ["path-1", { angle: 45, changePositions: true, rotateAbout: "Transformation.CENTER" }]).result.name, "Logo Path");
  assert.deepStrictEqual(normalizeVmValue(aiPathMutations[3]), ["rotate", [45, true, undefined, undefined, undefined, "Transformation.CENTER"]]);
  assert.strictEqual(dispatch(ai, "ai_missing_path", "pathItem", "translate", ["missing", { deltaX: 1 }]).error.code, -32004);
  assert.strictEqual(dispatch(ai, "ai_raw", "raw", "evalExtendScript", ["app.version"]).result, "28.2.0");

  const aiDocumentRef = dispatch(ai, "ai_dom_document", "dom", "root", ["document"]).result;
  assert.strictEqual(aiDocumentRef.$adobepyType, "Document");
  const aiPaths = dispatch(ai, "ai_dom_paths", "dom", "get", [aiDocumentRef, "pathItems"]).result;
  assert.strictEqual(dispatch(ai, "ai_dom_path", "dom", "snapshot", [aiPaths[0], ["name", "strokeWidth"]]).result.name, "Logo Path");
  assert.strictEqual(dispatch(ai, "ai_dom_set", "dom", "set", [aiDocumentRef, "label", "Automated"]).result, "Automated");
  assert.strictEqual(dispatch(ai, "ai_dom_save", "dom", "call", [aiDocumentRef, "save", []], { modal: true, commandName: "Save document" }).result, null);
  const aiGlobalRef = dispatch(ai, "ai_dom_global", "dom", "root", ["global"]).result;
  const aiOptionsRef = dispatch(ai, "ai_dom_options", "dom", "construct", [aiGlobalRef, "PDFSaveOptions", []]).result;
  assert.ok(aiOptionsRef.$adobepyRef);
  assert.strictEqual(dispatch(ai, "ai_dom_blocked", "dom", "get", [aiGlobalRef, "eval"]).error.code, -32004);
  assert.strictEqual(dispatch(ai, "ai_dom_release", "dom", "release", [aiDocumentRef]).result, true);
  assert.strictEqual(dispatch(ai, "ai_dom_stale", "dom", "keys", [aiDocumentRef]).error.code, -32004);

  const aiNoDocument = loadDispatcher(illustratorDispatcherPath, { app: { version: "28.2.0", documents: { length: 0 } } });
  assert.strictEqual(dispatch(aiNoDocument, "ai_none", "document", "getActive").result, null);
  assert.strictEqual(dispatch(aiNoDocument, "ai_dom_none", "dom", "root", ["document"]).error.code, -32004);
}

function testAfterEffectsPropertiesAndEffects() {
  const types = { OneD: "OneD", TwoD: "TwoD", ThreeD: "ThreeD", TwoD_SPATIAL: "TwoD_SPATIAL",
    ThreeD_SPATIAL: "ThreeD_SPATIAL", COLOR: "COLOR", LAYER_INDEX: "LAYER_INDEX", MASK_INDEX: "MASK_INDEX", CUSTOM_VALUE: "CUSTOM_VALUE" };
  const propertyTypes = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 3 };
  const writes = [];
  function valueProperty(name, matchName, type, initial, extra = {}) {
    let base = initial;
    let expression = "";
    let expressionError = "";
    let expressionEnabled = false;
    return {
      name, matchName, propertyType: propertyTypes.PROPERTY, propertyValueType: type,
      numKeys: 0, canSetExpression: true,
      get value() { return expressionEnabled && expression === "value * 2" ? base * 2 : base; },
      valueAtTime(time, preExpression) { assert.strictEqual(preExpression, true); return base; },
      setValue(value) { writes.push(["setValue", matchName]); base = value; },
      get expression() { return expression; },
      set expression(value) {
        writes.push(["expression", matchName]);
        expression = value;
        expressionError = value === "bad(" ? "SyntaxError: unexpected end" : "";
        expressionEnabled = !!value && !expressionError;
        if (expressionError) throw new Error("AE expression syntax error");
      },
      get expressionError() { return expressionError; },
      get expressionEnabled() { return expressionEnabled; },
      ...extra,
    };
  }
  function propertyGroup(name, matchName, children) {
    return {
      name, matchName, propertyType: propertyTypes.NAMED_GROUP, numProperties: children.length,
      property(key) {
        return typeof key === "number" ? children[key - 1] : children.find((p) => p.name === key || p.matchName === key) || null;
      },
    };
  }
  const opacity = valueProperty("Opacity", "ADBE Opacity", types.OneD, 100, { hasMin: true, minValue: 0, hasMax: true, maxValue: 100 });
  const readOnly = valueProperty("Read only", "Read only", types.OneD, 17, { setValue: undefined });
  const keyframed = valueProperty("Animated", "Animated", types.OneD, 7, { numKeys: 2 });
  const unsupported = valueProperty("Private", "Private", types.CUSTOM_VALUE, {});
  const nonExpression = valueProperty("No expressions", "No expressions", types.OneD, 1, { canSetExpression: false });
  const transform = propertyGroup("Transform", "ADBE Transform Group", [opacity, readOnly, keyframed, unsupported, nonExpression]);
  const descriptors = {
    "ADBE Slider Control": ["Slider Control", "Slider", "ADBE Slider Control-0001", types.OneD, 0],
    "ADBE Color Control": ["Color Control", "Color", "ADBE Color Control-0001", types.COLOR, [1, 0, 0, 1]],
    "ADBE Layer Control": ["Layer Control", "Layer", "ADBE Layer Control-0001", types.LAYER_INDEX, 0],
  };
  const effects = [];
  let generation = 0;
  let unreadableEffectSlot = null;
  // AE invalidates old indexed-group references after add/remove. The
  // dispatcher must reacquire the group before readback.
  function effectParade() {
    const snapshot = generation;
    function verify() { assert.strictEqual(snapshot, generation, "stale indexed group"); }
    return {
      name: "Effects", matchName: "ADBE Effect Parade", propertyType: propertyTypes.INDEXED_GROUP,
      get numProperties() { verify(); return effects.length; },
      property(key) {
        verify();
        if (key === 1 && unreadableEffectSlot === "throw") throw new Error("native child inaccessible");
        if (key === 1 && unreadableEffectSlot === "null") return null;
        return typeof key === "number" ? effects[key - 1] : effects.find((p) => p.name === key || p.matchName === key) || null;
      },
      canAddProperty(matchName) { verify(); return !!descriptors[matchName]; },
      addProperty(matchName) {
        verify();
        const [name, paramName, paramMatchName, type, init] = descriptors[matchName];
        const effect = propertyGroup(name, matchName, [valueProperty(paramName, paramMatchName, type, init)]);
        effect.remove = () => { writes.push(["removeEffect", matchName]); effects.splice(effects.indexOf(effect), 1); generation += 1; };
        effects.push(effect);
        writes.push(["addEffect", matchName]);
        generation += 1;
        // Native returned reference is invalidated with the previous group.
        return { get propertyIndex() { throw new Error("stale effect"); } };
      }
    };
  }
  let unreadableRootSlot = false;
  const layer = {
    id: 11, name: "Layer 1", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (key === 1 && unreadableRootSlot) return null;
      if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") return effectParade();
      // AE layers' named groups are accessible by string but not enumerable.
      if (key === "ADBE Transform Group" || key === "Transform") return transform;
      return null;
    },
  };
  const second = { id: 12, index: 2, name: "Layer 2", locked: true, property: layer.property };
  const comp = { id: 101, name: "B2 Comp", typeName: "Composition", numLayers: 2, time: 0.5, layer(i) { return [layer, second][i - 1]; } };
  const project = { numItems: 1, item() { return comp; } };
  const ae = loadDispatcher(afterEffectsDispatcherPath, { app: { project }, PropertyType: propertyTypes, PropertyValueType: types });
  function call(namespace, method, args) {
    const response = dispatch(ae, "b2_" + method, namespace, method, [101, 11, ...args]);
    assert.ok(!response.error, JSON.stringify(response.error));
    return response.result;
  }
  function reject(namespace, method, args, ids = [101, 11], message) {
    const count = writes.length;
    const response = dispatch(ae, "b2_reject", namespace, method, [...ids, ...args]);
    assert.strictEqual(response.error.code, -32004, JSON.stringify(response));
    if (message) assert.ok(response.error.message.includes(message), response.error.message);
    assert.strictEqual(writes.length, count, "rejected edit wrote to project");
  }
  const path = ["ADBE Transform Group", "ADBE Opacity"];
  assert.strictEqual(call("layer", "getProperty", [path]).value, 100);
  unreadableRootSlot = true;
  // A layer root is not an indexed group: its separately named Transform
  // group remains accessible even if an optional indexed child is missing.
  assert.strictEqual(call("layer", "getProperty", [path]).value, 100);
  unreadableRootSlot = false;
  assert.strictEqual(call("layer", "setProperty", [["Transform", 1], 25]).baseValue, 25);
  assert.deepStrictEqual(call("layer", "getExpression", [path]), { expression: "", expressionEnabled: false, expressionError: "" });
  assert.deepStrictEqual(call("layer", "setExpression", [path, "value * 2"]), { expression: "value * 2", expressionEnabled: true, expressionError: "" });
  assert.strictEqual(call("layer", "getProperty", [path]).value, 50);
  const readback = call("layer", "setProperty", [path, 10]);
  assert.strictEqual(readback.value, 20);
  assert.strictEqual(readback.baseValue, 10);
  const broken = call("layer", "setExpression", [path, "bad("]);
  assert.deepStrictEqual(broken, { expression: "bad(", expressionEnabled: false, expressionError: "SyntaxError: unexpected end" });
  assert.deepStrictEqual(call("layer", "getExpression", [path]), broken);
  assert.deepStrictEqual(call("layer", "setExpression", [path, ""]), { expression: "", expressionEnabled: false, expressionError: "" });

  for (const badPath of ["Transform.Opacity", [], ["Transform", "Missing"], ["Transform"], ["Transform", 0], ["Transform", true], ["Transform", {}]]) {
    reject("layer", "setProperty", [badPath, 50]);
  }
  for (const badValue of [null, false, "25", [25], {}, -1, 101]) reject("layer", "setProperty", [path, badValue]);
  reject("layer", "setProperty", [["Transform", "Read only"], 1]);
  reject("layer", "setProperty", [["Transform", "Animated"], 1]);
  const oldCount = transform.numProperties;
  transform.numProperties = undefined;
  reject("layer", "setProperty", [path, 1], [101, 11], "children unavailable");
  transform.numProperties = oldCount;
  reject("layer", "getProperty", [["Transform", "Private"]]);
  reject("layer", "setExpression", [["Transform", "No expressions"], "1"]);
  reject("layer", "setExpression", [path, null]);
  reject("layer", "setProperty", [path, 55], [101, 1], "stable id");
  reject("layer", "setProperty", [path, 55], [101, 12], "locked");
  reject("layer", "setProperty", [path, 55], ["B2 Comp", 11], "stable composition");
  assert.strictEqual(call("layer", "getProperty", [path]).baseValue, 10);

  for (const matchName of Object.keys(descriptors)) {
    assert.strictEqual(call("effect", "addEffect", [matchName]).matchName, matchName);
  }
  // Match names and explicit indices; a dot in a display name is literal.
  effects[0].name = "Slider.A";
  assert.strictEqual(call("effect", "setParameter", ["Slider.A", ["Slider"], 3.5]).value, 3.5);
  assert.strictEqual(call("layer", "getProperty", [["ADBE Effect Parade", "Slider.A", 1]]).value, 3.5);
  assert.deepStrictEqual(call("effect", "setParameter", ["ADBE Color Control", [1], [0.25, 0.5, 0.75, 1]]).value, [0.25, 0.5, 0.75, 1]);
  assert.strictEqual(call("effect", "setParameter", [3, [1], 2]).value, 2);
  assert.strictEqual(call("effect", "getParameter", [3, ["ADBE Layer Control-0001"]]).value, 2);
  assert.strictEqual(call("effect", "setParameter", [3, [1], 0]).value, 0);
  for (const invalid of [-1, 1.5, 3, false]) reject("effect", "setParameter", [3, [1], invalid]);
  reject("effect", "setParameter", [2, [1], [0, 0, 0]]);
  reject("effect", "setParameter", [2, [1], [0, 0, false, 1]]);
  reject("effect", "addEffect", ["Missing Effect"]);
  reject("effect", "removeEffect", [99]);
  reject("effect", "addEffect", ["ADBE Slider Control"], [101, 1]);
  reject("effect", "removeEffect", [1], [101, 12]);
  call("effect", "addEffect", ["ADBE Slider Control"]);
  effects[3].name = "Slider.A";
  reject("effect", "getParameter", ["ADBE Slider Control", [1]], [101, 11], "Ambiguous");
  reject("effect", "removeEffect", ["Slider.A"], [101, 11], "Ambiguous");
  reject("layer", "setProperty", [["ADBE Effect Parade", "Slider.A", 1], 9], [101, 11], "Ambiguous");
  // The first duplicate is temporarily inaccessible. A string selector
  // cannot prove uniqueness, but an explicit readable index remains valid.
  for (const unavailable of ["throw", "null"]) {
    unreadableEffectSlot = unavailable;
    reject("effect", "setParameter", ["Slider.A", [1], 99], [101, 11], "indexed property group child unavailable");
    reject("effect", "removeEffect", ["Slider.A"], [101, 11], "indexed property group child unavailable");
    assert.strictEqual(effects.length, 4);
    assert.strictEqual(call("effect", "setParameter", [4, [1], 8]).value, 8);
  }
  unreadableEffectSlot = null;
  // Explicit index is intentional, even with duplicate effects.
  assert.strictEqual(call("effect", "setParameter", [4, [1], 9]).value, 9);
  assert.strictEqual(call("effect", "getParameter", [1, [1]]).value, 3.5);
  unreadableEffectSlot = "throw";
  assert.strictEqual(call("effect", "removeEffect", [4]), true);
  unreadableEffectSlot = null;
  assert.strictEqual(effects.length, 3);
  assert.strictEqual(call("effect", "getParameter", ["Slider.A", [1]]).value, 3.5);
}

function testAfterEffectsDiscovery() {
  const types = {
    NO_VALUE: "NO_VALUE",
    ThreeD_SPATIAL: "ThreeD_SPATIAL",
    ThreeD: "ThreeD",
    TwoD_SPATIAL: "TwoD_SPATIAL",
    TwoD: "TwoD",
    OneD: "OneD",
    COLOR: "COLOR",
    CUSTOM_VALUE: "CUSTOM_VALUE",
    MARKER: "MARKER",
    LAYER_INDEX: "LAYER_INDEX",
    MASK_INDEX: "MASK_INDEX",
    SHAPE: "SHAPE",
    TEXT_DOCUMENT: "TEXT_DOCUMENT",
  };
  const propertyTypes = { PROPERTY: 1, INDEXED_GROUP: 2, NAMED_GROUP: 3 };
  function makeProp(name, matchName, valueType, extra = {}) {
    return {
      name,
      matchName,
      propertyType: propertyTypes.PROPERTY,
      propertyValueType: valueType,
      propertyIndex: 1,
      elided: false,
      active: true,
      enabled: true,
      canSetEnabled: false,
      isModified: false,
      numKeys: 0,
      canVaryOverTime: true,
      isTimeVarying: false,
      unitsText: "",
      hasMin: false,
      hasMax: false,
      isDropdownEffect: false,
      isSeparationLeader: false,
      isSeparationFollower: false,
      canSetExpression: true,
      expressionEnabled: false,
      expression: "",
      expressionError: "",
      ...extra,
    };
  }
  function makeGroup(name, matchName, propertyType, children, extra = {}) {
    children.forEach((child, idx) => { child.propertyIndex = idx + 1; });
    return {
      name,
      matchName,
      propertyType,
      propertyIndex: 1,
      elided: false,
      active: true,
      enabled: true,
      canSetEnabled: false,
      isModified: false,
      numProperties: children.length,
      property(key) {
        if (typeof key === "number") return children[key - 1] || null;
        return children.find((c) => c.matchName === key || c.name === key) || null;
      },
      ...extra,
    };
  }

  const posLeader = makeProp("Position", "ADBE Position", types.ThreeD_SPATIAL, {
    isSeparationLeader: true,
    dimensionsSeparated: true,
  });
  Object.defineProperty(posLeader, "minValue", {
    enumerable: true,
    get() { throw new Error("should not read minValue when hasMin is false"); },
  });
  Object.defineProperty(posLeader, "maxValue", {
    enumerable: true,
    get() { throw new Error("should not read maxValue when hasMax is false"); },
  });
  const posX = makeProp("X Position", "ADBE Position_0", types.OneD, {
    isSeparationFollower: true,
    separationDimension: 0,
    numKeys: 2,
    isTimeVarying: true,
  });
  const opacity = makeProp("Opacity", "ADBE Opacity", types.OneD, {
    hasMin: true,
    minValue: 0,
    hasMax: true,
    maxValue: 100,
    unitsText: "%",
    expressionEnabled: true,
    expression: "bad(",
    expressionError: "SyntaxError",
  });
  const noValueLeaf = makeProp("NoVal", "ADBE NoVal", types.NO_VALUE);
  const brokenLeaf = makeProp("Broken", "ADBE Broken", types.CUSTOM_VALUE);
  Object.defineProperty(brokenLeaf, "unitsText", {
    enumerable: true,
    get() { throw new Error("units getter boom"); },
  });
  Object.defineProperty(brokenLeaf, "isModified", {
    enumerable: true,
    get() { throw new Error("modified getter boom"); },
  });
  const dropdownLeaf = makeProp("Menu", "ADBE Dropdown Control-0001", types.OneD, {
    isDropdownEffect: true,
    hasMin: true,
    minValue: 1,
    hasMax: true,
    maxValue: 3,
  });
  const blur1Param = makeProp("Blurriness", "ADBE Gaussian Blur 2-0001", types.OneD, { hasMin: true, minValue: 0 });
  const blur2Param = makeProp("Blurriness", "ADBE Gaussian Blur 2-0001", types.OneD, { hasMin: true, minValue: 0 });
  const blur1 = makeGroup("Gaussian Blur", "ADBE Gaussian Blur 2", propertyTypes.NAMED_GROUP, [blur1Param], {
    enabled: false,
    active: false,
    canSetEnabled: true,
  });
  const blur2 = makeGroup("Gaussian Blur 2", "ADBE Gaussian Blur 2", propertyTypes.NAMED_GROUP, [blur2Param]);
  const dropdownFx = makeGroup("Dropdown Menu Control", "ADBE Dropdown Control", propertyTypes.NAMED_GROUP, [dropdownLeaf]);
  const effectsGroup = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, [blur1, blur2, dropdownFx]);
  const transformGroup = makeGroup("Transform", "ADBE Transform Group", propertyTypes.NAMED_GROUP, [posLeader, posX, opacity, noValueLeaf, brokenLeaf]);
  const hiddenMatGroup = makeGroup("Material Options", "ADBE Material Options Group", propertyTypes.NAMED_GROUP, [
    makeProp("Casts Shadows", "ADBE Casts Shadows", types.OneD),
  ], { active: false, canSetEnabled: false });
  const elidedProp = makeProp("Scale", "ADBE Text Scale 3D", types.ThreeD, { numKeys: 1 });
  const elidedGroup = makeGroup("Animator Properties", "ADBE Text Animator Properties", propertyTypes.NAMED_GROUP, [elidedProp], {
    elided: true,
    active: false,
    canSetEnabled: false,
  });
  const textGroup = makeGroup("Text", "ADBE Text Properties", propertyTypes.NAMED_GROUP, [elidedGroup]);

  // Simulate AE root layer where named groups are NOT all in numProperties.
  const enumerableRootChildren = [effectsGroup];
  const layer = {
    id: 21,
    name: "Discovery Layer",
    index: 1,
    locked: true,
    numProperties: enumerableRootChildren.length,
    property(key) {
      if (typeof key === "number") return enumerableRootChildren[key - 1] || null;
      const map = {
        "ADBE Effect Parade": effectsGroup,
        "ADBE Transform Group": transformGroup,
        "ADBE Material Options Group": hiddenMatGroup,
        "ADBE Text Properties": textGroup,
      };
      return map[key] || null;
    },
  };
  const comp = { id: 201, name: "Discovery Comp", typeName: "Composition", numLayers: 1, layer() { return layer; } };
  const effectsCatalog = [
    { displayName: "Gaussian Blur", matchName: "ADBE Gaussian Blur 2", category: "Blur & Sharpen", version: "2.0" },
    { displayName: "Glow", matchName: "ADBE Glo2", category: "Stylize", version: 1.5 },
    { displayName: "Synthetic Internal", matchName: "ADBE Internal", category: "", version: null },
  ];
  const appObj = { project: { numItems: 1, item() { return comp; } }, effects: effectsCatalog };
  const ae = loadDispatcher(afterEffectsDispatcherPath, { app: appObj, PropertyType: propertyTypes, PropertyValueType: types });

  // app.getEffects
  const allFx = dispatch(ae, "fx_all", "app", "getEffects", []).result;
  assert.strictEqual(allFx.totalCount, 3);
  assert.strictEqual(allFx.matchedCount, 3);
  assert.deepStrictEqual(allFx.categories, ["", "Blur & Sharpen", "Stylize"]);
  assert.strictEqual(allFx.effects[1].version, "1.5");
  assert.strictEqual(allFx.effects[2].version, null);
  const queryFx = dispatch(ae, "fx_query", "app", "getEffects", [{ query: "BLUR" }]).result;
  assert.strictEqual(queryFx.matchedCount, 1);
  assert.strictEqual(queryFx.effects[0].matchName, "ADBE Gaussian Blur 2");
  const catEmptyFx = dispatch(ae, "fx_cat_empty", "app", "getEffects", [{ category: "" }]).result;
  assert.strictEqual(catEmptyFx.matchedCount, 1);
  assert.strictEqual(catEmptyFx.effects[0].matchName, "ADBE Internal");
  const limitFx = dispatch(ae, "fx_limit", "app", "getEffects", [{ limit: 1 }]).result;
  assert.strictEqual(limitFx.totalCount, 3);
  assert.strictEqual(limitFx.matchedCount, 1);
  assert.strictEqual(limitFx.effects[0].matchName, "ADBE Gaussian Blur 2");
  const catLimitFx = dispatch(ae, "fx_cat_limit", "app", "getEffects", [{ category: "stylize", limit: 1 }]).result;
  assert.strictEqual(catLimitFx.matchedCount, 1);
  assert.strictEqual(catLimitFx.effects[0].matchName, "ADBE Glo2");
  assert.strictEqual(dispatch(ae, "fx_zero_limit", "app", "getEffects", [{ limit: 0 }]).result.matchedCount, 0);
  assert.strictEqual(dispatch(ae, "fx_bad_limit", "app", "getEffects", [{ limit: -1 }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "fx_bad_limit_type", "app", "getEffects", [{ limit: "1" }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "fx_bad_key", "app", "getEffects", [{ foo: "bar" }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "fx_bad_type", "app", "getEffects", [{ query: 123 }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "fx_bad_filter", "app", "getEffects", [["blur"]]).error.code, -32004);
  appObj.effects = null;
  assert.strictEqual(dispatch(ae, "fx_missing", "app", "getEffects", []).error.code, -32004);
  appObj.effects = effectsCatalog;

  // layer.listProperties full bounded read on a locked layer
  const full = dispatch(ae, "lp_full", "layer", "listProperties", [201, 21, [], { maxDepth: 4, maxNodes: 200 }]).result;
  assert.strictEqual(full.truncated, false);
  assert.strictEqual(full.truncatedReason, null);
  const rootMatchNames = full.properties.map((n) => n.matchName);
  assert.ok(rootMatchNames.includes("ADBE Effect Parade"));
  assert.ok(rootMatchNames.includes("ADBE Transform Group"));
  assert.ok(rootMatchNames.includes("ADBE Text Properties"));
  assert.ok(!rootMatchNames.includes("ADBE Material Options Group"), "inactive non-toggleable group must be hidden by default");

  const fxNode = full.properties.find((n) => n.matchName === "ADBE Effect Parade");
  assert.strictEqual(fxNode.children.length, 3, "disabled toggleable effect must remain visible");
  assert.deepStrictEqual(fxNode.children[0].path, ["ADBE Effect Parade", 1], "duplicate matchName must emit 1-based index path");
  assert.deepStrictEqual(fxNode.children[1].path, ["ADBE Effect Parade", 2]);
  assert.strictEqual(fxNode.children[0].enabled, false);
  assert.strictEqual(fxNode.children[2].children[0].isDropdownEffect, true);

  const txNode = full.properties.find((n) => n.matchName === "ADBE Transform Group");
  assert.ok(!txNode.children.some((n) => n.matchName === "ADBE NoVal"), "NO_VALUE property must be hidden by default");
  const posNode = txNode.children.find((n) => n.matchName === "ADBE Position");
  assert.strictEqual(posNode.dimensionsSeparated, true);
  assert.strictEqual(posNode.minValue, null);
  assert.strictEqual(posNode.maxValue, null);
  assert.strictEqual(posNode.metadataErrors, undefined);
  const posXNode = txNode.children.find((n) => n.matchName === "ADBE Position_0");
  assert.strictEqual(posXNode.separationDimension, 0);
  const opacityNode = txNode.children.find((n) => n.matchName === "ADBE Opacity");
  assert.strictEqual(opacityNode.hasMin, true);
  assert.strictEqual(opacityNode.minValue, 0);
  assert.strictEqual(opacityNode.maxValue, 100);
  assert.strictEqual(opacityNode.expressionError, "SyntaxError");
  const brokenNode = txNode.children.find((n) => n.matchName === "ADBE Broken");
  assert.strictEqual(brokenNode.valueType, "CUSTOM_VALUE");
  assert.match(brokenNode.metadataErrors.unitsText, /units getter boom/);
  assert.match(brokenNode.metadataErrors.isModified, /modified getter boom/);

  const textNode = full.properties.find((n) => n.matchName === "ADBE Text Properties");
  assert.strictEqual(textNode.children[0].elided, true, "elided group must be traversed by default");
  assert.strictEqual(textNode.children[0].children[0].matchName, "ADBE Text Scale 3D");

  // Exact maxNodes boundary (N vs N-1)
  const exactCount = full.visitedCount;
  const atExact = dispatch(ae, "lp_exact", "layer", "listProperties", [201, 21, [], { maxDepth: 4, maxNodes: exactCount }]).result;
  assert.strictEqual(atExact.truncated, false);
  assert.strictEqual(atExact.truncatedReason, null);
  const atMinusOne = dispatch(ae, "lp_minus_one", "layer", "listProperties", [201, 21, [], { maxDepth: 4, maxNodes: exactCount - 1 }]).result;
  assert.strictEqual(atMinusOne.truncated, true);
  assert.strictEqual(atMinusOne.truncatedReason, "maxNodes");

  // maxDepth truncation
  const shallow = dispatch(ae, "lp_shallow", "layer", "listProperties", [201, 21, [], { maxDepth: 1, maxNodes: 200 }]).result;
  assert.strictEqual(shallow.truncated, true);
  assert.strictEqual(shallow.truncatedReason, "maxDepth");

  // includeHidden & includeExpressions=false & onlyAnimated
  const withHidden = dispatch(ae, "lp_hidden", "layer", "listProperties", [201, 21, [], { maxDepth: 4, includeHidden: true }]).result;
  assert.ok(withHidden.properties.some((n) => n.matchName === "ADBE Material Options Group"));
  const noExpr = dispatch(ae, "lp_no_expr", "layer", "listProperties", [201, 21, ["ADBE Transform Group", "ADBE Opacity"], { includeExpressions: false }]).result;
  assert.strictEqual(noExpr.properties[0].expression, undefined);
  assert.strictEqual(noExpr.properties[0].expressionError, undefined);
  const animated = dispatch(ae, "lp_anim", "layer", "listProperties", [201, 21, [], { maxDepth: 4, onlyAnimated: true }]).result;
  assert.deepStrictEqual(animated.properties.map((n) => n.matchName), ["ADBE Transform Group", "ADBE Text Properties"]);
  const animTx = animated.properties[0].children.map((n) => n.matchName);
  assert.deepStrictEqual(animTx, ["ADBE Position_0", "ADBE Opacity"]);

  // Error cases: ambiguous duplicate, missing sibling hints, invalid options/IDs
  const ambig = dispatch(ae, "lp_ambig", "layer", "listProperties", [201, 21, ["ADBE Effect Parade", "ADBE Gaussian Blur 2"]]);
  assert.strictEqual(ambig.error.code, -32004);
  assert.match(ambig.error.message, /Ambiguous/);
  const missing = dispatch(ae, "lp_missing", "layer", "listProperties", [201, 21, ["ADBE Transform Group", "NoSuchProp"]]);
  assert.strictEqual(missing.error.code, -32004);
  assert.match(missing.error.message, /available siblings/);
  assert.match(missing.error.message, /Opacity/);
  assert.strictEqual(dispatch(ae, "lp_bad_depth", "layer", "listProperties", [201, 21, [], { maxDepth: 99 }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "lp_bad_nodes", "layer", "listProperties", [201, 21, [], { maxNodes: 0 }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "lp_bad_bool", "layer", "listProperties", [201, 21, [], { onlyAnimated: "yes" }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "lp_bad_opt", "layer", "listProperties", [201, 21, [], { extra: 1 }]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "lp_bad_comp", "layer", "listProperties", ["Discovery Comp", 21, []]).error.code, -32004);
  assert.strictEqual(dispatch(ae, "lp_bad_layer", "layer", "listProperties", [201, 1, []]).error.code, -32004);

  // --- P2-1: cross-collision between display name and another effect's matchName ---
  const crossParamA = makeProp("Slider", "A-0001", types.OneD, { value: 42, valueAtTime() { return 42; } });
  const crossParamB = makeProp("Slider", "B-0001", types.OneD, { value: 99, valueAtTime() { return 99; } });
  const crossA = makeGroup("Blur", "ADBE Gaussian Blur 2", propertyTypes.NAMED_GROUP, [crossParamA]);
  const crossB = makeGroup("ADBE Gaussian Blur 2", "ADBE Glo2", propertyTypes.NAMED_GROUP, [crossParamB]);
  const crossEffects = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, [crossA, crossB]);
  const crossLayer = {
    id: 31, name: "Cross Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return (key === 1 || key === "ADBE Effect Parade" || key === "Effects") ? crossEffects : null; },
  };
  const crossComp = { id: 301, name: "Cross Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return crossLayer; } };
  const aeCross = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return crossComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const crossTree = dispatch(aeCross, "p2_1_tree", "layer", "listProperties", [301, 31, ["ADBE Effect Parade"], { maxDepth: 3 }]).result;
  assert.deepStrictEqual(crossTree.properties[0].path, ["ADBE Effect Parade", 1]);
  assert.deepStrictEqual(crossTree.properties[0].children[0].path, ["ADBE Effect Parade", 1, "A-0001"]);
  assert.deepStrictEqual(crossTree.properties[1].path, ["ADBE Effect Parade", 2].map((v, i) => i === 0 ? v : "ADBE Glo2"));
  const roundtripGet = dispatch(aeCross, "p2_1_get", "layer", "getProperty", [301, 31, crossTree.properties[0].children[0].path]);
  assert.ok(!roundtripGet.error, JSON.stringify(roundtripGet.error));
  assert.strictEqual(roundtripGet.result.value, 42);
  const roundtripList = dispatch(aeCross, "p2_1_list", "layer", "listProperties", [301, 31, crossTree.properties[0].children[0].path, {}]);
  assert.ok(!roundtripList.error, JSON.stringify(roundtripList.error));
  assert.strictEqual(roundtripList.result.properties[0].matchName, "A-0001");
  assert.match(dispatch(aeCross, "p2_1_ambig_list", "layer", "listProperties", [301, 31, ["ADBE Effect Parade", "ADBE Gaussian Blur 2"]]).error.message, /Ambiguous/);
  assert.match(dispatch(aeCross, "p2_1_ambig_get", "layer", "getProperty", [301, 31, ["ADBE Effect Parade", "ADBE Gaussian Blur 2", "A-0001"]]).error.message, /Ambiguous/);

  // --- P2-2: bounded property() work under wide groups and many depth boundaries ---
  let wideCalls = 0;
  const wideGroup = {
    name: "Wide", matchName: "ADBE Wide Group", propertyType: propertyTypes.INDEXED_GROUP, propertyIndex: 1,
    elided: false, active: true, enabled: true, canSetEnabled: false, isModified: false, numProperties: 10000,
    property(key) {
      if (typeof key === "number") {
        wideCalls += 1;
        return makeProp("Item " + key, "ADBE Item " + key, types.OneD, { propertyIndex: key });
      }
      return null;
    },
  };
  const wideLayer = {
    id: 41, name: "Wide Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return (key === 1 || key === "ADBE Wide Group") ? wideGroup : null; },
  };
  const wideComp = { id: 401, name: "Wide Comp", typeName: "Composition", numLayers: 1, layer() { return wideLayer; } };
  const aeWide = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return wideComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  wideCalls = 0;
  const wideRes = dispatch(aeWide, "p2_2_wide", "layer", "listProperties", [401, 41, [1], { maxDepth: 2, maxNodes: 1 }]).result;
  assert.strictEqual(wideRes.visitedCount, 1);
  assert.strictEqual(wideRes.returnedCount, 1);
  assert.strictEqual(wideRes.truncated, true);
  assert.strictEqual(wideRes.truncatedReason, "maxNodes");
  assert.deepStrictEqual(wideRes.properties[0].path, [1, 1], "partial enumeration must emit index path");
  assert.ok(wideCalls <= 2, "wide group must not scan 10000 slots, got " + wideCalls);

  wideCalls = 0;
  const wideIndexRes = dispatch(aeWide, "p2_2_idx", "layer", "listProperties", [401, 41, [1, 9999], {}]).result;
  assert.strictEqual(wideIndexRes.properties[0].matchName, "ADBE Item 9999");
  assert.ok(wideCalls <= 2, "explicit index lookup must be O(1), got " + wideCalls);

  wideCalls = 0;
  const wideStrErr = dispatch(aeWide, "p2_2_str_cap", "layer", "listProperties", [401, 41, [1, "ADBE Item 9999"], {}]);
  assert.strictEqual(wideStrErr.error.code, -32004);
  assert.match(wideStrErr.error.message, /bounded string lookup limit/);
  assert.strictEqual(wideCalls, 0, "oversized string lookup must fail closed without scanning");

  let depthProbeCalls = 0;
  const manySubgroups = [];
  for (let gi = 1; gi <= 30; gi += 1) {
    manySubgroups.push({
      name: "Sub " + gi, matchName: "ADBE Sub " + gi, propertyType: propertyTypes.NAMED_GROUP, propertyIndex: gi,
      elided: false, active: true, enabled: true, canSetEnabled: false, isModified: false, numProperties: 1000,
      property(key) {
        if (typeof key === "number") {
          depthProbeCalls += 1;
          return makeProp("Hidden " + key, "ADBE Hidden " + key, types.NO_VALUE, { propertyIndex: key });
        }
        return null;
      },
    });
  }
  const deepParent = makeGroup("DeepParent", "ADBE Deep Parent", propertyTypes.INDEXED_GROUP, manySubgroups);
  const deepLayer = {
    id: 42, name: "Deep Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return (key === 1 || key === "ADBE Deep Parent") ? deepParent : null; },
  };
  const deepComp = { id: 402, name: "Deep Comp", typeName: "Composition", numLayers: 1, layer() { return deepLayer; } };
  const aeDeep = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return deepComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  depthProbeCalls = 0;
  const deepProbeRes = dispatch(aeDeep, "p2_2_probe_budget", "layer", "listProperties", [402, 42, [1], { maxDepth: 1, maxNodes: 40 }]).result;
  assert.strictEqual(deepProbeRes.truncated, true);
  assert.match(deepProbeRes.truncatedReason, /maxNodes/);
  assert.ok(depthProbeCalls + deepProbeRes.visitedCount <= 40,
    "enumeration and depth-limit probing must share maxNodes budget, got " + (depthProbeCalls + deepProbeRes.visitedCount));

  // --- P2-3: declared enumerated slot failure must surface readError and not claim complete ---
  const slotA = makeProp("Alpha", "ADBE Alpha", types.OneD, { propertyIndex: 1 });
  const slotC = makeProp("Gamma", "ADBE Gamma", types.OneD, { propertyIndex: 3 });
  const flakyGroup = {
    name: "Flaky", matchName: "ADBE Flaky", propertyType: propertyTypes.INDEXED_GROUP, propertyIndex: 1,
    elided: false, active: true, enabled: true, canSetEnabled: false, isModified: false, numProperties: 3,
    property(key) {
      if (key === 1) return slotA;
      if (key === 2) throw new Error("Host property inaccessible");
      if (key === 3) return slotC;
      return null;
    },
  };
  const flakyLayer = {
    id: 51, name: "Flaky Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return (key === 1 || key === "ADBE Flaky") ? flakyGroup : null; },
  };
  const flakyComp = { id: 501, name: "Flaky Comp", typeName: "Composition", numLayers: 1, layer() { return flakyLayer; } };
  const aeFlaky = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return flakyComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const flakyRes = dispatch(aeFlaky, "p2_3_flaky", "layer", "listProperties", [501, 51, [1], { maxDepth: 2, maxNodes: 20 }]).result;
  assert.deepStrictEqual(flakyRes.properties.map((n) => n.matchName), ["ADBE Alpha", "ADBE Gamma"]);
  assert.deepStrictEqual(flakyRes.properties.map((n) => n.path), [[1, 1], [1, 3]]);
  assert.strictEqual(flakyRes.truncated, true);
  assert.strictEqual(flakyRes.truncatedReason, "readError");
  assert.strictEqual(flakyRes.root.childrenTruncated, true);
  assert.match(flakyRes.root.metadataErrors["slot:2"], /Host property inaccessible/);
  const flakyLookup = dispatch(aeFlaky, "p2_3_lookup", "layer", "listProperties", [501, 51, [1, "ADBE Alpha"], {}]);
  assert.strictEqual(flakyLookup.error.code, -32004);
  assert.match(flakyLookup.error.message, /child unavailable: 2/);

  // --- G1: huge error.source must be omitted from JSON-RPC error responses ---
  const hugeErrApp = {
    get effects() {
      const e = new Error("boom with huge source");
      e.line = 77;
      e.fileName = "C:/ext/host/dispatcher.jsx";
      e.source = "x".repeat(200000);
      throw e;
    },
    project: { numItems: 0 },
  };
  const aeHugeErr = loadDispatcher(afterEffectsDispatcherPath, { app: hugeErrApp, PropertyType: propertyTypes, PropertyValueType: types });
  const hugeRaw = aeHugeErr.adobepyDispatch(JSON.stringify({ jsonrpc: "2.0", id: "g1_huge", namespace: "app", method: "getEffects", args: [] }));
  assert.ok(hugeRaw.length < 1024, "error response must drop huge source, got " + hugeRaw.length + " bytes");
  const hugeParsed = JSON.parse(hugeRaw);
  assert.strictEqual(hugeParsed.error.code, -32004);
  assert.strictEqual(hugeParsed.error.message, "After Effects app.effects unavailable");
  // Trigger an uncaught throw inside dispatch directly to verify catch path too.
  const hugeDirectApp = {
    get version() {
      const e = new Error("direct huge source error");
      e.line = 42;
      e.fileName = "C:/ext/host/dispatcher.jsx";
      e.source = "s".repeat(200000);
      throw e;
    },
  };
  const aeHugeDirect = loadDispatcher(afterEffectsDispatcherPath, { app: hugeDirectApp, PropertyType: propertyTypes, PropertyValueType: types });
  const hugeDirectRaw = aeHugeDirect.adobepyDispatch(JSON.stringify({ jsonrpc: "2.0", id: "g1_direct", namespace: "app", method: "getVersion", args: [] }));
  assert.ok(hugeDirectRaw.length < 1024, "direct catch must drop huge source, got " + hugeDirectRaw.length + " bytes");
  const hugeDirectParsed = JSON.parse(hugeDirectRaw);
  assert.strictEqual(hugeDirectParsed.error.code, -32004);
  assert.strictEqual(hugeDirectParsed.error.message, "direct huge source error");
  assert.strictEqual(hugeDirectParsed.error.data.line, 42);
  assert.strictEqual(hugeDirectParsed.error.data.fileName, "dispatcher.jsx");
  assert.strictEqual(hugeDirectParsed.error.data.source, undefined);

  // --- P2-1a: named-only root probe propertyIndex must never collide with verified numeric slot 1 ---
  const fxOnlyGroup = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, [
    makeProp("Slider", "ADBE Slider", types.OneD),
  ]);
  const txNamedOnly = makeGroup("Transform", "ADBE Transform Group", propertyTypes.NAMED_GROUP, [
    makeProp("Opacity", "ADBE Opacity", types.OneD),
  ], { propertyIndex: 1 }); // Native AE can report propertyIndex=1 on named-only Transform!
  const probeLayer = {
    id: 61, name: "Probe Layer", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") return fxOnlyGroup;
      if (key === "ADBE Transform Group" || key === "Transform") return txNamedOnly;
      return null;
    },
  };
  const probeComp = { id: 601, name: "Probe Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return probeLayer; } };
  const aeProbe = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return probeComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  for (const budget of [2, 3, 4]) {
    const res = dispatch(aeProbe, "p2_1a_b" + budget, "layer", "listProperties", [601, 61, [], { maxDepth: 1, maxNodes: budget }]).result;
    const seenPaths = new Set();
    for (const node of res.properties) {
      const pathKey = JSON.stringify(node.path);
      assert.ok(!seenPaths.has(pathKey), "duplicate path emitted at maxNodes=" + budget + ": " + pathKey);
      seenPaths.add(pathKey);
      const rt = dispatch(aeProbe, "p2_1a_rt_" + budget, "layer", "listProperties", [601, 61, node.path, { maxDepth: 0 }]);
      assert.ok(!rt.error, "roundtrip failed for " + pathKey + ": " + JSON.stringify(rt.error));
      assert.strictEqual(rt.result.root.matchName, node.matchName, "roundtrip mismatch for " + pathKey);
    }
  }
  // When a declared root slot fails to read, named-only root probes must NOT emit unresolvable string paths.
  const brokenRootLayer = {
    id: 62, name: "Broken Root", index: 1, locked: false, numProperties: 2,
    property(key) {
      if (key === 1) return fxOnlyGroup;
      if (key === 2) throw new Error("root slot 2 boom");
      if (key === "ADBE Transform Group") return txNamedOnly;
      return null;
    },
  };
  const brokenRootComp = { id: 602, name: "Broken Root Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return brokenRootLayer; } };
  const aeBrokenRoot = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return brokenRootComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const brokenRootRes = dispatch(aeBrokenRoot, "p2_1a_broken_root", "layer", "listProperties", [602, 62, [], { maxDepth: 1, maxNodes: 10 }]).result;
  assert.strictEqual(brokenRootRes.truncated, true);
  assert.match(brokenRootRes.truncatedReason, /readError/);
  assert.ok(!brokenRootRes.properties.some((n) => n.matchName === "ADBE Transform Group"), "unverified named-only root must be omitted when declared root slot failed");

  // --- P2-1b: strict dual-string sibling identity (null/undefined/non-string/throw -> index path) ---
  for (const [label, badName] of [["null", null], ["undefined", undefined], ["number", 123]]) {
    const goodParam = makeProp("GoodVal", "ADBE Good-0001", types.OneD, { value: 7, valueAtTime() { return 7; } });
    const goodFx = makeGroup("Good", "ADBE Good", propertyTypes.NAMED_GROUP, [goodParam]);
    const badSibling = makeGroup("Bad", "ADBE Bad", propertyTypes.NAMED_GROUP, []);
    badSibling.name = badName;
    const mixedFx = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, [goodFx, badSibling]);
    const mixedLayer = {
      id: 63, name: "Mixed", index: 1, locked: false, numProperties: 1,
      property(key) { return (key === 1 || key === "ADBE Effect Parade") ? mixedFx : null; },
    };
    const mixedComp = { id: 603, name: "Mixed Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return mixedLayer; } };
    const aeMixed = loadDispatcher(afterEffectsDispatcherPath, {
      app: { project: { numItems: 1, item() { return mixedComp; } }, effects: effectsCatalog },
      PropertyType: propertyTypes, PropertyValueType: types,
    });
    const mixedTree = dispatch(aeMixed, "p2_1b_" + label, "layer", "listProperties", [603, 63, ["ADBE Effect Parade"], { maxDepth: 3 }]).result;
    assert.deepStrictEqual(mixedTree.properties[0].path, ["ADBE Effect Parade", 1], "bad sibling name=" + label + " must force index path");
    const gp = dispatch(aeMixed, "p2_1b_gp_" + label, "layer", "getProperty", [603, 63, mixedTree.properties[0].children[0].path]);
    assert.ok(!gp.error, "getProperty failed for bad sibling name=" + label + ": " + JSON.stringify(gp.error));
    assert.strictEqual(gp.result.value, 7);
  }

  // --- P2-2: nested wide groups must NOT double-spend property(index) reads across recursion ---
  function makeNestedWide(maxLevels, width) {
    let calls = 0;
    function levelGroup(lvl) {
      return {
        name: "L" + lvl, matchName: "ADBE L" + lvl, propertyType: propertyTypes.INDEXED_GROUP, propertyIndex: 1,
        elided: false, active: true, enabled: true, canSetEnabled: false, isModified: false, numProperties: width,
        property(key) {
          if (typeof key === "number") {
            calls += 1;
            if (key === 1 && lvl < maxLevels) return levelGroup(lvl + 1);
            return makeProp("Leaf " + lvl + "_" + key, "ADBE Leaf " + lvl + "_" + key, types.OneD, { propertyIndex: key });
          }
          return null;
        },
      };
    }
    const rootG = levelGroup(1);
    const lyr = {
      id: 71, name: "Nested", index: 1, locked: false, numProperties: 1,
      property(key) { return key === 1 ? rootG : null; },
    };
    const cmp = { id: 701, name: "Nested Comp", typeName: "Composition", numLayers: 1, layer() { return lyr; } };
    const ctx = loadDispatcher(afterEffectsDispatcherPath, {
      app: { project: { numItems: 1, item() { return cmp; } }, effects: effectsCatalog },
      PropertyType: propertyTypes, PropertyValueType: types,
    });
    return { ctx, getCalls: () => calls, resetCalls: () => { calls = 0; } };
  }
  const nested3 = makeNestedWide(3, 10000);
  const n3Res = dispatch(nested3.ctx, "p2_2_n3", "layer", "listProperties", [701, 71, [1], { maxDepth: 3, maxNodes: 40 }]).result;
  assert.strictEqual(n3Res.truncated, true);
  assert.ok(nested3.getCalls() <= 40, "3x10000 maxNodes=40 must stay <= 40 reads, got " + nested3.getCalls());

  const nested16 = makeNestedWide(16, 10000);
  const n16Res = dispatch(nested16.ctx, "p2_2_n16", "layer", "listProperties", [701, 71, [1], { maxDepth: 16, maxNodes: 2000 }]).result;
  assert.strictEqual(n16Res.truncated, true);
  assert.ok(nested16.getCalls() <= 2000, "16x10000 maxNodes=2000 must stay <= 2000 reads, got " + nested16.getCalls());

  const nestedMid = makeNestedWide(3, 20);
  const nmRes = dispatch(nestedMid.ctx, "p2_2_mid", "layer", "listProperties", [701, 71, [1], { maxDepth: 3, maxNodes: 40 }]).result;
  assert.strictEqual(nmRes.truncated, true);
  assert.ok(nestedMid.getCalls() <= 40, "3x20 maxNodes=40 must stay <= 40 reads, got " + nestedMid.getCalls());

  // --- P2-3: throwing/unreadable numProperties at zero remaining budget and at root ---
  const badCountChild = {
    name: "BadCount", matchName: "ADBE Bad Count", propertyType: propertyTypes.NAMED_GROUP, propertyIndex: 1,
    elided: false, active: true, enabled: true, canSetEnabled: false, isModified: false,
    get numProperties() { throw new Error("numProperties boom"); },
    property() { return null; },
  };
  const badCountParent = makeGroup("Parent", "ADBE Parent", propertyTypes.INDEXED_GROUP, [badCountChild]);
  const badCountLayer = {
    id: 81, name: "BadCount Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return (key === 1 || key === "ADBE Parent") ? badCountParent : null; },
  };
  const badCountComp = { id: 801, name: "BadCount Comp", typeName: "Composition", numLayers: 1, layer() { return badCountLayer; } };
  const aeBadCount = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return badCountComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const bcRes = dispatch(aeBadCount, "p2_3_zero_budget", "layer", "listProperties", [801, 81, [1], { maxDepth: 2, maxNodes: 1 }]).result;
  assert.strictEqual(bcRes.properties[0].numProperties, null);
  assert.strictEqual(bcRes.properties[0].childrenTruncated, true);
  assert.match(bcRes.properties[0].metadataErrors.numProperties, /numProperties boom/);
  assert.strictEqual(bcRes.truncated, true);
  assert.match(bcRes.truncatedReason, /readError/);

  const badRootCountLayer = {
    id: 82, name: "BadRootCount", index: 1, locked: false,
    get numProperties() { throw new Error("root numProperties boom"); },
    property(key) { return key === "ADBE Transform Group" ? txNamedOnly : null; },
  };
  const badRootCountComp = { id: 802, name: "BadRootCount Comp", typeName: "Composition", numLayers: 1, layer() { return badRootCountLayer; } };
  const aeBadRootCount = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return badRootCountComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const brcRes = dispatch(aeBadRootCount, "p2_3_bad_root_count", "layer", "listProperties", [802, 82, [], { maxDepth: 2, maxNodes: 10 }]).result;
  assert.strictEqual(brcRes.truncated, true);
  assert.match(brcRes.truncatedReason, /readError/);
  assert.strictEqual(brcRes.root.childrenTruncated, true);
  assert.match(brcRes.root.metadataErrors.numProperties, /root numProperties boom/);

  // --- P2-1a R4: two-phase root named-group validation, bidirectional collision, honest omission & no slotIndex crash ---
  function makeMultiRootFixture(mutate) {
    const fx = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, [
      makeProp("Slider", "ADBE Slider", types.OneD),
    ]);
    const tx = makeGroup("Transform", "ADBE Transform Group", propertyTypes.NAMED_GROUP, [
      makeProp("Opacity", "ADBE Opacity", types.OneD),
    ], { propertyIndex: 1 });
    const txt = makeGroup("Text", "ADBE Text Properties", propertyTypes.NAMED_GROUP, [
      makeProp("Source Text", "ADBE Text Document", types.TEXT_DOCUMENT),
    ], { propertyIndex: 2 });
    const lyr = {
      id: 91, name: "MultiRoot", index: 1, locked: false, numProperties: 1,
      property(key) {
        if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") return fx;
        if (key === "ADBE Transform Group" || key === "Transform") return tx;
        if (key === "ADBE Text Properties" || key === "Text") return txt;
        return null;
      },
    };
    if (mutate) mutate({ fx, tx, txt, lyr });
    const cmp = { id: 901, name: "MultiRoot Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return lyr; } };
    return loadDispatcher(afterEffectsDispatcherPath, {
      app: { project: { numItems: 1, item() { return cmp; } }, effects: effectsCatalog },
      PropertyType: propertyTypes, PropertyValueType: types,
    });
  }
  function assertEveryEmittedRootRoundtrips(ctx, res, label) {
    for (const node of res.properties) {
      const rt = dispatch(ctx, label + "_rt", "layer", "listProperties", [901, 91, node.path, { maxDepth: 0 }]);
      assert.ok(!rt.error, label + " roundtrip failed for " + JSON.stringify(node.path) + ": " + JSON.stringify(rt.error));
      assert.strictEqual(rt.result.root.matchName, node.matchName, label + " roundtrip mismatch for " + JSON.stringify(node.path));
    }
  }

  // Case 1: later named-only textGroup.name = null
  const aeTextNull = makeMultiRootFixture(({ txt }) => { txt.name = null; });
  const textNullRes = dispatch(aeTextNull, "r4_text_null", "layer", "listProperties", [901, 91, [], { maxDepth: 2, maxNodes: 50 }]).result;
  assert.strictEqual(textNullRes.truncated, true);
  assert.strictEqual(textNullRes.truncatedReason, "readError");
  assert.ok(!textNullRes.properties.some((n) => n.matchName === "ADBE Transform Group"), "must omit unverified named-only roots when another root lacks identity");
  assert.ok(textNullRes.root.metadataErrors["namedGroup:ADBE Text Properties"]);
  assertEveryEmittedRootRoundtrips(aeTextNull, textNullRes, "r4_text_null");
  const textNullLookup = dispatch(aeTextNull, "r4_text_null_tx", "layer", "listProperties", [901, 91, ["ADBE Transform Group"], { maxDepth: 0 }]);
  assert.strictEqual(textNullLookup.error.code, -32004);
  assert.match(textNullLookup.error.message, /identity unavailable/);
  assert.ok(!/slotIndex/.test(textNullLookup.error.message));

  // Case 2: later named-only textGroup.name collides with Transform matchName
  const aeCrossRoot = makeMultiRootFixture(({ txt }) => { txt.name = "ADBE Transform Group"; });
  const crossRootRes = dispatch(aeCrossRoot, "r4_cross_root", "layer", "listProperties", [901, 91, [], { maxDepth: 2, maxNodes: 50 }]).result;
  assert.strictEqual(crossRootRes.truncated, true);
  assert.strictEqual(crossRootRes.truncatedReason, "readError");
  assert.ok(!crossRootRes.properties.some((n) => n.matchName === "ADBE Transform Group"), "colliding named-only Transform must be omitted");
  assert.match(crossRootRes.root.metadataErrors["namedGroup:ADBE Transform Group"], /Ambiguous/);
  assertEveryEmittedRootRoundtrips(aeCrossRoot, crossRootRes, "r4_cross_root");
  const crossRootLookup = dispatch(aeCrossRoot, "r4_cross_root_tx", "layer", "listProperties", [901, 91, ["ADBE Transform Group"], { maxDepth: 0 }]);
  assert.strictEqual(crossRootLookup.error.code, -32004);
  assert.match(crossRootLookup.error.message, /Ambiguous/);

  // Case 3: declared Effects.name = null must NOT silently omit Transform/Text and claim complete
  const aeFxNull = makeMultiRootFixture(({ fx }) => { fx.name = null; });
  const fxNullRes = dispatch(aeFxNull, "r4_fx_null", "layer", "listProperties", [901, 91, [], { maxDepth: 2, maxNodes: 50 }]).result;
  assert.strictEqual(fxNullRes.truncated, true);
  assert.strictEqual(fxNullRes.truncatedReason, "readError");
  assert.strictEqual(fxNullRes.root.childrenTruncated, true);
  assert.match(fxNullRes.root.metadataErrors.rootNamedGroups, /Skipped named-only root groups/);
  assert.deepStrictEqual(fxNullRes.properties.map((n) => n.path), [[1]]);
  assertEveryEmittedRootRoundtrips(aeFxNull, fxNullRes, "r4_fx_null");

  // Case 4: later named-only reference lookup mismatch (returns fresh object every time) — no failedSlots[0] crash
  const aeFreshRef = makeMultiRootFixture(({ lyr, fx, tx }) => {
    lyr.property = (key) => {
      if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") return fx;
      if (key === "ADBE Transform Group" || key === "Transform") return tx;
      if (key === "ADBE Text Properties" || key === "Text") {
        return makeGroup("Text", "ADBE Text Properties", propertyTypes.NAMED_GROUP, []);
      }
      return null;
    };
  });
  const freshRefRes = dispatch(aeFreshRef, "r4_fresh_ref", "layer", "listProperties", [901, 91, [], { maxDepth: 2, maxNodes: 50 }]).result;
  assert.strictEqual(freshRefRes.truncated, true);
  assert.strictEqual(freshRefRes.truncatedReason, "readError");
  assert.ok(!freshRefRes.properties.some((n) => n.matchName === "ADBE Transform Group"));
  assert.match(freshRefRes.root.metadataErrors["namedGroup:ADBE Text Properties"], /lookup mismatch/);
  assertEveryEmittedRootRoundtrips(aeFreshRef, freshRefRes, "r4_fresh_ref");
  const freshRefLookup = dispatch(aeFreshRef, "r4_fresh_ref_tx", "layer", "listProperties", [901, 91, ["ADBE Transform Group"], { maxDepth: 0 }]);
  assert.strictEqual(freshRefLookup.error.code, -32004);
  assert.match(freshRefLookup.error.message, /validation failed/);
  assert.ok(!/reading 'slotIndex'/.test(freshRefLookup.error.message));
  assert.ok(!/TypeError/.test(freshRefLookup.error.message));

  // Ensure R3 small-budget checks still stay consistent on multi-root fixture
  for (const budget of [2, 3, 4]) {
    const aeSmall = makeMultiRootFixture();
    const smallRes = dispatch(aeSmall, "r4_small_" + budget, "layer", "listProperties", [901, 91, [], { maxDepth: 1, maxNodes: budget }]).result;
    assertEveryEmittedRootRoundtrips(aeSmall, smallRes, "r4_small_" + budget);
  }

  // --- P2-1a R5: display-name entry into colliding named-only root groups must reject with -32004 ---
  function assertNodeTreeRoundtrips(ctx, res, label) {
    assert.deepStrictEqual(res.rootPath, res.root.path, label + " rootPath must equal root.path");
    const checks = [
      { path: res.rootPath, matchName: res.root.matchName, name: res.root.name },
      { path: res.root.path, matchName: res.root.matchName, name: res.root.name },
    ];
    function collect(nodes) {
      for (const node of nodes || []) {
        checks.push({ path: node.path, matchName: node.matchName, name: node.name });
        collect(node.children);
      }
    }
    collect(res.properties);
    for (const item of checks) {
      const rt = dispatch(ctx, label + "_rt", "layer", "listProperties", [901, 91, item.path, { maxDepth: 0 }]);
      assert.ok(!rt.error, label + " roundtrip failed for " + JSON.stringify(item.path) + ": " + JSON.stringify(rt.error));
      assert.strictEqual(rt.result.root.matchName, item.matchName, label + " roundtrip matchName mismatch for " + JSON.stringify(item.path));
      assert.strictEqual(rt.result.root.name, item.name, label + " roundtrip name mismatch for " + JSON.stringify(item.path));
    }
  }

  for (const budget of [2, 3, 4, 50]) {
    // Collision 1: tx.name = txt.matchName, enter from ["Text"]
    const aeColText = makeMultiRootFixture(({ tx, txt }) => { tx.name = txt.matchName; });
    const colTextRes = dispatch(aeColText, "r5_col_text_" + budget, "layer", "listProperties", [901, 91, ["Text"], { maxDepth: 2, maxNodes: budget }]);
    assert.strictEqual(colTextRes.result, undefined, "r5_col_text_" + budget + " must not emit a result");
    assert.strictEqual(colTextRes.error.code, -32004, "r5_col_text_" + budget + " must return -32004");
    assert.match(colTextRes.error.message, /Ambiguous/);
    assert.match(colTextRes.error.message, /canonical path/);
    assert.match(colTextRes.error.message, /ADBE Text Properties/);
    assert.ok(!/slotIndex/.test(colTextRes.error.message));
    assert.ok(!/TypeError/.test(colTextRes.error.message));

    // Collision 2: fx.name = tx.matchName, enter from ["Transform"]
    const aeColTx = makeMultiRootFixture(({ fx, tx }) => { fx.name = tx.matchName; });
    const colTxRes = dispatch(aeColTx, "r5_col_tx_" + budget, "layer", "listProperties", [901, 91, ["Transform"], { maxDepth: 2, maxNodes: budget }]);
    assert.strictEqual(colTxRes.result, undefined, "r5_col_tx_" + budget + " must not emit a result");
    assert.strictEqual(colTxRes.error.code, -32004, "r5_col_tx_" + budget + " must return -32004");
    assert.match(colTxRes.error.message, /Ambiguous/);
    assert.match(colTxRes.error.message, /canonical path/);
    assert.match(colTxRes.error.message, /ADBE Transform Group/);
    assert.ok(!/slotIndex/.test(colTxRes.error.message));
    assert.ok(!/TypeError/.test(colTxRes.error.message));

    // Normal control: non-colliding display-name entry into Text and Transform
    for (const [entry, expectedRootMatch, expectedChildMatch] of [
      ["Text", "ADBE Text Properties", "ADBE Text Document"],
      ["Transform", "ADBE Transform Group", "ADBE Opacity"],
    ]) {
      const aeCtrl = makeMultiRootFixture();
      const ctrlRes = dispatch(aeCtrl, "r5_ctrl_" + entry + "_" + budget, "layer", "listProperties", [901, 91, [entry], { maxDepth: 2, maxNodes: budget }]);
      assert.ok(!ctrlRes.error, "r5_ctrl_" + entry + "_" + budget + " unexpected error: " + JSON.stringify(ctrlRes.error));
      assert.deepStrictEqual(ctrlRes.result.rootPath, [expectedRootMatch]);
      assert.deepStrictEqual(ctrlRes.result.root.path, [expectedRootMatch]);
      assert.strictEqual(ctrlRes.result.truncated, false);
      assert.strictEqual(ctrlRes.result.properties.length, 1);
      assert.strictEqual(ctrlRes.result.properties[0].matchName, expectedChildMatch);
      assertNodeTreeRoundtrips(aeCtrl, ctrlRes.result, "r5_ctrl_" + entry + "_" + budget);
    }
  }

  // --- P2-1c: native extrusion Geometry Options named-only root must be discoverable ---
  const extrudeBevel = makeProp("Bevel Depth", "ADBE Extrsn Bevel Depth", types.OneD, { value: 5, valueAtTime() { return 5; } });
  const extrudeGroup = makeGroup("Geometry Options", "ADBE Extrsn Options Group", propertyTypes.NAMED_GROUP, [extrudeBevel]);
  const extrudeLayer = {
    id: 64, name: "Extruded Text", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (key === 1) return makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, []);
      if (key === "ADBE Extrsn Options Group" || key === "Geometry Options") return extrudeGroup;
      return null;
    },
  };
  const extrudeComp = { id: 604, name: "Extrude Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return extrudeLayer; } };
  const aeExtrude = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return extrudeComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const extrudeRes = dispatch(aeExtrude, "p2_1c_extrude", "layer", "listProperties", [604, 64, [], { maxDepth: 3, maxNodes: 50 }]).result;
  assert.strictEqual(extrudeRes.truncated, false);
  const extrudeNode = extrudeRes.properties.find((node) => node.matchName === "ADBE Extrsn Options Group");
  assert.ok(extrudeNode, "extrusion Geometry Options root must be discovered");
  assert.deepStrictEqual(extrudeNode.path, ["ADBE Extrsn Options Group"]);
  assert.strictEqual(extrudeNode.children[0].matchName, "ADBE Extrsn Bevel Depth");
  const extrudeRt = dispatch(aeExtrude, "p2_1c_extrude_rt", "layer", "getProperty", [604, 64, extrudeNode.children[0].path]);
  assert.ok(!extrudeRt.error, "extrusion property roundtrip failed: " + JSON.stringify(extrudeRt.error));
  assert.strictEqual(extrudeRt.result.value, 5);
  assert.strictEqual(
    dispatch(aeExtrude, "p2_1c_geom_only", "layer", "listProperties", [604, 64, ["ADBE Geometry Options Group"], { maxDepth: 0 }]).error.code,
    -32004,
    "ADBE Geometry Options Group must not resolve the extrusion subtree"
  );

  // --- P2-1d: throwing named-root lookup must surface readError, never a complete tree ---
  const throwingRootLayer = {
    id: 65, name: "Throwing Root", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (key === 1) return makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, []);
      if (key === "ADBE Transform Group" || key === "Transform") throw new Error("Transform group lookup boom");
      return null;
    },
  };
  const throwingRootComp = { id: 605, name: "Throwing Root Comp", typeName: "Composition", numLayers: 1, time: 0, layer() { return throwingRootLayer; } };
  const aeThrowingRoot = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return throwingRootComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  for (const [label, options] of [["normal", { maxDepth: 2, maxNodes: 20 }], ["depth_zero", { maxDepth: 0, maxNodes: 20 }], ["tight_budget", { maxDepth: 2, maxNodes: 1 }]]) {
    const throwingRes = dispatch(aeThrowingRoot, "p2_1d_" + label, "layer", "listProperties", [605, 65, [], options]).result;
    assert.strictEqual(throwingRes.truncated, true, label + " must be truncated");
    assert.match(throwingRes.truncatedReason, /readError/, label + " must report readError");
    assert.ok(throwingRes.root.metadataErrors, label + " must expose root metadataErrors");
    assert.ok(
      Object.values(throwingRes.root.metadataErrors).some((msg) => String(msg).includes("Transform group lookup boom")),
      label + " must preserve the throwing probe error: " + JSON.stringify(throwingRes.root.metadataErrors)
    );
    assert.ok(!throwingRes.properties.some((node) => node.matchName === "ADBE Transform Group"), label + " must not emit unverified Transform");
  }
  const throwingLookup = dispatch(aeThrowingRoot, "p2_1d_lookup", "layer", "listProperties", [605, 65, ["ADBE Transform Group"], { maxDepth: 0 }]);
  assert.match(throwingLookup.error.message, /Transform group lookup boom/, "lookup must not mask the throwing probe");
  assert.strictEqual(throwingLookup.error.code, -32004);

  // Optional includeValues / time sampling without mutating composition time.
  const sampledOpacity = makeProp("Opacity", "ADBE Opacity", types.OneD, { value: 42 });
  sampledOpacity.valueAtTime = (t, preExpression) => {
    assert.strictEqual(preExpression, false);
    return t === 0.5 ? 75 : 42;
  };
  const unsupportedValue = makeProp("Shape", "ADBE Vector Shape", types.SHAPE, { value: { native: true } });
  const sampledLayer = { id: 66, name: "Sampled Layer", index: 1, locked: false, numProperties: 2,
    property(key) { return key === 1 ? sampledOpacity : key === 2 ? unsupportedValue : null; } };
  const sampledComp = { id: 606, name: "Sampled Comp", typeName: "Composition", numLayers: 1, time: 2,
    layer() { return sampledLayer; } };
  const aeSampled = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return sampledComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const metaOnly = dispatch(aeSampled, "lp_values_meta", "layer", "listProperties", [606, 66, [], { maxDepth: 1 }]).result;
  assert.ok(!Object.prototype.hasOwnProperty.call(metaOnly.properties[0], "value"));
  const currentValues = dispatch(aeSampled, "lp_values_now", "layer", "listProperties", [606, 66, [], { maxDepth: 1, includeValues: true }]).result;
  assert.strictEqual(currentValues.properties[0].value, 42);
  assert.strictEqual(currentValues.properties[0].valueAtTime, null);
  assert.strictEqual(currentValues.properties[1].metadataErrors.value, "Unsupported After Effects property value type");
  const timedValues = dispatch(aeSampled, "lp_values_time", "layer", "listProperties", [606, 66, [], { maxDepth: 1, includeValues: true, time: 0.5 }]).result;
  assert.strictEqual(timedValues.properties[0].value, 75);
  assert.strictEqual(timedValues.properties[0].valueAtTime, 0.5);
  assert.strictEqual(sampledComp.time, 2, "time sampling must not assign composition time");
  assert.strictEqual(dispatch(aeSampled, "lp_values_bad_time", "layer", "listProperties", [606, 66, [], { time: -1 }]).error.code, -32004);
  assert.strictEqual(dispatch(aeSampled, "lp_values_bad_flag", "layer", "listProperties", [606, 66, [], { includeValues: "yes" }]).error.code, -32004);

  // onlyAnimated must preserve diagnostics when animation reads fail.
  const brokenAnim = makeProp("Broken Anim", "ADBE Broken Anim", types.OneD, { value: 1 });
  Object.defineProperty(brokenAnim, "numKeys", { get() { throw new Error("numKeys unavailable"); } });
  Object.defineProperty(brokenAnim, "isTimeVarying", { get() { throw new Error("isTimeVarying unavailable"); } });
  const staticProp = makeProp("Static", "ADBE Static", types.OneD, { value: 2 });
  const brokenAnimGroup = makeGroup("Transform", "ADBE Transform Group", propertyTypes.NAMED_GROUP, [brokenAnim, staticProp]);
  const brokenAnimLayer = { id: 67, name: "Broken Anim Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return key === 1 ? brokenAnimGroup : null; } };
  const brokenAnimComp = { id: 607, name: "Broken Anim Comp", typeName: "Composition", numLayers: 1, time: 0,
    layer() { return brokenAnimLayer; } };
  const aeBrokenAnim = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return brokenAnimComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const animRes = dispatch(aeBrokenAnim, "lp_anim_errors", "layer", "listProperties", [607, 67, ["ADBE Transform Group"], { maxDepth: 1, onlyAnimated: true }]).result;
  assert.strictEqual(animRes.properties.length, 1, "uncertain leaf must be retained");
  assert.strictEqual(animRes.properties[0].matchName, "ADBE Broken Anim");
  assert.strictEqual(animRes.properties[0].metadataErrors.numKeys, "numKeys unavailable");
  assert.strictEqual(animRes.properties[0].metadataErrors.isTimeVarying, "isTimeVarying unavailable");
  assert.strictEqual(animRes.truncatedReason, "readError");

  // maxDepth=0 with includeHidden must finish named-root probes before returning.
  const hiddenVisible = makeProp("Marker", "ADBE Marker", types.NO_VALUE, { propertyIndex: 1 });
  hiddenVisible.canSetEnabled = true;
  const depthZeroLayer = {
    id: 68, name: "Depth Zero Layer", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (key === 1) return hiddenVisible;
      if (key === "ADBE Transform Group" || key === "Transform") throw new Error("Deferred Transform boom");
      return null;
    },
  };
  const depthZeroComp = { id: 608, name: "Depth Zero Comp", typeName: "Composition", numLayers: 1, time: 0,
    layer() { return depthZeroLayer; } };
  const aeDepthZero = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return depthZeroComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  const depthZeroRes = dispatch(aeDepthZero, "lp_depth_zero_root", "layer", "listProperties", [608, 68, [], { maxDepth: 0, includeHidden: true }]).result;
  assert.strictEqual(depthZeroRes.truncated, true);
  assert.match(depthZeroRes.truncatedReason, /readError/);
  assert.ok(Object.values(depthZeroRes.root.metadataErrors).some((msg) => String(msg).includes("Deferred Transform boom")));

  // A failure in a later named-root candidate must also survive the early return
  // after an already-visible declared slot.
  const effectParade = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, []);
  const deferredLayer = {
    id: 69, name: "Deferred Layer", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (key === 1) return effectParade;
      if (key === "ADBE Transform Group" || key === "Transform") throw new Error("Later Transform boom");
      return null;
    },
  };
  const deferredComp = { id: 609, name: "Deferred Comp", typeName: "Composition", numLayers: 1, time: 0,
    layer() { return deferredLayer; } };
  const aeDeferred = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return deferredComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  for (const [label, options] of [["depth_zero", { maxDepth: 0 }], ["nested", { maxDepth: 1 }]]) {
    const deferredRes = dispatch(aeDeferred, "lp_later_root_" + label, "layer", "listProperties", [609, 69, [], options]).result;
    assert.strictEqual(deferredRes.truncated, true, label + " must be truncated");
    assert.match(deferredRes.truncatedReason, /readError/, label + " must report readError");
    assert.match(String(deferredRes.root.metadataErrors["namedGroup:ADBE Transform Group"]), /Later Transform boom/);
  }

  // Depth-limit probes must validate each named root at most once and must not
  // scan remaining nested slots after a visible descendant is already proven.
  const source = fs.readFileSync(afterEffectsDispatcherPath, "utf8");
  const namedGroups = source.match(/var ADOBEPY_AE_ROOT_NAMED_GROUPS = \[([\s\S]*?)\];/);
  assert.ok(namedGroups, "root named-group list must be present");
  const namedGroupNames = [...namedGroups[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(namedGroupNames.length > 2, "root named-group list must contain multiple entries");

  let rootProbeCalls = 0;
  const nestedSlotReads = [];
  const depthLimitEffect = makeGroup("Effects", "ADBE Effect Parade", propertyTypes.INDEXED_GROUP, []);
  const depthLimitTransform = makeGroup("Transform", "ADBE Transform Group", propertyTypes.NAMED_GROUP, []);
  const depthLimitLayer = {
    id: 70, name: "Depth Limit Layer", index: 1, locked: false, numProperties: 1,
    property(key) {
      if (typeof key === "number") {
        nestedSlotReads.push(key);
        if (key === 1) return depthLimitEffect;
        return makeGroup("Extra " + key, "ADBE Extra " + key, propertyTypes.NAMED_GROUP, []);
      }
      rootProbeCalls += 1;
      assert.ok(namedGroupNames.includes(key), "unexpected named root probe: " + key);
      if (key === "ADBE Transform Group" || key === "Transform") return depthLimitTransform;
      return null;
    },
  };
  const depthLimitComp = { id: 610, name: "Depth Limit Comp", typeName: "Composition", numLayers: 1, time: 0,
    layer() { return depthLimitLayer; } };
  const aeDepthLimit = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return depthLimitComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  rootProbeCalls = 0;
  nestedSlotReads.length = 0;
  // One declared slot plus one probe per named root must suffice; the old double
  // probe pass needed an extra namedGroupNames.length reads and hit maxNodes.
  const tightBudget = 1 + namedGroupNames.length;
  const depthLimitRes = dispatch(aeDepthLimit, "lp_depth_limit_budget", "layer", "listProperties", [610, 70, [], { maxDepth: 0, maxNodes: tightBudget }]).result;
  assert.strictEqual(depthLimitRes.truncatedReason, "maxDepth", "tight budget must finish visibility probing without maxNodes");
  // ADBE Effect Parade was already read as declared slot 1, so it needs no named probe;
  // the remaining named roots are each probed at most once.
  assert.strictEqual(rootProbeCalls, namedGroupNames.length - 1, "each undeclared named root must be probed exactly once");
  assert.strictEqual(nestedSlotReads.filter((k) => k > 1).length, 0, "non-root visibility probe must stop at the first visible slot");

  // Non-root depth-limit probe with includeHidden must not read nested slots.
  const wideHiddenGroup = {
    name: "Wide", matchName: "ADBE Wide", propertyType: propertyTypes.NAMED_GROUP,
    propertyIndex: 1, elided: false, active: true, enabled: true, canSetEnabled: false,
    isModified: false, numProperties: 20,
    property(key) {
      if (typeof key !== "number") return null;
      nestedSlotReads.push("nested:" + key);
      return makeGroup("Child " + key, "ADBE Child " + key, propertyTypes.NAMED_GROUP, []);
    },
  };
  const hiddenGroupLayer = {
    id: 71, name: "Hidden Group Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return key === 1 ? wideHiddenGroup : null; },
  };
  const hiddenGroupComp = { id: 611, name: "Hidden Group Comp", typeName: "Composition", numLayers: 1, time: 0,
    layer() { return hiddenGroupLayer; } };
  const aeHiddenGroup = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return hiddenGroupComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  nestedSlotReads.length = 0;
  const hiddenGroupRes = dispatch(aeHiddenGroup, "lp_hidden_depth_limit", "layer", "listProperties", [611, 71, [], { maxDepth: 1, includeHidden: true, maxNodes: 20 }]).result;
  assert.strictEqual(hiddenGroupRes.truncatedReason, "maxDepth");
  assert.strictEqual(nestedSlotReads.length, 0,
    "includeHidden must return before reading nested slots inside the depth-limit probe");

  // Nested non-root visible-descendant probe must stop at the first visible child.
  const visibleNestedGroup = {
    name: "Wide Visible", matchName: "ADBE Wide Visible", propertyType: propertyTypes.NAMED_GROUP,
    propertyIndex: 1, elided: false, active: true, enabled: true, canSetEnabled: false,
    isModified: false, numProperties: 20,
    property(key) {
      if (typeof key !== "number") return null;
      nestedSlotReads.push("visible:" + key);
      return makeGroup("Child " + key, "ADBE Child " + key, propertyTypes.NAMED_GROUP, []);
    },
  };
  const visibleGroupLayer = {
    id: 72, name: "Visible Group Layer", index: 1, locked: false, numProperties: 1,
    property(key) { return key === 1 ? visibleNestedGroup : null; },
  };
  const visibleGroupComp = { id: 612, name: "Visible Group Comp", typeName: "Composition", numLayers: 1, time: 0,
    layer() { return visibleGroupLayer; } };
  const aeVisibleGroup = loadDispatcher(afterEffectsDispatcherPath, {
    app: { project: { numItems: 1, item() { return visibleGroupComp; } }, effects: effectsCatalog },
    PropertyType: propertyTypes, PropertyValueType: types,
  });
  nestedSlotReads.length = 0;
  const visibleGroupRes = dispatch(aeVisibleGroup, "lp_visible_depth_limit", "layer", "listProperties", [612, 72, [], { maxDepth: 1, maxNodes: 20 }]).result;
  assert.strictEqual(visibleGroupRes.truncatedReason, "maxDepth");
  assert.strictEqual(nestedSlotReads.filter((k) => typeof k === "string" && k.startsWith("visible:")).length, 1,
    "non-root depth-limit probe must return after the first visible slot");
}

function testAfterEffectsFontsAndTextStyles() {
  const font = (fontID, postScriptName, isSubstitute, location) =>
    ({ fontID, postScriptName, familyName: "Example", styleName: "Regular", fullName: postScriptName, isSubstitute, location });
  const real = font(1, "Example-Regular", false, "");
  const replacement = font(2, "Example-Bold", false, "C:/fonts/example.ttf");
  const substitute = font(3, "Missing-Regular", true, "C:/fonts/fallback.ttf");
  const removed = font(4, "Removed-Regular", false, "C:/fonts/old.ttf");
  const duplicate = font(5, "Example-Bold", false, "C:/fonts/other.ttf");
  const realWithMissingNamesake = font(6, "Missing-Regular", false, "C:/fonts/installed.ttf");
  const fonts = {
    allFonts: [[real, replacement, duplicate], [substitute, removed, realWithMissingNamesake]],
    missingOrSubstitutedFonts: [substitute, removed],
    getFontsByPostScriptName(name) { return this.allFonts.flat().filter((item) => item.postScriptName === name); },
  };
  const makeState = (text, fontSize, selectedFont = real) => ({
    text, fontObject: selectedFont, fontSize, fillRGB: [1, 1, 1], strokeRGB: [0, 0, 0],
    tracking: 9, justification: 1, applyFill: true, applyStroke: false, untouched: "preserved", mixed: [],
  });
  function documentFrom(state) {
    const doc = { ...state };
    for (const [color, apply, rgb] of [["fillColor", "applyFill", "fillRGB"], ["strokeColor", "applyStroke", "strokeRGB"]]) {
      Object.defineProperty(doc, color, {
        get() {
          if (!this[apply]) throw new Error("Disabled TextDocument." + color);
          return this[rgb];
        },
        set(value) {
          // Exercise hosts that need the channel enabled before assignment.
          if (!this[apply]) throw new Error("Cannot set disabled " + color);
          this[rgb] = value.slice();
          if (this.disableAfterSet === color) this[apply] = false;
          this.mixed = this.mixed.filter((key) => key !== color);
        },
      });
    }
    Object.defineProperty(doc, "font", { get() { return this.fontObject.postScriptName; }, set(name) {
      this.fontObject = fonts.getFontsByPostScriptName(name)[0];
    }});
    doc.characterRange = function (start, end) {
      assert.strictEqual(start, 0); assert.strictEqual(end, -1);
      // CharacterRange can expose hidden colors without invoking TextDocument getters.
      const range = { ...this, fillColor: this.fillRGB, strokeColor: this.strokeRGB };
      for (const key of this.mixed) range[key] = undefined;
      return range;
    };
    return doc;
  }
  let staticState = makeState("Original words", 20);
  let keys = [];
  let times = [];
  let writes = [];
  let failKey = 0;
  const prop = {
    get value() { return documentFrom(keys.length ? keys[0] : staticState); },
    get numKeys() { return keys.length; },
    expressionEnabled: false,
    setValue(doc) { assert.strictEqual(keys.length, 0); writes.push("static"); staticState = doc; },
    keyTime(index) { return times[index - 1]; },
    keyValue(index) { return documentFrom(keys[index - 1]); },
    setValueAtKey(index, doc) { writes.push(index); if (index === failKey) throw new Error("native key write failed"); keys[index - 1] = doc; },
  };
  const layer = { id: 21, index: 1, name: "Text", locked: false, property(name) {
    return name === "ADBE Text Properties" ? { property(key) { return key === "ADBE Text Document" ? prop : null; } } : null;
  }};
  const comp = { id: 301, typeName: "Composition", name: "Scene", numLayers: 1, layer(index) { return index === 1 ? layer : null; } };
  const app = { fonts, project: { numItems: 1, item(index) { return index === 1 ? comp : null; } } };
  const ae = loadDispatcher(afterEffectsDispatcherPath, { app, ParagraphJustification: {
    LEFT_JUSTIFY: 1, RIGHT_JUSTIFY: 2, CENTER_JUSTIFY: 3, MULTIPLE_JUSTIFICATIONS: 8,
  }});
  const edit = (payload, method = "setSourceTextStyle", compId = 301, layerId = 21) =>
    dispatch(ae, "b3_write", "text", method, [compId, layerId, payload]);
  const list = () => dispatch(ae, "b3_fonts", "app", "getFonts");
  const inventory = list().result;
  assert.deepStrictEqual(inventory.availableFonts.map((item) => item.fontID), [1, 2, 5, 6]);
  assert.strictEqual(inventory.availableFonts[0].location, "");
  assert.deepStrictEqual(inventory.missingOrSubstitutedFonts.map((item) => [item.fontID, item.location]), [[3, null], [4, null]]);
  delete app.fonts;
  assert.ok(list().error, "older hosts must not report an empty installed font list");
  app.fonts = fonts;
  fonts.missingOrSubstitutedFonts = undefined;
  assert.ok(list().error, "unavailable missing inventory is not an empty missing list");
  fonts.missingOrSubstitutedFonts = [substitute, removed];

  assert.ok(edit({ font: "Example-Bold" }).error, "ambiguous installed PS name");
  assert.ok(edit({ font: "Removed-Regular" }).error, "missing font with substitute path");
  assert.ok(edit({ font: "Not-Installed" }).error);
  assert.ok(edit({ fontSize: 40 }, "setSourceTextStyle", 301, 1).error, "index is not a stable ID");
  assert.ok(edit({ fontSize: 40 }, "setSourceTextStyle", "Scene", 21).error, "comp name is not a stable ID");
  assert.ok(edit({ fontSize: 0 }).error);
  assert.ok(edit({ unknown: "bad" }).error);
  assert.ok(edit({ text: "", fontSize: 40 }).error, "safe wire method cannot replace text");
  assert.deepStrictEqual(writes, []);

  fonts.allFonts[0] = [real, replacement];
  const staticResult = edit({ font: "Example-Bold", fontSize: 32 }, "setSourceText").result;
  assert.strictEqual(staticResult.text, "Original words");
  assert.strictEqual(staticResult.font, "Example-Bold");
  assert.strictEqual(staticState.fontObject.fontID, 2);
  assert.strictEqual(staticState.untouched, "preserved");
  assert.strictEqual(staticState.tracking, 9);
  assert.deepStrictEqual(writes, ["static"]);
  assert.strictEqual(edit({ text: "" }, "setSourceText").result.text, "", "explicit empty text must still clear static text");

  keys = [makeState("First key", 21), makeState("Second key", 27)];
  times = [0.5, 2.25];
  writes = [];
  const animated = edit({ font: "Example-Bold", fontSize: 40, tracking: 0 }).result;
  assert.deepStrictEqual(animated.keyframes.map((key) => [key.index, key.time, key.value.text, key.value.font, key.value.fontSize, key.value.tracking]),
    [[1, 0.5, "First key", "Example-Bold", 40, 0], [2, 2.25, "Second key", "Example-Bold", 40, 0]]);
  assert.deepStrictEqual(writes, [1, 2]);
  assert.deepStrictEqual(times, [0.5, 2.25]);
  assert.ok(keys.every((key) => key.untouched === "preserved"));

  writes = [];
  keys[1].mixed = ["fontObject"];
  assert.ok(edit({ font: "Example-Regular" }).error);
  assert.deepStrictEqual(writes, [], "mixed later key must block every write");
  keys[1].mixed = ["applyFill"];
  assert.ok(edit({ fillColor: [1, 0.5, 0] }).error);
  keys[1].mixed = [];
  assert.ok(edit({ text: "all keys" }, "setSourceText").error);
  prop.expressionEnabled = true;
  assert.ok(edit({ fontSize: 41 }).error);
  prop.expressionEnabled = false;
  layer.locked = true;
  assert.ok(edit({ fontSize: 41 }).error);
  layer.locked = false;
  assert.deepStrictEqual(writes, []);

  failKey = 2;
  const partial = edit({ fontSize: 42 }).error;
  assert.ok(/attempting 2 of 2.*inspect.*retry/i.test(partial.message), partial.message);
  assert.deepStrictEqual(writes, [1, 2]);
  assert.deepStrictEqual(keys.map((key) => key.text), ["First key", "Second key"]);

  failKey = 0;
  keys = [];
  staticState = { ...makeState("X", 31), applyFill: false, applyStroke: false };
  assert.ifError(edit({ tracking: 17 }).error);
  assert.strictEqual(staticState.applyFill, false);
  assert.strictEqual(staticState.applyStroke, false);
  for (const [color, apply] of [["strokeColor", "applyStroke"], ["fillColor", "applyFill"]]) {
    const other = apply === "applyFill" ? "applyStroke" : "applyFill";
    const disabled = (text) => ({ ...makeState(text, 20), applyFill: false, applyStroke: false });
    const rgb = [0.25, 0.5, 1];
    keys = [];
    writes = [];
    staticState = disabled("X");
    const single = edit({ [color]: rgb });
    assert.ifError(single.error);
    assert.deepStrictEqual(single.result[color], rgb);
    assert.strictEqual(staticState[apply], true);
    assert.strictEqual(staticState[other], false);
    assert.deepStrictEqual(writes, ["static"]);

    keys = [{ ...makeState("A", 21), [apply]: true }, disabled("B"), disabled("CD")];
    keys[2].mixed = [color]; // Different hidden colors, uniformly disabled.
    times = [0, 1, 2];
    writes = [];
    const keyed = edit({ [color]: rgb });
    assert.ifError(keyed.error);
    assert.deepStrictEqual(keyed.result.keyframes.map((k) => [k.time, k.value.text, k.value[color]]),
      [[0, "A", rgb], [1, "B", rgb], [2, "CD", rgb]]);
    assert.ok(keys.every((key) => key[apply]));
    assert.ok(!keys[1][other] && !keys[2][other]);
    assert.deepStrictEqual(writes, [1, 2, 3]);

    writes = [];
    keys[0] = disabled("A");
    for (const mixed of [apply, color]) {
      keys[2].mixed = [mixed];
      assert.match(edit({ [color]: rgb }).error.message, /mixed/i);
      assert.deepStrictEqual(writes, [], "a mixed final key must prevent every write");
      assert.strictEqual(keys[0][apply], false);
    }
    // A range can expose the requested RGB even if its channel stayed off.
    keys[2] = { ...disabled("CD"), disableAfterSet: color };
    assert.match(edit({ [color]: rgb }).error.message, /enabled/i);
    assert.deepStrictEqual(writes, []);
    assert.strictEqual(keys[0][apply], false);
  }
}


function testAfterEffectsCompositionOperations() {
  const events = [];
  function File(filePath) { this.fsName = String(filePath); }
  const rootFolder = {id: 100, typeName: "Folder", name: "Root"};
  const folder = {id: 21, typeName: "Folder", name: "Assets", parentFolder: rootFolder};
  const items = [folder];
  let nextId = 200;
  function addFolder(parent, name) {
    events.push(["folder", parent.id, name]);
    const item = {id: nextId++, typeName: "Folder", name, parentFolder: parent, numItems: 0};
    item.items = {addFolder: (childName) => addFolder(item, childName)};
    items.push(item);
    return item;
  }
  rootFolder.items = {addFolder: (name) => addFolder(rootFolder, name)};
  folder.items = {addFolder: (name) => addFolder(folder, name)};
  const source = {id: 50, name: "Footage", typeName: "Footage", parentFolder: rootFolder};
  items.push(source);
  const copyLayer = layer => {
    const copy = Object.create(Object.getPrototypeOf(layer),Object.getOwnPropertyDescriptors(layer));
    copy.id = nextId++;
    return copy;
  };
  const makeComp = (name, layers, parent = rootFolder) => {
    const comp = {id: nextId++, name, typeName: "Composition", parentFolder: parent,
      width: 1920, height: 1080, duration: 10, frameRate: 25, pixelAspect: 1, bgColor: [0,0,0],
      workAreaStart: 0, workAreaDuration: 10, displayStartTime: 0, motionBlur: false, shutterAngle: 180,
      renderer: "ADBE Advanced 3d", renderers: ["ADBE Advanced 3d", "ADBE Calder", "ADBE Ernst"],
      get numLayers() { return layers.length; }, layer(i) { return layers[i-1]; },
      duplicate() {
        events.push(["duplicate", this.id]);
        const result = makeComp(name + " 2", layers.map(copyLayer), parent);
        if (this.mutateDuplicate) this.mutateDuplicate(result);
        return result;
      },
      layers: {precompose(indices, newName, moveAllAttributes) {
        events.push(["precompose", Array.from(indices), moveAllAttributes]);
        const selected = Array.from(indices).map(i => layers[i-1]);
        const result = makeComp(newName, selected.map(copyLayer));
        if (comp.mutatePrecompose) comp.mutatePrecompose(result);
        for (const i of Array.from(indices).sort((a,b)=>b-a)) layers.splice(i-1,1);
        layers.splice(Math.min(...indices)-1,0,{id:nextId++,name:newName,locked:false,source:result});
        layers.forEach((layer,i)=> { layer.index=i+1; });
        return result;
      }}
    };
    layers.forEach((layer,i) => { layer.index=i+1; });
    items.push(comp);
    return comp;
  };
  const comp = makeComp("Parent", [{id: 301, name:"Same", locked:false, source},
    {id:302,name:"Same",locked:false,source},{id:303,name:"Keep",locked:false,source}]);
  const project = {file:new File("C:/test.aep"), rootFolder, items: rootFolder.items,
    get numItems(){return items.length;}, item(i){return items[i-1];}};
  const context = loadDispatcher(afterEffectsDispatcherPath,
    {File, app:{version:"25.6",project,beginUndoGroup(name){events.push(["begin",name]);},endUndoGroup(){events.push("end");}}});
  const opts = {expectedProjectPath:"C:/test.aep",undoName:"A3"};
  const run = (ns, method, args) => dispatch(context, "a3", ns, method, args);
  const bad = (ns, method, args, pattern) => {
    const before = events.length;
    const result = run(ns,method,args);
    assert.ok(result.error, "expected rejection");
    assert.match(result.error.message, pattern);
    assert.equal(events.length,before,"preflight must not open undo or mutate");
  };
  bad("project","createFolder",[{...opts,name:"Test",expectedProjectPath:"C:/wrong.aep"}],/path mismatch/);
  bad("project","createFolder",[{...opts,name:"",parentFolderId:21}],/name/);
  bad("project","createFolder",[{...opts,name:"Test",parentFolderId:50}],/folder/i);
  const created = run("project","createFolder",[{...opts,name:"Nested",parentFolderId:21}]).result;
  assert.equal(created.itemType,"folder");
  assert.equal(created.parentFolderId,21);
  assert.equal(created.undoGroupClosed,true);
  const deeper = run("project","createFolder",[{...opts,name:"Deeper",parentFolderId:created.id}]).result;
  assert.equal(deeper.parentFolderId,created.id);

  const duplicated = run("comp","duplicate",[comp.id,{...opts,newName:"Copy"}]).result;
  assert.notEqual(duplicated.id,comp.id);
  assert.equal(duplicated.name,"Copy");
  assert.equal(duplicated.numLayers,3);
  assert.equal(duplicated.undoGroupClosed,true);
  bad("comp","duplicate",["Parent",opts],/stable/);
  // AE 25.6.4 real native Undo fails for a renderer transition grouped with
  // other settings (both its original position and renderer-last). Two calls
  // are safe, so this must be rejected before any native setter or Undo group.
  const tracked = makeComp("Tracked renderer transaction", []);
  const settingKeys = ["name","width","height","duration","frameRate","pixelAspect","bgColor",
    "workAreaStart","workAreaDuration","displayStartTime","motionBlur","shutterAngle","renderer"];
  const native = {};
  for (const key of settingKeys) {
    native[key] = tracked[key];
    Object.defineProperty(tracked,key,{configurable:true,enumerable:true,get(){return native[key];},
      set(value){events.push(["set",key,value]);native[key]=value;}});
  }
  const settingBefore = () => JSON.stringify(native);
  const rejectMixed = (value) => {
    const original = settingBefore();
    const before = events.length;
    const out = run("comp","updateSettings",[tracked.id,value,opts]);
    assert.ok(out.error,"mixed renderer must be rejected");
    assert.equal(out.error.code,-32004);
    assert.match(out.error.message,/Invalid.*renderer.*separate/i);
    assert.equal(events.length,before,"mixed renderer must not call setter or Undo");
    assert.equal(settingBefore(),original,"mixed renderer must not mutate");
  };
  rejectMixed({renderer:"advanced3d",width:1280});
  rejectMixed({renderer:"advanced3d",duration:8,workAreaStart:1,workAreaDuration:6});
  rejectMixed({renderer:"advanced3d",frameRate:25.0000001}); // no readback-tolerance shortcut
  rejectMixed({renderer:"advanced3d",bgColor:[0,0,0.0000001]});
  rejectMixed({renderer:"advanced3d",workAreaDuration:9.9999999});
  const trackedRun = (value, expectedSetters) => {
    const before=events.length;
    const out=run("comp","updateSettings",[tracked.id,value,opts]);
    assert.equal(out.error,undefined);
    assert.equal(out.result.undoGroupClosed,true);
    const recorded=events.slice(before);
    assert.deepEqual(recorded.map(x=>Array.isArray(x)?x[0]==="set"?x[1]:x[0]:x),["begin",...expectedSetters,"end"]);
    return out.result;
  };
  // Same-valued renderer is not a mutation, nor are same-valued other fields.
  trackedRun({renderer:"classic3d",width:1280},["width"]);
  trackedRun({renderer:"advanced3d",width:1280,duration:10,workAreaStart:0,
    workAreaDuration:10,bgColor:[0,0,0]},["renderer"]);
  trackedRun({renderer:"advanced3d",width:1280,workAreaDuration:10},[]);
  // If native renderer changes another requested no-op field as a side effect,
  // do not write it back inside the renderer Undo group. Report unknown instead.
  Object.defineProperty(tracked,"renderer",{configurable:true,enumerable:true,get(){return native.renderer;},
    set(value){events.push(["set","renderer",value]);native.renderer=value;native.width=640;}});
  const effectStart=events.length;
  const sideEffect=run("comp","updateSettings",[tracked.id,{renderer:"classic3d",width:1280},opts]);
  assert.match(sideEffect.error.message,/edit outcome unconfirmed/);
  assert.deepEqual(events.slice(effectStart).map(x=>Array.isArray(x)?x[0]==="set"?x[1]:x[0]:x),["begin","renderer","end"]);
  // Conversely, never set a requested renderer that matched at preflight if
  // an ordinary native property setter changes it unexpectedly.
  Object.defineProperty(tracked,"width",{configurable:true,enumerable:true,get(){return native.width;},
    set(value){events.push(["set","width",value]);native.width=value;native.renderer="ADBE Calder";}});
  const ordinaryEffectStart=events.length;
  const ordinarySideEffect=run("comp","updateSettings",[tracked.id,{renderer:"classic3d",width:960},opts]);
  assert.match(ordinarySideEffect.error.message,/edit outcome unconfirmed/);
  assert.deepEqual(events.slice(ordinaryEffectStart).map(x=>Array.isArray(x)?x[0]==="set"?x[1]:x[0]:x),["begin","width","end"]);


  // Perform the previously mixed call in two independent native Undo groups.
  bad("comp","updateSettings",[comp.id,{width:1280,height:720,duration:8,
    workAreaStart:1,workAreaDuration:6,frameRate:24,motionBlur:true,renderer:"advanced3d"},opts],/renderer.*separate/i);
  const updated = run("comp","updateSettings",[comp.id,{width:1280,height:720,duration:8,
    workAreaStart:1,workAreaDuration:6,frameRate:24,motionBlur:true},opts]).result;
  assert.equal(updated.renderer,"ADBE Advanced 3d");
  const updatedRenderer=run("comp","updateSettings",[comp.id,{renderer:"advanced3d"},opts]).result;
  assert.equal(updated.width,1280);
  assert.equal(updated.duration,8);
  assert.equal(updated.workAreaDuration,6);
  assert.equal(updated.motionBlur,true);
  assert.equal(updatedRenderer.renderer,"ADBE Calder");
  assert.deepEqual(updated.renderers,["ADBE Advanced 3d","ADBE Calder","ADBE Ernst"]);
  assert.deepEqual(updated.bgColor,[0,0,0]);

  const all = run("comp","updateSettings",[comp.id,{name:"Renamed",pixelAspect:2,bgColor:[0.1,0.5,0.9],
    displayStartTime:-5,shutterAngle:360},opts]).result;
  assert.equal(all.name,"Renamed");
  assert.equal(all.pixelAspect,2);
  assert.deepEqual(all.bgColor,[0.1,0.5,0.9]);
  assert.equal(all.displayStartTime,-5);
  assert.equal(all.shutterAngle,360);
  context.app.version="16.1";
  bad("comp","updateSettings",[comp.id,{displayStartTime:-2},opts],/displayStartTime/);
  context.app.version="25.6";

  for (const invalid of [{width:0},{width:true},{width:1.5},{height:30001},{frameRate:100},{renderer:"bogus"},{duration:5},{motionBlur:null},{pixelAspect:0},{bgColor:[0,0]},{shutterAngle:721},
    {workAreaStart:4,workAreaDuration:6},{unknown:1}]) {
    bad("comp","updateSettings",[comp.id,invalid,opts],/setting|field|duration|renderer|width|frameRate|workArea|motionBlur/i);
  }
  const previous = comp.renderers;
  comp.renderers = ["ADBE Classic 3d","ADBE Advanced 3d","ADBE Cinema 4d"];
  assert.equal(run("comp","updateSettings",[comp.id,{renderer:"classic3d"},opts]).result.renderer,"ADBE Classic 3d");
  assert.equal(run("comp","updateSettings",[comp.id,{renderer:"advanced3d"},opts]).result.renderer,"ADBE Advanced 3d");
  comp.renderers = ["ADBE Classic 3d","ADBE Calder","ADBE Advanced 3d"];
  bad("comp","updateSettings",[comp.id,{renderer:"classic3d"},opts],/ambiguous/i);
  comp.renderers = ["ADBE Advanced 3d"];
  bad("comp","updateSettings",[comp.id,{renderer:"classic3d"},opts],/ambiguous/i);
  comp.renderers = previous;
  const rootCreated = run("project","createFolder",[{...opts,name:"Root child"}]).result;
  assert.equal(rootCreated.parentFolderId,100);
  Object.defineProperty(comp,"height",{get(){return 720;},set(){throw Error("native height failure");},configurable:true});
  const incomplete = run("comp","updateSettings",[comp.id,{width:640,height:480},opts]);
  assert.match(incomplete.error.message,/edits may remain; inspect before undoing or retrying/);
  assert.equal(comp.width,640);
  assert.equal(events.at(-1),"end");
  bad("comp","precompose",[comp.id,[301,301],"Pre",opts],/duplicate/i);
  bad("comp","precompose",[comp.id,[1],"Pre",opts],/layer/i);
  bad("comp","precompose",[comp.id,[301],"Pre",{...opts,moveAllAttributes:false}],/moveAllAttributes/i);
  comp.layer(2).locked=true;
  bad("comp","precompose",[comp.id,[301,302],"Pre",opts],/locked/i);
  comp.layer(2).locked=undefined;
  bad("comp","precompose",[comp.id,[301,302],"Pre",opts],/locked/i);
  comp.layer(2).locked=false;
  const pre = run("comp","precompose",[comp.id,[302,301],"Pre",opts]).result;
  assert.equal(pre.composition.name,"Pre");
  assert.equal(pre.parentLayer.sourceId,pre.composition.id);
  assert.equal(pre.parentCompositionId,comp.id);
  assert.equal(pre.undoGroupClosed,true);
  assert.deepEqual(events.find(e=>Array.isArray(e)&&e[0]==="precompose"),["precompose",[1,2],true]);
  assert.equal(comp.numLayers,2);
  assert.equal(comp.layer(2).id,303);
  const unknownSource = (layer, mode) => {
    Object.defineProperty(layer,"source",{configurable:true,
      get(){if(mode==="throw") throw Error("native source read failed");return undefined;}});
  };
  const fresh = (layerSources=[source,source,source]) => makeComp("R2",layerSources.map((src,i)=>
    ({id:900+i,name:"Layer "+i,typeName:"AVLayer",locked:false,source:src})));
  const otherSource={id:51,name:"Other",typeName:"Footage",parentFolder:rootFolder};
  items.push(otherSource);
  const postBad = (target,method,args) => {
    const before=events.length;
    const result=run("comp",method,[target.id,...args]);
    assert.ok(result.error,"must reject unconfirmed write receipt");
    assert.match(result.error.message,/edits may remain; inspect before undoing or retrying/);
    const writes=events.slice(before);
    assert.equal(writes.length,3,"one native operation enclosed by one undo group");
    assert.equal(writes[0][0],"begin");
    assert.equal(writes[1][0],method);
    assert.equal(writes[2],"end");
  };
  {
    // The mocked native operation copies a raw camera/light or AV descriptor
    // without consulting its getter; all preflight knowledge must come from JSX.
    for(const mode of ["throw","undefined","null"]) {
      const target=fresh();
      if(mode==="null") target.layer(2).source=null;
      else unknownSource(target.layer(2),mode);
      bad("comp","duplicate",[target.id,opts],/source.*unavailable|source.*unknown/i);
      bad("comp","precompose",[target.id,[900,902],"Pre",opts],/source.*unavailable|source.*unknown/i);
    }
    for(const mode of ["throw","undefined"]) {
      const target=fresh();
      target.mutateDuplicate=(child)=>unknownSource(child.layer(1),mode);
      postBad(target,"duplicate",[opts]);
    }
    const noSource=makeComp("Native no-source",[
      {id:910,name:"Camera",typeName:"CameraLayer",locked:false},
      {id:911,name:"Light",typeName:"LightLayer",locked:false},
      {id:912,name:"Text",typeName:"TextLayer",locked:false,source:null},
      {id:913,name:"Shape",typeName:"ShapeLayer",locked:false,source:null}
    ]);
    assert.equal(run("comp","duplicate",[noSource.id,opts]).result.numLayers,4);
    const mixed=makeComp("Camera after AV",[
      {id:914,name:"Plate",typeName:"AVLayer",locked:false,source},
      {id:915,name:"Native camera",typeName:"CameraLayer",locked:false}]);
    unknownSource(mixed.layer(2),"throw");
    assert.equal(run("comp","duplicate",[mixed.id,opts]).result.numLayers,2);
    assert.equal(run("comp","precompose",[mixed.id,[914,915],"Mixed",opts]).result.composition.numLayers,2);

    assert.equal(run("comp","precompose",[noSource.id,[913,910,912,911],"No source",opts]).result.composition.numLayers,4);
  }
  {
    const good=fresh([source,otherSource,source]);
    const moved=run("comp","precompose",[good.id,[902,900],"Same sources",opts]).result;
    assert.equal(moved.composition.numLayers,2);
    assert.deepEqual(events.filter(e=>Array.isArray(e)&&e[0]==="precompose").at(-1),["precompose",[1,3],true]);
    for(const fault of ["wrong","throw","undefined","reordered"]) {
      const target=fault==="reordered"?fresh([source,source,otherSource]):fresh([source,otherSource,source]);
      target.mutatePrecompose=child=>{
        if(fault==="wrong"){child.layer(1).source=otherSource;child.layer(2).source=otherSource;}
        else if(fault==="reordered"){
          const a=child.layer(1).source;child.layer(1).source=child.layer(2).source;child.layer(2).source=a;
        } else unknownSource(child.layer(1),fault);
      };
      postBad(target,"precompose",[[902,900],"Child",opts]);
    }
    const replacementUnknown=fresh();
    const createPrecomp=replacementUnknown.layers.precompose;
    replacementUnknown.layers.precompose=function(...args){
      const result=createPrecomp.apply(this,args);
      let reads=0;
      Object.defineProperty(replacementUnknown.layer(1),"source",{configurable:true,
        get(){if(++reads===1)return result;throw Error("replacement source read failed");}});
      return result;
    };
    postBad(replacementUnknown,"precompose",[[900,902],"Replacement",opts]);
    const sourceLess=makeComp("Source-less",[
      {id:920,name:"One",typeName:"TextLayer",locked:false,source:null},
      {id:921,name:"Two",typeName:"ShapeLayer",locked:false,source:null}]);
    sourceLess.mutatePrecompose=child=>{child.layer(1).typeName="ShapeLayer";};
    postBad(sourceLess,"precompose",[[920,921],"Child",opts]);
  }

}

function testAfterEffectsProjectEdits() {
  const events = [];
  const availableFiles = new Set(["C:/test.aep", "C:/saved.aep", "C:/shot.mov", "C:/replacement.mov",
    "C:/seq0001.exr", "C:/layers.psd", "C:/replacement.ai"]);
  function File(filePath) {
    this.fsName = String(filePath);
    this.name = this.fsName.split("/").pop();
    this.exists = availableFiles.has(this.fsName);
    this.length = this.exists ? 100 : 0;
  }
  const rootFolder = {id: 100, name: "Root", typeName: "Folder", numItems: 5};
  const folder = {id: 21, name: "Assets", typeName: "Folder", numItems: 1, parentFolder: rootFolder};
  const childFolder = {id: 22, name: "Child", typeName: "Folder", numItems: 0, parentFolder: folder};
  const footage = {id: 23, name: "Plate", typeName: "Footage", parentFolder: rootFolder,
    file: new File("C:/shot.mov"), mainSource: {isStill: false, interpretation: "preserve"},
    footageMissing: false, usedIn: [],
    replace(file) { events.push("replace"); this.file = file; },
    replaceWithSequence(file, alphabetical) {
      events.push(["sequence", alphabetical]); this.file = file; this.mainSource.isStill = false;
    }};
  const psd = {id: 24, name: "Imported PSD layer", typeName: "Footage", parentFolder: rootFolder,
    file: new File("C:/layers.psd"), mainSource: {}, footageMissing: false, usedIn: [1],
    replace() { assert.fail("Layered artwork must not be flattened"); }};
  const unused = {id: 25, name: "Unused", typeName: "Footage", parentFolder: rootFolder,
    file: new File("C:/shot.mov"), mainSource: {}, usedIn: []};
  const layer = {id: 77, index: 1, name: "Preserve layer", source: footage, locked: false,
    opacity: 70, replaceSource(source, fix) { events.push(["replaceSource", source.id, fix]); this.source = source; }};
  const comp = {id: 26, name: "Comp", typeName: "Composition", numLayers: 1, usedIn: [],
    parentFolder: rootFolder, layer: () => layer};
  const items = [folder, childFolder, footage, psd, unused, comp];
  for (const item of items) item.remove = function () { events.push(["remove", this.id]); items.splice(items.indexOf(this), 1); };
  const queued = [];
  const project = {file: new File("C:/test.aep"), dirty: true, rootFolder,
    get numItems() { return items.length; }, item(i) { return items[i - 1]; },
    renderQueue: {get numItems() { return queued.length; }, item(i) { return queued[i - 1]; }},
    save() {
      // AE 25.6 rejects save(undefined); native no-path save needs zero arguments.
      assert.strictEqual(arguments.length, 0);
      this.dirty = false;
    }};
  const app = {project, beginUndoGroup(name) { events.push(["begin", name]); },
    endUndoGroup() { events.push("end"); }};
  const context = loadDispatcher(afterEffectsDispatcherPath, {app, File});
  const call = (edits, expectedProjectPath = "C:/test.aep") => dispatch(context, "edit", "project", "editItems",
    [{expectedProjectPath, undoName: "Batch", edits}]);
  const failed = (edits, pattern, projectPath) => {
    const n = events.length;
    const result = call(edits, projectPath);
    assert.match(result.error.message, pattern);
    assert.strictEqual(events.length, n, "preflight must not open an undo group or mutate");
  };
  const rename = {operation: "rename", itemId: 23, name: "New name"};
  const move = {operation: "move", itemId: 23, parentFolderId: 21};
  const replace = {operation: "replaceFootage", itemId: 23, path: "C:/replacement.mov"};
  const sequence = {operation: "replaceFootage", itemId: 23, path: "C:/seq0001.exr", sequence: true, forceAlphabetical: true};
  const source = {operation: "replaceSource", compositionId: 26, layerId: 77, sourceItemId: 24};
  const remove = {operation: "remove", itemId: 25};

  assert.strictEqual(dispatch(context, "dirty", "project", "getActive").result.dirty, true);
  assert.strictEqual(dispatch(context, "save", "project", "save").result.saveVerified, true);
  assert.strictEqual(project.dirty, false);
  project.save = () => false;
  assert.strictEqual(dispatch(context, "cancel", "project", "save", ["C:/saved.aep"]).result.saveVerified, false);
  project.save = function () { this.dirty = true; };
  assert.strictEqual(dispatch(context, "dirtysave", "project", "save").result.saveVerified, false);
  project.save = function () { this.dirty = false; this.file.length = 0; };
  assert.strictEqual(dispatch(context, "emptyfile", "project", "save").result.saveVerified, false);
  project.file.length = 100;
  delete project.dirty;
  project.save = () => {};
  assert.strictEqual(dispatch(context, "unknown", "project", "getActive").result.dirty, null);
  assert.strictEqual(dispatch(context, "unknownsave", "project", "save").result.saveVerified, false);
  project.dirty = true;
  project.save = function (file) {
    assert.strictEqual(arguments.length, 1);
    assert.strictEqual(file.fsName, "C:/saved.aep");
    this.file = file;
    this.dirty = false;
  };
  assert.strictEqual(dispatch(context, "saveas", "project", "save", ["C:/saved.aep"]).result.saveVerified, true);
  // A pathless unsaved project still delegates the filename choice to AE.
  project.file = null;
  project.dirty = true;
  project.save = function () {
    assert.strictEqual(arguments.length, 0);
    this.file = new File("C:/saved.aep");
    this.dirty = false;
  };
  assert.strictEqual(dispatch(context, "unsaved_prompt", "project", "save").result.saveVerified, true);
  project.file = new File("C:/test.aep");

  failed([rename], /project path mismatch/, "C:/different.aep");
  failed([rename, {...move, parentFolderId: 999}], /stable id/);
  assert.strictEqual(footage.name, "Plate");
  failed([{...rename, itemId: true}], /stable item id/);
  failed([{...rename, itemId: "Plate"}], /stable item id/);
  failed([{...rename, itemId: 3}], /stable id/);
  failed([{...rename, nonsense: true}], /Unsupported.*field/);
  failed([{...rename, name: ""}], /item name required/);
  failed([{operation: "move", itemId: 21, parentFolderId: 22}], /cycle/);
  failed([{operation: "remove", itemId: 21}], /nonempty/);
  failed([{operation: "remove", itemId: 24}], /in use/);
  queued.push({comp});
  failed([{operation: "remove", itemId: 26}], /queued composition/);
  queued.length = 0;
  failed([{...replace, path: "C:/replacement.ai"}], /layered PSD/);
  failed([{...replace, itemId: 24}], /layered PSD/);
  failed([{...replace, path: "C:/missing.mov"}], /file unavailable/);
  failed([{...sequence, sequence: "true"}], /must be boolean/);
  failed([{...source, layerId: 1}], /stable id/);
  layer.locked = true;
  failed([source], /unlocked AV layer/);
  layer.locked = false;
  failed([{...source, fixExpressions: 1}], /must be boolean/);
  failed([{operation: "openProject", path: "C:/other.aep"}], /Unsupported.*operation/);

  // A later reference to a removed item must reject the entire batch before beginUndoGroup.
  for (const edits of [
    [remove, {...source, sourceItemId: "25"}],
    [remove, {...remove, itemId: "25"}],
    [{...remove, itemId: "22"}, {...move, parentFolderId: 22}],
    [{...remove, itemId: 26}, {...source, compositionId: "26"}],
  ]) {
    const ids = items.map(item => item.id);
    failed(edits, /removed earlier/);
    assert.deepStrictEqual(items.map(item => item.id), ids);
    assert.strictEqual(layer.source, footage);
    assert.strictEqual(footage.parentFolder, rootFolder);
  }

  let result = call([rename, move, replace, sequence, source, remove]).result;
  assert.strictEqual(result.undoGroupClosed, true);
  assert.strictEqual(result.results.length, 6);
  assert.strictEqual(result.results[0].id, 23);
  assert.strictEqual(result.results[0].name, rename.name);
  assert.strictEqual(result.results[1].id, 23);
  assert.strictEqual(result.results[1].parentFolderId, 21);
  assert.strictEqual(result.results[2].filePath, "C:/replacement.mov");
  assert.strictEqual(result.results[3].filePath, "C:/seq0001.exr");
  assert.strictEqual(result.results[4].sourceId, 24);
  assert.strictEqual(layer.id, 77);
  assert.strictEqual(layer.opacity, 70);
  assert.strictEqual(footage.mainSource.interpretation, "preserve");
  assert.strictEqual(items.includes(unused), false);
  assert.deepStrictEqual(events, [["begin", "Batch"], "replace", ["sequence", true],
    ["replaceSource", 24, false], ["remove", 25], "end"]);

  result = call([{operation: "move", itemId: 23, parentFolderId: null}]).result;
  assert.strictEqual(result.results[0].parentFolderId, 100);
  assert.strictEqual(footage.parentFolder, rootFolder);
  assert.deepStrictEqual(events.slice(-2), [["begin", "Batch"], "end"]);

  footage.file = null;
  footage.mainSource.missingFootagePath = "C:/lost.psd";
  footage.footageMissing = true;
  failed([replace], /layered PSD/);
  footage.mainSource.missingFootagePath = "C:/lost.mov";
  footage.replace = function (file) { events.push("replace"); this.file = file; this.footageMissing = false; };
  assert.strictEqual(call([replace]).result.results[0].filePath, "C:/replacement.mov");
  // Put the source back on an ordinary sequence to test a silent replace no-op below.
  assert.strictEqual(call([sequence]).result.results[0].filePath, "C:/seq0001.exr");

  footage.replace = () => { throw new Error("native write failed"); };
  const err = call([{...rename, name: "Applied before failure"}, replace]).error;
  assert.match(err.message, /1 confirmed of 2/);
  assert.match(err.message, /edits may remain/);
  assert.match(err.message, /native write failed/);
  assert.strictEqual(footage.name, "Applied before failure");
  assert.deepStrictEqual(events.slice(-2), [["begin", "Batch"], "end"]);
  footage.replace = () => {}; // Native false success; resulting path remains the sequence.
  assert.match(call([replace]).error.message, /replacement readback not confirmed/);
  assert.deepStrictEqual(events.slice(-2), [["begin", "Batch"], "end"]);
  layer.replaceSource = () => {};
  assert.match(call([{...source, sourceItemId: 23}]).error.message, /replaceSource readback not confirmed/);
  assert.deepStrictEqual(events.slice(-2), [["begin", "Batch"], "end"]);
  app.endUndoGroup = () => { throw new Error("cannot close"); };
  assert.match(call([rename]).error.message, /endUndoGroup failed: cannot close/);
  const count = events.length;
  app.beginUndoGroup = () => { throw new Error("cannot begin"); };
  assert.match(call([rename]).error.message, /cannot begin/);
  assert.strictEqual(events.length, count);
}

function loadDispatcher(file, globals) {
  const context = { ...globals, JSON: undefined, String, Number };
  const jsonRuntime = path.join(path.dirname(file), "..", "dist", "json.jsx");
  const domRuntime = path.join(path.dirname(file), "..", "dist", "dom.jsx");
  assert.ok(fs.existsSync(jsonRuntime), `missing CEP JSON runtime: ${jsonRuntime}`);
  assert.ok(fs.existsSync(domRuntime), `missing CEP DOM runtime: ${domRuntime}`);
  vm.runInNewContext(fs.readFileSync(jsonRuntime, "utf8"), context, { filename: jsonRuntime });
  vm.runInNewContext(fs.readFileSync(domRuntime, "utf8"), context, { filename: domRuntime });
  vm.runInNewContext(fs.readFileSync(file, "utf8"), context, { filename: file });
  assert.strictEqual(typeof context.adobepyDispatch, "function");
  return context;
}

async function testAfterEffectsPropertyPathKeyframes() {
  const dispatcher = fs.readFileSync(path.join(root, "bridges/cep/after-effects/host/dispatcher.jsx"), "utf8");
  const expectedPath = "C:/projects/a2a_demo.aep";
  const otherPath = "C:/projects/other.aep";

  function createProperty({
    name,
    matchName,
    valueType = "OneD",
    isSpatial = false,
    canVaryOverTime = true,
    hasMin = false,
    minValue = undefined,
    hasMax = false,
    maxValue = undefined,
    isSeparationLeader = false,
    dimensionsSeparated = false,
    isSeparationFollower = false,
    separationLeader = null,
    validInterps = ["LINEAR", "BEZIER", "HOLD"],
    failOnWriteIndex = -1,
    throwOnEaseRead = false,
    propertyIndex = 1,
    easeDimsOverride = null,
  }) {
    const keys = [];
    const removeCalls = [];
    let writeCount = 0;
    const dims = easeDimsOverride !== null
      ? easeDimsOverride
      : (matchName === "ADBE Orientation" ? 1 : (valueType === "TwoD" ? 2 : (valueType === "ThreeD" ? 3 : 1)));
    return {
      name,
      matchName,
      propertyIndex,
      propertyType: "PROPERTY",
      propertyValueType: valueType,
      isSpatial,
      canVaryOverTime,
      hasMin,
      minValue,
      hasMax,
      maxValue,
      isSeparationLeader,
      dimensionsSeparated,
      isSeparationFollower,
      separationLeader,
      get numKeys() { return keys.length; },
      _keys: keys,
      _removeCalls: removeCalls,
      _getWriteCount() { return writeCount; },
      isInterpolationTypeValid(interp) {
        return validInterps.includes(interp);
      },
      setValueAtTime(time, value) {
        writeCount += 1;
        if (failOnWriteIndex === writeCount) {
          throw new Error("Simulated host write failure");
        }
        const existing = keys.find((k) => Math.abs(k.time - time) <= 1e-4);
        if (existing) {
          existing.value = Array.isArray(value) ? value.slice() : value;
          return;
        }
        const defaultEase = () => Array.from({ length: dims }, () => ({ speed: 0, influence: 33.333 }));
        keys.push({
          time,
          value: Array.isArray(value) ? value.slice() : value,
          inInterpolation: validInterps.includes("LINEAR") ? "LINEAR" : validInterps[0],
          outInterpolation: validInterps.includes("LINEAR") ? "LINEAR" : validInterps[0],
          inEase: defaultEase(),
          outEase: defaultEase(),
        });
        keys.sort((a, b) => a.time - b.time);
      },
      removeKey(index) {
        removeCalls.push(index);
        if (index < 1 || index > keys.length) {
          throw new Error("removeKey index out of range: " + index);
        }
        keys.splice(index - 1, 1);
      },
      keyTime(index) { return keys[index - 1].time; },
      keyValue(index) { return keys[index - 1].value; },
      nearestKeyIndex(time) {
        let best = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < keys.length; i += 1) {
          const diff = Math.abs(keys[i].time - time);
          if (diff < bestDiff) { bestDiff = diff; best = i + 1; }
        }
        return best;
      },
      keyInInterpolationType(index) { return keys[index - 1].inInterpolation; },
      keyOutInterpolationType(index) { return keys[index - 1].outInterpolation; },
      setInterpolationTypeAtKey(index, inType, outType) {
        keys[index - 1].inInterpolation = inType;
        keys[index - 1].outInterpolation = outType;
      },
      keyInTemporalEase(index) {
        if (throwOnEaseRead) throw new Error("Temporal ease unavailable");
        return keys[index - 1].inEase;
      },
      keyOutTemporalEase(index) {
        if (throwOnEaseRead) throw new Error("Temporal ease unavailable");
        return keys[index - 1].outEase;
      },
      setTemporalEaseAtKey(index, inEase, outEase) {
        if (inEase.length !== dims || outEase.length !== dims) {
          throw new Error("Expected " + dims + " ease entries, got " + inEase.length + "/" + outEase.length);
        }
        keys[index - 1].inEase = inEase.map((e) => ({ speed: e.speed, influence: e.influence }));
        keys[index - 1].outEase = outEase.map((e) => ({ speed: e.speed, influence: e.influence }));
      },
    };
  }

  function createGroup(name, matchName, children, propertyType = "NAMED_GROUP") {
    return {
      name,
      matchName,
      propertyType,
      get numProperties() { return children.length; },
      property(key) {
        if (typeof key === "number") return children[key - 1] || null;
        return children.find((child) => child.matchName === key || child.name === key) || null;
      },
    };
  }

  function makeEnv({ threeDLayer = false, separated = false, locked = false, projectPath = expectedPath } = {}) {
    const undoLog = [];
    const blur1Param = createProperty({
      name: "Blurriness",
      matchName: "ADBE Gaussian Blur 2-0001",
      valueType: "OneD",
      hasMin: true,
      minValue: 0,
      hasMax: true,
      maxValue: 500,
    });
    const blur1 = createGroup("Gaussian Blur", "ADBE Gaussian Blur 2", [blur1Param], "INDEXED_GROUP");
    const blur2Param = createProperty({ name: "Blurriness", matchName: "ADBE Gaussian Blur 2-0001", valueType: "OneD" });
    const blur2 = createGroup("Gaussian Blur 2", "ADBE Gaussian Blur 2", [blur2Param], "INDEXED_GROUP");
    const fillColor = createProperty({ name: "Color", matchName: "ADBE Fill-0002", valueType: "COLOR" });
    const fillFx = createGroup("Fill", "ADBE Fill", [fillColor], "INDEXED_GROUP");
    const checkboxParam = createProperty({
      name: "Checkbox",
      matchName: "ADBE Checkbox Control-0001",
      valueType: "OneD",
      validInterps: ["HOLD"],
      throwOnEaseRead: true,
    });
    const checkboxFx = createGroup("Checkbox Control", "ADBE Checkbox Control", [checkboxParam], "INDEXED_GROUP");
    const customParam = createProperty({ name: "Levels", matchName: "ADBE Easy Levels2-0002", valueType: "CUSTOM_VALUE" });
    const customFx = createGroup("Levels", "ADBE Easy Levels2", [customParam], "INDEXED_GROUP");
    const staticOnlyParam = createProperty({ name: "Static", matchName: "ADBE Static Test", valueType: "OneD", canVaryOverTime: false });
    const noValueParam = createProperty({ name: "GroupDivider", matchName: "ADBE NoValue Test", valueType: "NO_VALUE" });
    const failingParam = createProperty({ name: "Failing", matchName: "ADBE Fail Test", valueType: "OneD", failOnWriteIndex: 2 });
    const effectParade = createGroup("Effects", "ADBE Effect Parade", [
      blur1, blur2, fillFx, checkboxFx, customFx, staticOnlyParam, noValueParam, failingParam,
    ], "INDEXED_GROUP");

    const trimEnd = createProperty({ name: "End", matchName: "ADBE Vector Trim End", valueType: "OneD", hasMin: true, minValue: 0, hasMax: true, maxValue: 100 });
    const trimGroup = createGroup("Trim Paths 1", "ADBE Vector Filter - Trim", [trimEnd]);
    const contentsGroup = createGroup("Contents", "ADBE Root Vectors Group", [trimGroup], "INDEXED_GROUP");

    const posLeader = createProperty({
      name: "Position",
      matchName: "ADBE Position",
      valueType: "ThreeD_SPATIAL",
      isSpatial: true,
      isSeparationLeader: true,
      dimensionsSeparated: separated,
    });
    const posX = createProperty({
      name: "X Position",
      matchName: "ADBE Position_0",
      valueType: "OneD",
      isSeparationFollower: true,
      separationLeader: posLeader,
    });
    const posY = createProperty({
      name: "Y Position",
      matchName: "ADBE Position_1",
      valueType: "OneD",
      isSeparationFollower: true,
      separationLeader: posLeader,
    });
    const posZ = createProperty({
      name: "Z Position",
      matchName: "ADBE Position_2",
      valueType: "OneD",
      isSeparationFollower: true,
      separationLeader: posLeader,
    });
    const rotX = createProperty({ name: "X Rotation", matchName: "ADBE Rotate X", valueType: "OneD" });
    const rotY = createProperty({ name: "Y Rotation", matchName: "ADBE Rotate Y", valueType: "OneD" });
    const rotZ = createProperty({ name: "Z Rotation", matchName: "ADBE Rotate Z", valueType: "OneD" });
    const orient = createProperty({ name: "Orientation", matchName: "ADBE Orientation", valueType: "ThreeD", easeDimsOverride: 1 });
    const scaleProp = createProperty({ name: "Scale", matchName: "ADBE Scale", valueType: "ThreeD" });
    const txGroup = createGroup("Transform", "ADBE Transform Group", [posLeader, posX, posY, posZ, rotX, rotY, rotZ, orient, scaleProp]);

    const layer = {
      id: 101,
      index: 1,
      name: "Shape 1",
      typeName: "ShapeLayer",
      locked,
      threeDLayer,
      numProperties: 3,
      property(key) {
        if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") return effectParade;
        if (key === 2 || key === "ADBE Root Vectors Group" || key === "Contents") return contentsGroup;
        if (key === 3 || key === "ADBE Transform Group" || key === "Transform") return txGroup;
        return null;
      },
    };
    const comp = {
      id: 501,
      index: 1,
      name: "Main",
      typeName: "Composition",
      numLayers: 1,
      duration: 10,
      frameRate: 24,
      layer(i) { return i === 1 ? layer : null; },
    };
    const ctx = {
      File: function (p) { this.fsName = String(p).replace(/\\/g, "/"); },
      KeyframeEase: function (speed, influence) { this.speed = speed; this.influence = influence; },
      KeyframeInterpolationType: { LINEAR: "LINEAR", BEZIER: "BEZIER", HOLD: "HOLD" },
      PropertyType: { PROPERTY: "PROPERTY", INDEXED_GROUP: "INDEXED_GROUP", NAMED_GROUP: "NAMED_GROUP" },
      PropertyValueType: {
        NO_VALUE: "NO_VALUE",
        OneD: "OneD",
        TwoD: "TwoD",
        ThreeD: "ThreeD",
        TwoD_SPATIAL: "TwoD_SPATIAL",
        ThreeD_SPATIAL: "ThreeD_SPATIAL",
        COLOR: "COLOR",
        LAYER_INDEX: "LAYER_INDEX",
        MASK_INDEX: "MASK_INDEX",
        CUSTOM_VALUE: "CUSTOM_VALUE",
      },
      app: {
        beginUndoGroup(name) { undoLog.push(["begin", name]); },
        endUndoGroup() { undoLog.push(["end"]); },
        project: {
          file: { fsName: projectPath },
          numItems: 1,
          item(i) { return i === 1 ? comp : null; },
        },
      },
    };
    vm.runInNewContext(dispatcher, ctx, { filename: "dispatcher.jsx" });
    return {
      ctx,
      undoLog,
      props: { blur1Param, blur2Param, fillColor, checkboxParam, customParam, trimEnd, posLeader, posX, posY, posZ, rotX, rotY, rotZ, orient, scaleProp, failingParam },
    };
  }

  // Non-Transform Effect (OneD, COLOR) and Shape Trim Paths via segmented paths.
  const env = makeEnv({ threeDLayer: true, separated: true });
  const blurPath = ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0001"];
  const setBlur = dispatch(env.ctx, "a2a_blur_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath,
    expectedProjectPath: expectedPath,
    undoName: "Animate blur",
    keyframes: [
      { time: 0, value: 0, interpolation: "LINEAR" },
      { time: 1, value: 25, inInterpolation: "BEZIER", inEase: { speed: 0, influence: 65 } },
      { time: 2, value: 50, outInterpolation: "HOLD" },
      { time: 3, value: 10 },
    ],
  }]);
  assert.ok(!setBlur.error, setBlur.error && setBlur.error.message);
  assert.deepStrictEqual(env.undoLog, [["begin", "Animate blur"], ["end"]]);
  const blurKeys = dispatch(env.ctx, "a2a_blur_get", "layer", "getKeyframes", [501, 101, blurPath]).result;
  assert.strictEqual(blurKeys.length, 4);
  assert.strictEqual(blurKeys[1].inEase[0].influence, 65);
  assert.strictEqual(blurKeys[2].outInterpolation, "HOLD");

  // COLOR accepts RGB and RGBA; Trim Paths End works via segmented matchNames.
  const fillPath = ["ADBE Effect Parade", "ADBE Fill", "ADBE Fill-0002"];
  assert.ok(!dispatch(env.ctx, "a2a_fill_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: fillPath,
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: [1, 0, 0] }, { time: 1, value: [0, 1, 0, 1] }],
  }]).error);
  assert.strictEqual(dispatch(env.ctx, "a2a_fill_get", "layer", "getKeyframes", [501, 101, fillPath]).result.length, 2);
  const trimPath = ["ADBE Root Vectors Group", "ADBE Vector Filter - Trim", "ADBE Vector Trim End"];
  assert.ok(!dispatch(env.ctx, "a2a_trim_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: trimPath,
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 0 }, { time: 1, value: 100 }],
  }]).error);
  assert.deepStrictEqual(dispatch(env.ctx, "a2a_trim_get", "layer", "getKeyframes", [501, 101, trimPath]).result.map((k) => k.value), [0, 100]);

  // 3D Rotation & Orientation (1-element ease despite ThreeD value type).
  const orientPath = ["ADBE Transform Group", "ADBE Orientation"];
  assert.ok(!dispatch(env.ctx, "a2a_orient_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: orientPath,
    expectedProjectPath: expectedPath,
    keyframes: [
      { time: 0, value: [0, 0, 0], outEase: { speed: 0, influence: 60 } },
      { time: 1, value: [10, 20, 30], inEase: [{ speed: 0, influence: 70 }] },
    ],
  }]).error);
  assert.strictEqual(dispatch(env.ctx, "a2a_orient_get", "layer", "getKeyframes", [501, 101, orientPath]).result[1].inEase.length, 1);
  assert.strictEqual(dispatch(env.ctx, "a2a_orient_bad_ease", "layer", "setKeyframesWithOptions", [501, 101, {
    path: orientPath,
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: [0, 0, 0], outEase: [{ speed: 0, influence: 50 }, { speed: 0, influence: 50 }, { speed: 0, influence: 50 }] }],
  }]).error.code, -32004);
  assert.ok(!dispatch(env.ctx, "a2a_roty_set", "layer", "setKeyframesWithOptions", [501, 101, {
    property: "y_rotation",
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 0 }, { time: 1, value: 90 }],
  }]).error);
  assert.strictEqual(dispatch(env.ctx, "a2a_roty_get", "layer", "getKeyframes", [501, 101, "y_rotation"]).result.length, 2);

  // Separated dimensions: follower Position_0/1/2 succeed, leader Position rejected.
  const posXPath = ["ADBE Transform Group", "ADBE Position_0"];
  assert.ok(!dispatch(env.ctx, "a2a_posx_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: posXPath,
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 100 }, { time: 1, value: 300 }],
  }]).error);
  assert.deepStrictEqual(dispatch(env.ctx, "a2a_posx_get", "layer", "getKeyframes", [501, 101, "x_position"]).result.map((k) => k.value), [100, 300]);
  assert.match(dispatch(env.ctx, "a2a_pos_leader_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Transform Group", "ADBE Position"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: [0, 0, 0] }],
  }]).error.message, /separated/i);
  assert.match(dispatch(env.ctx, "a2a_pos_leader_get", "layer", "getKeyframes", [501, 101, "position"]).error.message, /separated/i);
  assert.match(dispatch(env.ctx, "a2a_pos_leader_rm", "layer", "removeKeyframes", [501, 101, {
    property: "position", all: true, expectedProjectPath: expectedPath,
  }]).error.message, /separated/i);

  // removeKeyframes: descending index removal, times, range (including empty no-op), all.
  env.undoLog.length = 0;
  const rmByIdx = dispatch(env.ctx, "a2a_rm_idx", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, indices: [1, 3], expectedProjectPath: expectedPath, undoName: "Remove blur keys",
  }]).result;
  assert.deepStrictEqual(normalizeVmValue(env.props.blur1Param._removeCalls), [3, 1], "must delete in descending index order");
  assert.deepStrictEqual(normalizeVmValue(rmByIdx.removedIndices), [1, 3]);
  assert.deepStrictEqual(normalizeVmValue(rmByIdx.removedTimes), [0, 2]);
  assert.strictEqual(rmByIdx.removedCount, 2);
  assert.strictEqual(rmByIdx.remainingCount, 2);
  assert.deepStrictEqual(rmByIdx.remainingKeyframes.map((k) => k.value), [25, 10]);
  assert.deepStrictEqual(env.undoLog, [["begin", "Remove blur keys"], ["end"]]);

  env.undoLog.length = 0;
  const rmEmpty = dispatch(env.ctx, "a2a_rm_empty", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, startTime: 5, endTime: 6, expectedProjectPath: expectedPath,
  }]).result;
  assert.strictEqual(rmEmpty.removedCount, 0);
  assert.strictEqual(env.undoLog.length, 0, "empty range must not open an undo group");

  const rmByTime = dispatch(env.ctx, "a2a_rm_time", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, times: [1], expectedProjectPath: expectedPath,
  }]).result;
  assert.strictEqual(rmByTime.removedCount, 1);
  assert.strictEqual(rmByTime.remainingCount, 1);

  const rmAll = dispatch(env.ctx, "a2a_rm_all", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, all: true, expectedProjectPath: expectedPath,
  }]).result;
  assert.strictEqual(rmAll.removedCount, 1);
  assert.strictEqual(rmAll.remainingCount, 0);

  // HOLD-only property rejects BEZIER preflight; safe ease read returns [].
  assert.match(dispatch(env.ctx, "a2a_cb_bad", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Checkbox Control", "ADBE Checkbox Control-0001"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1, interpolation: "BEZIER" }],
  }]).error.message, /interpolation/i);
  assert.ok(!dispatch(env.ctx, "a2a_cb_ok", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Checkbox Control", "ADBE Checkbox Control-0001"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1, interpolation: "HOLD" }],
  }]).error);
  const cbRead = dispatch(env.ctx, "a2a_cb_read", "layer", "getKeyframes", [501, 101, ["ADBE Effect Parade", "ADBE Checkbox Control", "ADBE Checkbox Control-0001"]]).result;
  assert.deepStrictEqual(cbRead[0].inEase, []);

  // Ambiguous duplicate effect, wrong project, missing expectedProjectPath, locked, invalid types, legacy rejection.
  assert.match(dispatch(env.ctx, "a2a_ambig", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Gaussian Blur 2", "ADBE Gaussian Blur 2-0001"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 5 }],
  }]).error.message, /ambiguous/i);
  assert.match(dispatch(env.ctx, "a2a_legacy_path", "layer", "setKeyframes", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 5 }],
  }]).error.message, /setKeyframesWithOptions/i);
  assert.match(dispatch(env.ctx, "a2a_wrong_proj", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: otherPath, keyframes: [{ time: 0, value: 5 }],
  }]).error.message, /path mismatch/i);
  assert.match(dispatch(env.ctx, "a2a_no_proj", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, keyframes: [{ time: 0, value: 5 }],
  }]).error.message, /path mismatch/i);
  assert.match(dispatch(env.ctx, "a2a_bad_name_comp", "layer", "setKeyframesWithOptions", ["Main", 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 5 }],
  }]).error.message, /stable composition id/i);
  assert.match(dispatch(env.ctx, "a2a_custom", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Easy Levels2", "ADBE Easy Levels2-0002"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 0 }],
  }]).error.message, /unsupported/i);
  assert.match(dispatch(env.ctx, "a2a_static", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Static Test"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1 }],
  }]).error.message, /vary over time/i);
  assert.match(dispatch(env.ctx, "a2a_noval", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE NoValue Test"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1 }],
  }]).error.message, /no value/i);
  assert.match(dispatch(env.ctx, "a2a_range", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 999 }],
  }]).error.message, /out of range/i);
  assert.match(dispatch(env.ctx, "a2a_empty_kf", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [],
  }]).error.message, /non-empty/i);
  assert.match(dispatch(env.ctx, "a2a_unknown_opt", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1 }], extra: true,
  }]).error.message, /unsupported/i);
  assert.strictEqual(env.props.blur1Param.numKeys, 0, "rejected writes must not mutate keyframes");

  // removeKeyframes preflight errors: out of range, duplicate, missing time, ambiguous time, mixed selectors.
  assert.ok(!dispatch(env.ctx, "a2a_seed_rm", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1 }, { time: 0.0005, value: 2 }],
  }]).error);
  for (const badOpts of [
    { path: blurPath, indices: [5], expectedProjectPath: expectedPath },
    { path: blurPath, indices: [1, 1], expectedProjectPath: expectedPath },
    { path: blurPath, times: [9], expectedProjectPath: expectedPath },
    { path: blurPath, times: [0], timeTolerance: 1e-3, expectedProjectPath: expectedPath },
    { path: blurPath, indices: [1], all: true, expectedProjectPath: expectedPath },
    { path: blurPath, startTime: 0, expectedProjectPath: expectedPath },
    { path: blurPath, all: false, expectedProjectPath: expectedPath },
  ]) {
    assert.strictEqual(dispatch(env.ctx, "a2a_rm_bad", "layer", "removeKeyframes", [501, 101, badOpts]).error.code, -32004);
  }
  assert.strictEqual(env.props.blur1Param.numKeys, 2);

  // finally always closes undo group on mid-batch host write error.
  env.undoLog.length = 0;
  assert.match(dispatch(env.ctx, "a2a_fail_mid", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Fail Test"],
    expectedProjectPath: expectedPath,
    undoName: "Mid fail",
    keyframes: [{ time: 0, value: 1 }, { time: 1, value: 2 }],
  }]).error.message, /simulated host write failure/i);
  assert.deepStrictEqual(env.undoLog, [["begin", "Mid fail"], ["end"]]);

  // 2D layer rejects 3D-only properties; unseparated layer rejects follower; locked layer rejects writes/removals.
  const env2d = makeEnv({ threeDLayer: false, separated: false, locked: false });
  for (const p of [
    ["ADBE Transform Group", "ADBE Rotate X"],
    ["ADBE Transform Group", "ADBE Rotate Y"],
    ["ADBE Transform Group", "ADBE Orientation"],
  ]) {
    assert.match(dispatch(env2d.ctx, "a2a_2d_reject", "layer", "getKeyframes", [501, 101, p]).error.message, /threeDLayer/i);
  }
  assert.match(dispatch(env2d.ctx, "a2a_unsep_follower", "layer", "getKeyframes", [501, 101, ["ADBE Transform Group", "ADBE Position_0"]]).error.message, /not separated/i);
  const env2dSep = makeEnv({ threeDLayer: false, separated: true, locked: false });
  assert.match(dispatch(env2dSep.ctx, "a2a_2d_posz_reject", "layer", "getKeyframes", [501, 101, ["ADBE Transform Group", "ADBE Position_2"]]).error.message, /threeDLayer/i);

  const envLocked = makeEnv({ threeDLayer: true, separated: true, locked: true });
  assert.match(dispatch(envLocked.ctx, "a2a_locked_set", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1 }],
  }]).error.message, /locked/i);
  assert.match(dispatch(envLocked.ctx, "a2a_locked_rm", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, all: true, expectedProjectPath: expectedPath,
  }]).error.message, /locked/i);

  // R2 regressions (P1-01..P2-09)
  // P1-01: range is exact closed interval; timeTolerance rejected outside times selector.
  const envRange = makeEnv({ threeDLayer: true, separated: true });
  assert.ok(!dispatch(envRange.ctx, "r2_seed_range", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 0 }, { time: 1, value: 10 }, { time: 1.5, value: 15 }, { time: 2, value: 20 }],
  }]).error);
  envRange.undoLog.length = 0;
  const emptyExact = dispatch(envRange.ctx, "r2_empty_exact", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, startTime: 1.00005, endTime: 1.49995, expectedProjectPath: expectedPath,
  }]).result;
  assert.strictEqual(emptyExact.removedCount, 0);
  assert.strictEqual(emptyExact.remainingCount, 4);
  assert.strictEqual(envRange.undoLog.length, 0);
  assert.match(dispatch(envRange.ctx, "r2_tol_range", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, startTime: 1.125, endTime: 1.375, timeTolerance: 0.125, expectedProjectPath: expectedPath,
  }]).error.message, /timeTolerance/i);
  assert.match(dispatch(envRange.ctx, "r2_tol_all", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, all: true, timeTolerance: 0.1, expectedProjectPath: expectedPath,
  }]).error.message, /timeTolerance/i);
  const inclusiveExact = dispatch(envRange.ctx, "r2_inclusive_exact", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, startTime: 1, endTime: 1.5, expectedProjectPath: expectedPath,
  }]).result;
  assert.deepStrictEqual(normalizeVmValue(inclusiveExact.removedTimes), [1, 1.5]);
  assert.deepStrictEqual(inclusiveExact.remainingKeyframes.map((k) => k.time), [0, 2]);

  // P1-03: stale ID 1 colliding with layer index 1 (actual id=101) rejected for extended aliases & undoName-only.
  const envId = makeEnv({ threeDLayer: true, separated: true });
  assert.match(dispatch(envId.ctx, "r2_stale_rotx_get", "layer", "getKeyframes", [501, 1, "x_rotation"]).error.message, /stable id/i);
  assert.match(dispatch(envId.ctx, "r2_stale_rotx_set", "layer", "setKeyframesWithOptions", [501, 1, {
    property: "x_rotation", expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1 }],
  }]).error.message, /stable id/i);
  assert.match(dispatch(envId.ctx, "r2_undo_only", "layer", "setKeyframesWithOptions", [501, 101, {
    property: "scale", undoName: "Unsafe", keyframes: [{ time: 0, value: [90, 90, 90] }],
  }]).error.message, /path mismatch/i);
  assert.match(dispatch(envId.ctx, "r2_undef_comp", "layer", "getKeyframes", ["undefined", 101, blurPath]).error.message, /composition id/i);

  // P2-04: guarded string validates values; Orientation rejects 2D; COLOR normalizes RGB->RGBA; HDR preserved.
  const envVal = makeEnv({ threeDLayer: true, separated: true });
  assert.match(dispatch(envVal.ctx, "r2_scale_bad", "layer", "setKeyframesWithOptions", [501, 101, {
    property: "scale", expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: [1, 1, 1] }, { time: 1, value: "oops" }],
  }]).error.message, /dimensions|numeric/i);
  assert.match(dispatch(envVal.ctx, "r2_ori_2d", "layer", "setKeyframesWithOptions", [501, 101, {
    path: orientPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: [0, 0, 0] }, { time: 1, value: [10, 20] }],
  }]).error.message, /dimensions/i);
  const fillHdr = dispatch(envVal.ctx, "r2_fill_hdr", "layer", "setKeyframesWithOptions", [501, 101, {
    path: fillPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: [1, 0, 0] }, { time: 1, value: [2.5, -0.1, 0, 1] }],
  }]);
  assert.ok(!fillHdr.error, fillHdr.error && fillHdr.error.message);
  assert.deepStrictEqual(
    normalizeVmValue(dispatch(envVal.ctx, "r2_fill_hdr_get", "layer", "getKeyframes", [501, 101, fillPath]).result.map((k) => k.value)),
    [[1, 0, 0, 1], [2.5, -0.1, 0, 1]],
  );
  const env2dScale = makeEnv({ threeDLayer: false, separated: false });
  assert.ok(!dispatch(env2dScale.ctx, "r2_2d_scale_ok", "layer", "setKeyframesWithOptions", [501, 101, {
    property: "scale", expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: [50, 50] }],
  }]).error);

  // P2-05: entry field typos, non-string interpolation, ease typos, duplicate camel/snake, HOLD-only ease, missing method.
  const envPref = makeEnv({ threeDLayer: true, separated: true });
  for (const [label, opts] of [
    ["typo_out", { path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1, outInterplation: "HOLD" }] }],
    ["arr_interp", { path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1, interpolation: ["HOLD"] }] }],
    ["typo_ease", { path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1, inEase: { influence: 50, sped: 10 } }] }],
    ["dup_interp", { path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1, inInterpolation: "LINEAR", in_interpolation: "HOLD" }] }],
    ["dup_ease", { path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 1, inEase: { influence: 50 }, in_ease: { influence: 60 } }] }],
    ["bad_prop_arr", { property: ["scale"], expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: [1, 1, 1] }] }],
    ["typo_top", { property: "scale", expected_project_path: expectedPath, keyframes: [{ time: 0, value: [1, 1, 1] }] }],
  ]) {
    assert.strictEqual(dispatch(envPref.ctx, `r2_${label}`, "layer", "setKeyframesWithOptions", [501, 101, opts]).error.code, -32004, label);
  }
  assert.strictEqual(envPref.props.blur1Param.numKeys, 0);
  const cbPath = ["ADBE Effect Parade", "ADBE Checkbox Control", "ADBE Checkbox Control-0001"];
  assert.match(dispatch(envPref.ctx, "r2_cb_ease", "layer", "setKeyframesWithOptions", [501, 101, {
    path: cbPath, expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1 }, { time: 1, value: 0, interpolation: "HOLD", outEase: { influence: 66 } }],
  }]).error.message, /ease|bezier/i);
  assert.strictEqual(envPref.props.checkboxParam.numKeys, 0);

  // P2-06: removeKeyframes rejects opaque types, invalid numKeys, and null keyTime.
  const envOpaque = makeEnv({ threeDLayer: true, separated: true });
  envOpaque.props.customParam.setValueAtTime(0, 1);
  assert.match(dispatch(envOpaque.ctx, "r2_rm_custom", "layer", "removeKeyframes", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Easy Levels2", "ADBE Easy Levels2-0002"],
    all: true, expectedProjectPath: expectedPath,
  }]).error.message, /unsupported/i);
  assert.strictEqual(envOpaque.props.customParam.numKeys, 1);

  const envNullTime = makeEnv({ threeDLayer: true, separated: true });
  envNullTime.props.blur1Param.setValueAtTime(1, 10);
  const origKeyTime = envNullTime.props.blur1Param.keyTime;
  envNullTime.props.blur1Param.keyTime = () => null;
  assert.match(dispatch(envNullTime.ctx, "r2_rm_null_time", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, times: [0], expectedProjectPath: expectedPath,
  }]).error.message, /time unavailable/i);
  envNullTime.props.blur1Param.keyTime = origKeyTime;
  assert.strictEqual(envNullTime.props.blur1Param.numKeys, 1);

  // P2-07: silent no-op write, wrong remove, unreadable keyValue, and endUndoGroup error preserving original error.
  const envFault = makeEnv({ threeDLayer: true, separated: true });
  const realSet = envFault.props.blur1Param.setValueAtTime;
  envFault.props.blur1Param.setValueAtTime = () => {};
  assert.match(dispatch(envFault.ctx, "r2_noop_write", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath, keyframes: [{ time: 0, value: 5 }],
  }]).error.message, /partial changes may remain|empty key set|mismatch/i);
  envFault.props.blur1Param.setValueAtTime = realSet;

  assert.ok(!dispatch(envFault.ctx, "r2_seed_fault_rm", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 0 }, { time: 1, value: 1 }, { time: 1.5, value: 2 }, { time: 2, value: 3 }],
  }]).error);
  const realRm = envFault.props.blur1Param.removeKey;
  envFault.props.blur1Param.removeKey = function () { return realRm.call(this, 1); };
  assert.match(dispatch(envFault.ctx, "r2_wrong_rm", "layer", "removeKeyframes", [501, 101, {
    path: blurPath, indices: [1, 3], expectedProjectPath: expectedPath,
  }]).error.message, /mismatch/i);
  envFault.props.blur1Param.removeKey = realRm;

  const realEnd = envFault.ctx.app.endUndoGroup;
  envFault.ctx.app.endUndoGroup = () => { throw new Error("endUndo boom"); };
  const bothErr = dispatch(envFault.ctx, "r2_preserve_err", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Effect Parade", "ADBE Fail Test"],
    expectedProjectPath: expectedPath,
    undoName: "Preserve",
    keyframes: [{ time: 0, value: 1 }, { time: 1, value: 2 }],
  }]).error.message;
  envFault.ctx.app.endUndoGroup = realEnd;
  assert.match(bothErr, /simulated host write failure/i);
  assert.match(bothErr, /endUndo boom/i);
  assert.match(bothErr, /partial changes may remain/i);

  // P2-09: legacy unguarded string setKeyframes keeps no 10,000-key cap.
  const envLegacy = makeEnv({ threeDLayer: true, separated: false });
  const bigBatch = [];
  for (let i = 0; i <= 10000; i += 1) bigBatch.push({ time: i / 24, value: [i % 100, i % 100, 100] });
  const bigRes = dispatch(envLegacy.ctx, "r2_legacy_10001", "layer", "setKeyframes", [501, 101, {
    property: "scale", keyframes: bigBatch,
  }]);
  assert.ok(!bigRes.error, bigRes.error && bigRes.error.message);

  // P1-02: candidate panel fails closed when $.evalFile returns EvalScript error. or lacks A2a global.
  for (const scenario of ["eval_error_stale", "missing_a2a_fn"]) {
    let sentHello = false;
    let status = null;
    const panelCtx = {
      console: { log() {}, error() {} },
      setTimeout,
      clearTimeout,
      setImmediate,
      WebSocket: class {
        constructor() { this.readyState = 1; }
        send(data) { if (JSON.parse(data).type === "hello") sentHello = true; }
        close() {}
      },
      __ADOBEPY_BROKER_URL: "ws://127.0.0.1:47499/v1/bridge/after-effects/ws",
      __ADOBEPY_TOKEN: "test-token",
      __ADOBEPY_TARGET: "test",
      __adobe_cep__: {
        getSystemPath() { return "file:///C:/extension"; },
        evalScript(script, cb) {
          if (script.startsWith("$.evalFile(")) {
            if (scenario === "eval_error_stale" && script.includes("dispatcher.jsx")) { cb("EvalScript error."); return; }
            cb("true");
            return;
          }
          if (script.includes("typeof adobepyDispatch")) {
            cb(scenario === "missing_a2a_fn" && script.includes("adobepyAfterEffectsRemoveKeyframes") ? "missing" : "ready");
            return;
          }
          cb("25.6.4");
        },
      },
      document: { getElementById() { return null; }, createElement() { return { style: {}, setAttribute() {}, appendChild() {}, textContent: "" }; }, body: { appendChild() {} }, currentScript: { src: "file:///C:/extension/dist/main.js" } },
      navigator: {},
      location: { href: "file:///C:/extension/index.html" },
      process: undefined,
    };
    panelCtx.globalThis = panelCtx;
    panelCtx.window = panelCtx;
    const bundle = path.join(root, "bridges", "cep", "after-effects", "dist", "main.js");
    runCepPanel(bundle, panelCtx);
    assert.strictEqual(sentHello, false, `${scenario} must not send hello`);
    void status;
  }

  // R3 regressions (5 blocking groups: P1-02, P2-05, P2-07, P2-09/P2-10).
  // P1-02: stale adobepyAfterEffectsRemoveKeyframes left behind while adobepyDispatch is replaced by old dispatcher.
  for (const mode of ["init_overwrite", "post_hello_overwrite", "a3_init_stale", "a3_post_hello_stale", "renderer_init_stale", "renderer_post_hello_stale"]) {
    const sentMsgs = [];
    const evalCtx = {
      console: { log() {}, error() {} },
      JSON,
      adobepyDomHasMethod() { return true; },
      adobepyAfterEffectsRemoveKeyframes() {},
      adobepyAfterEffectsPrecompose() {},
      adobepyDispatch() { return JSON.stringify({ jsonrpc: "2.0", id: "old", result: { id: 101, compId: 501 } }); },
      __r3OldWriteCount: 0,
    };
    const oldDispatch = evalCtx.adobepyDispatch;
    evalCtx.adobepyDispatch = function (raw) {
      const req = JSON.parse(raw);
      evalCtx.__r3OldWriteCount += 1;
      return JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { id: 101, compId: 501 } });
    };
    const postHelloOldDispatch = evalCtx.adobepyDispatch;
    const a2aDispatch = function (raw) { return postHelloOldDispatch(raw); };
    a2aDispatch.__adobepyAeKeyframesA2a = true;
    const unsafeA3Dispatch = function(raw) { return postHelloOldDispatch(raw); };
    unsafeA3Dispatch.__adobepyAeKeyframesA2a = true;
    unsafeA3Dispatch.__adobepyAeCompositionA3 = true;
    const panelCtx = {
      console: { log() {}, error() {} },
      setTimeout(fn) { fn(); return 1; },
      clearTimeout() {},
      setImmediate,
      WebSocket: class {
        constructor() { this.readyState = 1; panelCtx.__ws = this; }
        send(data) { sentMsgs.push(JSON.parse(data)); }
        close() {}
      },
      __ADOBEPY_BROKER_URL: "ws://127.0.0.1:47499/v1/bridge/after-effects/ws",
      __ADOBEPY_TOKEN: "test-token",
      __ADOBEPY_TARGET: "test",
      __adobe_cep__: {
        getSystemPath() { return "file:///C:/extension"; },
        evalScript(script, cb) {
          if (script.startsWith("$.evalFile(")) {
            if (script.includes("dispatcher.jsx") && mode === "init_overwrite") {
              // Simulate R2 global left behind while old dispatcher replaces adobepyDispatch.
              evalCtx.adobepyDispatch = postHelloOldDispatch;
            } else if (script.includes("dispatcher.jsx") && mode === "a3_init_stale") {
              evalCtx.adobepyDispatch = a2aDispatch;
            } else if (script.includes("dispatcher.jsx") && mode === "renderer_init_stale") {
              evalCtx.adobepyDispatch = unsafeA3Dispatch;
            } else if (script.includes("dispatcher.jsx") && (mode === "post_hello_overwrite" || mode === "a3_post_hello_stale" || mode === "renderer_post_hello_stale")) {
              const r2Fn = function () { return "{}"; };
              r2Fn.__adobepyAeKeyframesA2a = true;
              r2Fn.__adobepyAeCompositionA3 = true;
              r2Fn.__adobepyAeRendererUndoIsolation = true;
              evalCtx.adobepyDispatch = r2Fn;
            }
            cb("true");
            return;
          }
          const res = vm.runInNewContext(script, evalCtx);
          cb(typeof res === "string" ? res : String(res));
        },
      },
      document: { getElementById() { return null; }, createElement() { return { style: {}, setAttribute() {}, appendChild() {}, textContent: "" }; }, body: { appendChild() {} }, currentScript: { src: "file:///C:/extension/dist/main.js" } },
      navigator: {},
      location: { href: "file:///C:/extension/index.html" },
      process: undefined,
    };
    panelCtx.globalThis = panelCtx;
    panelCtx.window = panelCtx;
    void oldDispatch;
    const bundle = path.join(root, "bridges", "cep", "after-effects", "dist", "main.js");
    runCepPanel(bundle, panelCtx);
    await waitForMicrotasks();
    await waitForMicrotasks();
    if (mode === "init_overwrite" || mode === "a3_init_stale" || mode === "renderer_init_stale") {
      assert.strictEqual(sentMsgs.some((m) => m.type === "hello"), false, "init_overwrite must not send hello");
      assert.strictEqual(evalCtx.__r3OldWriteCount, 0);
    } else {
      assert.strictEqual(sentMsgs.some((m) => m.type === "hello"), true, "post_hello_overwrite must greet when R2 active");
      // Replace adobepyDispatch with old dispatcher AFTER hello.
      evalCtx.adobepyDispatch = mode === "renderer_post_hello_stale" ? unsafeA3Dispatch :
        mode === "a3_post_hello_stale" ? a2aDispatch : postHelloOldDispatch;
      sentMsgs.length = 0;
      panelCtx.__ws.onmessage({
        data: JSON.stringify({
          type: "request",
          request: {
            jsonrpc: "2.0",
            id: "direct_1",
            namespace: "layer",
            method: "setKeyframesWithOptions",
            args: [501, 101, {
              property: "scale",
              expectedProjectPath: otherPath,
              keyframes: [{ time: 0, value: [90, 90, 90] }],
            }],
          },
        }),
      });
      assert.strictEqual(evalCtx.__r3OldWriteCount, 0, "post_hello_overwrite must block old dispatcher call");
      assert.strictEqual(sentMsgs.length, 1);
      assert.strictEqual(sentMsgs[0].type, "error");
      assert.match(sentMsgs[0].error.error.message, /dispatcher runtime mismatch/i);
    }
  }
  // Illustrator panel still connects cleanly without runtimeChecks.
  {
    const ilMsgs = [];
    const ilCtx = {
      console: { log() {}, error() {} },
      setTimeout(fn) { fn(); return 1; },
      clearTimeout() {},
      setImmediate,
      WebSocket: class {
        constructor() { this.readyState = 1; ilCtx.__ws = this; }
        send(data) { ilMsgs.push(JSON.parse(data)); }
        close() {}
      },
      __ADOBEPY_BROKER_URL: "ws://127.0.0.1:47499/v1/bridge/illustrator/ws",
      __ADOBEPY_TOKEN: "test-token",
      __ADOBEPY_TARGET: "test",
      __adobe_cep__: {
        getSystemPath() { return "file:///C:/il-ext"; },
        evalScript(script, cb) {
          if (script.startsWith("$.evalFile(")) { cb("undefined"); return; }
          if (script.includes("typeof adobepyDispatch")) { cb("ready"); return; }
          if (script.startsWith("adobepyDispatch(")) { cb(JSON.stringify({ jsonrpc: "2.0", id: "il_1", result: "28.0" })); return; }
          cb("28.0");
        },
      },
      document: { getElementById() { return null; }, createElement() { return { style: {}, setAttribute() {}, appendChild() {}, textContent: "" }; }, body: { appendChild() {} }, currentScript: { src: "file:///C:/il-ext/dist/main.js" } },
      navigator: {},
      location: { href: "file:///C:/il-ext/index.html" },
      process: undefined,
    };
    ilCtx.globalThis = ilCtx;
    ilCtx.window = ilCtx;
    runCepPanel(path.join(root, "bridges", "cep", "illustrator", "dist", "main.js"), ilCtx);
    await waitForMicrotasks();
    await waitForMicrotasks();
    assert.strictEqual(ilMsgs.some((m) => m.type === "hello"), true);
    ilCtx.__ws.onmessage({ data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id: "il_1", namespace: "app", method: "getVersion", args: [] } }) });
    assert.strictEqual(ilMsgs[ilMsgs.length - 1].response.result, "28.0");
  }

  // P2-05: in-batch planned time tie, missing read methods/null numKeys, preserved-side faults, pipe field bypass.
  const envP205 = makeEnv({ threeDLayer: true, separated: true });
  assert.match(dispatch(envP205.ctx, "r3_batch_tie", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1 }, { time: 0.00015, value: 2 }, { time: 0.000075, outInterpolation: "HOLD" }],
  }]).error.message, /ambiguous/i);
  assert.strictEqual(envP205.props.blur1Param.numKeys, 0);
  assert.strictEqual(envP205.undoLog.length, 0);

  assert.match(dispatch(envP205.ctx, "r3_pipe_field", "layer", "setKeyframesWithOptions", [501, 101, {
    path: blurPath, expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: 1 }, { time: 1, value: 2, "inInterpolation|in_interpolation": "HOLD" }],
  }]).error.message, /unsupported.*field/i);
  assert.strictEqual(envP205.props.blur1Param.numKeys, 0);

  for (const faultKind of ["no_keyValue", "no_keyTime", "null_numKeys"]) {
    const e = makeEnv({ threeDLayer: true, separated: true });
    if (faultKind === "no_keyValue") e.props.blur1Param.keyValue = undefined;
    if (faultKind === "no_keyTime") e.props.blur1Param.keyTime = undefined;
    if (faultKind === "null_numKeys") Object.defineProperty(e.props.blur1Param, "numKeys", { get() { return null; } });
    assert.strictEqual(dispatch(e.ctx, `r3_pref_${faultKind}`, "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 31 }, { time: 1, value: 32 }],
    }]).error.code, -32004, faultKind);
    assert.strictEqual(e.props.blur1Param._getWriteCount(), 0, faultKind);
    assert.strictEqual(e.undoLog.length, 0, faultKind);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(1, 10);
    e.props.blur1Param.setValueAtTime(2, 20);
    const origIn = e.props.blur1Param.keyInInterpolationType;
    e.props.blur1Param.keyInInterpolationType = (idx) => { if (idx === 2) throw new Error("missing in-side"); return origIn(idx); };
    assert.match(dispatch(e.ctx, "r3_pres_in_err", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 31 }, { time: 2, outInterpolation: "HOLD" }],
    }]).error.message, /missing in-side/i);
    assert.strictEqual(e.props.blur1Param._getWriteCount(), 2);
    assert.strictEqual(e.undoLog.length, 0);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(1, 10);
    e.props.blur1Param.setValueAtTime(2, 20);
    const origInEase = e.props.blur1Param.keyInTemporalEase;
    e.props.blur1Param.keyInTemporalEase = (idx) => (idx === 2 ? [] : origInEase(idx));
    assert.match(dispatch(e.ctx, "r3_pres_ease_empty", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 31 }, { time: 2, outEase: { influence: 70 } }],
    }]).error.message, /ease/i);
    assert.strictEqual(e.props.blur1Param._getWriteCount(), 2);
    assert.strictEqual(e.undoLog.length, 0);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    e.props.blur1Param.keyValue = undefined;
    assert.match(dispatch(e.ctx, "r3_rm_no_keyvalue", "layer", "removeKeyframes", [501, 101, {
      path: blurPath, indices: [1], expectedProjectPath: expectedPath,
    }]).error.message, /keyValue unavailable/i);
    assert.strictEqual(e.props.blur1Param._removeCalls.length, 0);
    assert.strictEqual(e.undoLog.length, 0);
  }

  // P2-07: silent ease no-op, close neighbor wrong delete, undefined/null/NaN keyValue, dropped unrelated key,
  // post-delete null numKeys wrapping, and endUndoGroup-only failure reporting exact stage & values=2/2.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setTemporalEaseAtKey = () => {};
    assert.match(dispatch(e.ctx, "r3_noop_ease", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 10, outInterpolation: "BEZIER", outEase: { influence: 70 } }],
    }]).error.message, /outEase readback mismatch/i);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param._keys.push(
      { time: 0, value: 10, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 0.00005, value: 20, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 2, value: 30, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
    );
    const origRm = e.props.blur1Param.removeKey;
    e.props.blur1Param.removeKey = function () { return origRm.call(this, 2); };
    assert.match(dispatch(e.ctx, "r3_close_wrong_rm", "layer", "removeKeyframes", [501, 101, {
      path: blurPath, startTime: 0, endTime: 0, expectedProjectPath: expectedPath,
    }]).error.message, /time mismatch|value mismatch/i);
    e.props.blur1Param.removeKey = origRm;
  }
  for (const badVal of [undefined, null, NaN]) {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    const origKv = e.props.blur1Param.keyValue;
    e.props.blur1Param.keyValue = () => badVal;
    assert.match(dispatch(e.ctx, `r3_bad_kv_get_${String(badVal)}`, "layer", "getKeyframes", [501, 101, blurPath]).error.message, /value unavailable or invalid/i);
    assert.match(dispatch(e.ctx, `r3_bad_kv_rm_${String(badVal)}`, "layer", "removeKeyframes", [501, 101, {
      path: blurPath, indices: [1], expectedProjectPath: expectedPath,
    }]).error.message, /value unavailable or invalid/i);
    e.props.blur1Param.keyValue = origKv;
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(2, 99);
    const origSet = e.props.blur1Param.setValueAtTime;
    e.props.blur1Param.setValueAtTime = function (t, v) {
      const idx = this._keys.findIndex((k) => k.time === 2);
      if (idx >= 0) this._keys.splice(idx, 1);
      return origSet.call(this, t, v);
    };
    assert.match(dispatch(e.ctx, "r3_drop_unrelated", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 1 }, { time: 1, value: 2 }],
    }]).error.message, /count mismatch/i);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    let postDelete = false;
    const origRm = e.props.blur1Param.removeKey;
    e.props.blur1Param.removeKey = function (idx) { postDelete = true; return origRm.call(this, idx); };
    Object.defineProperty(e.props.blur1Param, "numKeys", {
      get() { return postDelete ? null : this._keys.length; },
    });
    const postErr = dispatch(e.ctx, "r3_rm_post_null_numkeys", "layer", "removeKeyframes", [501, 101, {
      path: blurPath, indices: [1], expectedProjectPath: expectedPath,
    }]).error.message;
    assert.match(postErr, /removed=1\/1/i);
    assert.match(postErr, /partial changes may remain/i);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    const realEnd = e.ctx.app.endUndoGroup;
    e.ctx.app.endUndoGroup = () => { throw new Error("close boom"); };
    const closeErr = dispatch(e.ctx, "r3_end_only", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath, undoName: "TwoKeys",
      keyframes: [{ time: 0, value: 1 }, { time: 1, value: 2 }],
    }]).error.message;
    e.ctx.app.endUndoGroup = realEnd;
    assert.match(closeErr, /failed during endUndoGroup/i);
    assert.match(closeErr, /values=2\/2/i);
    assert.match(closeErr, /verified=2\/2/i);
    assert.match(closeErr, /endUndoGroup failed: close boom/i);
  }

  // P2-09/P2-10: 6 native matchNames stay legacy-compatible; legacy camel+snake keeps camelCase precedence.
  const envCompat = makeEnv({ threeDLayer: true, separated: true });
  for (const [mn, val] of [
    ["ADBE Rotate X", 15],
    ["ADBE Rotate Y", 25],
    ["ADBE Orientation", [10, 20, 30]],
    ["ADBE Position_0", 100],
    ["ADBE Position_1", 200],
    ["ADBE Position_2", 300],
  ]) {
    assert.ok(!dispatch(envCompat.ctx, `r3_nat_set_${mn}`, "layer", "setKeyframes", [501, 101, {
      property: mn, keyframes: [{ time: 0, value: val }],
    }]).error, mn);
    const got = dispatch(envCompat.ctx, `r3_nat_get_${mn}`, "layer", "getKeyframes", [501, 101, mn]);
    assert.ok(!got.error, mn);
    assert.strictEqual(got.result.length, 1, mn);
  }
  const envPrec = makeEnv({ threeDLayer: true, separated: false });
  assert.ok(!dispatch(envPrec.ctx, "r3_legacy_camel_prec", "layer", "setKeyframesWithOptions", [501, 101, {
    property: "scale",
    keyframes: [{ time: 0, value: [50, 50, 100], inInterpolation: "LINEAR", in_interpolation: "HOLD" }],
  }]).error);
  const precGot = dispatch(envPrec.ctx, "r3_legacy_camel_prec_get", "layer", "getKeyframes", [501, 101, "scale"]).result;
  assert.strictEqual(precGot[0].inInterpolation, "LINEAR");
  assert.match(dispatch(envPrec.ctx, "r3_prot_dup_reject", "layer", "setKeyframesWithOptions", [501, 101, {
    path: ["ADBE Transform Group", "ADBE Scale"],
    expectedProjectPath: expectedPath,
    keyframes: [{ time: 0, value: [50, 50, 100], inInterpolation: "LINEAR", in_interpolation: "HOLD" }],
  }]).error.message, /Duplicate keyframe field/i);

  // R4 regressions (P2-05, P2-07, P2-08 bridge side).
  // P2-05: remove_all with missing keyValue succeeds returning empty list; remaining key metadata faults reject BEFORE delete.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    e.props.blur1Param.keyValue = undefined;
    const allRes = dispatch(e.ctx, "r4_rm_all_no_kv", "layer", "removeKeyframes", [501, 101, {
      path: blurPath, all: true, expectedProjectPath: expectedPath,
    }]);
    assert.ok(!allRes.error, allRes.error && allRes.error.message);
    assert.strictEqual(allRes.result.removedCount, 2);
    assert.strictEqual(allRes.result.remainingCount, 0);
    assert.deepStrictEqual(normalizeVmValue(allRes.result.remainingKeyframes), []);
  }
  for (const kind of ["in_throw", "in_unknown", "ease_throw"]) {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    const origIn = e.props.blur1Param.keyInInterpolationType;
    const origEase = e.props.blur1Param.keyInTemporalEase;
    if (kind === "in_throw") e.props.blur1Param.keyInInterpolationType = (idx) => { if (idx === 2) throw new Error("interp boom"); return origIn(idx); };
    if (kind === "in_unknown") e.props.blur1Param.keyInInterpolationType = (idx) => (idx === 2 ? "UNKNOWN" : origIn(idx));
    if (kind === "ease_throw") e.props.blur1Param.keyInTemporalEase = (idx) => { if (idx === 2) throw new Error("ease boom"); return origEase(idx); };
    assert.strictEqual(dispatch(e.ctx, `r4_rm_pref_${kind}`, "layer", "removeKeyframes", [501, 101, {
      path: blurPath, indices: [1], expectedProjectPath: expectedPath,
    }]).error.code, -32004, kind);
    assert.strictEqual(e.props.blur1Param._removeCalls.length, 0, kind);
    assert.strictEqual(e.undoLog.length, 0, kind);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.checkboxParam.setValueAtTime(0, 0);
    e.props.checkboxParam.setValueAtTime(1, 1);
    const cbRm = dispatch(e.ctx, "r4_cb_rm_1", "layer", "removeKeyframes", [501, 101, {
      path: cbPath, indices: [1], expectedProjectPath: expectedPath,
    }]);
    assert.ok(!cbRm.error, cbRm.error && cbRm.error.message);
    assert.strictEqual(cbRm.result.remainingCount, 1);
  }

  // P2-07: canonical binding for approximate curve times, same-target dedup, strict raw ease, curve-only null keyValue.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param._keys.push(
      { time: 0, value: 10, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 0.0002, value: 20, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
    );
    const approxRes = dispatch(e.ctx, "r4_approx_000075", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0.000075, outInterpolation: "HOLD" }],
    }]);
    assert.ok(!approxRes.error, approxRes.error && approxRes.error.message);
    assert.strictEqual(e.props.blur1Param._keys[0].outInterpolation, "HOLD");
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param._keys.push(
      { time: 1, value: 10, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 1.00015, value: 20, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
    );
    const approxRes2 = dispatch(e.ctx, "r4_approx_099995", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0.99995, outInterpolation: "HOLD" }],
    }]);
    assert.ok(!approxRes2.error, approxRes2.error && approxRes2.error.message);
    assert.strictEqual(e.props.blur1Param._keys[0].outInterpolation, "HOLD");
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    const dedupRes = dispatch(e.ctx, "r4_dedup_approx", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [
        { time: 0, outInterpolation: "HOLD" },
        { time: 0.00005, outInterpolation: "LINEAR" },
      ],
    }]);
    assert.ok(!dedupRes.error, dedupRes.error && dedupRes.error.message);
    assert.strictEqual(e.props.blur1Param._keys[0].outInterpolation, "LINEAR");
  }
  for (const badSpeed of [null, "0"]) {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    e.props.blur1Param.setTemporalEaseAtKey = () => {};
    e.props.blur1Param.keyOutTemporalEase = (idx) => (idx === 2 ? [{ speed: badSpeed, influence: 66 }] : [{ speed: 0, influence: 33.333 }]);
    assert.match(dispatch(e.ctx, `r4_bad_ease_${String(badSpeed)}`, "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 1, outEase: { speed: 0, influence: 66 } }],
    }]).error.message, /ease/i);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.setValueAtTime(1, 20);
    const okZero = dispatch(e.ctx, "r4_ok_ease_zero", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 1, outEase: { speed: 0, influence: 66 } }],
    }]);
    assert.ok(!okZero.error, okZero.error && okZero.error.message);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param.setValueAtTime(0, 10);
    e.props.blur1Param.keyValue = () => null;
    assert.match(dispatch(e.ctx, "r4_curve_only_null_kv", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath, expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, outInterpolation: "HOLD" }],
    }]).error.message, /value unavailable or invalid/i);
    assert.strictEqual(e.props.blur1Param._getWriteCount(), 1);
    assert.strictEqual(e.undoLog.length, 0);
  }

  // P2-08 (bridge side): effect display name starting with "ADBE " emits resolvedSegments with matchedBy="name".
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    const fxGroup = e.ctx.app.project.item(1).layer(1).property("ADBE Effect Parade");
    const fillFx = fxGroup.property("ADBE Fill");
    fillFx.name = "ADBE red";
    const fillColor = fillFx.property("ADBE Fill-0002");
    fillColor.setValueAtTime(0, [1, 0, 0, 1]);
    const rmFill = dispatch(e.ctx, "r4_adbe_red_rm", "layer", "removeKeyframes", [501, 101, {
      path: ["ADBE Effect Parade", "ADBE red", "ADBE Fill-0002"],
      indices: [1],
      expectedProjectPath: expectedPath,
    }]);
    assert.ok(!rmFill.error, rmFill.error && rmFill.error.message);
    assert.deepStrictEqual(normalizeVmValue(rmFill.result.path), ["ADBE Effect Parade", "ADBE Fill", "ADBE Fill-0002"]);
    assert.strictEqual(rmFill.result.resolvedSegments[1].matchedBy, "name");
    assert.strictEqual(rmFill.result.resolvedSegments[1].name, "ADBE red");
    assert.strictEqual(rmFill.result.resolvedSegments[1].matchName, "ADBE Fill");
  }

  // PR #191 Codex P2 regressions: roving spatial keyframes on protected writes and removals.
  function makeRovingPosEnv(initialKeys, hooks = {}) {
    const e = makeEnv({ threeDLayer: true, separated: false });
    const pos = e.props.posLeader;
    const keys = pos._keys;
    keys.length = 0;
    for (const k of initialKeys) {
      keys.push({
        time: k.time,
        value: k.value.slice(),
        roving: Boolean(k.roving),
        inInterpolation: k.inInterpolation || "LINEAR",
        outInterpolation: k.outInterpolation || "LINEAR",
        inEase: (k.inEase || [{ speed: 0, influence: 33.333 }]).map((item) => ({ ...item })),
        outEase: (k.outEase || [{ speed: 0, influence: 33.333 }]).map((item) => ({ ...item })),
      });
    }
    pos.keyRoving = (index) => Boolean(keys[index - 1] && keys[index - 1].roving);
    const baseSet = pos.setValueAtTime;
    const baseEase = pos.setTemporalEaseAtKey;
    const baseRemove = pos.removeKey;
    pos.setValueAtTime = function (time, value) {
      if (hooks.onSet) return hooks.onSet.call(this, baseSet, keys, time, value);
      return baseSet.call(this, time, value);
    };
    pos.setTemporalEaseAtKey = function (index, inEase, outEase) {
      if (hooks.onEase) return hooks.onEase.call(this, baseEase, keys, index, inEase, outEase);
      return baseEase.call(this, index, inEase, outEase);
    };
    pos.removeKey = function (index) {
      if (hooks.onRemove) return hooks.onRemove.call(this, baseRemove, keys, index);
      return baseRemove.call(this, index);
    };
    return { ctx: e.ctx, undoLog: e.undoLog, pos, keys };
  }

  const posPath = ["ADBE Transform Group", "ADBE Position"];
  // P2-1a: single protected write updating an existing roving key retimed 1.0 -> 1.25.
  {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
      ],
      {
        onSet(baseSet, keys, time, value) {
          baseSet.call(this, time, value);
          keys[1].time = 1.25;
        },
      },
    );
    const res = dispatch(e.ctx, "p2_1_roving_single", "layer", "setKeyframesWithOptions", [501, 101, {
      path: posPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 1, value: [150, 0, 0] }],
    }]);
    assert.ok(!res.error, res.error && res.error.message);
    assert.strictEqual(e.keys.length, 3);
    assert.deepStrictEqual(e.keys.map((k) => k.time), [0, 1.25, 2]);
    assert.deepStrictEqual(normalizeVmValue(e.keys[1].value), [150, 0, 0]);
  }
  // P2-1b: two fixed-key value writes causing interior roving key to retime.
  {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
      ],
      {
        onSet(baseSet, keys, time, value) {
          baseSet.call(this, time, value);
          if (time === 0) keys[1].time = 0.8;
          if (time === 2) keys[1].time = 1.3;
        },
      },
    );
    const res = dispatch(e.ctx, "p2_1_roving_two_fixed", "layer", "setKeyframesWithOptions", [501, 101, {
      path: posPath,
      expectedProjectPath: expectedPath,
      keyframes: [
        { time: 0, value: [10, 0, 0] },
        { time: 2, value: [300, 0, 0] },
      ],
    }]);
    assert.ok(!res.error, res.error && res.error.message);
    assert.deepStrictEqual(e.keys.map((k) => k.time), [0, 1.3, 2]);
    assert.deepStrictEqual(normalizeVmValue(e.keys[0].value), [10, 0, 0]);
    assert.deepStrictEqual(normalizeVmValue(e.keys[2].value), [300, 0, 0]);
  }
  // P2-1c: protected curve-only batch (firstValue < 0) modifying key 1 ease retimes roving key 2 to 1.5s.
  {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
      ],
      {
        onEase(baseEase, keys, index, inEase, outEase) {
          baseEase.call(this, index, inEase, outEase);
          if (index === 1 && keys[1].roving) keys[1].time = 1.5;
        },
      },
    );
    const res = dispatch(e.ctx, "p2_1_roving_curve_only", "layer", "setKeyframesWithOptions", [501, 101, {
      path: posPath,
      expectedProjectPath: expectedPath,
      keyframes: [
        { time: 0, outEase: { speed: 0, influence: 70 } },
        { time: 1, outEase: { speed: 42, influence: 55 } },
      ],
    }]);
    assert.ok(!res.error, res.error && res.error.message);
    assert.deepStrictEqual(e.keys.map((k) => k.time), [0, 1.5, 2]);
    assert.strictEqual(e.keys[0].outEase[0].influence, 70);
    assert.strictEqual(e.keys[1].outEase[0].speed, 42);
    assert.strictEqual(e.keys[1].outEase[0].influence, 55);
  }
  // P2-1 negative zero-write checks: write followed by roving/new key or approximate fixed key.
  {
    const e = makeRovingPosEnv([
      { time: 0, value: [0, 0, 0], roving: false },
      { time: 1, value: [100, 0, 0], roving: true },
      { time: 2, value: [200, 0, 0], roving: false },
    ]);
    const snapshot = JSON.stringify(e.keys);
    for (const [label, batch] of [
      ["after_val_roving", [{ time: 2, value: [300, 0, 0] }, { time: 1, value: [150, 0, 0] }]],
      ["after_val_new", [{ time: 2, value: [300, 0, 0] }, { time: 1.5, value: [150, 0, 0] }]],
      ["after_val_approx_fixed", [{ time: 0, value: [10, 0, 0] }, { time: 2.00005, value: [300, 0, 0] }]],
    ]) {
      assert.match(dispatch(e.ctx, `p2_1_reject_${label}`, "layer", "setKeyframesWithOptions", [501, 101, {
        path: posPath, expectedProjectPath: expectedPath, keyframes: batch,
      }]).error.message, /roving/i, label);
      assert.strictEqual(JSON.stringify(e.keys), snapshot, label);
      assert.strictEqual(e.pos._getWriteCount(), 0, label);
    }
  }
  // P2-1 negative readback checks: no-op value write on roving key, dropped key, illegal fixed-key drift.
  for (const [label, onSet, pattern] of [
    ["noop_roving", function () {}, /value readback mismatch/i],
    ["drop_key", function (baseSet, keys, time, value) { baseSet.call(this, time, value); keys.splice(2, 1); }, /count mismatch/i],
    ["fixed_drift", function (baseSet, keys, time, value) { baseSet.call(this, time, value); keys[2].time = 2.25; }, /time mismatch/i],
  ]) {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
      ],
      { onSet },
    );
    const res = dispatch(e.ctx, `p2_1_rb_${label}`, "layer", "setKeyframesWithOptions", [501, 101, {
      path: posPath, expectedProjectPath: expectedPath, keyframes: [{ time: 1, value: [150, 0, 0] }],
    }]);
    assert.strictEqual(res.error && res.error.code, -32004, label);
    assert.match(res.error.message, pattern, label);
  }
  // P2-2: removing a fixed key beside a surviving roving key (crossing removed time & entering range).
  for (const [label, selector, newRovingTime] of [
    ["indices_cross", { indices: [3] }, 2.1],
    ["times_collide", { times: [2.0] }, 2.0],
    ["range_enter", { startTime: 1.8, endTime: 2.2 }, 1.9],
  ]) {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
        { time: 3, value: [300, 0, 0], roving: false },
      ],
      {
        onRemove(baseRemove, keys, index) {
          baseRemove.call(this, index);
          keys[1].time = newRovingTime;
        },
      },
    );
    const res = dispatch(e.ctx, `p2_2_${label}`, "layer", "removeKeyframes", [501, 101, {
      path: posPath, expectedProjectPath: expectedPath, ...selector,
    }]);
    assert.ok(!res.error, `${label}: ${res.error && res.error.message}`);
    assert.strictEqual(res.result.removedCount, 1, label);
    assert.strictEqual(res.result.remainingCount, 3, label);
    assert.deepStrictEqual(normalizeVmValue(res.result.retimedRemainingKeys), [
      { index: 2, previousTime: 1, time: newRovingTime },
    ], label);
    assert.deepStrictEqual(res.result.remainingKeyframes.map((k) => k.time), [0, newRovingTime, 3], label);
    assert.deepStrictEqual(normalizeVmValue(res.result.remainingKeyframes[1].value), [100, 0, 0], label);
  }
  // P2-2: 3-key remove tail key, interior roving key retimes cleanly.
  {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
      ],
      {
        onRemove(baseRemove, keys, index) {
          baseRemove.call(this, index);
          keys[1].time = 1.1;
        },
      },
    );
    const res = dispatch(e.ctx, "p2_2_tail_remove", "layer", "removeKeyframes", [501, 101, {
      path: posPath, indices: [3], expectedProjectPath: expectedPath,
    }]);
    assert.ok(!res.error, res.error && res.error.message);
    assert.deepStrictEqual(normalizeVmValue(res.result.retimedRemainingKeys), [
      { index: 2, previousTime: 1, time: 1.1 },
    ]);
  }
  // P2-2 negative/control: fixed-key drift fails; roving surviving value corruption fails; empty range stays 0 undo.
  {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: false },
        { time: 2, value: [200, 0, 0], roving: false },
      ],
      {
        onRemove(baseRemove, keys, index) {
          baseRemove.call(this, index);
          keys[1].time = 1.1;
        },
      },
    );
    assert.match(dispatch(e.ctx, "p2_2_fixed_drift", "layer", "removeKeyframes", [501, 101, {
      path: posPath, indices: [3], expectedProjectPath: expectedPath,
    }]).error.message, /remaining keyframe time mismatch/i);
  }
  {
    const e = makeRovingPosEnv(
      [
        { time: 0, value: [0, 0, 0], roving: false },
        { time: 1, value: [100, 0, 0], roving: true },
        { time: 2, value: [200, 0, 0], roving: false },
        { time: 3, value: [300, 0, 0], roving: false },
      ],
      {
        onRemove(baseRemove, keys, index) {
          baseRemove.call(this, index);
          keys[1].time = 2.1;
          keys[1].value = [999, 0, 0];
        },
      },
    );
    assert.match(dispatch(e.ctx, "p2_2_roving_bad_val", "layer", "removeKeyframes", [501, 101, {
      path: posPath, indices: [3], expectedProjectPath: expectedPath,
    }]).error.message, /remaining keyframe value mismatch/i);
  }
  {
    const e = makeRovingPosEnv([
      { time: 0, value: [0, 0, 0], roving: false },
      { time: 1, value: [100, 0, 0], roving: true },
      { time: 2, value: [200, 0, 0], roving: false },
    ]);
    e.undoLog.length = 0;
    const emptyRes = dispatch(e.ctx, "p2_2_roving_empty_range", "layer", "removeKeyframes", [501, 101, {
      path: posPath, startTime: 5, endTime: 6, expectedProjectPath: expectedPath,
    }]).result;
    assert.strictEqual(emptyRes.removedCount, 0);
    assert.strictEqual(emptyRes.retimedRemainingKeys, undefined);
    assert.strictEqual(e.undoLog.length, 0);
  }

  // PR #191 Codex P2 (discussion_r5119584933): O(N log N) cached keyTime binary search on large protected batches.
  {
    const N = 6000;
    const e = makeEnv({ threeDLayer: true, separated: true });
    const param = e.props.blur1Param;
    param._keys.length = 0;
    const batch = [];
    for (let i = 0; i < N; i += 1) {
      const t = i / 24;
      param._keys.push({
        time: t,
        value: i % 100,
        inInterpolation: "LINEAR",
        outInterpolation: "LINEAR",
        inEase: [{ speed: 0, influence: 33.333 }],
        outEase: [{ speed: 0, influence: 33.333 }],
      });
      batch.push({ time: t, outInterpolation: i % 2 === 0 ? "HOLD" : "LINEAR" });
    }
    let keyTimeCalls = 0;
    const origKeyTime = param.keyTime;
    param.keyTime = function (idx) {
      keyTimeCalls += 1;
      return origKeyTime.call(this, idx);
    };
    const t0 = Date.now();
    const res = dispatch(e.ctx, "perf_6k_curve_only", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath,
      expectedProjectPath: expectedPath,
      keyframes: batch,
    }]);
    const elapsedMs = Date.now() - t0;
    assert.ok(!res.error, res.error && res.error.message);
    assert.strictEqual(param._keys[0].outInterpolation, "HOLD");
    assert.strictEqual(param._keys[1].outInterpolation, "LINEAR");
    assert.strictEqual(param._keys[N - 2].outInterpolation, "HOLD");
    assert.strictEqual(param._keys[N - 1].outInterpolation, "LINEAR");
    assert.ok(keyTimeCalls <= N * 2 + 500, `6k curve-only keyTimeCalls must stay O(N), got ${keyTimeCalls}`);
    assert.ok(elapsedMs < 5000, `6k curve-only must finish well under 30s timeout, got ${elapsedMs}ms`);
  }
  {
    const N = 6000;
    const e = makeEnv({ threeDLayer: true, separated: true });
    const param = e.props.blur1Param;
    param._keys.length = 0;
    const batch = [];
    for (let i = 0; i < N; i += 1) {
      const t = i / 24;
      param._keys.push({
        time: t,
        value: 1,
        inInterpolation: "LINEAR",
        outInterpolation: "LINEAR",
        inEase: [{ speed: 0, influence: 33.333 }],
        outEase: [{ speed: 0, influence: 33.333 }],
      });
      batch.push({ time: t, value: (i % 50) + 2, outInterpolation: "HOLD" });
    }
    let keyTimeCalls = 0;
    const origKeyTime = param.keyTime;
    param.keyTime = function (idx) {
      keyTimeCalls += 1;
      return origKeyTime.call(this, idx);
    };
    const t0 = Date.now();
    const res = dispatch(e.ctx, "perf_6k_val_curve", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath,
      expectedProjectPath: expectedPath,
      keyframes: batch,
    }]);
    const elapsedMs = Date.now() - t0;
    assert.ok(!res.error, res.error && res.error.message);
    assert.strictEqual(param._keys[0].value, 2);
    assert.strictEqual(param._keys[0].outInterpolation, "HOLD");
    assert.strictEqual(param._keys[N - 1].value, ((N - 1) % 50) + 2);
    assert.strictEqual(param._keys[N - 1].outInterpolation, "HOLD");
    assert.ok(keyTimeCalls <= N * 3 + 500, `6k value+curve keyTimeCalls must stay O(N), got ${keyTimeCalls}`);
    assert.ok(elapsedMs < 5000, `6k value+curve must finish well under 30s timeout, got ${elapsedMs}ms`);
  }
  // Ambiguity, exact tolerance boundary, and non-increasing host times preflight zero-write checks.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param._keys.push(
      { time: 0, value: 10, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 0.00015, value: 20, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 1.0, value: 30, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
    );
    e.undoLog.length = 0;
    const ambigRes = dispatch(e.ctx, "bsearch_ambig", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 0.000075, outInterpolation: "HOLD" }],
    }]);
    assert.match(ambigRes.error.message, /Ambiguous keyframe time/i);
    assert.strictEqual(e.props.blur1Param._getWriteCount(), 0);
    assert.strictEqual(e.undoLog.length, 0);

    const exactTolOk = dispatch(e.ctx, "bsearch_tol_ok", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 1.0 + 1e-4, outInterpolation: "HOLD" }],
    }]);
    assert.ok(!exactTolOk.error, exactTolOk.error && exactTolOk.error.message);
    assert.strictEqual(e.props.blur1Param._keys[2].outInterpolation, "HOLD");

    e.undoLog.length = 0;
    const exactTolMiss = dispatch(e.ctx, "bsearch_tol_miss", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 1.0 + 1.0001e-4, outInterpolation: "LINEAR" }],
    }]);
    assert.match(exactTolMiss.error.message, /Unable to locate keyframe/i);
    assert.strictEqual(e.props.blur1Param._keys[2].outInterpolation, "HOLD");
    assert.strictEqual(e.undoLog.length, 0);
  }
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param._keys.push(
      { time: 1.0, value: 10, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 0.5, value: 20, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
    );
    e.undoLog.length = 0;
    const unsortRes = dispatch(e.ctx, "bsearch_unsorted_host", "layer", "setKeyframesWithOptions", [501, 101, {
      path: blurPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 1.0, outInterpolation: "HOLD" }],
    }]);
    assert.match(unsortRes.error.message, /not strictly increasing/i);
    assert.strictEqual(e.props.blur1Param._getWriteCount(), 0);
    assert.strictEqual(e.undoLog.length, 0);
  }

  // PR #191 Codex P2 (discussion_r5119648244): O(N + M) minPositiveGap & O(M log N) removeKeyframes times selector.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    const bruteGap = (a, b) => {
      let minGap = 0;
      for (let i = 1; i < a.length; i += 1) {
        const d = Math.abs(a[i] - a[i - 1]);
        if (d > 0 && (minGap === 0 || d < minGap)) minGap = d;
      }
      if (b && b.length > 0) {
        for (let i = 0; i < a.length; i += 1) {
          for (let j = 0; j < b.length; j += 1) {
            const d = Math.abs(a[i] - b[j]);
            if (d > 0 && (minGap === 0 || d < minGap)) minGap = d;
          }
        }
      }
      return minGap;
    };
    for (const [a, b] of [
      [[], []],
      [[1], []],
      [[1], [1]],
      [[1], [2.5]],
      [[1, 5], [2, 3]],
      [[1, 5], [1, 4]],
      [[1, 1.0001], [1.0001]],
      [[0, 2, 4, 6], [1.25, 2.001, 5.5]],
      [[0, 0.5, 1, 2], [0.25, 0.75, 1.5, 3]],
    ]) {
      assert.strictEqual(
        e.ctx.adobepyAfterEffectsMinPositiveGap(a, b),
        bruteGap(a, b),
        `minPositiveGap mismatch for ${JSON.stringify(a)} / ${JSON.stringify(b)}`,
      );
    }

    // 24,000 keys range removal of 12,000 keys (Codex reproduction scenario).
    const param = e.props.blur1Param;
    param._keys.length = 0;
    for (let i = 0; i < 24000; i += 1) {
      param._keys.push({
        time: i / 24,
        value: i % 100,
        inInterpolation: "LINEAR",
        outInterpolation: "LINEAR",
        inEase: [{ speed: 0, influence: 33.333 }],
        outEase: [{ speed: 0, influence: 33.333 }],
      });
    }
    const t0Range = Date.now();
    const rmRangeRes = dispatch(e.ctx, "perf_24k_rm_range", "layer", "removeKeyframes", [501, 101, {
      path: blurPath,
      startTime: 12000 / 24,
      endTime: 23999 / 24,
      expectedProjectPath: expectedPath,
    }]);
    const rangeElapsedMs = Date.now() - t0Range;
    assert.ok(!rmRangeRes.error, rmRangeRes.error && rmRangeRes.error.message);
    assert.strictEqual(rmRangeRes.result.removedCount, 12000);
    assert.strictEqual(rmRangeRes.result.remainingCount, 12000);
    assert.ok(rangeElapsedMs < 5000, `24k range removal must finish well under 30s timeout, got ${rangeElapsedMs}ms`);

    // 12,000 keys times removal of 6,000 keys.
    const rmTimes = [];
    for (let i = 6000; i < 12000; i += 1) rmTimes.push(i / 24);
    const t0Times = Date.now();
    const rmTimesRes = dispatch(e.ctx, "perf_12k_rm_times", "layer", "removeKeyframes", [501, 101, {
      path: blurPath,
      times: rmTimes,
      expectedProjectPath: expectedPath,
    }]);
    const timesElapsedMs = Date.now() - t0Times;
    assert.ok(!rmTimesRes.error, rmTimesRes.error && rmTimesRes.error.message);
    assert.strictEqual(rmTimesRes.result.removedCount, 6000);
    assert.strictEqual(rmTimesRes.result.remainingCount, 6000);
    assert.ok(timesElapsedMs < 5000, `12k times removal must finish well under 30s timeout, got ${timesElapsedMs}ms`);
  }
  // removeKeyframes rejects non-increasing host keyTimes preflight with zero deletes and zero undo groups.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    e.props.blur1Param._keys.push(
      { time: 1.0, value: 10, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
      { time: 0.5, value: 20, inInterpolation: "LINEAR", outInterpolation: "LINEAR", inEase: [{ speed: 0, influence: 33.333 }], outEase: [{ speed: 0, influence: 33.333 }] },
    );
    e.undoLog.length = 0;
    const unsortRm = dispatch(e.ctx, "rm_unsorted_host", "layer", "removeKeyframes", [501, 101, {
      path: blurPath,
      times: [1.0],
      expectedProjectPath: expectedPath,
    }]);
    assert.match(unsortRm.error.message, /not strictly increasing/i);
    assert.strictEqual(e.props.blur1Param._removeCalls.length, 0);
    assert.strictEqual(e.undoLog.length, 0);
  }

  // PR #191 Codex P2 (discussion_r5119719135): empty ease arrays on HOLD-only properties are treated as absent on write.
  {
    const e = makeEnv({ threeDLayer: true, separated: true });
    const seedCb = dispatch(e.ctx, "hold_rt_seed", "layer", "setKeyframesWithOptions", [501, 101, {
      path: cbPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 0 }, { time: 1, value: 1 }],
    }]);
    assert.ok(!seedCb.error, seedCb.error && seedCb.error.message);

    const readCb = dispatch(e.ctx, "hold_rt_get", "layer", "getKeyframes", [501, 101, cbPath]).result;
    assert.strictEqual(readCb.length, 2);
    assert.strictEqual(readCb[0].inInterpolation, "HOLD");
    assert.strictEqual(readCb[0].outInterpolation, "HOLD");
    assert.deepStrictEqual(normalizeVmValue(readCb[0].inEase), []);
    assert.deepStrictEqual(normalizeVmValue(readCb[0].outEase), []);

    // Replay returned keyframe objects verbatim after changing only value (no metadata stripped).
    const replayPayload = readCb.map((item, idx) => ({ ...item, value: idx === 0 ? 1 : 0 }));
    e.undoLog.length = 0;
    const replayRes = dispatch(e.ctx, "hold_rt_set", "layer", "setKeyframesWithOptions", [501, 101, {
      path: cbPath,
      expectedProjectPath: expectedPath,
      undoName: "Replay hold keys",
      keyframes: replayPayload,
    }]);
    assert.ok(!replayRes.error, replayRes.error && replayRes.error.message);
    assert.deepStrictEqual(e.undoLog, [["begin", "Replay hold keys"], ["end"]]);
    const afterReplay = dispatch(e.ctx, "hold_rt_get2", "layer", "getKeyframes", [501, 101, cbPath]).result;
    assert.deepStrictEqual(afterReplay.map((k) => k.value), [1, 0]);
    assert.strictEqual(afterReplay[0].inInterpolation, "HOLD");
    assert.strictEqual(afterReplay[0].outInterpolation, "HOLD");
    assert.deepStrictEqual(normalizeVmValue(afterReplay[0].inEase), []);
    assert.deepStrictEqual(normalizeVmValue(afterReplay[0].outEase), []);

    // Also allow replaying remainingKeyframes from removeKeyframes after modifying value.
    const rmCb = dispatch(e.ctx, "hold_rt_rm", "layer", "removeKeyframes", [501, 101, {
      path: cbPath,
      indices: [2],
      expectedProjectPath: expectedPath,
    }]);
    assert.ok(!rmCb.error, rmCb.error && rmCb.error.message);
    assert.strictEqual(rmCb.result.remainingKeyframes.length, 1);
    const replayRemaining = rmCb.result.remainingKeyframes.map((item) => ({ ...item, value: 0 }));
    const replayRmRes = dispatch(e.ctx, "hold_rt_rm_replay", "layer", "setKeyframesWithOptions", [501, 101, {
      path: cbPath,
      expectedProjectPath: expectedPath,
      keyframes: replayRemaining,
    }]);
    assert.ok(!replayRmRes.error, replayRmRes.error && replayRmRes.error.message);
    assert.strictEqual(dispatch(e.ctx, "hold_rt_rm_get", "layer", "getKeyframes", [501, 101, cbPath]).result[0].value, 0);

    // Snake-case empty ease arrays with value (no interpolation fields) also succeed on HOLD-only properties.
    const snakeRes = dispatch(e.ctx, "hold_rt_snake", "layer", "setKeyframesWithOptions", [501, 101, {
      path: cbPath,
      expectedProjectPath: expectedPath,
      keyframes: [{ time: 0, value: 1, in_ease: [], out_ease: [] }],
    }]);
    assert.ok(!snakeRes.error, snakeRes.error && snakeRes.error.message);
    assert.strictEqual(e.props.checkboxParam._keys[0].value, 1);

    // Negative controls: zero writes and zero undo groups.
    const writesBefore = e.props.checkboxParam._getWriteCount();
    const cbSnapshot = JSON.stringify(e.props.checkboxParam._keys);
    e.undoLog.length = 0;

    for (const [label, entry, pattern] of [
      ["nonempty_arr", { time: 0, value: 0, inEase: [{ speed: 0, influence: 66 }] }, /ease|bezier/i],
      ["nonempty_obj", { time: 0, value: 0, outEase: { influence: 66 } }, /ease|bezier/i],
      ["empty_ease_only", { time: 0, inEase: [], outEase: [] }, /must specify value or curve options/i],
      ["dup_empty_ease", { time: 0, value: 0, inEase: [], in_ease: [] }, /Duplicate keyframe field/i],
    ]) {
      const bad = dispatch(e.ctx, `hold_neg_${label}`, "layer", "setKeyframesWithOptions", [501, 101, {
        path: cbPath,
        expectedProjectPath: expectedPath,
        keyframes: [entry],
      }]);
      assert.strictEqual(bad.error && bad.error.code, -32004, label);
      assert.match(bad.error.message, pattern, label);
    }
    assert.strictEqual(e.props.checkboxParam._getWriteCount(), writesBefore);
    assert.strictEqual(JSON.stringify(e.props.checkboxParam._keys), cbSnapshot);
    assert.strictEqual(e.undoLog.length, 0);

    // BEZIER-capable properties must still reject empty ease arrays preflight with zero writes and zero undo.
    const blurWritesBefore = e.props.blur1Param._getWriteCount();
    const scalePath = ["ADBE Transform Group", "ADBE Scale"];
    const scaleWritesBefore = e.props.scaleProp._getWriteCount();
    for (const [label, targetPath, val, dims] of [
      ["blur_empty_ease", blurPath, 10, 1],
      ["scale_empty_ease", scalePath, [100, 100, 100], 3],
    ]) {
      const bad = dispatch(e.ctx, `bezier_neg_${label}`, "layer", "setKeyframesWithOptions", [501, 101, {
        path: targetPath,
        expectedProjectPath: expectedPath,
        keyframes: [{ time: 0, value: val, inEase: [] }],
      }]);
      assert.strictEqual(bad.error && bad.error.code, -32004, label);
      assert.match(bad.error.message, new RegExp(`Expected ${dims} ease entry\\/entries.*got 0`), label);
    }
    assert.strictEqual(e.props.blur1Param._getWriteCount(), blurWritesBefore);
    assert.strictEqual(e.props.scaleProp._getWriteCount(), scaleWritesBefore);
    assert.strictEqual(e.undoLog.length, 0);
  }
}

function runCepPanel(bundle, context) {
  const panelRoot = path.dirname(path.dirname(bundle));
  const html = fs.readFileSync(path.join(panelRoot, "index.html"), "utf8");
  for (const script of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)) {
    const filename = script[1] ? path.join(panelRoot, script[1]) : "inline CEP bootstrap";
    vm.runInNewContext(script[1] ? fs.readFileSync(filename, "utf8") : script[2], context, { filename });
  }
}

function testAfterEffectsHostScriptsPureAscii() {
  const srcRel = "bridges/cep/after-effects/host/dispatcher.jsx";
  const wheelRel = "python/adobe/_bridges/cep/after-effects/host/dispatcher.jsx";
  const files = [
    srcRel,
    "bridges/cep/after-effects/dist/json.jsx",
    "bridges/cep/after-effects/dist/dom.jsx",
    wheelRel,
  ];
  for (const rel of files) {
    const abs = path.join(root, rel);
    assert.ok(fs.existsSync(abs), `missing AE host script: ${abs}`);
    const rawBytes = fs.readFileSync(abs);
    const nonAsciiIdx = rawBytes.findIndex((b) => b > 0x7f);
    assert.strictEqual(
      nonAsciiIdx,
      -1,
      `${rel} must remain pure ASCII for ExtendScript $.evalFile on non-UTF-8 Windows locales (found byte 0x${(rawBytes[nonAsciiIdx] || 0).toString(16)} at offset ${nonAsciiIdx})`,
    );
  }
  const srcNorm = fs.readFileSync(path.join(root, srcRel), "utf8").replace(/\r\n/g, "\n");
  const wheelNorm = fs.readFileSync(path.join(root, wheelRel), "utf8").replace(/\r\n/g, "\n");
  assert.strictEqual(srcNorm, wheelNorm, "wheel-staged AE dispatcher.jsx must match source dispatcher.jsx");
}

function testCepSystemPaths() {
  const source = fs.readFileSync(path.join(root, "bridges/cep/core/src/system-path.ts"), "utf8");
  const compiled = require("esbuild").transformSync(source, { loader: "ts", format: "cjs" }).code;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module });
  const normalize = module.exports.cepSystemPath;
  assert.strictEqual(normalize("file:///C:/Adobe%20CEP/bridge"), "C:/Adobe CEP/bridge");
  assert.strictEqual(normalize("file:///Users/test/Adobe%20CEP/bridge"), "/Users/test/Adobe CEP/bridge");
  assert.strictEqual(normalize("C:\\Adobe\\bridge\\"), "C:/Adobe/bridge");
  for (const value of [undefined, "relative/path", "file:///C:/bad%zz", "file:///C:/%2e%2e/bridge", "C:/bad\npath"]) {
    assert.strictEqual(normalize(value), undefined);
  }
}

function dispatch(context, id, namespace, method, args = [], options = undefined) {
  return JSON.parse(context.adobepyDispatch(JSON.stringify({ jsonrpc: "2.0", id, namespace, method, args, options })));
}

function normalizeVmValue(value) {
  if (Array.isArray(value)) return Array.from(value, normalizeVmValue);
  if (!value || typeof value !== "object") return value;
  const normalized = {};
  for (const key of Object.keys(value)) normalized[key] = normalizeVmValue(value[key]);
  return normalized;
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
