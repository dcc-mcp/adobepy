import { methodNotFound, unavailable } from "../../core/src/errors";
import type { RpcRequest } from "../../core/src/protocol";
import { asString, isObject, property } from "../../core/src/runtime";
import {
  readChainCount, readComponentAt, readComponentChain, readSyncString, serializeComponent,
  serializeComponentParam, unwrapParamStartValue, type SerializedEffectParam
} from "./effects";
import type { KeyframeHost as Host } from "./host";

type Callable = (...args: unknown[]) => unknown;
type Point = [number, number];
type Value = number | Point;
type Frame = { sourceTicks: string; value: Value; interpolation: string | null };
const modes = ["linear", "hold", "bezier"];

function method(receiver: unknown, name: string): Callable {
  const fn = property<Callable>(receiver, name);
  if (typeof fn !== "function") unavailable("Premiere " + name);
  return fn.bind(receiver);
}

function fields(value: unknown, allowed: string[]): asserts value is Record<string, unknown> {
  if (!isObject(value) || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k))) {
    unavailable("Premiere keyframe fields (expected " + allowed.join(", ") + ")");
  }
}

function ticks(value: unknown): string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) {
    unavailable("Premiere keyframe sourceTicks (non-negative decimal string)");
  }
  return value;
}

function index(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) unavailable("Premiere keyframe index");
  return value;
}

function validValue(type: string, value: unknown): value is Value {
  return type === "number" ? typeof value === "number" && Number.isFinite(value)
    : type === "point" && Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
}

// Premiere stores many component values as float32. Do not hide a clamp with a broad tolerance.
function sameValue(actual: Value, expected: Value): boolean {
  const equal = (a: number, b: number) => a === b || a === Math.fround(b);
  return typeof actual === "number" ? typeof expected === "number" && equal(actual, expected)
    : Array.isArray(expected) && equal(actual[0], expected[0]) && equal(actual[1], expected[1]);
}

function times(param: unknown, host: Host) {
  const list = method(param, "getKeyframeListAsTickTimes")();
  if (!Array.isArray(list)) unavailable("Premiere keyframe list");
  host.validateCollectionCount(list.length);
  const result = list.map(time => ({ time, sourceTicks: ticks(property(time, "ticks")) }));
  if (new Set(result.map(k => k.sourceTicks)).size !== list.length) unavailable("Distinct Premiere keyframe times");
  return result.sort((a, b) => BigInt(a.sourceTicks) < BigInt(b.sourceTicks) ? -1 : 1);
}

async function readFrames(param: unknown, info: SerializedEffectParam, host: Host, constants: unknown) {
  const frames: Frame[] = [];
  for (const { time, sourceTicks } of times(param, host)) {
    if (!info.isTimeVarying) unavailable("Premiere static parameter with stored keys");
    const sample = await method(param, "getValueAtTime")(time);
    const { value } = unwrapParamStartValue(sample);
    if (!validValue(info.valueType, value)) unavailable("Premiere keyframe value");
    let interpolation: string | null = null;
    // 25.6 PointKeyframe has no temporal interpolation getter. Never infer it from samples.
    if (info.valueType === "number") {
      const ptr = method(param, "getKeyframePtr")(time);
      if (property(property(ptr, "position"), "ticks") !== sourceTicks) unavailable("Premiere keyframe position");
      const mode = await method(ptr, "getTemporalInterpolationMode")();
      if (typeof mode !== "number") unavailable("Premiere temporal interpolation mode");
      interpolation = modes.find(name => property(constants, name.toUpperCase()) === mode) ?? null;
    }
    frames.push({ sourceTicks, value, interpolation });
  }
  return frames;
}

