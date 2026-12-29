import { unavailable } from "../../core/src/errors";
import type { RpcRequest } from "../../core/src/protocol";
import { asString, isObject, property } from "../../core/src/runtime";
import type { VideoTransitionHost as Host } from "./host";

type Callable = (...args: unknown[]) => unknown;

function method(receiver: unknown, name: string): Callable {
  const fn = property<Callable>(receiver, name);
  if (typeof fn !== "function") unavailable(`Premiere ${name}`);
  return fn.bind(receiver);
}

export async function videoTransitionMatchNames(ppro: unknown): Promise<string[]> {
  const names = await method(property(ppro, "TransitionFactory"), "getVideoTransitionMatchNames")();
  if (!Array.isArray(names) || !names.every(name => typeof name === "string" && name.trim())) {
    unavailable("Premiere video transition match names");
  }
  return names;
}

async function transitionCount(track: unknown, constants: unknown, host: Host) {
  const type = property(property(constants, "TrackItemType"), "TRANSITION");
  if (type == null) unavailable("Premiere TrackItemType.TRANSITION");
  const entries = await method(track, "getTrackItems")(type, false);
  // UXP 25.6 can return [null]. Count slots, never infer a clip, edge or type.
  if (!Array.isArray(entries)) unavailable("Premiere transition array");
  return (await host.collectionItems(entries, true)).length;
}

function clipSpan(snapshot: { start: unknown; end: unknown }, host: Host) {
  const start = host.clipTickCount(snapshot.start);
  const end = host.clipTickCount(snapshot.end);
  if (start === undefined || end === undefined || start < 0n || end <= start) {
    unavailable("Premiere video clip boundaries");
  }
  return { start, end };
}

async function prepareAdd(
  ppro: unknown, payload: Record<string, unknown>, atStart: boolean, sequence: unknown,
  initial: Awaited<ReturnType<Host["resolveClipTarget"]>>, host: Host
) {
  const { matchName, durationFrames, forceSingleSided, alignment } = payload;
  if (durationFrames !== undefined &&
      (typeof durationFrames !== "number" || !Number.isSafeInteger(durationFrames) || durationFrames <= 0)) {
    unavailable("Premiere transition durationFrames (positive integer required)");
  }
  if (forceSingleSided !== undefined && typeof forceSingleSided !== "boolean") {
    unavailable("Premiere transition forceSingleSided (boolean required)");
  }
  if (alignment !== undefined &&
      (typeof alignment !== "number" || !Number.isFinite(alignment) || alignment < 0 || alignment > 1)) {
    unavailable("Premiere transition alignment");
  }
  if (typeof matchName !== "string" || !(await videoTransitionMatchNames(ppro)).includes(matchName)) {
    unavailable("Premiere video transition matchName");
  }

  const { target, snapshot } = initial;
  const { start, end } = clipSpan(snapshot, host);
  // A display-format enum is not a frame rate. Require an actual timebase.
  if (typeof property(sequence, "getTimebase") !== "function" && property(sequence, "timebase") == null) {
    unavailable("Premiere sequence timebase");
  }
  const frame = await host.clipSnapTolerance(sequence);
  const ticks = durationFrames === undefined ? undefined : BigInt(durationFrames) * frame;
  if (frame <= 0n || (atStart ? start : end) % frame !== 0n || (ticks !== undefined && ticks > end - start)) {
    unavailable("Premiere transition duration or frame boundary");
  }
  let neighbor;
  if (!forceSingleSided) {
    const index = target.clipIndex + (atStart ? -1 : 1);
    const adjacent = (await host.trackClipObjects(target.track))[index];
    if (!adjacent) unavailable("Premiere shared cut (use forceSingleSided for an isolated edge)");
    neighbor = await host.serializeClip(adjacent, sequence, "video", target.trackIndex, index);
    const other = clipSpan(neighbor, host);
    if ((atStart ? other.end !== start : other.start !== end) || (ticks !== undefined && ticks > other.end - other.start)) {
      unavailable("Premiere shared cut (requires touching clips long enough for the transition)");
    }
  }

  const factory = property(ppro, "TransitionFactory");
  const transition = await method(factory, "createVideoTransition")(matchName);
  if (!transition) unavailable("Premiere video transition");
  const options = method(ppro, "AddTransitionOptions")();
  method(options, "setApplyToStart")(atStart);
  if (forceSingleSided !== undefined) method(options, "setForceSingleSided")(forceSingleSided);
  if (ticks !== undefined) method(options, "setDuration")(host.premiereTickTime({ ticks: ticks.toString() }));
  if (alignment !== undefined) method(options, "setTransitionAlignment")(alignment);
  // Check the options handed to the action. They cannot confirm the resulting cut.
  const verifyOptions = () => {
    if (property(options, "applyToStart") !== atStart ||
        (forceSingleSided !== undefined && property(options, "forceSingleSided") !== forceSingleSided) ||
        (ticks !== undefined && property(property(options, "duration"), "ticks") !== ticks.toString()) ||
        (alignment !== undefined && property(options, "transitionAlignment") !== alignment)) {
      unavailable("Premiere transition options do not match the requested edge, duration or alignment");
    }
  };
  return { transition, options, neighbor, frame, verifyOptions };
}

