#!/usr/bin/env node
"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");

function waitForMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function loadPremiereBundle(premierepro) {
  const bundlePath = path.join(root, "bridges/uxp/premiere/dist/main.js");
  assert.ok(fs.existsSync(bundlePath), `missing Premiere UXP bundle: ${bundlePath}`);
  const sent = [];
  let socketInstance = null;

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.readyState = 0;
      socketInstance = this;
      setImmediate(() => {
        this.readyState = 1;
        this.emit("open", {});
      });
    }
    addEventListener(name, listener) {
      this.listeners[name] = this.listeners[name] || [];
      this.listeners[name].push(listener);
    }
    send(payload) {
      sent.push(JSON.parse(payload));
    }
    emit(name, event) {
      for (const listener of this.listeners[name] || []) listener(event);
    }
  }

  const context = {
    console,
    setImmediate,
    setTimeout,
    WebSocket: FakeWebSocket,
    __ADOBEPY_TOKEN: "test-token",
    crypto: { randomUUID: () => "11111111-2222-4333-8444-555555555555" },
    require(name) {
      if (name === "premierepro") return premierepro;
      if (name === "uxp") return { host: { version: "25.6.3" } };
      throw new Error(`missing test module: ${name}`);
    }
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(bundlePath, "utf8"), context, { filename: bundlePath });
  await waitForMicrotasks();
  assert.ok(socketInstance, "bundle did not open a WebSocket");
  return { sent, socket: socketInstance };
}

async function rpc(env, namespace, method, args = [], options = {}) {
  const id = `premiere_${namespace}_${method}_${env.sent.length}`;
  env.socket.emit("message", {
    data: JSON.stringify({
      type: "request",
      request: { jsonrpc: "2.0", id, host: "premiere", namespace, method, args, options }
    })
  });
  await waitForMicrotasks();
  return env.sent[env.sent.length - 1];
}

function okResult(message) {
  assert.strictEqual(message.type, "response", JSON.stringify(message));
  return message.response.result;
}

function errResult(message) {
  assert.strictEqual(message.type, "error", JSON.stringify(message));
  return message.error.error;
}

class FakePointF {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}

class FakeColor {
  constructor(red, green, blue, alpha = 255) {
    this.red = red;
    this.green = green;
    this.blue = blue;
    this.alpha = alpha;
  }
}

function makeParam({
  displayName,
  value,
  kind = "scalar",
  areKeyframesSupported = true,
  isTimeVarying = false,
  clamp = null
}) {
  let current = value;
  let tv = isTimeVarying;
  const param = {
    displayName,
    areKeyframesSupported: async () => areKeyframesSupported,
    isTimeVarying: () => tv,
    setTimeVaryingForTest: (v) => {
      tv = v;
    },
    getStartValue: async () => {
      if (kind === "color") return current;
      if (kind === "unknown") return { opaque: true };
      return { value: { value: current } };
    },
    createKeyframe: (input) => {
      if (kind === "point") {
        if (!(input instanceof FakePointF)) throw new Error("Illegal Parameter type");
        return { __kf: true, kind: "point", raw: [input.x, input.y] };
      }
      if (kind === "scalar") {
        if (typeof input !== typeof current) throw new Error("Illegal Parameter type");
        const frame = { __kf: true, kind: "scalar", raw: input, mode: 0 };
        frame.setTemporalInterpolationMode = async mode => { frame.mode = mode; return true; };
        frame.getTemporalInterpolationMode = async () => frame.mode;
        return frame;
      }
      throw new Error("Unsupported createKeyframe");
    },
    createSetValueAction: (kf, safeForPlayback) => {
      if (!kf || !kf.__kf || typeof safeForPlayback !== "boolean") {
        throw new Error("Illegal Parameter type");
      }
      return () => {
        if (tv) return; // Mirrors Premiere 25.6.3 silent no-op on animated params.
        current = clamp ? clamp(kf.raw) : kf.raw;
      };
    }
  };
  return param;
}

function makeComponent({ matchName, displayName, params }) {
  return {
    getMatchName: async () => matchName,
    getDisplayName: async () => displayName,
    getParamCount: () => params.length,
    getParam: (index) => params[index]
  };
}

function makeChain(initialComponents) {
  const components = [...initialComponents];
  return {
    components,
    getComponentCount: () => components.length,
    getComponentAtIndex: (index) => components[index],
    createAppendComponentAction: (comp) => () => {
      components.push(comp);
    },
    createInsertComponentAction: (comp, index) => () => {
      components.splice(index, 0, comp);
    },
    createRemoveComponentAction: (comp) => () => {
      const idx = components.indexOf(comp);
      if (idx >= 0) components.splice(idx, 1);
    }
  };
}

function tick(seconds) {
  return { seconds, ticks: String(Math.round(seconds * 254016000000)) };
}

function makeClip({ name, projectItemId, mediaPath, start, end, inPoint, outPoint, chain }) {
  const item = {
    getId: () => projectItemId,
    name,
    getMediaFilePath: async () => mediaPath
  };
  return {
    getName: async () => name,
    getProjectItem: async () => item,
    getStartTime: async () => tick(start),
    getEndTime: async () => tick(end),
    getInPoint: async () => tick(inPoint),
    getOutPoint: async () => tick(outPoint),
    getDuration: async () => tick(end - start),
    getSpeed: async () => 1,
    isSpeedReversed: async () => false,
    isDisabled: async () => false,
    getIsSelected: async () => false,
    getComponentChain: async () => chain
  };
}


function animate(param, isPoint = false) {
  const keys = new Map();
  param.getKeyframeListAsTickTimes = () => Array.from(keys.values(), k => k.position);
  param.getKeyframePtr = t => keys.get(t.ticks);
  param.getValueAtTime = async t => keys.get(t.ticks).value;
  param.createSetTimeVaryingAction = enabled => () => param.setTimeVaryingForTest(enabled);
  param.createAddKeyframeAction = k => () => {
    const key = { position: k.position, value: { value: k.raw }, mode: k.mode ?? 0 };
    if (!isPoint) key.getTemporalInterpolationMode = async () => key.mode;
    keys.set(k.position.ticks, key);
  };
  param.createSetInterpolationAtKeyframeAction = (t, mode) => () => { keys.get(t.ticks).mode = mode; };
  param.createRemoveKeyframeAction = t => () => { keys.delete(t.ticks); };
  return keys;
}