type State = Awaited<ReturnType<typeof readParameter>>;
async function readParameter(clip: unknown, spec: Record<string, unknown>, write: boolean, host: Host, constants: unknown) {
  const componentIndex = index(spec.componentIndex);
  const paramIndex = index(spec.paramIndex);
  const chain = await readComponentChain(clip);
  const count = readChainCount(chain, host);
  if (componentIndex >= count) host.clipIdentityStale("Premiere keyframe component missing");
  const component = readComponentAt(chain, componentIndex);
  const stable = readComponentAt(chain, componentIndex) === component;
  const entry = await serializeComponent(component, componentIndex, false, host);
  if (paramIndex >= entry.paramCount) host.clipIdentityStale("Premiere keyframe parameter missing");
  const param = method(component, "getParam")(paramIndex);
  const info = await serializeComponentParam(param, paramIndex, host);
  if (write && (!entry.matchName || spec.expectedMatchName !== entry.matchName ||
      typeof property(param, "displayName") !== "string" || spec.expectedParamDisplayName !== info.displayName)) {
    host.clipIdentityStale("Premiere keyframe component or parameter changed");
  }
  if (info.areKeyframesSupported !== true || info.isTimeVarying === null ||
      (info.valueType !== "number" && info.valueType !== "point")) {
    unavailable("Premiere keyframe support for this parameter (number or PointF required)");
  }
  const frames = await readFrames(param, info, host, constants);
  const data = {
    component: entry, parameter: info, isTimeVarying: info.isTimeVarying,
    keyframes: frames, timeSpace: "source", interpolationVerified: info.valueType === "number" &&
      frames.every(f => f.interpolation !== null)
  };
  return { chain, count, component, stable, param, data };
}

function checkUnderLock(state: State, host: Host) {
  const { chain, count, component, stable, param, data } = state;
  const current = readComponentAt(chain, data.component.index);
  const name = readSyncString(current, "matchName", "getMatchName");
  const currentParam = method(current, "getParam")(data.parameter.index);
  if (readChainCount(chain, host) !== count ||
      (current !== component && (stable || name !== data.component.matchName)) ||
      (name !== undefined && name !== data.component.matchName) ||
      property(currentParam, "displayName") !== data.parameter.displayName ||
      method(param, "isTimeVarying")() !== data.isTimeVarying) {
    host.clipIdentityStale("Premiere keyframe target changed before transaction");
  }
  const list = times(param, host);
  if (list.length !== data.keyframes.length || list.some((k, i) => k.sourceTicks !== data.keyframes[i].sourceTicks)) {
    host.clipIdentityStale("Premiere keyframe times changed before transaction");
  }
}

