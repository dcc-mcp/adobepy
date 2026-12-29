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
        return { __kf: true, kind: "scalar", raw: input };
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

async function runTests() {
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

runTests().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
