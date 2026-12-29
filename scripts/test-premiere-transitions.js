"use strict";

const assert = require("assert");

async function fixture(loadBundle, bundle = "bridges/uxp/premiere/dist/main.js") {
  const scope = { guid: "p1", path: "C:/work/cut.prproj" };
  const names = ["AE.ADBE Cross Dissolve New", "AE.ADBE Dip To Black"];
  const actions = [];
  const state = { count: 0, attempts: 0, locked: false };
  const time = seconds => ({ ticks: String(seconds * 254016000000) });
  function clip(start, name) {
    return {
      name, start: time(start), end: time(start + 2),
      getProjectItem: async () => ({ id: name }),
      getInPoint: async () => time(1), getOutPoint: async () => time(3),
      createAddVideoTransitionAction(transition, options) {
        assert.ok(state.locked);
        return { clip: name, transition, options };
      },
      createRemoveVideoTransitionAction(position) {
        assert.ok(state.locked);
        return { clip: name, position };
      }
    };
  }
  const left = clip(0, "blue");
  const right = clip(2, "green");
  const track = {
    id: "v1", name: "V1", clips: [left, right],
    async getTrackItems(type, empty) {
      assert.strictEqual(empty, false);
      if (type === 1) return this.clips;
      assert.strictEqual(type, 2);
      if (state.failCount) throw new Error("no count");
      return Array(state.count).fill(null);
    }
  };
  const sequence = {
    guid: "s1", name: "Cut", videoTracks: [track], audioTracks: [{ clips: [{ ...clip(0, "audio"), id: "audio" }] }],
    getTimebase: async () => "10584000000"
  };
  const project = {
    ...scope,
    getActiveSequence: async () => sequence, getSequences: async () => [sequence],
    lockedAccess(fn) {
      state.locked = true;
      try { state.onLock?.(); fn(); } finally { state.locked = false; }
    },
    executeTransaction(fn, command) {
      state.attempts++;
      if (state.skipCallback) return true;
      const pending = [];
      fn({ addAction(action) { pending.push(action); return !state.rejectAction; } });
      assert.strictEqual(pending.length, 1);
      if (state.rejectTransaction) return false;
      const [action] = pending;
      actions.push({ ...action, command });
      state.count = "position" in action ? 0 : 1;
      state.afterCommit?.();
      return state.lostReceipt ? undefined : true;
    }
  };
  const ppro = {
    Project: { getActiveProject: async () => project },
    TickTime: { createWithTicks: ticks => ({ ticks }) },
    Constants: { TrackItemType: { CLIP: 1, TRANSITION: 2 }, TransitionPosition: { START: 1, END: 2 } },
    TransitionFactory: {
      getVideoTransitionMatchNames: async () => names,
      createVideoTransition: async name => ({ name })
    },
    AddTransitionOptions: () => ({
      setApplyToStart(value) { this.applyToStart = value; return this; },
      setForceSingleSided(value) { this.forceSingleSided = value; return this; },
      setDuration(value) { this.duration = value; return this; },
      setTransitionAlignment(value) { this.transitionAlignment = value; return this; }
    })
  };
  const env = await loadBundle(bundle, { premierepro: ppro });
  return { env, actions, state, names, ppro, track, left, right, sequence, scope };
}