async function plan(state: State, spec: Record<string, unknown>, remove: boolean, host: Host, constants: unknown) {
  const { data, param } = state;
  const expected = new Map(data.keyframes.map(frame => [frame.sourceTicks, frame]));
  const actions: Array<() => unknown> = [];
  const ppro = host.premiereModule();
  const toggle = remove ? spec.disableTimeVarying : spec.enableTimeVarying;
  if (toggle !== undefined && typeof toggle !== "boolean") unavailable("Boolean time-varying option");
  const varying = remove ? data.isTimeVarying && !toggle : true;
  if (!remove && !data.isTimeVarying) {
    if (!toggle) unavailable("Explicit enableTimeVarying for a static parameter");
    const enable = method(param, "createSetTimeVaryingAction");
    actions.push(() => enable(true));
  }

  // Enumerate exact keys in [start, end) instead of assuming the native range's endpoint convention.
  const range = remove ? spec.sourceRange : spec.clearRange;
  const deleting = new Set<string>();
  if (remove && (range === undefined) === (spec.sourceTicks === undefined)) {
    unavailable("Exactly one of sourceTicks or sourceRange");
  }
  if (range !== undefined) {
    if (!Array.isArray(range) || range.length !== 2) unavailable("Premiere source tick range");
    const [start, end] = range.map(t => BigInt(ticks(t)));
    if (start >= end) unavailable("Increasing Premiere source tick range");
    for (const t of expected.keys()) if (BigInt(t) >= start && BigInt(t) < end) deleting.add(t);
  } else if (remove) {
    if (!Array.isArray(spec.sourceTicks) || !spec.sourceTicks.length) unavailable("Premiere keyframe times to remove");
    host.validateCollectionCount(spec.sourceTicks.length);
    for (const raw of spec.sourceTicks) {
      const t = ticks(raw);
      if (deleting.has(t) || !expected.has(t)) unavailable("Distinct existing Premiere keyframes");
      deleting.add(t);
    }
  }

  const nativeTime = (sourceTicks: string) => {
    const time = host.premiereTickTime({ ticks: sourceTicks });
    if (property(time, "ticks") !== sourceTicks) unavailable("Exact source tick time");
    return time;
  };
  let unverifiedMode = false;
  if (!remove) {
    if (!Array.isArray(spec.keyframes) || !spec.keyframes.length) unavailable("Non-empty Premiere keyframe batch");
    host.validateCollectionCount(spec.keyframes.length);
    const seen = new Set<string>();
    for (const item of spec.keyframes) {
      fields(item, ["sourceTicks", "value", "interpolation"]);
      const t = ticks(item.sourceTicks);
      if (seen.has(t)) unavailable("Distinct Premiere source ticks");
      seen.add(t);
      const prior = expected.get(t);
      const { value, interpolation } = item;
      if (value === undefined && (!prior || interpolation === undefined)) unavailable("Value for a new keyframe");
      if (interpolation !== undefined && (typeof interpolation !== "string" || !modes.includes(interpolation))) {
        unavailable("Premiere interpolation (linear, hold or bezier)");
      }
      // Premiere 25.6.3 can accept every action yet leave new keys linear in a HOLD batch.
      if (!prior && interpolation === "hold" && spec.keyframes.length > 1) {
        unavailable("Premiere HOLD on a new key in a multi-key batch");
      }
      const time = nativeTime(t);
      // A same-time add updates the existing key. Never remove and recreate that key.
      deleting.delete(t);
      let changedValue = false;
      let targetInterpolation = interpolation;
      let detachedMode = false;
      if (value !== undefined) {
        if (!validValue(data.parameter.valueType, value)) unavailable("Premiere keyframe value type");
        if (data.component.matchName?.startsWith("Internal Volume ") && data.parameter.index === 1 &&
            typeof value === "number" && (value < 0 || value > 1)) unavailable("Premiere Volume level in [0, 1]");
        changedValue = !prior || !sameValue(prior.value, value);
        targetInterpolation = interpolation ?? (prior && changedValue ? prior.interpolation ?? undefined : undefined);
        const newHold = !prior && interpolation === "hold";
        detachedMode = newHold || (changedValue && data.parameter.valueType === "number" && targetInterpolation !== undefined);
        if (changedValue) {
          if (prior && interpolation === undefined && prior.interpolation === null) {
            unavailable("Premiere interpolation for value-only update on an existing key with unreadable mode");
          }
          const create = method(param, "createKeyframe");
          const add = method(param, "createAddKeyframeAction");
          let input: unknown = value;
          if (Array.isArray(value)) {
            const PointF = property<new (x: number, y: number) => unknown>(ppro, "PointF");
            if (!PointF) unavailable("Premiere PointF");
            input = new PointF(value[0], value[1]);
          }
          const makeFrame = () => {
            const frame = create(input);
            if (!isObject(frame)) unavailable("Premiere keyframe");
            frame.position = time;
            if (property(frame.position, "ticks") !== t) unavailable("Premiere keyframe position");
            return frame;
          };
          if (detachedMode) {
            // On Premiere 25.6.3, a time-based interpolation action in the same transaction as
            // createAddKeyframeAction can hit tick zero (new key) or revert the updated value
            // (existing key). Prepare and verify the detached key mode before the transaction.
            const frame = makeFrame();
            const mode = property(constants, targetInterpolation!.toUpperCase());
            if (typeof mode !== "number" ||
                await method(frame, "setTemporalInterpolationMode")(mode) !== true ||
                await method(frame, "getTemporalInterpolationMode")() !== mode ||
                property(frame.position, "ticks") !== t) {
              unavailable("Premiere detached " + targetInterpolation!.toUpperCase() + " keyframe");
            }
            actions.push(() => add(frame));
          } else {
            actions.push(() => add(makeFrame()));
          }
        }
      }
      if (!detachedMode && targetInterpolation !== undefined && (changedValue || targetInterpolation !== prior?.interpolation)) {
        const mode = property(constants, targetInterpolation.toUpperCase());
        if (typeof mode !== "number") unavailable("Premiere InterpolationMode");
        const set = method(param, "createSetInterpolationAtKeyframeAction");
        actions.push(() => set(time, mode, true));
        if (data.parameter.valueType === "point") unverifiedMode = true;
      }
      expected.set(t, { sourceTicks: t, value: value ?? prior!.value, interpolation: interpolation ?? prior?.interpolation ?? null });
    }
  }
  for (const t of deleting) {
    const erase = method(param, "createRemoveKeyframeAction");
    const time = nativeTime(t);
    actions.push(() => erase(time, true));
    expected.delete(t);
  }
  host.validateCollectionCount(expected.size);
  if (remove && toggle) {
    if (expected.size) unavailable("Cannot disable animation with unselected keyframes");
    if (data.isTimeVarying) {
      const disable = method(param, "createSetTimeVaryingAction");
      actions.push(() => disable(false));
    }
  }
  const matches = (after: State) => !unverifiedMode && after.count === state.count &&
    after.data.parameter.valueType === data.parameter.valueType && after.data.isTimeVarying === varying &&
    after.data.keyframes.length === expected.size && after.data.keyframes.every(frame => {
      const wanted = expected.get(frame.sourceTicks);
      return wanted && sameValue(frame.value, wanted.value) &&
        (wanted.interpolation === null || frame.interpolation === wanted.interpolation);
    });
  return { actions, matches };
}