export async function editVideoTransition(request: RpcRequest, host: Host) {
  return host.withProjectEditLock(request, async (project, checkDeadline) => {
    const [sequenceId, ref, payload, scope] = request.args ?? [];
    const remove = request.method === "removeVideo";
    const fields = remove ? ["position"] : ["position", "matchName", "durationFrames", "forceSingleSided", "alignment"];
    if (request.args?.length !== 4 || !isObject(payload) || Array.isArray(payload)
        || Object.keys(payload).some(key => !fields.includes(key))
        || (payload.position !== "start" && payload.position !== "end")) {
      unavailable("Premiere transition settings (position must be start or end)");
    }
    const atStart = payload.position === "start";
    const ppro = host.premiereModule();
    const constants = property(ppro, "Constants");
    await host.checkProjectScope(project, scope);
    const id = host.editId(sequenceId);
    const sequence = (await host.sequenceIndex(project)).get(id);
    if (!sequence) host.clipIdentityStale("Premiere sequence ID not found");
    const initial = await host.resolveClipTarget(sequence, ref);
    if (initial.target.mediaType !== "video") unavailable("Premiere video transition on a non-video clip");
    if (remove) clipSpan(initial.snapshot, host);
    const add = remove ? undefined : await prepareAdd(ppro, payload, atStart, sequence, initial, host);
    const position = property(property(constants, "TransitionPosition"), atStart ? "START" : "END");
    if (remove && position == null) unavailable("Premiere TransitionPosition");

    const current = (await host.sequenceIndex(project)).get(id);
    if (!current) host.clipIdentityStale("Premiere sequence disappeared before video transition");
    if (add && await host.clipSnapTolerance(current) !== add.frame) {
      host.clipIdentityStale("Premiere sequence timebase changed before video transition");
    }
    const neighbor = add?.neighbor && await host.revalidateClipBeforeLock(current, add.neighbor, add.neighbor);
    const clip = await host.revalidateClipBeforeLock(current, ref, initial.snapshot);
    const { target } = clip;
    if (target.mediaType !== "video" || target.trackIndex !== initial.target.trackIndex || target.clipIndex !== initial.target.clipIndex) {
      host.clipIdentityStale("Premiere clip position changed before video transition");
    }
    if (neighbor) {
      // A native ID can follow a clip to a different track while the factory awaits.
      const adjacent = neighbor.target;
      const span = clipSpan(clip.snapshot, host);
      const other = clipSpan(neighbor.snapshot, host);
      if (adjacent.mediaType !== "video" || adjacent.trackIndex !== target.trackIndex ||
          adjacent.clipIndex !== target.clipIndex + (atStart ? -1 : 1) ||
          (atStart ? other.end !== span.start : other.start !== span.end)) {
        host.clipIdentityStale("Premiere neighboring clip moved away from the requested cut");
      }
    }
    if ((await host.serializeTrack(target.track, target.trackIndex, "video")).isLocked === true) {
      unavailable("Premiere video transition on a locked track");
    }
    const before = await transitionCount(target.track, constants, host);
    if (remove && before === 0) unavailable("Premiere track has no video transitions");
    const create = method(target.clip, remove ? "createRemoveVideoTransitionAction" : "createAddVideoTransitionAction");
    const projectIdentity = await host.checkProjectScope(project, scope);
    const guard = { project, projectIdentity, sequence: current, sequenceIds: host.sequenceIdentityStrings(current) };
    const command = asString(request.options?.commandName) ?? (remove ? "Remove video transition" : "Add video transition");
    // Track-wide counts cannot tell whether this edge is clear. Submit exactly one action.
    let created = false;
    const action = () => {
      const value = add ? create(add.transition, add.options) : create(position);
      created = Boolean(value);
      return value;
    };
    await host.executeProjectActions(project, [action], command, () => {
      if (neighbor) host.verifyClipWriteUnderLock({ ...guard, ...neighbor }, checkDeadline);
      host.verifyClipWriteUnderLock({ ...guard, ...clip }, checkDeadline);
      const lock = host.syncReadValue(target.track, "isLocked", "locked");
      if (lock.ok ? host.booleanValue(lock.value) === true : lock.kind === "error") {
        unavailable("Premiere video track locked or lock check failed");
      }
      add?.verifyOptions();
      checkDeadline();
    }, true);

    if (!created) unavailable("Premiere video transition action not observed. Inspect the cut before any further edit");
    const warnings = ["Only track-wide transition counts are observable. Inspect the specified edge before any further edit."];
    let after: number | null = null;
    try {
      await host.checkProjectScope(project, scope);
      const latest = (await host.sequenceIndex(project)).get(id);
      if (!latest) host.clipIdentityStale("Premiere sequence disappeared after video transition");
      const readback = await host.revalidateClipBeforeLock(latest, ref, clip.snapshot);
      if (readback.target.mediaType !== "video" || readback.target.trackIndex !== target.trackIndex) {
        host.clipIdentityStale("Premiere video track changed after video transition");
      }
      after = await transitionCount(readback.target.track, constants, host);
      if (!remove && before > 0 && after === before) {
        warnings.push("Track count unchanged. A replacement cannot be distinguished from no change.");
      } else if (after !== before + (remove ? -1 : 1)) {
        warnings.push("Unexpected transition count change.");
      }
    } catch {
      warnings.push("Track count unavailable after commit.");
    }
    return {
      committed: true, editCommitted: true, readbackDetailAvailable: false,
      readbackConfirmed: false, readbackWarnings: warnings, trackIndex: target.trackIndex,
      trackTransitionCountBefore: before, trackTransitionCountAfter: after
    };
  });
}