async function testKeyframes({ env, project, vTrack, vSnap, aSnap, videoChain, audioChain, transactions, premierepro }) {
  const opacity = videoChain.components[0].getParam(0);
  const keys = animate(opacity);
  const scope = { guid: project.guid, path: project.path };
  const target = { componentIndex: 0, paramIndex: 0, expectedMatchName: "AE.ADBE Opacity",
    expectedParamDisplayName: opacity.displayName };
  const call = (method, spec, clip = vSnap, expected = scope, options = {}) =>
    rpc(env, "keyframe", method, ["seq-1", clip, spec, expected], options);
  const list = () => call("list", { componentIndex: 0, paramIndex: 0 });
  const first = "381024000000", last = "889056000000";
  const add = { ...target, enableTimeVarying: true, keyframes: [
    { sourceTicks: first, value: 20 }, { sourceTicks: last, value: 80 }
  ] };
  const initial = okResult(await list());
  assert.deepStrictEqual(initial.keyframes, []);
  assert.strictEqual(initial.timeSpace, "source");
  const start = transactions();
  const batch = ["0", "711244800000", "1066867200000"].map((sourceTicks, i) =>
    ({ sourceTicks, value: i === 1 ? 100 : 0, interpolation: "hold" }));
  for (const keyframes of [batch, [batch[0], add.keyframes[1]], [add.keyframes[0], batch[1]]]) {
    const error = errResult(await call("set", { ...add, keyframes }));
    assert.match(error.message, /HOLD on a new key/);
    assert.strictEqual(transactions(), start);
    assert.deepStrictEqual(okResult(await list()), initial);
  }
  const rejects = [
    () => call("set", add, vSnap, { guid: "wrong" }),
    () => call("set", add, { ...vSnap, start: tick(3) }),
    () => call("set", { ...add, expectedMatchName: "wrong" }),
    () => call("set", { ...add, expectedParamDisplayName: "wrong" }),
    () => call("set", { ...add, paramIndex: -1 }),
    () => call("set", { ...add, enableTimeVarying: false }),
    () => call("set", { ...add, enableTimeVarying: "yes" }),
    () => call("set", { ...add, timeSpace: "sequence" }),
    () => call("set", { ...add, keyframes: [] }),
    () => call("set", { ...add, keyframes: [add.keyframes[0], add.keyframes[0]] }),
    () => call("set", { ...add, keyframes: [{ sourceTicks: first, value: false }] }),
    () => call("set", { ...add, keyframes: [{ sourceTicks: first, value: 3, interpolation: "time" }] }),
    () => call("remove", { ...target, sourceTicks: [first], sourceRange: [first, last] }),
    () => call("remove", { ...target, sourceRange: [last, first] }),
    () => call("remove", { ...target, sourceTicks: [first] }),
    ...[1.5, -1, "1.5", "-1", "02", "9223372036854775808"].map(sourceTicks =>
      () => call("set", { ...add, keyframes: [{ sourceTicks, value: 10 }] }))
  ];
  for (const bad of rejects) errResult(await bad());
  vTrack.isLocked = () => true;
  errResult(await call("set", add));
  delete vTrack.isLocked;
  const supported = opacity.areKeyframesSupported;
  opacity.areKeyframesSupported = async () => false;
  errResult(await call("set", add));
  opacity.areKeyframesSupported = supported;
  const lock = project.lockedAccess;
  project.lockedAccess = cb => lock(() => {
    const comps = videoChain.components;
    comps.reverse();
    try { cb(); } finally { comps.reverse(); }
  });
  errResult(await call("set", add));
  project.lockedAccess = lock;
  assert.strictEqual(transactions(), start);

  const made = okResult(await call("set", add));
  assert.strictEqual(transactions(), start + 1);
  assert.ok(made.committed && made.readbackConfirmed && made.isTimeVarying);
  assert.deepStrictEqual(made.keyframes.map(k => k.sourceTicks), [first, last]);
  assert.strictEqual(made.keyframes[0].interpolation, "linear");
  const edit = { ...target, keyframes: [{ sourceTicks: first, value: 45, interpolation: "hold" }] };
  assert.ok(okResult(await call("set", edit)).readbackConfirmed);
  assert.strictEqual(keys.size, 2);
  assert.strictEqual(keys.get(first).value.value, 45);
  assert.strictEqual(keys.get(first).mode, 4);
  assert.strictEqual(okResult(await call("set", edit)).committed, false);
  assert.strictEqual(transactions(), start + 2);
  assert.ok(okResult(await call("set", { ...target, keyframes: [{ sourceTicks: first, interpolation: "bezier" }] })).readbackConfirmed);
  assert.strictEqual(keys.get(first).mode, 5);
  assert.strictEqual(okResult(await list()).keyframes[0].interpolation, "bezier");

  const beforeRemove = transactions();
  const saved = okResult(await list());
  errResult(await call("set", { ...target, clearRange: ["0", last],
    keyframes: [{ sourceTicks: last, value: 60 }, batch[1]] }));
  assert.deepStrictEqual(okResult(await list()), saved);
  assert.strictEqual(transactions(), beforeRemove);
  errResult(await call("remove", { ...target, sourceTicks: [first], disableTimeVarying: true }));
  errResult(await call("remove", { ...target, sourceTicks: [first, "0"] }));
  errResult(await call("remove", { ...target, sourceTicks: [first, first] }));
  assert.strictEqual(transactions(), beforeRemove);
  const removed = okResult(await call("remove", { ...target, sourceRange: [first, last] }));
  assert.ok(removed.readbackConfirmed && removed.isTimeVarying);
  assert.deepStrictEqual(removed.keyframes.map(k => k.sourceTicks), [last]);
  const precise = "520732799999";
  const replace = okResult(await call("set", { ...target, clearRange: ["0", "900000000000"],
    keyframes: [{ sourceTicks: precise, value: 100, interpolation: "linear" }] }));
  assert.ok(replace.readbackConfirmed);
  assert.deepStrictEqual(replace.keyframes.map(k => k.sourceTicks), [precise]);
  assert.strictEqual(transactions(), beforeRemove + 2);
  const off = okResult(await call("remove", { ...target, sourceTicks: [precise], disableTimeVarying: true }));
  assert.ok(off.readbackConfirmed && !off.isTimeVarying && !off.keyframes.length);
  const point = videoChain.components[1].getParam(0);
  const pointKeys = animate(point, true);
  const placed = okResult(await call("set", { ...add, componentIndex: 1, expectedMatchName: "AE.ADBE Motion",
    expectedParamDisplayName: point.displayName, keyframes: [{ sourceTicks: first, value: [0.25, 0.75] }] }));
  assert.ok(placed.readbackConfirmed);
  assert.deepStrictEqual(placed.keyframes[0].value, [0.25, 0.75]);
  assert.strictEqual(placed.keyframes[0].interpolation, null);
  assert.strictEqual(placed.interpolationVerified, false);

  const level = audioChain.components[0].getParam(1);
  animate(level);
  const fade = { ...add, paramIndex: 1, expectedMatchName: "Internal Volume Stereo",
    expectedParamDisplayName: level.displayName,
    keyframes: [1,2,4,5].map((s,i) => ({ sourceTicks: tick(s).ticks, value: i === 0 || i === 3 ? 0 : 0.17782793939113617 })) };
  const beforeFade = transactions();
  const audio = okResult(await call("set", fade, aSnap));
  assert.ok(audio.readbackConfirmed && audio.keyframes.length === 4);
  assert.strictEqual(transactions(), beforeFade + 1);
  errResult(await call("set", { ...fade, keyframes: [{ sourceTicks: first, value: 2 }] }, aSnap));
  assert.strictEqual(transactions(), beforeFade + 1);

  const execute = project.executeTransaction;
  project.executeTransaction = () => true;
  errResult(await call("set", add));
  project.executeTransaction = cb => { execute(cb); };
  const unknown = errResult(await call("set", add));
  assert.match(unknown.message, /unknown/);
  assert.strictEqual(transactions(), beforeFade + 2);
  project.executeTransaction = cb => { execute(cb); keys.get(last).value.value = 42; return true; };
  const drift = okResult(await call("set", edit));
  assert.ok(drift.committed && !drift.readbackConfirmed);
  assert.strictEqual(transactions(), beforeFade + 3);
  project.executeTransaction = execute;

  const control = okResult(await list());
  assert.strictEqual(control.trackLocked, null);
  const tx = transactions();
  const makeTime = premierepro.TickTime.createWithTicks;
  premierepro.TickTime.createWithTicks = t => ({ ticks: String(BigInt(t) - 1n) });
  errResult(await call("set", { ...add, keyframes: [{ sourceTicks: precise, value: 30 }] }));
  premierepro.TickTime.createWithTicks = makeTime;
  const erase = opacity.createRemoveKeyframeAction;
  delete opacity.createRemoveKeyframeAction;
  errResult(await call("remove", { ...target, sourceTicks: [first] }));
  opacity.createRemoveKeyframeAction = erase;
  errResult(await call("set", add, vSnap, scope, {timeoutMs: 0}));
  assert.strictEqual(transactions(), tx);

  const getMode = keys.get(first).getTemporalInterpolationMode;
  delete keys.get(first).getTemporalInterpolationMode;
  errResult(await list());
  keys.get(first).getTemporalInterpolationMode = getMode;
  assert.strictEqual(transactions(), tx);

  const setPointMode = okResult(await call("set", { ...target, componentIndex: 1, expectedMatchName: "AE.ADBE Motion",
    expectedParamDisplayName: point.displayName, keyframes: [{sourceTicks: first, interpolation: "hold"}] }));
  assert.ok(setPointMode.committed && !setPointMode.readbackConfirmed && !setPointMode.interpolationVerified);
  project.executeTransaction = cb => { execute(cb); keys.get(first).value.value = 100; return true; };
  const clamped = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: first, value: 150 }] }));
  assert.ok(clamped.committed && !clamped.readbackConfirmed);
  assert.strictEqual(clamped.keyframes[0].value, 100);
  const readAt = opacity.getValueAtTime;
  project.executeTransaction = cb => { execute(cb); opacity.getValueAtTime = () => { throw new Error("readback lost"); }; return true; };
  const lost = okResult(await call("set", edit));
  assert.ok(lost.committed && !lost.readbackConfirmed);
  assert.match(lost.readbackWarnings[0], /readback lost/);
  opacity.getValueAtTime = readAt;
  project.executeTransaction = execute;
  assert.strictEqual(transactions(), tx + 3);
  project.lockedAccess = cb => lock(() => {
    vTrack.isLocked = () => true;
    try { cb(); } finally { delete vTrack.isLocked; }
  });
  errResult(await call("remove", { ...target, sourceTicks: [first] }));
  project.lockedAccess = lock;
  assert.strictEqual(transactions(), tx + 3);

  const beforeHold = transactions();
  const single = okResult(await call("set", { ...target, keyframes: [batch[1]] }));
  assert.ok(single.readbackConfirmed && keys.get(batch[1].sourceTicks).mode === 4);
  const modes = okResult(await call("set", { ...target,
    keyframes: [first, last].map(sourceTicks => ({ sourceTicks, interpolation: "hold" })) }));
  assert.ok(modes.readbackConfirmed && modes.keyframes.every(k => k.interpolation === "hold"));
  assert.strictEqual(transactions(), beforeHold + 2);

  // A time-based HOLD action constructed before a new tick exists can hit tick zero.
  const setAt = opacity.createSetInterpolationAtKeyframeAction;
  opacity.createSetInterpolationAtKeyframeAction = (t, mode) => {
    assert.ok(keys.has(t.ticks), "time-based interpolation must target an existing key");
    return setAt(t, mode);
  };
  const make = opacity.createKeyframe;
  const addKey = opacity.createAddKeyframeAction;
  const request = { ...add, keyframes: [{ sourceTicks: batch[1].sourceTicks, value: 0, interpolation: "hold" }] };
  keys.clear();
  opacity.setTimeVaryingForTest(false);
  const beforeNew = transactions();
  const created = okResult(await call("set", request));
  assert.ok(created.readbackConfirmed);
  assert.deepStrictEqual(created.keyframes, request.keyframes);
  assert.strictEqual(transactions(), beforeNew + 1);
  keys.clear();
  const linear = batch.map(k => ({ ...k, interpolation: "linear" }));
  const seed = linear.map(({ sourceTicks, value }) => ({ sourceTicks, value }));
  assert.ok(okResult(await call("set", { ...target, keyframes: seed })).readbackConfirmed);
  const insert = { sourceTicks: "762048000000", value: 100, interpolation: "hold" };
  const spec = { ...target, keyframes: [insert] };
  const prior = okResult(await list());
  for (const fault of [
    k => { delete k.setTemporalInterpolationMode; },
    k => { delete k.getTemporalInterpolationMode; },
    k => { k.setTemporalInterpolationMode = async () => false; },
    k => { k.getTemporalInterpolationMode = async () => 0; },
    k => { k.setTemporalInterpolationMode = async () => { throw Error("not supported"); }; },
    k => { k.setTemporalInterpolationMode = async () => { k.position = tick(0); k.mode = 4; return true; }; }
  ]) {
    opacity.createKeyframe = v => { const k = make(v); fault(k); return k; };
    errResult(await call("set", { ...spec, clearRange: ["0", last] }));
    assert.strictEqual(transactions(), beforeNew + 2);
    assert.deepStrictEqual(okResult(await list()), prior);
  }
  opacity.createKeyframe = make;
  const inserted = okResult(await call("set", spec));
  assert.ok(inserted.readbackConfirmed);
  assert.deepStrictEqual(inserted.keyframes, [...linear.slice(0, 2), insert, linear[2]]);
  assert.strictEqual(transactions(), beforeNew + 3);
  // Simulate a successful detached setter whose mode is discarded on insertion.
  opacity.createAddKeyframeAction = k => addKey({ ...k, mode: 0 });
  const dropped = okResult(await call("set", { ...target, keyframes: [{ ...insert, sourceTicks: "345" }] }));
  assert.ok(dropped.committed && !dropped.readbackConfirmed && dropped.readbackWarnings.length);
  assert.strictEqual(transactions(), beforeNew + 4);
  opacity.createAddKeyframeAction = addKey;
  opacity.createSetInterpolationAtKeyframeAction = setAt;

  // Value-only updates on existing scalar keys must preserve their prior interpolation mode
  // via the detached keyframe object (never combining add + setInterpolation in one transaction,
  // which reverts updated values on Premiere 25.6.3).
  keys.clear();
  opacity.setTimeVaryingForTest(true);
  const tHold = "0", tBezier = "711244800000", tLinear = "1066867200000";
  const seedMixed = [
    { sourceTicks: tHold, value: 10 },
    { sourceTicks: tBezier, value: 20 },
    { sourceTicks: tLinear, value: 30 }
  ];
  assert.ok(okResult(await call("set", { ...target, keyframes: seedMixed })).readbackConfirmed);
  assert.ok(okResult(await call("set", { ...target, keyframes: [
    { sourceTicks: tHold, interpolation: "hold" },
    { sourceTicks: tBezier, interpolation: "bezier" }
  ] })).readbackConfirmed);
  let scalarInterpCalls = 0;
  opacity.createSetInterpolationAtKeyframeAction = (...args) => { scalarInterpCalls++; return setAt(...args); };
  const beforePreserve = transactions();
  const holdValOnly = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tHold, value: 45 }] }));
  assert.ok(holdValOnly.committed && holdValOnly.readbackConfirmed);
  assert.strictEqual(keys.get(tHold).value.value, 45);
  assert.strictEqual(keys.get(tHold).mode, 4);
  assert.strictEqual(transactions(), beforePreserve + 1);
  assert.strictEqual(scalarInterpCalls, 0);
  // Idempotent value-only update on HOLD does zero work.
  const holdIdem = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tHold, value: 45 }] }));
  assert.strictEqual(holdIdem.committed, false);
  assert.strictEqual(holdIdem.readbackConfirmed, true);
  assert.strictEqual(transactions(), beforePreserve + 1);
  assert.strictEqual(scalarInterpCalls, 0);
  // Bezier & linear value-only updates preserve mode via detached add only.
  const bezValOnly = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tBezier, value: 55 }] }));
  assert.ok(bezValOnly.committed && bezValOnly.readbackConfirmed);
  assert.strictEqual(keys.get(tBezier).value.value, 55);
  assert.strictEqual(keys.get(tBezier).mode, 5);
  const linValOnly = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tLinear, value: 65 }] }));
  assert.ok(linValOnly.committed && linValOnly.readbackConfirmed);
  assert.strictEqual(keys.get(tLinear).value.value, 65);
  assert.strictEqual(keys.get(tLinear).mode, 0);
  assert.strictEqual(scalarInterpCalls, 0);
  // Multi-key value-only batch on existing HOLD + BEZIER keys succeeds in one transaction (not rejected as new HOLD).
  const batchPreserve = okResult(await call("set", { ...target, keyframes: [
    { sourceTicks: tHold, value: 46 },
    { sourceTicks: tBezier, value: 56 }
  ] }));
  assert.ok(batchPreserve.committed && batchPreserve.readbackConfirmed);
  assert.strictEqual(keys.get(tHold).mode, 4);
  assert.strictEqual(keys.get(tBezier).mode, 5);
  assert.strictEqual(transactions(), beforePreserve + 4);
  assert.strictEqual(scalarInterpCalls, 0);
  // Explicit value + mode changes on existing scalar keys also use detached add only.
  const valAndMode = okResult(await call("set", { ...target, keyframes: [
    { sourceTicks: tHold, value: 48, interpolation: "bezier" },
    { sourceTicks: tBezier, value: 58, interpolation: "hold" }
  ] }));
  assert.ok(valAndMode.committed && valAndMode.readbackConfirmed);
  assert.strictEqual(keys.get(tHold).value.value, 48);
  assert.strictEqual(keys.get(tHold).mode, 5);
  assert.strictEqual(keys.get(tBezier).value.value, 58);
  assert.strictEqual(keys.get(tBezier).mode, 4);
  assert.strictEqual(scalarInterpCalls, 0);
  // Explicit mode-only changes on existing keys remain supported and use createSetInterpolationAtKeyframeAction.
  const holdToBez = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tHold, interpolation: "hold" }] }));
  assert.ok(holdToBez.committed && holdToBez.readbackConfirmed && keys.get(tHold).mode === 4);
  const bezToLin = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tBezier, interpolation: "linear" }] }));
  assert.ok(bezToLin.committed && bezToLin.readbackConfirmed && keys.get(tBezier).mode === 0);
  assert.strictEqual(scalarInterpCalls, 2);
  // Detached setter/getter failure on HOLD value-only update fails before transaction (zero write).
  const beforeMissing = transactions();
  for (const fault of [
    k => { delete k.setTemporalInterpolationMode; },
    k => { delete k.getTemporalInterpolationMode; },
    k => { k.setTemporalInterpolationMode = async () => false; },
    k => { k.getTemporalInterpolationMode = async () => 0; }
  ]) {
    opacity.createKeyframe = v => { const k = make(v); fault(k); return k; };
    const detFail = errResult(await call("set", { ...target, keyframes: [{ sourceTicks: tHold, value: 77 }] }));
    assert.strictEqual(detFail.code, -32004);
    assert.strictEqual(transactions(), beforeMissing);
    assert.strictEqual(keys.get(tHold).value.value, 48);
    assert.strictEqual(keys.get(tHold).mode, 4);
  }
  opacity.createKeyframe = make;
  // Missing createSetInterpolationAtKeyframeAction still fails before transaction for mode-only edits.
  delete opacity.createSetInterpolationAtKeyframeAction;
  const modeOnlyFail = errResult(await call("set", { ...target, keyframes: [{ sourceTicks: tHold, interpolation: "bezier" }] }));
  assert.strictEqual(modeOnlyFail.code, -32004);
  assert.strictEqual(transactions(), beforeMissing);
  assert.strictEqual(keys.get(tHold).mode, 4);
  opacity.createSetInterpolationAtKeyframeAction = setAt;
  // Existing keys whose interpolation reads as null (PointF or unrecognized scalar modes)
  // must reject value-only value changes before the transaction instead of silently resetting mode.
  const pointTarget = { ...target, componentIndex: 1, expectedMatchName: "AE.ADBE Motion",
    expectedParamDisplayName: point.displayName };
  const pointSecond = "1066867200000";
  const seededSecond = okResult(await call("set", { ...pointTarget, keyframes: [{ sourceTicks: pointSecond, value: [0.8, 0.8] }] }));
  assert.ok(seededSecond.readbackConfirmed);
  let pointInterpCalls = 0;
  const origPointInterp = point.createSetInterpolationAtKeyframeAction;
  point.createSetInterpolationAtKeyframeAction = (...args) => { pointInterpCalls++; return origPointInterp(...args); };
  for (const hiddenMode of [4, 5]) {
    pointKeys.get(first).mode = hiddenMode;
    const beforePointReject = transactions();
    const rejPoint = errResult(await call("set", { ...pointTarget, clearRange: [pointSecond, "1500000000000"],
      keyframes: [{ sourceTicks: first, value: [0.4, 0.6] }] }));
    assert.strictEqual(rejPoint.code, -32004);
    assert.strictEqual(transactions(), beforePointReject);
    assert.strictEqual(pointInterpCalls, 0);
    assert.deepStrictEqual(pointKeys.get(first).value.value, [0.25, 0.75]);
    assert.strictEqual(pointKeys.get(first).mode, hiddenMode);
    assert.ok(pointKeys.has(pointSecond));
    // Idempotent same-value update without interpolation still succeeds as a zero-write no-op.
    const pointIdem = okResult(await call("set", { ...pointTarget, keyframes: [{ sourceTicks: first, value: [0.25, 0.75] }] }));
    assert.strictEqual(pointIdem.committed, false);
    assert.strictEqual(pointIdem.readbackConfirmed, true);
    assert.strictEqual(transactions(), beforePointReject);
    assert.strictEqual(pointInterpCalls, 0);
    assert.strictEqual(pointKeys.get(first).mode, hiddenMode);
  }
  // Explicit interpolation with value change on PointF keeps the existing unverifiedMode contract.
  pointKeys.get(first).mode = 4;
  const beforePointExplicit = transactions();
  const pointExplicit = okResult(await call("set", { ...pointTarget,
    keyframes: [{ sourceTicks: first, value: [0.4, 0.6], interpolation: "bezier" }] }));
  assert.ok(pointExplicit.committed && !pointExplicit.readbackConfirmed && !pointExplicit.interpolationVerified);
  assert.strictEqual(transactions(), beforePointExplicit + 1);
  assert.strictEqual(pointInterpCalls, 1);
  assert.deepStrictEqual(pointKeys.get(first).value.value, [0.4, 0.6]);
  assert.strictEqual(pointKeys.get(first).mode, 5);
  // Creating a new non-zero PointF HOLD key must still fail before the transaction
  // because PointKeyframe lacks detached interpolation getter/setter methods (no add+setInterp fallback).
  const pointNewHoldTick = "762048000000";
  const beforePointNewHold = transactions();
  const pointNewHoldRej = errResult(await call("set", { ...pointTarget,
    clearRange: [pointSecond, "1500000000000"],
    keyframes: [{ sourceTicks: pointNewHoldTick, value: [0.6, 0.4], interpolation: "hold" }] }));
  assert.strictEqual(pointNewHoldRej.code, -32004);
  assert.strictEqual(transactions(), beforePointNewHold);
  assert.strictEqual(pointInterpCalls, 1);
  assert.strictEqual(pointKeys.has(pointNewHoldTick), false);
  assert.deepStrictEqual(pointKeys.get(first).value.value, [0.4, 0.6]);
  assert.strictEqual(pointKeys.get(first).mode, 5);
  assert.ok(pointKeys.has(pointSecond));
  point.createSetInterpolationAtKeyframeAction = origPointInterp;

  // Existing scalar key with an unrecognized native interpolation mode (e.g. TIME = 6)
  // reads as null and must also reject value-only value changes before the transaction.
  keys.get(tHold).mode = 6;
  const timeList = okResult(await list());
  const timeFrame = timeList.keyframes.find(k => k.sourceTicks === tHold);
  assert.strictEqual(timeFrame.interpolation, null);
  assert.strictEqual(timeList.interpolationVerified, false);
  const beforeTimeReject = transactions();
  const timeRej = errResult(await call("set", { ...target, clearRange: [tLinear, "1500000000000"],
    keyframes: [{ sourceTicks: tHold, value: 99 }] }));
  assert.strictEqual(timeRej.code, -32004);
  assert.strictEqual(transactions(), beforeTimeReject);
  assert.strictEqual(keys.get(tHold).value.value, 48);
  assert.strictEqual(keys.get(tHold).mode, 6);
  assert.ok(keys.has(tLinear));
  // Idempotent same-value update on unknown scalar mode stays a zero-write no-op.
  const timeIdem = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: tHold, value: 48 }] }));
  assert.strictEqual(timeIdem.committed, false);
  assert.strictEqual(timeIdem.readbackConfirmed, true);
  assert.strictEqual(transactions(), beforeTimeReject);
  assert.strictEqual(keys.get(tHold).mode, 6);
  // Explicit interpolation on unknown scalar mode updates value via detached add only and confirms readback.
  let timeInterpCalls = 0;
  opacity.createSetInterpolationAtKeyframeAction = (...args) => { timeInterpCalls++; return setAt(...args); };
  const timeExplicit = okResult(await call("set", { ...target,
    keyframes: [{ sourceTicks: tHold, value: 52, interpolation: "hold" }] }));
  assert.ok(timeExplicit.committed && timeExplicit.readbackConfirmed);
  assert.strictEqual(keys.get(tHold).value.value, 52);
  assert.strictEqual(keys.get(tHold).mode, 4);
  assert.strictEqual(timeInterpCalls, 0);
  opacity.createSetInterpolationAtKeyframeAction = setAt;

  // Enforce the bridge collection limit (10,000) on the final planned curve size.
  keys.clear();
  opacity.setTimeVaryingForTest(true);
  for (let i = 0; i < 10000; i++) {
    const t = String(i);
    keys.set(t, { position: { ticks: t }, value: { value: 50 }, mode: 0, getTemporalInterpolationMode: async () => 0 });
  }
  const beforeLimit = transactions();
  const overLimit = errResult(await call("set", { ...target, keyframes: [{ sourceTicks: "10000", value: 80 }] }));
  assert.strictEqual(overLimit.code, -32004);
  assert.strictEqual(transactions(), beforeLimit);
  assert.strictEqual(keys.size, 10000);
  assert.strictEqual(keys.has("10000"), false);
  // Updating an existing tick at the limit keeps size at 10,000 and succeeds.
  const sameLimit = okResult(await call("set", { ...target, keyframes: [{ sourceTicks: "9999", value: 80 }] }));
  assert.ok(sameLimit.committed && sameLimit.readbackConfirmed);
  assert.strictEqual(keys.size, 10000);
  assert.strictEqual(keys.get("9999").value.value, 80);
  assert.strictEqual(transactions(), beforeLimit + 1);
  // Adding one new tick while clearRange removes one existing tick stays at 10,000 and succeeds.
  const replacedLimit = okResult(await call("set", { ...target, clearRange: ["0", "1"],
    keyframes: [{ sourceTicks: "10000", value: 90 }] }));
  assert.ok(replacedLimit.committed && replacedLimit.readbackConfirmed);
  assert.strictEqual(keys.size, 10000);
  assert.strictEqual(keys.has("0"), false);
  assert.strictEqual(keys.get("10000").value.value, 90);
  assert.strictEqual(transactions(), beforeLimit + 2);

  console.log("Premiere keyframe bridge tests passed");
}