async function testVideoTransitions({ loadBundle, rpc, result, error }) {
  // The original neighbor can keep its native ID and range after moving off the cut.
  for (const position of ["start", "end"]) {
    const cut = await fixture(loadBundle);
    const index = position === "start" ? 0 : 1;
    const neighbor = cut.track.clips[index];
    neighbor.id = "neighbor";
    const refs = result(await rpc(cut.env, "premiere", "track", "getClips", ["s1", "video", "v1"]));
    const v2 = { id: "v2", clips: [] };
    cut.sequence.videoTracks.push(v2);
    cut.ppro.TransitionFactory.createVideoTransition = async name => {
      v2.clips.push(neighbor);
      cut.track.clips[index] = { ...neighbor, id: "replacement" };
      return { name };
    };
    const payload = { position, matchName: cut.names[0] };
    const reply = await rpc(cut.env, "premiere", "transition", "addVideo", ["s1", refs[1 - index], payload, cut.scope]);
    assert.strictEqual(error(reply).code, -32011);
    assert.strictEqual(cut.state.attempts, 0);
    assert.strictEqual(cut.actions.length, 0);
  }

  const { env, actions, state, names, ppro, track, left, right, sequence, scope } = await fixture(loadBundle);
  const call = (method, args, options) => rpc(env, "premiere", "transition", method, args, options);
  const [blue, green] = result(await rpc(env, "premiere", "track", "getClips", ["s1", "video", "v1"]));
  const defaults = { position: "end", matchName: names[0], durationFrames: 12, forceSingleSided: false };
  const add = (patch = {}, clip = blue, project = scope, id = "s1", opts) =>
    call("addVideo", [id, clip, { ...defaults, ...patch }, project], opts);
  const remove = (position = "end", clip = blue, extra = {}) =>
    call("removeVideo", ["s1", clip, { position, ...extra }, scope]);
  assert.deepStrictEqual(result(await call("listVideoMatchNames", [])), names);
  error(await call("setVideo", ["s1", blue, defaults, scope]));
  for (const patch of [
    { position: "middle" }, { position: "start" }, { matchName: "unknown" }, { matchName: null },
    { durationFrames: 0 }, { durationFrames: -1 }, { durationFrames: 1.2 }, { durationFrames: 49 },
    { durationFrames: null }, { forceSingleSided: null }, { durationFrames: "12" }, { alignment: true }, { alignment: -1 }, { alignment: 2 },
    { forceSingleSided: 1 }, { undocumented: true }
  ]) error(await add(patch));
  for (const ref of ["audio", blue.id, { ...blue, end: 6 }, { ...blue, projectItemId: "other" }, { ...blue, sequenceId: "s2" }]) {
    error(await add({}, ref));
  }
  for (const guard of [{}, { ...scope, path: "C:/copy.prproj" }, { ...scope, guid: "other" }]) {
    assert.strictEqual(error(await add({}, blue, guard)).code, -32013);
  }
  error(await add({}, blue, scope, "Cut"));
  error(await add({}, blue, scope, "s1", { timeoutMs: 0 }));
  const minimal = { position: "start", matchName: names[1] };
  error(await call("addVideo", ["s1", blue, minimal, scope])); // No adjacent clip.
  error(await remove());
  error(await remove("end", blue, { durationFrames: 4 }));
  track.isLocked = true;
  error(await add());
  delete track.isLocked;
  const start = right.start;
  right.start = { ticks: String(BigInt(start.ticks) + 1n) };
  error(await add());
  error(await call("addVideo", ["s1", green, minimal, scope]));
  right.start = start;
  const timebase = sequence.getTimebase;
  sequence.getTimebase = async () => "0";
  error(await add());
  delete sequence.getTimebase;
  sequence.videoDisplayFormat = 24;
  error(await add());
  let timebaseReads = 0;
  sequence.getTimebase = async () => ++timebaseReads === 1 ? "10584000000" : "10160640000";
  assert.strictEqual(error(await add()).code, -32011);
  sequence.getTimebase = timebase;
  const makeOptions = ppro.AddTransitionOptions;
  ppro.AddTransitionOptions = () => ({ ...makeOptions(), setTransitionAlignment() { this.transitionAlignment = 0; } });
  error(await add({ alignment: 0.5 }));
  for (const override of [
    { setApplyToStart() { this.applyToStart = false; } },
    { setForceSingleSided() { this.forceSingleSided = true; } },
    { setDuration() { this.duration = { ticks: "127008000000" }; } }
  ]) {
    ppro.AddTransitionOptions = () => ({ ...makeOptions(), ...override });
    error(await add({ position: "start", durationFrames: 24 }, green));
  }
  ppro.AddTransitionOptions = makeOptions;
  state.onLock = () => { track.isLocked = true; };
  error(await add());
  delete track.isLocked;
  state.onLock = undefined;
  const factory = ppro.TransitionFactory;
  delete ppro.TransitionFactory;
  error(await call("listVideoMatchNames", []));
  error(await add());
  ppro.TransitionFactory = factory;
  const originalEnd = left.end;
  left.end = { ticks: "1" };
  error(await add({ forceSingleSided: true }, { ...blue, end: left.end }));
  left.end = originalEnd;
  state.failCount = true;
  error(await add());
  state.failCount = false;
  for (const item of [left, right]) {
    const old = item.start;
    state.onLock = () => { item.start = { ticks: "123" }; };
    assert.strictEqual(error(await add()).code, -32011);
    item.start = old;
    state.onLock = undefined;
  }
  assert.strictEqual(state.attempts, 0);
  state.skipCallback = true;
  error(await add());
  state.skipCallback = false;
  state.rejectAction = true;
  error(await add());
  state.rejectAction = false;
  state.rejectTransaction = true;
  error(await add());
  state.rejectTransaction = false;
  assert.strictEqual(actions.length, 0);

  const check = (message, before, after) => {
    const receipt = result(message);
    assert.strictEqual(receipt.editCommitted, true);
    assert.strictEqual(receipt.readbackConfirmed, false);
    assert.strictEqual(receipt.committed, true);
    assert.strictEqual(receipt.readbackDetailAvailable, false);
    assert.strictEqual(receipt.trackTransitionCountBefore, before);
    assert.strictEqual(receipt.trackTransitionCountAfter, after);
    assert.ok(receipt.readbackWarnings.length);
    for (const key of ["matchName", "duration", "durationFrames", "alignment", "position"]) assert.ok(!(key in receipt));
    return receipt;
  };
  const added = check(await add({ alignment: 0.5 }), 0, 1);
  assert.doesNotMatch(added.readbackWarnings.join(" "), /unexpected/i);
  assert.strictEqual(actions[0].clip, "blue");
  assert.strictEqual(actions[0].command, "Add video transition");
  assert.strictEqual(actions[0].transition.name, names[0]);
  assert.strictEqual(actions[0].options.duration.ticks, "127008000000");
  assert.strictEqual(actions[0].options.applyToStart, false);
  assert.strictEqual(actions[0].options.forceSingleSided, false);
  assert.strictEqual(actions[0].options.transitionAlignment, 0.5);
  // An acknowledged add can leave a nonempty track's count unchanged.
  const flat = check(await add({ position: "start", matchName: names[1], durationFrames: 24 }, green), 1, 1);
  assert.match(flat.readbackWarnings.join(" "), /replacement cannot be distinguished/i);
  assert.strictEqual(actions.length, 2);
  assert.strictEqual(actions[1].clip, "green");
  assert.strictEqual(actions[1].transition.name, names[1]);
  assert.strictEqual(actions[1].options.duration.ticks, "254016000000");
  assert.strictEqual(actions[1].options.applyToStart, true);
  assert.ok(!("transitionAlignment" in actions[1].options));
  const removed = check(await remove("end", blue), 1, 0);
  assert.doesNotMatch(removed.readbackWarnings.join(" "), /unexpected/i);
  assert.strictEqual(actions[2].clip, "blue");
  assert.strictEqual(actions[2].position, ppro.Constants.TransitionPosition.END);
  check(await add({ forceSingleSided: true }, green), 0, 1);
  assert.strictEqual(actions[3].options.forceSingleSided, true);
  state.afterCommit = () => { state.failCount = true; };
  const unavailable = check(await remove("end", green), 1, null);
  assert.match(unavailable.readbackWarnings.join(" "), /unavailable after commit/i);
  assert.strictEqual(actions[4].position, ppro.Constants.TransitionPosition.END);
  state.failCount = false;
  state.afterCommit = () => { state.count = 0; };
  const unchanged = check(await add(), 0, 0);
  assert.match(unchanged.readbackWarnings.join(" "), /unexpected/i);
  assert.strictEqual(actions.length, 6);

  // A committed removal at a shared cut can leave the transition in place.
  state.count = 1;
  state.afterCommit = () => { state.count = 1; };
  const stillPresent = check(await remove("start", green), 1, 1);
  assert.match(stillPresent.readbackWarnings.join(" "), /unexpected/i);
  assert.strictEqual(actions.length, 7);
  assert.strictEqual(actions[6].clip, "green");
  assert.strictEqual(actions[6].position, ppro.Constants.TransitionPosition.START);
  // Another transition elsewhere on the track does not identify the target edge.
  state.afterCommit = () => { state.count = 2; };
  const another = check(await add(), 1, 2);
  assert.doesNotMatch(another.readbackWarnings.join(" "), /unexpected/i);
  state.afterCommit = undefined;
  // Only the requested edge is set. Any call to an omitted setter fails this test.
  ppro.AddTransitionOptions = () => ({
    setApplyToStart: makeOptions().setApplyToStart,
    setDuration: assert.fail, setTransitionAlignment: assert.fail, setForceSingleSided: assert.fail
  });
  state.count = 1;
  const sameCount = check(await call("addVideo", ["s1", green, minimal, scope]), 1, 1);
  assert.match(sameCount.readbackWarnings.join(" "), /replacement cannot be distinguished/i);
  assert.doesNotMatch(sameCount.readbackWarnings.join(" "), /unexpected/i);
  assert.strictEqual(actions.length, 9);
  assert.strictEqual(actions[8].clip, "green");
  assert.strictEqual(actions[8].transition.name, names[1]);
  assert.strictEqual(actions[8].options.applyToStart, true);
  ppro.AddTransitionOptions = makeOptions;
  state.lostReceipt = true;
  assert.match(error(await add()).message, /outcome unknown/i);
  assert.strictEqual(actions.length, 10);
  console.log("Premiere video transition bridge tests passed");
}

module.exports = { fixture, testVideoTransitions };