export async function dispatchKeyframeRequest(request: RpcRequest, host: Host) {
  const remove = request.method === "remove";
  const write = request.method !== "list";
  if (write && !remove && request.method !== "set") methodNotFound(request.namespace, request.method);
  const [sequenceId, ref, spec, scope] = request.args ?? [];
  const allowed = ["componentIndex", "paramIndex"];
  if (write) allowed.push("expectedMatchName", "expectedParamDisplayName", ...(remove
    ? ["sourceTicks", "sourceRange", "disableTimeVarying"] : ["keyframes", "clearRange", "enableTimeVarying"]));
  fields(spec, allowed);
  if (request.args?.length !== 4 || !isObject(ref) || Array.isArray(ref)) unavailable("Premiere clip snapshot");
  const id = host.editId(sequenceId);
  const constants = property(property(host.premiereModule(), "Constants"), "InterpolationMode");
  return host.withProjectEditLock(request, async (project, checkDeadline) => {
    await host.checkProjectScope(project, scope);
    const sequence = async () => {
      const seq = (await host.sequenceIndex(project)).get(id);
      if (!seq) host.clipIdentityStale("Premiere keyframe sequence ID not found");
      return seq;
    };
    const initial = await host.resolveClipTarget(await sequence(), ref);
    const read = async () => {
      const seq = await sequence();
      const current = await host.revalidateClipBeforeLock(seq, ref, initial.snapshot);
      const { target } = current;
      if (target.mediaType !== initial.target.mediaType || target.trackIndex !== initial.target.trackIndex ||
          target.clipIndex !== initial.target.clipIndex) host.clipIdentityStale("Premiere keyframe clip moved");
      const state = await readParameter(target.clip, spec, write, host, constants);
      const locked = host.booleanValue(await host.readValue(target.track, "isLocked", "locked")) ?? null;
      const projectIdentity = await host.checkProjectScope(project, scope);
      return { state, guard: { project, projectIdentity, sequence: seq, sequenceIds: host.sequenceIdentityStrings(seq), ...current },
        result: { clip: current.snapshot, trackLocked: locked, ...state.data } };
    };
    const { state, guard, result } = await read();
    if (!write) return result;
    if (result.trackLocked) unavailable("Premiere keyframes on a locked track");
    const { actions, matches } = await plan(state, spec, remove, host, constants);
    if (!actions.length) return { ...result, committed: false, editCommitted: false, readbackConfirmed: true };
    const command = asString(request.options?.commandName) ?? (remove ? "Remove clip keyframes" : "Set clip keyframes");
    let created = 0;
    await host.executeProjectActions(project, actions.map(make => () => {
      const action = make();
      if (action) created++;
      return action;
    }), command, () => {
      host.verifyClipWriteUnderLock(guard, checkDeadline);
      const lock = host.syncReadValue(guard.target.track, "isLocked", "locked");
      if (lock.ok ? host.booleanValue(lock.value) === true : lock.kind === "error") {
        unavailable("Premiere keyframe track locked or lock check failed");
      }
      checkUnderLock(state, host);
      checkDeadline();
    }, true);
    if (created !== actions.length) unavailable("Premiere keyframe transaction outcome unknown. Inspect before editing");
    const receipt = { committed: true, editCommitted: true };
    try {
      const after = await read();
      if (matches(after.state)) return { ...receipt, ...after.result, readbackConfirmed: true };
      return { ...receipt, ...after.result, readbackConfirmed: false,
        readbackWarnings: ["Keyframe values, times or interpolation could not be confirmed. Inspect before editing."] };
    } catch (error) {
      return { ...receipt, readbackConfirmed: false, readbackWarnings: ["Readback failed after commit: " + host.errorMessage(error)] };
    }
  });
}