async function runTests(onlyKeys = false) {
  const videoChain = makeChain([
    makeComponent({
      matchName: "AE.ADBE Opacity",
      displayName: "不透明度",
      params: [
        makeParam({ displayName: "不透明度", value: 100, clamp: (v) => Math.max(0, Math.min(100, v)) }),
        makeParam({ displayName: "混合模式", value: 18 }),
        makeParam({ displayName: "混合模式", value: 0 })
      ]
    }),
    makeComponent({
      matchName: "AE.ADBE Motion",
      displayName: "运动",
      params: [
        makeParam({ displayName: "位置", value: [0.5, 0.5], kind: "point" }),
        makeParam({ displayName: "缩放", value: 100 }),
        makeParam({ displayName: " ", value: true }),
        makeParam({ displayName: "标签", value: "static" }),
        makeParam({ displayName: "颜色", value: new FakeColor(10, 20, 30, 255), kind: "color" })
      ]
    })
  ]);

  const audioChain = makeChain([
    makeComponent({
      matchName: "Internal Volume Stereo",
      displayName: "音量",
      params: [
        makeParam({ displayName: "静音", value: false }),
        makeParam({ displayName: "级别", value: 0.17782793939113617, clamp: (v) => Math.max(0, Math.min(1, v)) })
      ]
    }),
    makeComponent({
      matchName: "Internal Channel Volume Stereo",
      displayName: "通道音量",
      params: [
        makeParam({ displayName: "旁路", value: false }),
        makeParam({ displayName: "左侧", value: 0.17782793939113617 }),
        makeParam({ displayName: "", value: 0.17782793939113617 })
      ]
    })
  ]);

  const vClip = makeClip({
    name: "clip_a.mp4",
    projectItemId: "item-a",
    mediaPath: "D:/media/clip_a.mp4",
    start: 2,
    end: 6,
    inPoint: 1,
    outPoint: 5,
    chain: videoChain
  });
  const aClip = makeClip({
    name: "clip_a.mp4",
    projectItemId: "item-a",
    mediaPath: "D:/media/clip_a.mp4",
    start: 2,
    end: 6,
    inPoint: 1,
    outPoint: 5,
    chain: audioChain
  });

  const vTrack = { id: 0, name: "V1", getIndex: async () => 0, getTrackItems: async () => [vClip] };
  const aTrack = { id: 0, name: "A1", getIndex: async () => 0, getTrackItems: async () => [aClip] };
  const sequence = {
    guid: "seq-1",
    name: "AuditSeq",
    getEndTime: async () => tick(10),
    getTimebase: async () => "10584000000",
    getVideoTrackCount: async () => 1,
    getVideoTrack: async () => vTrack,
    getAudioTrackCount: async () => 1,
    getAudioTrack: async () => aTrack
  };

  let txCount = 0;
  const project = {
    guid: "proj-guid-1",
    name: "audit.prproj",
    path: "D:\\work\\audit.prproj",
    getSequences: async () => [sequence],
    getActiveSequence: async () => sequence,
    lockedAccess: (cb) => {
      cb();
      return true;
    },
    executeTransaction: (cb) => {
      txCount += 1;
      const actions = [];
      cb({
        addAction: (a) => {
          actions.push(a);
          return true;
        }
      });
      for (const a of actions) a();
      return true;
    }
  };

  const premierepro = {
    version: "25.6.3",
    Constants: { TrackItemType: { CLIP: 1, TRANSITION: 2 } },
    PointF: FakePointF,
    Color: FakeColor,
    Project: { getActiveProject: async () => project },
    VideoFilterFactory: {
      getMatchNames: async () => ["AE.ADBE Gaussian Blur 2", "PR.ADBE Gamma Correction"],
      getDisplayNames: async () => ["高斯模糊", "灰度系数校正"],
      createComponent: async (matchName) =>
        makeComponent({
          matchName,
          displayName: matchName === "AE.ADBE Gaussian Blur 2" ? "高斯模糊" : "灰度系数校正",
          params: [
            makeParam({ displayName: "模糊度", value: 0, clamp: (v) => Math.max(0, Math.min(1000, v)) }),
            makeParam({ displayName: "重复边缘像素", value: false })
          ]
        })
    },
    AudioFilterFactory: {
      getDisplayNames: async () => ["自动咔嗒声移除", "\u00a0双耳均衡器 - 环境立体声", "通道音量"],
      createComponentByDisplayName: async (displayName, clipObj) => {
        assert.strictEqual(clipObj, aClip, "AudioFilterFactory must receive the target audio clip");
        return makeComponent({
          matchName:
            displayName === "通道音量"
              ? "Internal Channel Volume"
              : "433322b0-d25a-4cfa-a4f1-4a1ab2d7615b",
          displayName,
          params: [
            makeParam({ displayName: "旁路", value: false }),
            makeParam({ displayName: "阈值", value: 0.3 })
          ]
        });
      }
    }
  };

  const env = await loadPremiereBundle(premierepro);

  // 1. listAvailable
  const availAll = okResult(await rpc(env, "effect", "listAvailable", [{ mediaType: "all" }]));
  assert.strictEqual(availAll.videoCount, 2);
  assert.strictEqual(availAll.audioCount, 3);
  assert.strictEqual(availAll.audioLookupByDisplayNameOnly, true);
  assert.strictEqual(availAll.video[0].matchName, "AE.ADBE Gaussian Blur 2");
  assert.strictEqual(availAll.audio[1].displayName, "\u00a0双耳均衡器 - 环境立体声");
  assert.strictEqual(errResult(await rpc(env, "effect", "listAvailable", ["bogus"])).code, -32004);

  // Fetch canonical clip snapshots
  const vSnap = okResult(await rpc(env, "track", "getClips", ["seq-1", "video", 0]))[0];
  const aSnap = okResult(await rpc(env, "track", "getClips", ["seq-1", "audio", 0]))[0];

  if (onlyKeys) {
    premierepro.Constants.InterpolationMode = { LINEAR: 0, HOLD: 4, BEZIER: 5 };
    premierepro.TickTime = { createWithTicks: ticks => ({ ticks, seconds: Number(ticks) / 254016000000 }) };
    return testKeyframes({ env, project, vTrack, vSnap, aSnap, videoChain, audioChain, transactions: () => txCount, premierepro });
  }

  // 2. getEffects on video and audio
  const vList = okResult(await rpc(env, "effect", "getEffects", ["seq-1", vSnap, { includeParams: true }]));
  assert.strictEqual(vList.componentCount, 2);
  assert.strictEqual(vList.effects[0].isIntrinsic, true);
  assert.strictEqual(vList.effects[0].params[1].displayName, "混合模式");
  assert.strictEqual(vList.effects[0].params[2].displayName, "混合模式");
  assert.strictEqual(vList.effects[1].params[0].valueType, "point");
  assert.deepStrictEqual(vList.effects[1].params[0].value, [0.5, 0.5]);
  assert.strictEqual(vList.effects[1].params[2].displayName, " ");
  assert.strictEqual(vList.effects[1].params[4].valueType, "color");

  const aList = okResult(await rpc(env, "effect", "getEffects", ["seq-1", aSnap, { includeParams: true }]));
  assert.strictEqual(aList.componentCount, 2);
  assert.strictEqual(aList.effects[0].isIntrinsic, true);
  assert.strictEqual(aList.effects[1].isIntrinsic, true);
  assert.strictEqual(aList.effects[1].params[2].displayName, "");

  // 3. addEffect video + audio + negative guards
  const scopeOk = { expectedProjectGuid: "proj-guid-1", expectedProjectPath: "D:/work/audit.prproj" };
  const addedV = okResult(
    await rpc(env, "effect", "addEffect", ["seq-1", vSnap, { matchName: "AE.ADBE Gaussian Blur 2" }, scopeOk])
  );
  assert.strictEqual(addedV.committed, true);
  assert.strictEqual(addedV.readbackConfirmed, true);
  assert.strictEqual(addedV.componentCountBefore, 2);
  assert.strictEqual(addedV.componentCountAfter, 3);
  assert.strictEqual(addedV.effect.index, 2);
  assert.strictEqual(addedV.effect.matchName, "AE.ADBE Gaussian Blur 2");
  assert.strictEqual(addedV.effect.isIntrinsic, false);

  // Reject inserting before built-in intrinsic components (index 0 or 1)
  const txBeforeBadInsert = txCount;
  assert.strictEqual(
    errResult(
      await rpc(env, "effect", "addEffect", ["seq-1", vSnap, { matchName: "PR.ADBE Gamma Correction", index: 1 }, scopeOk])
    ).code,
    -32004
  );
  assert.strictEqual(txCount, txBeforeBadInsert, "bad insert index must not write");

  // Reject displayName on video, matchName on audio, unknown names, wrong project GUID
  assert.strictEqual(
    errResult(await rpc(env, "effect", "addEffect", ["seq-1", vSnap, { displayName: "高斯模糊" }, scopeOk])).code,
    -32004
  );
  assert.strictEqual(
    errResult(await rpc(env, "effect", "addEffect", ["seq-1", aSnap, { matchName: "433322b0" }, scopeOk])).code,
    -32004
  );
  assert.strictEqual(
    errResult(
      await rpc(env, "effect", "addEffect", [
        "seq-1",
        vSnap,
        { matchName: "AE.ADBE Gaussian Blur 2" },
        { expectedProjectGuid: "wrong-guid" }
      ])
    ).code,
    -32013
  );
  assert.strictEqual(txCount, txBeforeBadInsert, "rejected addEffect calls must perform zero writes");

  // Audio effect with leading NBSP preserved exactly
  const addedA = okResult(
    await rpc(env, "effect", "addEffect", [
      "seq-1",
      aSnap,
      { displayName: "\u00a0双耳均衡器 - 环境立体声" },
      scopeOk
    ])
  );
  assert.strictEqual(addedA.readbackConfirmed, true);
  assert.strictEqual(addedA.effect.index, 2);
  assert.strictEqual(addedA.effect.displayName, "\u00a0双耳均衡器 - 环境立体声");

  // 4. setParameter: number, boolean, string, point, clamp warning, and time-varying refusal
  const setNum = okResult(
    await rpc(env, "effect", "setParameter", [
      "seq-1",
      vSnap,
      { componentIndex: 2, paramIndex: 0, value: 42.5, expectedMatchName: "AE.ADBE Gaussian Blur 2" },
      scopeOk
    ])
  );
  assert.strictEqual(setNum.readbackConfirmed, true);
  assert.strictEqual(setNum.parameter.value, 42.5);

  const setBool = okResult(
    await rpc(env, "effect", "setParameter", [
      "seq-1",
      vSnap,
      { componentIndex: 2, paramIndex: 1, value: true },
      scopeOk
    ])
  );
  assert.strictEqual(setBool.readbackConfirmed, true);
  assert.strictEqual(setBool.parameter.value, true);

  const setPoint = okResult(
    await rpc(env, "effect", "setParameter", [
      "seq-1",
      vSnap,
      { componentIndex: 1, paramIndex: 0, value: [0.25, 0.75], expectedMatchName: "AE.ADBE Motion" },
      scopeOk
    ])
  );
  assert.strictEqual(setPoint.readbackConfirmed, true);
  assert.deepStrictEqual(setPoint.parameter.value, [0.25, 0.75]);

  const setStr = okResult(
    await rpc(env, "effect", "setParameter", [
      "seq-1",
      vSnap,
      { componentIndex: 1, paramIndex: 3, value: "updated" },
      scopeOk
    ])
  );
  assert.strictEqual(setStr.readbackConfirmed, true);
  assert.strictEqual(setStr.parameter.value, "updated");

  // Clamped value reports readbackConfirmed=false + warning
  const clamped = okResult(
    await rpc(env, "effect", "setParameter", [
      "seq-1",
      vSnap,
      { componentIndex: 0, paramIndex: 0, value: 150 },
      scopeOk
    ])
  );
  assert.strictEqual(clamped.committed, true);
  assert.strictEqual(clamped.readbackConfirmed, false);
  assert.strictEqual(clamped.parameter.value, 100);
  assert.ok(clamped.readbackWarnings.length >= 1);

  // Refuse unsupported color type with zero writes
  const txBeforeBadSet = txCount;
  assert.strictEqual(
    errResult(
      await rpc(env, "effect", "setParameter", [
        "seq-1",
        vSnap,
        { componentIndex: 1, paramIndex: 4, value: { red: 1, green: 2, blue: 3 } },
        scopeOk
      ])
    ).code,
    -32004
  );

  // Refuse time-varying parameter with zero writes
  videoChain.components[0].getParam(0).setTimeVaryingForTest(true);
  const tvErr = errResult(
    await rpc(env, "effect", "setParameter", [
      "seq-1",
      vSnap,
      { componentIndex: 0, paramIndex: 0, value: 50 },
      scopeOk
    ])
  );
  assert.strictEqual(tvErr.code, -32004);
  assert.match(tvErr.message, /time-varying/i);
  assert.strictEqual(txCount, txBeforeBadSet, "time-varying/unsupported parameter writes must perform zero writes");
  videoChain.components[0].getParam(0).setTimeVaryingForTest(false);

  // 5. removeEffect: refuse built-in intrinsic components (video & audio), allow removing added effects
  const txBeforeIntrinsic = txCount;
  const rmIntrinsicV = errResult(
    await rpc(env, "effect", "removeEffect", ["seq-1", vSnap, { componentIndex: 0 }, scopeOk])
  );
  assert.strictEqual(rmIntrinsicV.code, -32004);
  assert.match(rmIntrinsicV.message, /intrinsic/i);

  const rmIntrinsicA = errResult(
    await rpc(env, "effect", "removeEffect", ["seq-1", aSnap, { componentIndex: 0 }, scopeOk])
  );
  assert.strictEqual(rmIntrinsicA.code, -32004);
  assert.match(rmIntrinsicA.message, /intrinsic/i);

  const rmIntrinsicA1 = errResult(
    await rpc(env, "effect", "removeEffect", ["seq-1", aSnap, { componentIndex: 1 }, scopeOk])
  );
  assert.strictEqual(rmIntrinsicA1.code, -32004);
  assert.match(rmIntrinsicA1.message, /intrinsic/i);

  const rmWrongMatch = errResult(
    await rpc(env, "effect", "removeEffect", [
      "seq-1",
      vSnap,
      { componentIndex: 2, expectedMatchName: "PR.ADBE Gamma Correction" },
      scopeOk
    ])
  );
  assert.strictEqual(rmWrongMatch.code, -32011);
  assert.strictEqual(txCount, txBeforeIntrinsic, "refused removeEffect calls must perform zero writes");

  const rmV = okResult(
    await rpc(env, "effect", "removeEffect", [
      "seq-1",
      vSnap,
      { componentIndex: 2, expectedMatchName: "AE.ADBE Gaussian Blur 2" },
      scopeOk
    ])
  );
  assert.strictEqual(rmV.readbackConfirmed, true);
  assert.strictEqual(rmV.componentCountBefore, 3);
  assert.strictEqual(rmV.componentCountAfter, 2);

  const rmA = okResult(
    await rpc(env, "effect", "removeEffect", [
      "seq-1",
      aSnap,
      { componentIndex: 2, expectedDisplayName: "\u00a0双耳均衡器 - 环境立体声" },
      scopeOk
    ])
  );
  assert.strictEqual(rmA.readbackConfirmed, true);
  assert.strictEqual(rmA.componentCountBefore, 3);
  assert.strictEqual(rmA.componentCountAfter, 2);

  // User-added "通道音量" has matchName "Internal Channel Volume" (without Stereo/Mono suffix)
  // and must be removable, unlike built-in "Internal Channel Volume Stereo" at index 1.
  const addChVol = okResult(
    await rpc(env, "effect", "addEffect", ["seq-1", aSnap, { displayName: "通道音量" }, scopeOk])
  );
  assert.strictEqual(addChVol.effect.matchName, "Internal Channel Volume");
  assert.strictEqual(addChVol.effect.isIntrinsic, false);
  const rmChVol = okResult(
    await rpc(env, "effect", "removeEffect", [
      "seq-1",
      aSnap,
      { componentIndex: 2, expectedMatchName: "Internal Channel Volume" },
      scopeOk
    ])
  );
  assert.strictEqual(rmChVol.readbackConfirmed, true);
  assert.strictEqual(rmChVol.componentCountAfter, 2);

  // 6. P1 regressions: equal-length reorder before lock must never remove the wrong effect.
  const blur = "AE.ADBE Gaussian Blur 2";
  const gamma = "PR.ADBE Gamma Correction";
  const addBoth = async (targetEnv) => {
    const r1 = okResult(await rpc(targetEnv, "effect", "addEffect", ["seq-1", vSnap, { matchName: blur }, scopeOk]));
    const r2 = okResult(await rpc(targetEnv, "effect", "addEffect", ["seq-1", vSnap, { matchName: gamma }, scopeOk]));
    assert.strictEqual(r1.readbackConfirmed, true);
    assert.strictEqual(r2.readbackConfirmed, true);
  };
  const matchNamesOf = async (chain) => Promise.all(chain.components.map((c) => c.getMatchName()));

  // 6a. Control: removes Blur in exactly 1 transaction and preserves Gamma.
  await addBoth(env);
  const txBeforeControl = txCount;
  const ctrlRm = okResult(
    await rpc(env, "effect", "removeEffect", ["seq-1", vSnap, { componentIndex: 2, expectedMatchName: blur }, scopeOk])
  );
  assert.strictEqual(txCount - txBeforeControl, 1);
  assert.strictEqual(ctrlRm.readbackConfirmed, true);
  assert.deepStrictEqual(await matchNamesOf(videoChain), ["AE.ADBE Opacity", "AE.ADBE Motion", gamma]);
  // Clean up Gamma
  okResult(
    await rpc(env, "effect", "removeEffect", ["seq-1", vSnap, { componentIndex: 2, expectedMatchName: gamma }, scopeOk])
  );

  // 6b. Equal-length swap (stable object refs) right before lockedAccess: 0 transactions, both preserved.
  await addBoth(env);
  const origLocked = project.lockedAccess;
  const txBeforeSwap = txCount;
  project.lockedAccess = (cb) => {
    [videoChain.components[2], videoChain.components[3]] = [videoChain.components[3], videoChain.components[2]];
    return origLocked(cb);
  };
  const swapErr = errResult(
    await rpc(env, "effect", "removeEffect", ["seq-1", vSnap, { componentIndex: 2, expectedMatchName: blur }, scopeOk])
  );
  project.lockedAccess = origLocked;
  assert.strictEqual(swapErr.code, -32011);
  assert.strictEqual(txCount - txBeforeSwap, 0);
  assert.deepStrictEqual(await matchNamesOf(videoChain), ["AE.ADBE Opacity", "AE.ADBE Motion", gamma, blur]);

  // 6c. Fresh wrapper per getComponentAtIndex + synchronous matchName/displayName (must not assume ===).
  const makeFreshChain = (initial, { syncMeta }) => {
    const items = [...initial];
    const wrap = (entry) => ({
      getMatchName: syncMeta ? () => entry.matchName : async () => entry.matchName,
      getDisplayName: syncMeta ? () => entry.displayName : async () => entry.displayName,
      getParamCount: () => entry.params.length,
      getParam: (idx) => entry.params[idx],
      __raw: entry
    });
    return {
      items,
      getComponentCount: () => items.length,
      getComponentAtIndex: (idx) => (idx >= 0 && idx < items.length ? wrap(items[idx]) : undefined),
      createRemoveComponentAction: (comp) => () => {
        const targetRaw = comp && comp.__raw ? comp.__raw : comp;
        const pos = items.indexOf(targetRaw);
        if (pos >= 0) items.splice(pos, 1);
      }
    };
  };
  const makeFreshEnv = async (chainImpl) => {
    const freshClip = makeClip({
      name: "clip_a.mp4",
      projectItemId: "item-a",
      mediaPath: "D:/media/clip_a.mp4",
      start: 2,
      end: 6,
      inPoint: 1,
      outPoint: 5,
      chain: chainImpl
    });
    const freshTrack = { id: 0, name: "V1", getIndex: async () => 0, getTrackItems: async () => [freshClip] };
    const freshSeq = {
      guid: "seq-1",
      name: "AuditSeq",
      getEndTime: async () => tick(10),
      getTimebase: async () => "10584000000",
      getVideoTrackCount: async () => 1,
      getVideoTrack: async () => freshTrack,
      getAudioTrackCount: async () => 0,
      getAudioTrack: async () => {
        throw new Error("no audio");
      }
    };
    let localTx = 0;
    const freshProj = {
      guid: "proj-guid-1",
      name: "audit.prproj",
      path: "D:\\work\\audit.prproj",
      getSequences: async () => [freshSeq],
      getActiveSequence: async () => freshSeq,
      lockedAccess: (cb) => {
        cb();
        return true;
      },
      executeTransaction: (cb) => {
        localTx += 1;
        const acts = [];
        cb({ addAction: (a) => { acts.push(a); return true; } });
        for (const a of acts) a();
        return true;
      }
    };
    const freshPpro = {
      ...premierepro,
      Project: { getActiveProject: async () => freshProj }
    };
    const freshEnv = await loadPremiereBundle(freshPpro);
    const snap = okResult(await rpc(freshEnv, "track", "getClips", ["seq-1", "video", 0]))[0];
    return { freshEnv, freshProj, snap, getTx: () => localTx };
  };
  const baseEntries = () => [
    { matchName: "AE.ADBE Opacity", displayName: "不透明度", params: [makeParam({ displayName: "不透明度", value: 100 })] },
    { matchName: "AE.ADBE Motion", displayName: "运动", params: [makeParam({ displayName: "缩放", value: 100 })] },
    { matchName: blur, displayName: "高斯模糊", params: [makeParam({ displayName: "模糊度", value: 0 })] },
    { matchName: gamma, displayName: "灰度系数校正", params: [makeParam({ displayName: "灰度系数", value: 1 })] }
  ];

  // Fresh wrapper + sync metadata control -> 1 tx, deletes Blur.
  const syncCtrlChain = makeFreshChain(baseEntries(), { syncMeta: true });
  const syncCtrl = await makeFreshEnv(syncCtrlChain);
  const syncCtrlRes = okResult(
    await rpc(syncCtrl.freshEnv, "effect", "removeEffect", ["seq-1", syncCtrl.snap, { componentIndex: 2, expectedMatchName: blur }, scopeOk])
  );
  assert.strictEqual(syncCtrl.getTx(), 1);
  assert.strictEqual(syncCtrlRes.readbackConfirmed, true);
  assert.deepStrictEqual(syncCtrlChain.items.map((x) => x.matchName), ["AE.ADBE Opacity", "AE.ADBE Motion", gamma]);

  // Fresh wrapper + sync metadata swapped (Blur <-> Gamma) -> -32011, 0 tx, both kept.
  const syncSwapChain = makeFreshChain(baseEntries(), { syncMeta: true });
  const syncSwap = await makeFreshEnv(syncSwapChain);
  const origSyncLock = syncSwap.freshProj.lockedAccess;
  syncSwap.freshProj.lockedAccess = (cb) => {
    [syncSwapChain.items[2], syncSwapChain.items[3]] = [syncSwapChain.items[3], syncSwapChain.items[2]];
    return origSyncLock(cb);
  };
  const syncSwapErr = errResult(
    await rpc(syncSwap.freshEnv, "effect", "removeEffect", ["seq-1", syncSwap.snap, { componentIndex: 2, expectedMatchName: blur }, scopeOk])
  );
  assert.strictEqual(syncSwapErr.code, -32011);
  assert.strictEqual(syncSwap.getTx(), 0);
  assert.deepStrictEqual(syncSwapChain.items.map((x) => x.matchName), ["AE.ADBE Opacity", "AE.ADBE Motion", gamma, blur]);

  // Fresh wrapper + sync metadata swapped with intrinsic (Blur <-> Opacity) -> -32004, 0 tx, intrinsic kept.
  const syncIntChain = makeFreshChain(baseEntries(), { syncMeta: true });
  const syncInt = await makeFreshEnv(syncIntChain);
  const origIntLock = syncInt.freshProj.lockedAccess;
  syncInt.freshProj.lockedAccess = (cb) => {
    [syncIntChain.items[0], syncIntChain.items[2]] = [syncIntChain.items[2], syncIntChain.items[0]];
    return origIntLock(cb);
  };
  const syncIntErr = errResult(
    await rpc(syncInt.freshEnv, "effect", "removeEffect", ["seq-1", syncInt.snap, { componentIndex: 2, expectedMatchName: blur }, scopeOk])
  );
  assert.strictEqual(syncIntErr.code, -32004);
  assert.match(syncIntErr.message, /intrinsic/i);
  assert.strictEqual(syncInt.getTx(), 0);
  assert.deepStrictEqual(syncIntChain.items.map((x) => x.matchName), [blur, "AE.ADBE Motion", "AE.ADBE Opacity", gamma]);

  // 6d. Fresh wrapper + async getMatchName (no sync ID/metadata): must fail closed with -32010 and 0 tx.
  const asyncChain = makeFreshChain(baseEntries(), { syncMeta: false });
  const asyncEnv = await makeFreshEnv(asyncChain);
  const asyncErr = errResult(
    await rpc(asyncEnv.freshEnv, "effect", "removeEffect", ["seq-1", asyncEnv.snap, { componentIndex: 2, expectedMatchName: blur }, scopeOk])
  );
  assert.strictEqual(asyncErr.code, -32010);
  assert.strictEqual(asyncEnv.getTx(), 0);
  assert.deepStrictEqual(asyncChain.items.map((x) => x.matchName), ["AE.ADBE Opacity", "AE.ADBE Motion", blur, gamma]);

  console.log("Premiere effects bridge tests passed");
}

module.exports = async () => {
  await runTests();
  await runTests(true);
};

if (require.main === module) module.exports().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
