import { BridgeRpcError, methodNotFound, unavailable } from "../../core/src/errors";
import { DomRuntime } from "../../core/src/dom";
import type { HostAdapter } from "../../core/src/host-adapter";
import { ERROR_CODES, type RpcRequest } from "../../core/src/protocol";
import { asNumber, asString, evalJavaScript, isObject, maybePromise, optionalRequire, property, toFileUrl, type HostObject } from "../../core/src/runtime";
import { dispatchKeyframeRequest } from "./keyframes";
import { dispatchEffectRequest, type PremiereEffectHostDeps } from "./effects";
import { editVideoTransition, videoTransitionMatchNames } from "./video-transitions";

type Callable = (...args: unknown[]) => unknown;
const COLLECTION_LIMIT = 10000;
const TICKS_PER_SECOND = 254016000000;

type MarkState =
  | { kind: "set"; value: unknown }
  | { kind: "unset" }
  | { kind: "unknown"; reason: string };

interface TaintedMarkState {
  reason: string;
  expectedIn: MarkState;
  expectedOut: MarkState;
  taintedAfterSeq: number;
  verifiedPaths?: Set<string>;
}

let projectEditTail: Promise<void> = Promise.resolve();
let editRequestCounter = 0;
let nextProjectObjectId = 0;
const projectObjectIds = new WeakMap<object, number>();
const taintedProjectItemsByKey = new Map<string, TaintedMarkState>();
const taintedProjectItemsByRef = new WeakMap<object, TaintedMarkState>();

async function withProjectEditLock<T>(
  request: RpcRequest,
  fn: (project: unknown, checkDeadline: () => void) => Promise<T>
): Promise<T> {
  // Match the broker default when the caller omitted timeoutMs. Never interrupt restoration after a write.
  const deadline = Date.now() + (request.options?.timeoutMs ?? 30_000);
  const checkDeadline = () => {
    if (Date.now() >= deadline) throw new BridgeRpcError(ERROR_CODES.ERROR_TIMEOUT, "Premiere edit expired before writing");
  };
  const previous = projectEditTail;
  let release: (() => void) | undefined;
  const slot = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Reserve FIFO order before any lookup. A failed lookup must not let later requests pass the previous slot.
  projectEditTail = previous.then(() => slot);
  try {
    const project = await activeProject();
    await previous;
    checkDeadline();
    if (!project) unavailable("Premiere project");
    return await fn(project, checkDeadline);
  } finally {
    release?.();
  }
}

const domRuntime = new DomRuntime({
  roots(name) {
    if (name === "app" || name === "module" || name === "premierepro") return premiereModule();
    if (name === "uxp") return uxpModule();
    return undefined;
  }
});

export const premiereAdapter: HostAdapter = {
  capabilities() {
    return {
      host: "premiere",
      bridgeKind: "uxp",
      bridgeVersion: "0.1.0",
      hostVersion: premiereVersion(),
      namespaces: ["app", "project", "sequence", "track", "clip", "keyframe", "effect", "transition", "projectItem", "bin", "marker", "encoder", "export", "dom", "raw"],
      features: ["project", "sequence", "track", "clip", "keyframe", "effect", "transition", "projectItem", "bin", "marker", "encoder", "export", "structuredDom", "sourceRangeEdit", "scaleToFrameSizeEdit", "crossTrackMove", "clipEffects", "clipKeyframes"],
      methods: {
        app: ["getVersion"],
        project: ["getActive", "getSequences", "getActiveSequence", "getRootItem", "save", "saveAs", "createSequence", "deleteSequence", "importFiles", "open"],
        sequence: [
          "open",
          "getVideoTracks",
          "getAudioTracks",
          "insertProjectItem",
          "overwriteProjectItem",
          "insertProjectItemWithOptions",
          "overwriteProjectItemWithOptions"
        ],
        track: ["getClips", "setMute"],
        clip: ["getSelected", "setRange", "move", "clone", "remove", "edit", "setEnabled"],
        keyframe: ["list", "set", "remove"],
        effect: ["listAvailable", "getEffects", "addEffect", "removeEffect", "setParameter"],
        transition: ["listVideoMatchNames", "addVideo", "removeVideo"],
        projectItem: ["getChildren", "getSelected", "findByMediaPath", "changeMediaPath", "move", "remove"],
        bin: ["create"],
        marker: ["getMarkers", "create"],
        encoder: ["getManager", "getPresets", "getExportFileExtension", "encodeFile", "encodeProjectItem", "exportSequence"],
        export: ["getExporter", "exportFrame"],
        dom: ["root", "get", "set", "call", "construct", "keys", "snapshot", "release"],
        raw: ["evalJs"]
      }
    };
  },
  async dispatch(request: RpcRequest) {
    if (request.namespace === "dom") return domRuntime.dispatch(request);
    if (request.namespace === "app" && request.method === "getVersion") return premiereVersion();
    if (request.namespace === "project" && request.method === "getActive") return serializeProject(await activeProject());
    if (request.namespace === "project" && request.method === "getSequences") return serializeSequences(await projectSequences(await activeProject()));
    if (request.namespace === "project" && request.method === "getActiveSequence") return serializeSequence(await activeSequence());
    if (request.namespace === "project" && request.method === "getRootItem") return serializeProjectItem(await rootProjectItem());
    if (request.namespace === "project" && request.method === "save") return saveProject(request);
    if (request.namespace === "project" && request.method === "saveAs") return saveProjectAs(request);
    if (request.namespace === "project" && request.method === "createSequence") return createSequence(request);
    if (request.namespace === "project" && request.method === "deleteSequence") return deleteSequence(request);
    if (request.namespace === "sequence" && request.method === "open") return openSequence(request);
    if (request.namespace === "project" && request.method === "importFiles") return importFiles(request);
    if (request.namespace === "project" && request.method === "open") return openProject(request);
    if (request.namespace === "sequence" && request.method === "getVideoTracks") {
      return serializeTracks(await sequenceTracks(await requireSequence(request.args?.[0]), "video"), "video");
    }
    if (request.namespace === "sequence" && request.method === "getAudioTracks") {
      return serializeTracks(await sequenceTracks(await requireSequence(request.args?.[0]), "audio"), "audio");
    }
    if (request.namespace === "sequence" && (request.method === "insertProjectItem" || request.method === "insertProjectItemWithOptions")) {
      return editProjectItem(request, false);
    }
    if (request.namespace === "sequence" && (request.method === "overwriteProjectItem" || request.method === "overwriteProjectItemWithOptions")) {
      return editProjectItem(request, true);
    }
    if (request.namespace === "track" && request.method === "setMute") return setAudioTrackMute(request);
    if (request.namespace === "clip" && request.method === "setEnabled") return setAudioClipEnabled(request);
    if (request.namespace === "track" && request.method === "getClips") return trackClips(request);
    if (request.namespace === "clip" && request.method === "getSelected") return selectedClips(await requireSequence(request.args?.[0]));
    if (request.namespace === "clip" && request.method === "setRange") return setClipRange(request);
    if (request.namespace === "clip" && request.method === "move") return moveClip(request);
    if (request.namespace === "clip" && request.method === "clone") return cloneClip(request);
    if (request.namespace === "clip" && request.method === "remove") return removeClip(request);
    if (request.namespace === "clip" && request.method === "edit") return editClips(request);
    if (request.namespace === "keyframe") return dispatchKeyframeRequest(request, keyframeHost);
    if (request.namespace === "effect") return dispatchEffectRequest(request, effectHostDeps);
    if (request.namespace === "transition") {
      if (request.method === "listVideoMatchNames") return videoTransitionMatchNames(premiereModule());
      if (request.method === "addVideo" || request.method === "removeVideo") return editVideoTransition(request, videoTransitionHost);
    }
    if (request.namespace === "projectItem" && request.method === "getChildren") return projectItemChildren(request);
    if (request.namespace === "projectItem" && request.method === "getSelected") return selectedProjectItems();
    if (request.namespace === "projectItem" && request.method === "findByMediaPath") return projectItemsByMediaPath(request);
    if (request.namespace === "projectItem" && request.method === "changeMediaPath") return changeProjectItemMediaPath(request);
    if (request.namespace === "projectItem" && request.method === "move") return editMediaItem(request, true);
    if (request.namespace === "projectItem" && request.method === "remove") return editMediaItem(request, false);
    if (request.namespace === "bin" && request.method === "create") return createBin(request);
    if (request.namespace === "marker" && request.method === "getMarkers") return sequenceMarkers(await requireSequence(request.args?.[0]));
    if (request.namespace === "marker" && request.method === "create") return createMarker(request);
    if (request.namespace === "encoder" && request.method === "getManager") return serializeEncoderManager(await encoderManager());
    if (request.namespace === "encoder" && request.method === "getPresets") return encoderPresets();
    if (request.namespace === "encoder" && request.method === "getExportFileExtension") return getExportFileExtension(request);
    if (request.namespace === "encoder" && request.method === "encodeFile") return encodeFile(request);
    if (request.namespace === "encoder" && request.method === "encodeProjectItem") return encodeProjectItem(request);
    if (request.namespace === "encoder" && request.method === "exportSequence") return exportSequence(request);
    if (request.namespace === "export" && request.method === "getExporter") return serializeExporter(await exporterApi());
    if (request.namespace === "export" && request.method === "exportFrame") return exportFrame(request);
    if (request.namespace === "raw" && request.method === "evalJs") return evalJavaScript(asString(request.args?.[0]) ?? "", request.args?.slice(1) ?? []);
    methodNotFound(request.namespace, request.method);
  }
};

const videoTransitionHost = {
  premiereModule, withProjectEditLock, checkProjectScope, editId, sequenceIndex, sequenceIdentityStrings,
  resolveClipTarget, revalidateClipBeforeLock, verifyClipWriteUnderLock, executeProjectActions,
  clipIdentityStale, clipTickCount, clipSnapTolerance, premiereTickTime, trackClipObjects, serializeClip,
  serializeTrack, collectionItems, syncReadValue, booleanValue
};
export type VideoTransitionHost = typeof videoTransitionHost;

function premiereModule() {
  return optionalRequire("premierepro") ?? (globalThis as { premierepro?: Record<string, unknown> }).premierepro ?? {};
}

function uxpModule() {
  return optionalRequire("uxp") ?? (globalThis as { uxp?: Record<string, unknown> }).uxp ?? {};
}

function premiereVersion(): string {
  const premiere = premiereModule();
  const host = property(uxpModule(), "host");
  return asString(property(premiere, "version")) ?? asString(property(host, "version")) ?? "unknown";
}

async function activeProject() {
  const premiere = premiereModule();
  const projectApi = property(premiere, "Project");
  const getActiveProject = property<Callable>(projectApi, "getActiveProject") ?? property<Callable>(projectApi, "getActive");
  if (getActiveProject) return await maybePromise(getActiveProject.call(projectApi));
  return property(premiere, "project") ?? property(property(premiere, "app"), "project");
}

async function projectSequences(project: unknown, read = collectionItems): Promise<unknown[]> {
  if (!project) return [];
  const getSequences = property<Callable>(project, "getSequences");
  if (getSequences) return await read(await maybePromise(getSequences.call(project)), true);
  const sequences = property(project, "sequences") ?? property(project, "sequenceCollection");
  return await read(sequences, true);
}

async function checkActiveProjectIdentity(project: unknown, action: string) {
  const before = await readProjectIdentity(project);
  const current = await activeProject();
  if (!current || (current !== project && (await readProjectIdentity(current)).key !== before.key)) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, `Active Premiere project changed before ${action}`);
  }
  return before;
}

async function checkSaveTarget(project: unknown) {
  return await checkActiveProjectIdentity(project, "save");
}

async function saveProject(request: RpcRequest) {
  return await withProjectEditLock(request, async (project, checkDeadline) => {
    const save = property<Callable>(project, "save");
    if (!save) unavailable("Premiere project save");
    const beforeId = await checkSaveTarget(project);
    checkDeadline();
    if (await maybePromise(save.call(project)) === false) unavailable("Premiere project save failed");
    const afterId = await readProjectIdentity(project);
    propagateProjectTaints(beforeId.key, afterId.key);
    return serializeProject(project);
  });
}

async function saveProjectAs(request: RpcRequest) {
  return await withProjectEditLock(request, async (project, checkDeadline) => {
    const path = asString(request.args?.[0]);
    const saveAs = property<Callable>(project, "saveAs");
    if (!path || !saveAs) unavailable("Premiere project saveAs");
    const beforeId = await checkSaveTarget(project);
    checkDeadline();
    if (await maybePromise(saveAs.call(project, path)) === false) unavailable("Premiere project saveAs failed");
    const afterId = await readProjectIdentity(project);
    propagateProjectTaints(beforeId.key, afterId.key);
    const targetPath = normalizeProjectPath(path);
    if (targetPath) {
      const effectiveGuid = afterId.guid ?? beforeId.guid;
      const requestedKey = effectiveGuid
        ? `proj:guid:${effectiveGuid}|path:${targetPath}`
        : `proj:path:${targetPath}`;
      propagateProjectTaints(beforeId.key, requestedKey);
    }
    return serializeProject(project);
  });
}

// Project.open with OpenProjectOptions (Premiere 25.6+). Dialogs default to hidden so an unattended caller is
// never blocked by "Link Media" / warnings / conversion prompts; missing media simply stays offline.
async function openProject(request: RpcRequest) {
  const premiere = premiereModule();
  const payload = isObject(request.args?.[0]) ? request.args?.[0] : { path: request.args?.[0] };
  const path = asString(property(payload, "path"));
  if (!path) unavailable("Premiere project path");
  const projectApi = property(premiere, "Project");
  const open = property<Callable>(projectApi, "open");
  if (!open) unavailable("Premiere Project.open");
  const Options = property<new () => unknown>(premiere, "OpenProjectOptions");
  const flag = (camel: string, snake: string, fallback: boolean) =>
    booleanValue(property(payload, camel) ?? property(payload, snake)) ?? fallback;
  let options: unknown;
  if (Options) {
    options = new Options();
    const settings: Array<[string, boolean]> = [
      ["setShowLocateFileDialog", flag("showLocateFileDialog", "show_locate_file_dialog", false)],
      ["setShowWarningDialog", flag("showWarningDialog", "show_warning_dialog", false)],
      ["setShowConvertProjectDialog", flag("showConvertProjectDialog", "show_convert_project_dialog", false)],
      ["setAddToMRUList", flag("addToMRUList", "add_to_mru_list", true)]
    ];
    for (const [setter, value] of settings) property<Callable>(options, setter)?.call(options, value);
  }
  const project = await maybePromise(options === undefined ? open.call(projectApi, path) : open.call(projectApi, path, options));
  if (!project) unavailable("Premiere Project.open failed");
  return serializeProject(project);
}

// Relink one clip project item to another file and report the offline state before and after.
async function changeProjectItemMediaPath(request: RpcRequest) {
  const item = await requireProjectItem(request.args?.[0]);
  const payload = isObject(request.args?.[1]) ? request.args?.[1] : { path: request.args?.[1] };
  const path = asString(property(payload, "path") ?? property(payload, "mediaPath") ?? property(payload, "media_path"));
  if (!path) unavailable("Premiere media path");
  const clip = await castProjectItem(item, "ClipProjectItem");
  if (!clip) unavailable("Premiere clip project item");
  const canChange = property<Callable>(clip, "canChangeMediaPath");
  if (canChange && (await maybePromise(canChange.call(clip))) === false) unavailable("Premiere cannot change this item's media path");
  const change = property<Callable>(clip, "changeMediaFilePath");
  if (!change) unavailable("Premiere ClipProjectItem.changeMediaFilePath");
  const offlineBefore = booleanValue(await readValue(clip, "isOffline"));
  const override = booleanValue(property(payload, "overrideCompatibilityCheck") ?? property(payload, "override_compatibility_check")) ?? false;
  if (await maybePromise(change.call(clip, path, override)) === false) unavailable("Premiere changeMediaFilePath failed");
  return {
    item: await serializeProjectItem(item),
    offlineBefore,
    offlineAfter: booleanValue(await readValue(clip, "isOffline")),
    mediaPath: await projectItemMediaPath(item)
  };
}

async function createSequence(request: RpcRequest) {
  const project = await activeProject();
  const payload = isObject(request.args?.[0]) ? request.args?.[0] : { name: request.args?.[0] };
  const name = asString(property(payload, "name"));
  const presetPath = asString(property(payload, "presetPath") ?? property(payload, "preset_path"));
  if (!name) unavailable("Premiere sequence name");
  const createWithPreset = property<Callable>(project, "createSequenceWithPresetPath");
  const create = property<Callable>(project, "createSequence");
  if (presetPath && createWithPreset) return serializeSequence(await maybePromise(createWithPreset.call(project, name, presetPath)));
  if (!create) unavailable("Premiere project.createSequence");
  // Premiere rejects an explicit undefined preset ("Illegal Parameter type"): omit the argument when absent.
  const created = presetPath ? create.call(project, name, presetPath) : create.call(project, name);
  return serializeSequence(await maybePromise(created));
}

function editId(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_UNAVAILABLE, "Premiere edit requires a stable ID");
}

async function checkProjectScope(project: unknown, scope: unknown) {
  const actual = await checkActiveProjectIdentity(project, "project edit");
  const guid = property(scope, "guid");
  const path = property(scope, "path");
  if ((!guid && !path) || (guid !== undefined && (!guid || guid !== actual.guid))
    || (path !== undefined && (!actual.path || !sameExpectedProjectPath(path, actual.path)))) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Premiere project GUID or path does not match");
  }
  return actual;
}

async function sequenceIndex(project: unknown, read = collectionItems) {
  const result = new Map<string, unknown>();
  for (const sequence of await projectSequences(project, read)) {
    const id = editId(sequenceId(sequence));
    if (result.has(id)) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_AMBIGUOUS, "Duplicate Premiere sequence ID");
    result.set(id, sequence);
  }
  return result;
}

// Keep a separate strict traversal for writes: read-only lookup can skip duplicates
// and fall back to a name or path. Neither is safe when removing a project item.
async function projectItemIndex(project: unknown, read = collectionItems) {
  const result = new Map<string, { item: unknown; parent?: unknown }>();
  const queue: Array<{ item: unknown; parent?: unknown }> = [{ item: await rootProjectItem(project) }];
  for (const entry of queue) {
    const id = editId(await projectItemId(entry.item));
    if (result.has(id)) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_AMBIGUOUS, "Duplicate Premiere project item ID");
    result.set(id, entry);
    for (const child of await projectItemChildObjects(entry.item, read)) {
      queue.push({ item: child, parent: entry.item });
      validateCollectionCount(queue.length);
    }
  }
  return result;
}

// A partial iterator or a stale first count can hide references. Destructive
// scans require all declared counts to agree with the items actually read.
async function scanCollection(value: unknown) {
  const raw = await maybePromise(value);
  const items = await collectionItems(raw, true);
  // Read arrays by index if a custom iterator could skip entries.
  if (Array.isArray(raw)) return raw[Symbol.iterator] === Array.prototype[Symbol.iterator] ? items : items.slice();
  if (isObject(raw)) {
    for (const name of [...collectionCountNames, ...collectionCountMethods]) {
      if (!(name in raw)) continue;
      const count = asNumber(await readValue(raw, name));
      validateCollectionCount(count);
      if (count !== items.length) unavailable("Complete Premiere collection (count mismatch)");
    }
  }
  return items;
}

async function requireUnusedItem(
  sequences: Map<string, unknown>, items: Awaited<ReturnType<typeof projectItemIndex>>,
  itemId: string, exceptSequence?: string
) {
  // Two reads of getSequences can consistently omit the same parent sequence.
  // Pair sequence IDs with project item IDs, never with names or each other.
  const owners = new Map<string, string>();
  for (const [id, sequence] of sequences) {
    const linked = editId(await projectItemId(await readValue(sequence, "getProjectItem")));
    if (owners.has(linked) || !items.get(linked)?.parent || (linked === itemId) !== (id === exceptSequence)) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Conflicting Premiere sequence project item");
    }
    owners.set(linked, id);
  }
  for (const [key, { item, parent }] of items) {
    if (!parent) continue;
    const clip = await castProjectItem(item, "ClipProjectItem") ?? item;
    const isSequence = await readValue(clip, "isSequence");
    const owner = owners.get(key);
    if (isSequence === undefined && owner === undefined && await castProjectItem(item, "FolderItem")) continue;
    if (typeof isSequence !== "boolean" || isSequence !== (owner !== undefined)) {
      unavailable("Complete Premiere sequence list");
    }
    if (isSequence && property(clip, "getSequence") && editId(sequenceId(await readValue(clip, "getSequence"))) !== owner) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Conflicting Premiere sequence identity");
    }
  }
  let scanned = 0;
  for (const [id, sequence] of sequences) {
    if (id === exceptSequence) continue;
    for (const media of ["video", "audio"] as const) {
      for (const track of await sequenceTracks(sequence, media, scanCollection)) {
        for (const clip of await trackClipObjects(track, scanCollection)) {
          validateCollectionCount(++scanned);
          const item = await readValue(clip, "getProjectItem", "projectItem");
          if (editId(await projectItemId(item)) === itemId) {
            throw new BridgeRpcError(ERROR_CODES.ERROR_HOST_SCRIPT, "Premiere project item is referenced by a sequence");
          }
        }
      }
    }
  }
}

async function openSequence(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const id = editId(request.args?.[0]);
    const sequence = (await sequenceIndex(project)).get(id);
    if (!sequence) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequence ID not found");
    const open = property<Callable>(project, "openSequence");
    const activate = property<Callable>(project, "setActiveSequence");
    if (!open) unavailable("Premiere project.openSequence");
    await checkActiveProjectIdentity(project, "open sequence");
    checkDeadline();
    if (await maybePromise(open.call(project, sequence)) !== true) unavailable("Premiere openSequence failed");
    let active = await activeSequence(project);
    if ((sequenceId(active)?.toString() !== id) && activate) {
      await checkActiveProjectIdentity(project, "activate sequence");
      checkDeadline();
      if (await maybePromise(activate.call(project, sequence)) !== true) unavailable("Premiere setActiveSequence failed");
      active = await activeSequence(project);
    }
    await checkActiveProjectIdentity(project, "open sequence readback");
    if (editId(sequenceId(active)) !== id) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Premiere did not activate the requested sequence");
    }
    return serializeSequence(active);
  });
}

async function deleteSequence(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const id = editId(request.args?.[0]);
    const scope = request.args?.[1];
    await checkProjectScope(project, scope);
    const remove = property<Callable>(project, "deleteSequence");
    if (!remove) unavailable("Premiere project.deleteSequence");
    const sequences = await sequenceIndex(project, scanCollection);
    const sequence = sequences.get(id);
    if (!sequence) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequence ID not found");
    const snapshot = await serializeSequence(sequence);
    // A sequence GUID and the ID of its project item are different namespaces.
    const itemId = editId(await projectItemId(await readValue(sequence, "getProjectItem")));
    const items = await projectItemIndex(project, scanCollection);
    await requireUnusedItem(sequences, items, itemId, id);

    const current = await sequenceIndex(project, scanCollection);
    const target = current.get(id);
    if (current.size !== sequences.size || [...sequences.keys()].some(key => !current.has(key))
      || editId(await projectItemId(await readValue(target, "getProjectItem"))) !== itemId) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequences changed during reference scan");
    }
    await checkProjectScope(project, scope);
    checkDeadline();
    if (await maybePromise(remove.call(project, target)) !== true) unavailable("Premiere deleteSequence failed");
    try {
      const remaining = await sequenceIndex(project, scanCollection);
      await checkProjectScope(project, scope);
      if (remaining.size !== sequences.size - 1 || remaining.has(id) || [...remaining.keys()].some(key => !sequences.has(key))) {
        throw new Error("Unexpected sequence list after deleteSequence");
      }
      return { deleted: true, sequence: snapshot, readbackConfirmed: true };
    } catch (error) {
      return { deleted: false, sequence: snapshot, hostAccepted: true, readbackConfirmed: false, readbackWarnings: [errorMessage(error)] };
    }
  });
}

async function editProjectItem(request: RpcRequest, overwrite: boolean) {
  const requestSeq = ++editRequestCounter;
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const sequence = await requireSequence(request.args?.[0], project);
    const payload = isObject(request.args?.[1]) ? request.args?.[1] : {};
    const item = await requireProjectItem(property(payload, "projectItem") ?? property(payload, "project_item"), project);
    const time = premiereTickTime(property(payload, "time") ?? 0);
    const videoTrack = asNumber(property(payload, "videoTrack") ?? property(payload, "video_track")) ?? 0;
    const audioTrack = asNumber(property(payload, "audioTrack") ?? property(payload, "audio_track")) ?? 0;
    // Optional source range: the project item's in/out are set for the edit and restored (or cleared) afterwards, so
    // the timeline clip uses that part of the media while the item keeps its own marks.
    const sourceIn = optionalTickTime(firstDefined(payload, "sourceIn", "source_in", "inPoint", "in_point"));
    const sourceOut = optionalTickTime(firstDefined(payload, "sourceOut", "source_out", "outPoint", "out_point"));
    const scaleToFrameSize = booleanValue(firstDefined(payload, "scaleToFrameSize", "scale_to_frame_size")) === true;
    const premiere = premiereModule();
    const editorType = property(premiere, "SequenceEditor");
    const getEditor = property<Callable>(editorType, "getEditor");
    const editor = getEditor ? getEditor.call(editorType, sequence) : null;
    const method = property<Callable>(editor, overwrite ? "createOverwriteItemAction" : "createInsertProjectItemAction");
    if (!method) unavailable(`Premiere SequenceEditor ${overwrite ? "overwrite" : "insert"}`);
    const createEdit = () => overwrite
      ? method.call(editor, item, time, videoTrack, audioTrack)
      : method.call(editor, item, time, videoTrack, audioTrack, booleanValue(property(payload, "limitShift") ?? property(payload, "limit_shift")) ?? false);
    const ranged = sourceIn !== undefined || sourceOut !== undefined;
    const lookup = await projectItemTaintLookup(project, item);
    await assertProjectItemNotTainted(item, lookup, requestSeq, premiere);
    if (!ranged && !scaleToFrameSize) {
      const command = asString(request.options?.commandName) ?? (overwrite ? "Overwrite project item" : "Insert project item");
      await executeProjectActions(project, [createEdit], command, checkDeadline);
      const readback = await readBackAfterEdit(sequence, item);
      return { edited: true, mode: overwrite ? "overwrite" : "insert", ...readback };
    }
    const clipItem = await castProjectItem(item, "ClipProjectItem");
    if (!clipItem) unavailable("Premiere ClipProjectItem (source range / scale to frame size need a media clip)");
    const setInOut = property<Callable>(clipItem, "createSetInOutPointsAction");
    const setInPoint = property<Callable>(clipItem, "createSetInPointAction");
    const setOutPoint = property<Callable>(clipItem, "createSetOutPointAction");
    const clearInOut = property<Callable>(clipItem, "createClearInOutPointsAction");
    const setScale = property<Callable>(clipItem, "createSetScaleToFrameSizeAction");
    if (ranged && !setInOut) unavailable("Premiere ClipProjectItem.createSetInOutPointsAction");
    if (scaleToFrameSize && !setScale) unavailable("Premiere ClipProjectItem.createSetScaleToFrameSizeAction");
    const commandName = asString(request.options?.commandName) ?? (overwrite ? "Overwrite project item range" : "Insert project item range");
    // UXP 25.6: getInPoint/getOutPoint take a media type and return a negative sentinel when no mark is set.
    let previousIn: MarkState = { kind: "unset" };
    let previousOut: MarkState = { kind: "unset" };
    let rangeIn: unknown = sourceIn;
    let rangeOut: unknown = sourceOut;
    const restoreActions: Array<() => unknown> = [];
    if (ranged) {
      const currentMarks = await readItemMarkStates(clipItem, premiere);
      previousIn = currentMarks.inState;
      previousOut = currentMarks.outState;
      const bothSet = previousIn.kind === "set" && previousOut.kind === "set";
      const bothUnset = previousIn.kind === "unset" && previousOut.kind === "unset";
      const singleIn = previousIn.kind === "set" && previousOut.kind === "unset";
      const singleOut = previousIn.kind === "unset" && previousOut.kind === "set";
      // Read TIME_INVALID once and build the full restore plan BEFORE tx 1 commits so nothing after tx 1 can throw
      // outside the compensation/taint try/catch block.
      let timeInvalid: unknown;
      let hasTimeInvalid = false;
      if (singleIn || singleOut) {
        timeInvalid = property(property(premiere, "TickTime"), "TIME_INVALID");
        hasTimeInvalid = timeInvalid !== undefined && timeInvalid !== null;
      }
      if (bothUnset && !clearInOut) unavailable("Premiere ClipProjectItem.createClearInOutPointsAction");
      if (singleIn && !hasTimeInvalid) {
        if (!clearInOut) unavailable("Premiere ClipProjectItem.createClearInOutPointsAction");
        if (!setInPoint) unavailable("Premiere ClipProjectItem.createSetInPointAction (cannot restore single-ended inPoint mark)");
      }
      if (singleOut && !hasTimeInvalid) {
        if (!clearInOut) unavailable("Premiere ClipProjectItem.createClearInOutPointsAction");
        if (!setOutPoint) unavailable("Premiere ClipProjectItem.createSetOutPointAction (cannot restore single-ended outPoint mark)");
      }
      // An open range runs to the media's start or end; the item's own marks are not used, so the result does not
      // depend on hidden project state.
      if (rangeIn === undefined || rangeOut === undefined) {
        const bounds = await mediaBounds(clipItem);
        if (rangeIn === undefined) rangeIn = bounds?.start;
        if (rangeOut === undefined) rangeOut = bounds?.end;
        if (rangeIn === undefined || rangeOut === undefined) unavailable("Premiere media start/duration (give both sourceIn and sourceOut)");
      }
      const order = compareTickTimes(rangeIn, rangeOut);
      if (order === undefined) unavailable("Premiere source range (cannot compare sourceIn and sourceOut)");
      if (order >= 0) unavailable("Premiere source range (sourceIn must be less than sourceOut)");
      if (bothSet && previousIn.kind === "set" && previousOut.kind === "set") {
        const savedIn = previousIn.value;
        const savedOut = previousOut.value;
        restoreActions.push(() => setInOut!.call(clipItem, savedIn, savedOut));
      } else if (bothUnset) {
        restoreActions.push(() => clearInOut!.call(clipItem));
      } else if (singleIn && previousIn.kind === "set") {
        const savedIn = previousIn.value;
        if (hasTimeInvalid) {
          // Premiere 25.6.3 exposes createSetInPointAction on the prototype but throws at runtime; TIME_INVALID restores in-only atomically.
          restoreActions.push(() => setInOut!.call(clipItem, savedIn, timeInvalid));
        } else {
          restoreActions.push(() => clearInOut!.call(clipItem));
          restoreActions.push(() => setInPoint!.call(clipItem, savedIn));
        }
      } else if (previousOut.kind === "set") {
        const savedOut = previousOut.value;
        if (hasTimeInvalid) {
          restoreActions.push(() => setInOut!.call(clipItem, timeInvalid, savedOut));
        } else {
          restoreActions.push(() => clearInOut!.call(clipItem));
          restoreActions.push(() => setOutPoint!.call(clipItem, savedOut));
        }
      }
    }
    // Two transactions: Premiere 25.6 builds the insert/overwrite action from the item's marks at creation time, so the
    // marks must already be committed when that action is created (one compound action places the whole media).
    const prepare: Array<() => unknown> = [];
    if (scaleToFrameSize) prepare.push(() => setScale!.call(clipItem));
    if (ranged) prepare.push(() => setInOut!.call(clipItem, rangeIn, rangeOut));
    await executeProjectActions(project, prepare, commandName, checkDeadline);
    try {
      await executeProjectActions(project, ranged ? [createEdit, ...restoreActions] : [createEdit], commandName);
    } catch (error) {
      const notes: string[] = [];
      if (scaleToFrameSize) notes.push("scaleToFrameSize was already committed in the first transaction");
      if (ranged) {
        try {
          await executeProjectActions(project, restoreActions, commandName);
          notes.push("temporary project item marks were restored");
        } catch (restoreError) {
          markProjectItemTainted(item, lookup.primaryKey, {
            reason: errorMessage(restoreError),
            expectedIn: previousIn,
            expectedOut: previousOut,
            taintedAfterSeq: editRequestCounter
          });
          notes.push(
            `failed to restore temporary project item marks (${errorMessage(restoreError)}); temporary marks may remain on the item, so inspect the project before retrying`
          );
        }
      }
      if (notes.length) unavailable(`${errorMessage(error)} (${notes.join("; ")})`);
      throw error;
    }

    const readback = await readBackAfterEdit(sequence, item);
    return {
      edited: true,
      mode: overwrite ? "overwrite" : "insert",
      sourceIn: sourceIn === undefined ? undefined : serializeTime(sourceIn),
      sourceOut: sourceOut === undefined ? undefined : serializeTime(sourceOut),
      scaleToFrameSize,
      transactionsCommitted: 2,
      marksRestored: ranged,
      ...readback
    };
  });
}

// ---- Single-clip timeline edits: setRange / move / clone / remove ----

type ClipMediaType = "video" | "audio";

interface DerivedClipLocator {
  sequenceId: string;
  mediaType: ClipMediaType;
  trackIndex: number;
  clipIndex: number;
}

interface ClipReferenceClaims {
  id?: string | number;
  idSource?: "native" | "derived";
  projectItemId?: string;
  sequenceId?: string;
  mediaType?: ClipMediaType;
  trackIndex?: number;
  clipIndex?: number;
  name?: string;
  mediaPath?: string;
  timeClaims: Array<[string, unknown]>;
}

interface ClipTarget {
  clip: unknown;
  track: unknown;
  mediaType: ClipMediaType;
  trackIndex: number;
  clipIndex: number;
}

type ClipSnapshot = Awaited<ReturnType<typeof serializeClip>>;

function clipIdentityMismatch(message: string): never {
  throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, message);
}

function clipIdentityStale(message: string): never {
  throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, message);
}

function clipIdentityAmbiguous(message: string): never {
  throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_AMBIGUOUS, message);
}

function clipIdentityUnavailable(message: string): never {
  throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_UNAVAILABLE, message);
}

interface AliasEntry {
  name: string;
  value: unknown;
}

function aliasEntries(payload: unknown, names: readonly string[]): AliasEntry[] {
  const entries: AliasEntry[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) continue;
    seen.add(name);
    const value = property(payload, name);
    if (value !== undefined && value !== null) entries.push({ name, value });
  }
  return entries;
}

function sameScalarAlias(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (isObject(a) && isObject(b)) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  if (a === undefined || a === null || b === undefined || b === null) return false;
  return String(a) === String(b);
}

function sameCaseInsensitiveStringAlias(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

function sameTimeAlias(a: unknown, b: unknown): boolean {
  const left = clipTickCount(a);
  const right = clipTickCount(b);
  return left !== undefined && right !== undefined && left === right;
}

function sameIntegerAlias(a: unknown, b: unknown): boolean {
  const left = asNumber(a);
  const right = asNumber(b);
  return left !== undefined && right !== undefined && left === right;
}

function sameBooleanAlias(a: unknown, b: unknown): boolean {
  const left = booleanValue(a);
  return left !== undefined && left === booleanValue(b);
}

function agreeAliases(
  payload: unknown,
  names: readonly string[],
  label: string,
  same: (a: unknown, b: unknown) => boolean
): unknown {
  const entries = aliasEntries(payload, names);
  if (!entries.length) return undefined;
  for (let index = 1; index < entries.length; index += 1) {
    if (!same(entries[0].value, entries[index].value)) {
      unavailable(`Premiere ${label}: conflicting values for ${entries[0].name} and ${entries[index].name}`);
    }
  }
  return entries[0].value;
}

function clipScalarClaim(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  unavailable(label);
}

function clipNonNegativeIntegerClaim(value: unknown, label: string): number | undefined {
  if (value === undefined) return undefined;
  const parsed = asNumber(value);
  if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) unavailable(label);
  return parsed;
}

function clipInteger(value: unknown, label: string, fallback?: number): number {
  if (value === undefined) {
    if (fallback !== undefined) return fallback;
    unavailable(label);
  }
  const parsed = asNumber(value);
  if (parsed === undefined || !Number.isInteger(parsed)) unavailable(label);
  return parsed;
}

function clipMediaTypeClaim(value: unknown): ClipMediaType | undefined {
  if (value === undefined) return undefined;
  const text = asString(value)?.toLowerCase();
  if (text !== "video" && text !== "audio") unavailable("Premiere clip reference media type (video or audio)");
  return text;
}

function optionalBooleanField(payload: unknown, names: string[], fallback: boolean, label: string): boolean {
  const value = agreeAliases(payload, names, label, sameBooleanAlias);
  if (value === undefined) return fallback;
  const parsed = booleanValue(value);
  if (parsed === undefined) unavailable(label);
  return parsed;
}

function parseClipReference(ref: unknown): ClipReferenceClaims {
  if (typeof ref === "string" || (typeof ref === "number" && Number.isFinite(ref))) {
    if (typeof ref === "string" && ref.length === 0) unavailable("Premiere clip id");
    return { id: ref, timeClaims: [] };
  }
  if (!isObject(ref) || Array.isArray(ref)) unavailable("Premiere clip reference");
  const idValue = firstDefined(ref, "id");
  let id: string | number | undefined;
  if (idValue !== undefined) {
    if (typeof idValue === "string" && idValue.length > 0) id = idValue;
    else if (typeof idValue === "number" && Number.isFinite(idValue)) id = idValue;
    else unavailable("Premiere clip id");
  }
  let idSource: "native" | "derived" | undefined;
  const idSourceValue = agreeAliases(ref, ["idSource", "id_source"], "clip reference idSource", sameCaseInsensitiveStringAlias);
  if (idSourceValue !== undefined) {
    const parsed = asString(idSourceValue)?.toLowerCase();
    if (parsed !== "native" && parsed !== "derived") unavailable("Premiere clip idSource (native or derived)");
    idSource = parsed;
  }
  if (idSource !== undefined && id === undefined) unavailable("Premiere clip idSource without a clip id");
  const nameValue = firstDefined(ref, "name");
  if (nameValue !== undefined && typeof nameValue !== "string") unavailable("Premiere clip reference name");
  const mediaPathValue = agreeAliases(ref, ["mediaPath", "media_path"], "clip reference mediaPath", sameScalarAlias);
  if (mediaPathValue !== undefined && typeof mediaPathValue !== "string") unavailable("Premiere clip reference mediaPath");
  const timeClaims: Array<[string, unknown]> = [];
  for (const [key, snake] of [
    ["start", "start"],
    ["end", "end"],
    ["inPoint", "in_point"],
    ["outPoint", "out_point"],
    ["duration", "duration"]
  ] as const) {
    const value = agreeAliases(ref, [key, snake], `clip reference ${key}`, sameTimeAlias);
    if (value !== undefined) timeClaims.push([key, value]);
  }
  return {
    id,
    idSource,
    projectItemId: clipScalarClaim(agreeAliases(ref, ["projectItemId", "project_item_id"], "clip reference projectItemId", sameScalarAlias), "Premiere clip projectItemId"),
    sequenceId: clipScalarClaim(agreeAliases(ref, ["sequenceId", "sequence_id", "parentSequenceId", "parent_sequence_id"], "clip reference sequenceId", sameScalarAlias), "Premiere clip sequenceId"),
    mediaType: clipMediaTypeClaim(agreeAliases(ref, ["mediaType", "media_type"], "clip reference mediaType", sameCaseInsensitiveStringAlias)),
    trackIndex: clipNonNegativeIntegerClaim(agreeAliases(ref, ["track", "trackIndex", "track_index"], "clip reference track", sameIntegerAlias), "Premiere clip reference track (non-negative integer)"),
    clipIndex: clipNonNegativeIntegerClaim(agreeAliases(ref, ["index", "clipIndex", "clip_index"], "clip reference index", sameIntegerAlias), "Premiere clip reference index (non-negative integer)"),
    name: nameValue as string | undefined,
    mediaPath: mediaPathValue as string | undefined,
    timeClaims
  };
}

function sequenceIdentityStrings(sequence: unknown): string[] {
  const values = [
    property(sequence, "id"),
    property(sequence, "guid"),
    property(sequence, "sequenceId"),
    property(sequence, "sequenceID")
  ];
  const result: string[] = [];
  for (const value of values) {
    const serialized = serializeId(value);
    if (serialized !== undefined && String(serialized).length > 0) result.push(String(serialized));
  }
  return result;
}

function parseDerivedClipLocator(id: string): DerivedClipLocator | undefined {
  const parts = id.split("/");
  if (parts.length < 4) return undefined;
  const mediaText = parts[parts.length - 3].toLowerCase();
  if (mediaText !== "video" && mediaText !== "audio") return undefined;
  const trackText = parts[parts.length - 2];
  const clipText = parts[parts.length - 1];
  if (!/^\d+$/.test(trackText) || !/^\d+$/.test(clipText)) return undefined;
  const trackIndex = Number(trackText);
  const clipIndex = Number(clipText);
  if (!Number.isSafeInteger(trackIndex) || !Number.isSafeInteger(clipIndex)) return undefined;
  const sequenceId = parts.slice(0, parts.length - 3).join("/");
  if (!sequenceId) return undefined;
  return { sequenceId, mediaType: mediaText, trackIndex, clipIndex };
}

function clipTickCount(value: unknown): bigint | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? BigInt(Math.round(value * TICKS_PER_SECOND)) : undefined;
  }
  if (typeof value === "string") return /^-?\d+$/.test(value) ? BigInt(value) : undefined;
  if (!isObject(value)) return undefined;
  const ticks = asString(property(value, "ticks"));
  if (ticks !== undefined && /^-?\d+$/.test(ticks)) return BigInt(ticks);
  const seconds = asNumber(property(value, "seconds"));
  if (seconds !== undefined && Number.isFinite(seconds)) return BigInt(Math.round(seconds * TICKS_PER_SECOND));
  return undefined;
}

function clipTimeTicks(value: unknown, label: string, allowNegative: boolean): bigint {
  const ticks = clipTickCount(value);
  if (ticks === undefined) unavailable(`${label} (seconds or {ticks})`);
  if (!allowNegative && ticks < BigInt(0)) unavailable(`${label} (must not be negative)`);
  return ticks;
}

async function clipAtPosition(sequence: unknown, mediaType: ClipMediaType, trackIndex: number, clipIndex: number): Promise<ClipTarget> {
  const tracks = await sequenceTracks(sequence, mediaType);
  const track = tracks[trackIndex];
  if (!track) {
    clipIdentityStale(`Premiere clip track ${trackIndex} (${mediaType}) is not present in the parent sequence; the clip reference may be stale`);
  }
  const clips = await trackClipObjects(track);
  const clip = clips[clipIndex];
  if (!clip) {
    clipIdentityStale(`Premiere clip ${mediaType}/${trackIndex}/${clipIndex} is not present in the parent sequence; the clip reference may be stale`);
  }
  return { clip, track, mediaType, trackIndex, clipIndex };
}

async function findClipByNativeId(sequence: unknown, nativeId: string): Promise<ClipTarget> {
  let found: ClipTarget | undefined;
  for (const mediaType of ["video", "audio"] as const) {
    const tracks = await sequenceTracks(sequence, mediaType);
    for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
      const clips = await trackClipObjects(tracks[trackIndex]);
      for (let clipIndex = 0; clipIndex < clips.length; clipIndex += 1) {
        const clip = clips[clipIndex];
        const candidate = serializeId(property(clip, "id") ?? property(clip, "nodeId") ?? property(clip, "nodeID"));
        if (candidate === undefined || String(candidate) !== nativeId) continue;
        if (found) clipIdentityAmbiguous(`Premiere clip id ${nativeId} matches more than one clip in the parent sequence`);
        found = { clip, track: tracks[trackIndex], mediaType, trackIndex, clipIndex };
      }
    }
  }
  if (!found) clipIdentityMismatch(`Premiere clip ${nativeId} was not found in the parent sequence`);
  return found;
}

async function resolveClipTarget(sequence: unknown, ref: unknown) {
  const claims = parseClipReference(ref);
  const sequenceIds = sequenceIdentityStrings(sequence);
  if (claims.sequenceId !== undefined && !sequenceIds.includes(claims.sequenceId)) {
    clipIdentityMismatch(`Premiere clip reference belongs to sequence ${claims.sequenceId}, not the parent sequence`);
  }
  const idText = claims.id === undefined ? undefined : String(claims.id);
  let derived: DerivedClipLocator | undefined;
  if (idText !== undefined && claims.idSource !== "native") derived = parseDerivedClipLocator(idText);
  if (claims.idSource === "derived" && !derived) {
    unavailable("Premiere clip reference id is not a derived clip locator");
  }
  const nativeReference = idText !== undefined && !derived;
  if (!nativeReference) {
    // Derived ids and locators only name a position. A write must carry a full range fingerprint:
    // the media identity, the media inPoint/outPoint range and the sequence start/end range, all
    // convertible to comparable ticks. A same-media clip can share the start but use a different
    // in/out range, so neither duration nor a single boundary is sufficient.
    // The UXP host (25.6.3) exposes no stable clip id for derived clips; a rebuilt clip with the
    // exact same media id, in/out range, timeline range and other fields is inherently
    // indistinguishable. This contract does not claim persistent unique identity for such clips.
    const requiredClaims = ["start", "end", "inPoint", "outPoint"] as const;
    const hasComparableRange = requiredClaims.every((key) => {
      const entry = claims.timeClaims.find(([name]) => name === key);
      return entry !== undefined && clipTickCount(entry[1]) !== undefined;
    });
    const hasVerifiableFingerprint = claims.projectItemId !== undefined && hasComparableRange;
    if (!hasVerifiableFingerprint) {
      clipIdentityUnavailable(
        "Premiere clip reference has no verifiable identity: a derived id or track/index locator is positional only; pass a serialized clip snapshot with projectItemId and comparable media inPoint/outPoint plus sequence start/end (or a native clip id)"
      );
    }
  }
  let target: ClipTarget | undefined;
  if (derived) {
    if (!sequenceIds.includes(derived.sequenceId)) {
      clipIdentityMismatch(`Premiere clip ${idText} belongs to sequence ${derived.sequenceId}, not the parent sequence`);
    }
    target = await clipAtPosition(sequence, derived.mediaType, derived.trackIndex, derived.clipIndex);
  } else if (idText !== undefined) {
    target = await findClipByNativeId(sequence, idText);
  } else {
    if (claims.mediaType === undefined || claims.trackIndex === undefined || claims.clipIndex === undefined) {
      unavailable("Premiere clip reference (give a clip id or mediaType, track and index)");
    }
    target = await clipAtPosition(sequence, claims.mediaType, claims.trackIndex, claims.clipIndex);
  }
  if (claims.mediaType !== undefined && claims.mediaType !== target.mediaType) {
    clipIdentityMismatch(`Premiere clip media type ${claims.mediaType} does not match the referenced clip`);
  }
  if (claims.trackIndex !== undefined && claims.trackIndex !== target.trackIndex) {
    clipIdentityMismatch(`Premiere clip track ${claims.trackIndex} does not match the referenced clip`);
  }
  if (claims.clipIndex !== undefined && claims.clipIndex !== target.clipIndex) {
    clipIdentityMismatch(`Premiere clip index ${claims.clipIndex} does not match the referenced clip`);
  }
  const snapshot = await serializeClip(target.clip, sequence, target.mediaType, target.trackIndex, target.clipIndex);
  if (claims.idSource === "native" && (snapshot.idSource !== "native" || String(snapshot.id) !== String(claims.id))) {
    clipIdentityMismatch("Premiere clip id does not match the referenced clip");
  }
  if (
    claims.projectItemId !== undefined &&
    (snapshot.projectItemId === undefined || snapshot.projectItemId === null || String(snapshot.projectItemId) !== claims.projectItemId)
  ) {
    clipIdentityMismatch("Premiere clip projectItemId does not match the referenced clip; re-read the clip and retry");
  }
  if (claims.name !== undefined && snapshot.name !== claims.name) {
    clipIdentityMismatch("Premiere clip name does not match the referenced clip; re-read the clip and retry");
  }
  if (claims.mediaPath !== undefined && snapshot.mediaPath !== claims.mediaPath) {
    clipIdentityMismatch("Premiere clip mediaPath does not match the referenced clip; re-read the clip and retry");
  }
  for (const [key, claimed] of claims.timeClaims) {
    const actual = property(snapshot, key);
    const left = clipTickCount(claimed);
    const right = clipTickCount(actual);
    if (left === undefined || right === undefined) {
      clipIdentityStale(`Premiere clip ${key} identity cannot be compared; re-read the clip and retry`);
    }
    if (left !== right) {
      clipIdentityStale(`Premiere clip ${key} changed since the clip reference was read; re-read the clip and retry`);
    }
  }
  return { target, claims, snapshot, nativeReference };
}


// ---- Final identity checks around the host project edit lock ----
// Adobe documents Project.lockedAccess(callback: () => void): void, so the callback runs synchronously and cannot
// await. An isolated Premiere Pro 25.6.3 probe confirmed that inside the callback project.path (string) and
// sequence.guid (Guid) are synchronous, while Project.getActiveProject(), sequence.getVideoTrackCount()/getVideoTrack(),
// track.getTrackItems(), clip.getStartTime() and clip.getProjectItem() return Promises; clip.name/start are undefined.
// Therefore the final asynchronous revalidation runs immediately before lockedAccess(), and the callback only
// re-checks the synchronously readable fields (captured project path/guid and sequence guid) without awaiting or
// passing an async callback to the host. Promise-returning getters are never awaited inside lockedAccess. A narrow
// window remains between the last awaited pre-lock check and the synchronous lockedAccess callback; on 25.6.3 the
// active project, track enumeration and clip getters return Promises, so they cannot be re-read inside that callback.

type SyncFailureKind = "promise" | "unavailable" | "error";
type SyncReadResult = { ok: true; value: unknown } | { ok: false; kind: SyncFailureKind; reason: string };

function syncReadValue(receiver: unknown, ...names: string[]): SyncReadResult {
  for (const name of names) {
    const raw = property(receiver, name);
    if (raw === undefined || raw === null) continue;
    if (typeof raw === "function") {
      let value: unknown;
      try {
        value = raw.call(receiver);
      } catch (error) {
        return { ok: false, kind: "error", reason: `${name} threw: ${errorMessage(error)}` };
      }
      if (isThenable(value)) {
        Promise.resolve(value).catch(() => undefined);
        return { ok: false, kind: "promise", reason: `${name} returned a Promise` };
      }
      return { ok: true, value };
    }
    if (isThenable(raw)) {
      Promise.resolve(raw).catch(() => undefined);
      return { ok: false, kind: "promise", reason: `${name} is a Promise` };
    }
    return { ok: true, value: raw };
  }
  return { ok: true, value: undefined };
}

function syncActiveProject(): SyncReadResult {
  const premiere = premiereModule();
  const projectApi = property(premiere, "Project");
  const getActive = property<Callable>(projectApi, "getActiveProject") ?? property<Callable>(projectApi, "getActive");
  if (getActive) {
    let value: unknown;
    try {
      value = getActive.call(projectApi);
    } catch (error) {
      return { ok: false, kind: "error", reason: `Project.getActiveProject threw: ${errorMessage(error)}` };
    }
    if (isThenable(value)) {
      Promise.resolve(value).catch(() => undefined);
      return { ok: false, kind: "promise", reason: "Project.getActiveProject returned a Promise" };
    }
    if (value !== undefined && value !== null) return { ok: true, value };
  }
  const fallback = property(premiere, "project") ?? property(property(premiere, "app"), "project");
  if (fallback !== undefined && fallback !== null) {
    if (isThenable(fallback)) {
      Promise.resolve(fallback).catch(() => undefined);
      return { ok: false, kind: "promise", reason: "Premiere project is a Promise" };
    }
    return { ok: true, value: fallback };
  }
  return { ok: false, kind: "unavailable", reason: "active Premiere project is unavailable" };
}

function syncProjectIdentityCompare(project: unknown, expected: ProjectIdentity): "matched" | "mismatch" | "unknown" {
  let compared = false;
  const guidRead = syncReadValue(project, "getGuid", "guid", "id");
  if (!guidRead.ok) {
    if (guidRead.kind === "error") clipIdentityUnavailable(`Premiere project guid cannot be read synchronously inside project.lockedAccess: ${guidRead.reason}; nothing was written`);
  } else if (guidRead.value !== undefined) {
    const actual = serializeId(guidRead.value);
    if (actual === undefined) clipIdentityUnavailable("Premiere project guid is not a scalar ID; nothing was written");
    if (expected.guid !== undefined) {
      compared = true;
      if (String(actual) !== expected.guid) return "mismatch";
    }
  }
  const pathRead = syncReadValue(project, "getPath", "path");
  if (!pathRead.ok) {
    if (pathRead.kind === "error") clipIdentityUnavailable(`Premiere project path cannot be read synchronously inside project.lockedAccess: ${pathRead.reason}; nothing was written`);
  } else if (pathRead.value !== undefined) {
    const normPath = normalizeProjectPath(asString(pathRead.value));
    if (expected.path !== undefined) {
      compared = true;
      if (normPath !== expected.path) return "mismatch";
    }
  }
  return compared ? "matched" : "unknown";
}

function syncSequenceIdentityStrings(sequence: unknown): { ok: true; value: string[] } | { ok: false; kind: SyncFailureKind; reason: string } {
  try {
    return { ok: true, value: sequenceIdentityStrings(sequence) };
  } catch (error) {
    return { ok: false, kind: "error", reason: `sequence identity threw: ${errorMessage(error)}` };
  }
}

function syncCollectionItems(value: unknown): { ok: true; items: unknown[] } | { ok: false; kind: SyncFailureKind; reason: string } {
  if (Array.isArray(value)) return { ok: true, items: value };
  if (!isObject(value)) return { ok: false, kind: "unavailable", reason: "not a synchronous collection" };
  try {
    const iterator = (value as unknown as Record<symbol, unknown>)[Symbol.iterator];
    if (typeof iterator === "function") {
      const items: unknown[] = [];
      for (const item of value as unknown as Iterable<unknown>) {
        items.push(item);
        validateCollectionCount(items.length);
      }
      return { ok: true, items };
    }
    const countNames = ["numItems", "numTracks", "numMarkers", "length"];
    let count: number | undefined;
    for (const name of countNames) {
      const raw = property(value, name);
      if (raw === undefined || raw === null) continue;
      if (isThenable(raw)) {
        Promise.resolve(raw).catch(() => undefined);
        return { ok: false, kind: "promise", reason: `collection ${name} is a Promise` };
      }
      let resolved: unknown = raw;
      if (typeof raw === "function") {
        try {
          resolved = raw.call(value);
        } catch (error) {
          return { ok: false, kind: "error", reason: `collection ${name} threw: ${errorMessage(error)}` };
        }
        if (isThenable(resolved)) {
          Promise.resolve(resolved).catch(() => undefined);
          return { ok: false, kind: "promise", reason: `collection ${name} returned a Promise` };
        }
      }
      count = asNumber(resolved);
      if (count !== undefined) break;
    }
    if (count === undefined) return { ok: false, kind: "unavailable", reason: "collection count unavailable synchronously" };
    validateCollectionCount(count);
    const at = property<Callable>(value, "at") ?? property<Callable>(value, "getAt") ?? property<Callable>(value, "item");
    const items: unknown[] = [];
    for (let index = 0; index < count; index += 1) {
      let item: unknown;
      if (at) {
        item = at.call(value, index);
        if (isThenable(item)) {
          Promise.resolve(item).catch(() => undefined);
          return { ok: false, kind: "promise", reason: "collection item access returned a Promise" };
        }
      } else {
        item = property(value, String(index));
        if (isThenable(item)) {
          Promise.resolve(item).catch(() => undefined);
          return { ok: false, kind: "promise", reason: "collection item is a Promise" };
        }
      }
      if (item !== undefined && item !== null) items.push(item);
    }
    return { ok: true, items };
  } catch (error) {
    return { ok: false, kind: "error", reason: errorMessage(error) };
  }
}

function syncProjectSequences(project: unknown): { ok: true; items: unknown[] } | { ok: false; kind: SyncFailureKind; reason: string } {
  const getSequences = property<Callable>(project, "getSequences");
  if (getSequences) {
    let raw: unknown;
    try {
      raw = getSequences.call(project);
    } catch (error) {
      return { ok: false, kind: "error", reason: `project.getSequences threw: ${errorMessage(error)}` };
    }
    if (isThenable(raw)) {
      Promise.resolve(raw).catch(() => undefined);
      return { ok: false, kind: "promise", reason: "project.getSequences returned a Promise" };
    }
    const list = syncCollectionItems(raw);
    if (!list.ok) return list;
    return { ok: true, items: list.items };
  }
  const raw = property(project, "sequences") ?? property(project, "sequenceCollection");
  if (isThenable(raw)) {
    Promise.resolve(raw).catch(() => undefined);
    return { ok: false, kind: "promise", reason: "project.sequences is a Promise" };
  }
  const list = syncCollectionItems(raw);
  if (!list.ok) return list;
  return { ok: true, items: list.items };
}

function syncSequenceTracks(sequence: unknown, mediaType: ClipMediaType): { ok: true; tracks: unknown[] } | { ok: false; kind: SyncFailureKind; reason: string } {
  const prefix = mediaType === "video" ? "Video" : "Audio";
  const getCount = property<Callable>(sequence, `get${prefix}TrackCount`);
  const getTrack = property<Callable>(sequence, `get${prefix}Track`);
  if (getCount || getTrack) {
    if (!getCount || !getTrack) return { ok: false, kind: "unavailable", reason: `${mediaType} track access unavailable synchronously` };
    let rawCount: unknown;
    try {
      rawCount = getCount.call(sequence);
    } catch (error) {
      return { ok: false, kind: "error", reason: `get${prefix}TrackCount threw: ${errorMessage(error)}` };
    }
    if (isThenable(rawCount)) {
      Promise.resolve(rawCount).catch(() => undefined);
      return { ok: false, kind: "promise", reason: `sequence.get${prefix}TrackCount returned a Promise` };
    }
    const count = asNumber(rawCount);
    if (count === undefined || !Number.isInteger(count) || count < 0 || count > COLLECTION_LIMIT) {
      return { ok: false, kind: "unavailable", reason: `sequence.get${prefix}TrackCount unavailable synchronously` };
    }
    const tracks: unknown[] = [];
    for (let index = 0; index < count; index += 1) {
      let track: unknown;
      try {
        track = getTrack.call(sequence, index);
      } catch (error) {
        return { ok: false, kind: "error", reason: `get${prefix}Track threw: ${errorMessage(error)}` };
      }
      if (isThenable(track)) {
        Promise.resolve(track).catch(() => undefined);
        return { ok: false, kind: "promise", reason: `sequence.get${prefix}Track returned a Promise` };
      }
      if (!isObject(track)) return { ok: false, kind: "unavailable", reason: `sequence.get${prefix}Track unavailable synchronously` };
      tracks.push(track);
    }
    return { ok: true, tracks };
  }
  const propertyName = mediaType === "video" ? "videoTracks" : "audioTracks";
  const raw = property(sequence, propertyName);
  if (isThenable(raw)) {
    Promise.resolve(raw).catch(() => undefined);
    return { ok: false, kind: "promise", reason: `sequence.${propertyName} is a Promise` };
  }
  const list = syncCollectionItems(raw);
  if (!list.ok) return list;
  return { ok: true, tracks: list.items };
}

function syncTrackClips(track: unknown): { ok: true; clips: unknown[] } | { ok: false; kind: SyncFailureKind; reason: string } {
  const getTrackItems = property<Callable>(track, "getTrackItems");
  if (getTrackItems) {
    const constants = property(premiereModule(), "Constants") ?? property(premiereModule(), "constants");
    const clipType = property(property(constants, "TrackItemType"), "CLIP");
    if (clipType === undefined) return { ok: false, kind: "unavailable", reason: "TrackItemType.CLIP unavailable synchronously" };
    let raw: unknown;
    try {
      raw = getTrackItems.call(track, clipType, false);
    } catch (error) {
      return { ok: false, kind: "error", reason: `track.getTrackItems threw: ${errorMessage(error)}` };
    }
    if (isThenable(raw)) {
      Promise.resolve(raw).catch(() => undefined);
      return { ok: false, kind: "promise", reason: "track.getTrackItems returned a Promise" };
    }
    const list = syncCollectionItems(raw);
    if (!list.ok) return list;
    return { ok: true, clips: list.items };
  }
  const raw = property(track, "clips");
  if (isThenable(raw)) {
    Promise.resolve(raw).catch(() => undefined);
    return { ok: false, kind: "promise", reason: "track.clips is a Promise" };
  }
  const list = syncCollectionItems(raw);
  if (!list.ok) return list;
  return { ok: true, clips: list.items };
}

function clipNativeId(clip: unknown): string | undefined {
  const id = serializeId(property(clip, "id") ?? property(clip, "nodeId") ?? property(clip, "nodeID"));
  return id === undefined ? undefined : String(id);
}

function syncFindNativeClip(sequence: unknown, nativeId: string): { available: false } | { available: true; target?: ClipTarget; ambiguous?: boolean } {
  const matches: ClipTarget[] = [];
  for (const mediaType of ["video", "audio"] as const) {
    const tracksResult = syncSequenceTracks(sequence, mediaType);
    if (!tracksResult.ok) return { available: false };
    for (let trackIndex = 0; trackIndex < tracksResult.tracks.length; trackIndex += 1) {
      const clipsResult = syncTrackClips(tracksResult.tracks[trackIndex]);
      if (!clipsResult.ok) return { available: false };
      for (let clipIndex = 0; clipIndex < clipsResult.clips.length; clipIndex += 1) {
        const clip = clipsResult.clips[clipIndex];
        if (clipNativeId(clip) !== nativeId) continue;
        matches.push({ clip, track: tracksResult.tracks[trackIndex], mediaType, trackIndex, clipIndex });
      }
    }
  }
  if (!matches.length) return { available: true };
  if (matches.length > 1) return { available: true, ambiguous: true };
  return { available: true, target: matches[0] };
}

function syncClipAtPosition(sequence: unknown, mediaType: ClipMediaType, trackIndex: number, clipIndex: number): { available: false } | { available: true; clip?: unknown } {
  const tracksResult = syncSequenceTracks(sequence, mediaType);
  if (!tracksResult.ok) return { available: false };
  const track = tracksResult.tracks[trackIndex];
  if (!track) return { available: true };
  const clipsResult = syncTrackClips(track);
  if (!clipsResult.ok) return { available: false };
  return { available: true, clip: clipsResult.clips[clipIndex] };
}

function clipTimeKey(value: unknown): string {
  const ticks = clipTickCount(value);
  return ticks === undefined ? "?" : ticks.toString();
}

function clipRecognitionKey(snapshot: Awaited<ReturnType<typeof serializeClip>>): string {
  return JSON.stringify([
    snapshot.idSource === "native" ? String(snapshot.id) : "",
    snapshot.projectItemId === undefined || snapshot.projectItemId === null ? "" : String(snapshot.projectItemId),
    snapshot.name ?? "",
    snapshot.mediaPath ?? "",
    clipTimeKey(snapshot.start),
    clipTimeKey(snapshot.end),
    clipTimeKey(snapshot.inPoint),
    clipTimeKey(snapshot.outPoint),
    clipTimeKey(snapshot.duration)
  ]);
}

async function clipSnapTolerance(sequence: unknown): Promise<bigint> {
  try {
    const raw = await readValue(sequence, "getTimebase", "timebase", "videoDisplayFormat");
    let perFrame: number | undefined;
    if (typeof raw === "number") perFrame = raw;
    else if (typeof raw === "string") {
      const text = raw.trim();
      const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
      if (fraction) {
        const numerator = Number(fraction[1]);
        const denominator = Number(fraction[2]);
        if (numerator > 0 && denominator > 0) return BigInt(Math.round((TICKS_PER_SECOND * denominator) / numerator));
      } else if (/^\d+(\.\d+)?$/.test(text)) perFrame = Number(text);
    }
    if (perFrame === undefined || !Number.isFinite(perFrame) || perFrame <= 0) return BigInt(0);
    // Premiere exposes either frames per second (e.g. 25) or ticks per frame (e.g. 10160640000).
    if (perFrame >= 1_000_000) return BigInt(Math.round(perFrame));
    return BigInt(Math.round(TICKS_PER_SECOND / perFrame));
  } catch {
    return BigInt(0);
  }
}

function ticksWithin(actual: bigint | undefined, expected: bigint, tolerance: bigint): boolean {
  if (actual === undefined) return false;
  const diff = actual >= expected ? actual - expected : expected - actual;
  return diff <= tolerance;
}

function clipMaterialMatches(expected: ClipSnapshot, actual: ClipSnapshot): boolean {
  if (expected.projectItemId !== undefined && expected.projectItemId !== null) {
    if (actual.projectItemId === undefined || actual.projectItemId === null || String(actual.projectItemId) !== String(expected.projectItemId)) return false;
  }
  if (expected.name !== undefined && expected.name !== null && actual.name !== expected.name) return false;
  if (expected.mediaPath !== undefined && expected.mediaPath !== null && actual.mediaPath !== expected.mediaPath) return false;
  return true;
}

function clipSameClipStableMatches(expected: ClipSnapshot, actual: ClipSnapshot): boolean {
  if (expected.idSource !== actual.idSource) return false;
  if (expected.idSource === "native" && String(expected.id) !== String(actual.id)) return false;
  return clipMaterialMatches(expected, actual);
}

interface ClipEditExpectation {
  toleranceTicks: bigint;
  requestedFields?: Array<{ key: string; ticks: bigint }>;
  expectedStart?: bigint;
  preserveMediaRange?: boolean;
}

function clipEditOutcomeMatches(candidate: ClipSnapshot, before: ClipSnapshot, expectation: ClipEditExpectation): boolean {
  if (expectation.requestedFields) {
    for (const item of expectation.requestedFields) {
      const actual = clipTickCount(property(candidate, item.key));
      if (!ticksWithin(actual, item.ticks, expectation.toleranceTicks)) return false;
    }
  }
  if (expectation.expectedStart !== undefined) {
    const start = clipTickCount(candidate.start);
    if (!ticksWithin(start, expectation.expectedStart, expectation.toleranceTicks)) return false;
    if (expectation.preserveMediaRange) {
      for (const key of ["inPoint", "outPoint", "duration"]) {
        const expected = clipTickCount(property(before, key));
        const actual = clipTickCount(property(candidate, key));
        if (expected !== undefined && (actual === undefined || actual !== expected)) return false;
      }
    }
  }
  return true;
}

function diffNewSnapshots(before: ClipSnapshot[], after: ClipSnapshot[]): ClipSnapshot[] {
  const remaining = new Map<string, number>();
  for (const item of before) {
    const key = clipRecognitionKey(item);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const added: ClipSnapshot[] = [];
  for (const item of after) {
    const key = clipRecognitionKey(item);
    const left = remaining.get(key) ?? 0;
    if (left > 0) remaining.set(key, left - 1);
    else added.push(item);
  }
  return added;
}

async function collectNativeClipMatches(sequence: unknown, nativeId: string): Promise<Array<{ target: ClipTarget; snapshot: ClipSnapshot }>> {
  const matches: Array<{ target: ClipTarget; snapshot: ClipSnapshot }> = [];
  for (const mediaType of ["video", "audio"] as const) {
    const tracks = await sequenceTracks(sequence, mediaType);
    for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
      const clips = await trackClipObjects(tracks[trackIndex]);
      for (let clipIndex = 0; clipIndex < clips.length; clipIndex += 1) {
        if (clipNativeId(clips[clipIndex]) !== nativeId) continue;
        const snapshot = await serializeClip(clips[clipIndex], sequence, mediaType, trackIndex, clipIndex);
        matches.push({ target: { clip: clips[clipIndex], track: tracks[trackIndex], mediaType, trackIndex, clipIndex }, snapshot });
      }
    }
  }
  return matches;
}

const DERIVED_WRITABLE_TIME_KEYS = ["start", "end", "inPoint", "outPoint"] as const;

function hasWritableDerivedFingerprint(snapshot: ClipSnapshot): boolean {
  if (snapshot.projectItemId === undefined || snapshot.projectItemId === null) return false;
  if (typeof snapshot.projectItemId === "string" && snapshot.projectItemId.length === 0) return false;
  if (typeof snapshot.projectItemId === "number" && !Number.isFinite(snapshot.projectItemId)) return false;
  return DERIVED_WRITABLE_TIME_KEYS.every((key) => clipTickCount(property(snapshot, key)) !== undefined);
}

async function readBackClipAfterEdit(
  sequence: unknown,
  before: ClipSnapshot,
  beforeTrackClips: ClipSnapshot[],
  target: ClipTarget,
  expectation: ClipEditExpectation
): Promise<{ snapshot: ClipSnapshot | null; warnings: string[] }> {
  try {
    if (before.idSource === "native") {
      const matches = await collectNativeClipMatches(sequence, String(before.id));
      if (matches.length === 0) {
        return { snapshot: null, warnings: ["Premiere clip readback could not find the edited clip by its native id; the edit was committed but readback is unconfirmed"] };
      }
      if (matches.length > 1) {
        return { snapshot: null, warnings: [`Premiere clip readback found ${matches.length} clips with native id ${String(before.id)}; the edit was committed but readback is unconfirmed`] };
      }
      const candidate = matches[0].snapshot;
      if (!clipSameClipStableMatches(before, candidate) || !clipEditOutcomeMatches(candidate, before, expectation)) {
        return { snapshot: null, warnings: ["Premiere clip readback located the native id but its material identity or requested time range does not match; the edit was committed but readback is unconfirmed"] };
      }
      return { snapshot: candidate, warnings: [] };
    }
    const afterClips = await targetTrackClipSnapshots(sequence, target.mediaType, target.trackIndex);
    const added = diffNewSnapshots(beforeTrackClips, afterClips);
    const qualifies = (candidate: ClipSnapshot) =>
      clipSameClipStableMatches(before, candidate) && clipEditOutcomeMatches(candidate, before, expectation);
    const incompleteFingerprintWarning =
      "Premiere clip readback matched a derived clip without a complete writable fingerprint (projectItemId and comparable start/end/inPoint/outPoint); the edit was committed but readback is unconfirmed; re-enumerate the track before further edits";
    const qualifiedAdded = added.filter(qualifies);
    if (qualifiedAdded.length === 1) {
      if (!hasWritableDerivedFingerprint(qualifiedAdded[0])) {
        return { snapshot: null, warnings: [incompleteFingerprintWarning] };
      }
      return { snapshot: qualifiedAdded[0], warnings: [] };
    }
    if (qualifiedAdded.length > 1) {
      return { snapshot: null, warnings: [`Premiere clip readback found ${qualifiedAdded.length} changed candidate clips for the edit; the edit was committed but readback is unconfirmed`] };
    }
    const beforeKey = clipRecognitionKey(before);
    const unchanged = afterClips.filter((candidate) => clipRecognitionKey(candidate) === beforeKey && qualifies(candidate));
    if (unchanged.length === 1) {
      if (!hasWritableDerivedFingerprint(unchanged[0])) {
        return { snapshot: null, warnings: [incompleteFingerprintWarning] };
      }
      return { snapshot: unchanged[0], warnings: [] };
    }
    if (added.length > 0) {
      return { snapshot: null, warnings: ["Premiere clip readback found changed clips on the track but none matched the source material and requested edit; the edit was committed but readback is unconfirmed"] };
    }
    return { snapshot: null, warnings: ["Premiere clip readback could not uniquely identify the edited clip; the edit was committed but readback is unconfirmed"] };
  } catch (error) {
    return { snapshot: null, warnings: [`Premiere clip readback failed after the edit was committed: ${errorMessage(error)}`] };
  }
}

async function revalidateClipBeforeLock(sequence: unknown, ref: unknown, expected: Awaited<ReturnType<typeof serializeClip>>) {
  const rechecked = await resolveClipTarget(sequence, ref);
  if (clipRecognitionKey(rechecked.snapshot) !== clipRecognitionKey(expected)) {
    clipIdentityStale("Premiere clip changed before the edit could acquire the host project lock; re-read the clip and retry");
  }
  return rechecked;
}

interface ClipWriteGuard {
  project: unknown;
  projectIdentity: ProjectIdentity;
  sequence: unknown;
  sequenceIds: string[];
  target: ClipTarget;
  snapshot: Awaited<ReturnType<typeof serializeClip>>;
  nativeReference: boolean;
  targetSequence?: unknown;
  targetSequenceIds?: string[];
}

function syncVerifyClipSnapshot(clip: unknown, snapshot: Awaited<ReturnType<typeof serializeClip>>): void {
  const expectedNativeId = snapshot.idSource === "native" ? String(snapshot.id) : undefined;
  const actualNativeId = clipNativeId(clip);
  if (expectedNativeId !== undefined) {
    if (actualNativeId === undefined || actualNativeId !== expectedNativeId) {
      clipIdentityStale("Premiere clip id changed after the snapshot was read; re-read the clip and retry");
    }
  } else if (actualNativeId !== undefined) {
    clipIdentityStale("Premiere clip id changed after the snapshot was read; re-read the clip and retry");
  }

  const itemRead = syncReadValue(clip, "getProjectItem", "projectItem");
  let item: unknown;
  let itemReadable = false;
  if (!itemRead.ok) {
    if (itemRead.kind === "error") clipIdentityUnavailable(`Premiere clip projectItem cannot be read synchronously inside project.lockedAccess: ${itemRead.reason}; nothing was written`);
  } else {
    item = itemRead.value;
    itemReadable = true;
  }
  const expectedItemId = snapshot.projectItemId === undefined || snapshot.projectItemId === null ? undefined : String(snapshot.projectItemId);
  if (itemReadable) {
    if (expectedItemId !== undefined && (item === undefined || item === null)) {
      clipIdentityStale("Premiere clip projectItem is missing after the snapshot was read; re-read the clip and retry");
    }
    let actualItemId: string | undefined;
    let itemIdKnown = false;
    if (item !== undefined && item !== null) {
      const idRead = syncReadValue(item, "getId", "id", "guid", "nodeId", "nodeID");
      if (!idRead.ok) {
        if (idRead.kind === "error") clipIdentityUnavailable(`Premiere project item id cannot be read synchronously inside project.lockedAccess: ${idRead.reason}; nothing was written`);
      } else {
        itemIdKnown = true;
        if (idRead.value !== undefined) {
          const parsed = serializeId(idRead.value);
          actualItemId = parsed === undefined ? undefined : String(parsed);
        }
      }
    }
    if (expectedItemId !== undefined && itemIdKnown && actualItemId !== expectedItemId) {
      clipIdentityStale("Premiere clip projectItemId changed or is not readable after the snapshot was read; re-read the clip and retry");
    }
  }

  const nameRead = syncReadValue(clip, "getName", "name");
  let actualName: string | undefined;
  let nameKnown = false;
  if (!nameRead.ok) {
    if (nameRead.kind === "error") clipIdentityUnavailable(`Premiere clip name cannot be read synchronously inside project.lockedAccess: ${nameRead.reason}; nothing was written`);
  } else if (nameRead.value !== undefined) {
    actualName = asString(nameRead.value);
    nameKnown = true;
  } else if (itemReadable && item !== undefined && item !== null) {
    const itemName = property(item, "name");
    if (itemName !== undefined && itemName !== null) {
      actualName = asString(itemName);
      nameKnown = true;
    }
  }
  if (nameKnown && actualName !== snapshot.name) {
    clipIdentityStale("Premiere clip name changed after the snapshot was read; re-read the clip and retry");
  }

  let mediaPathKnown = false;
  let actualMediaPath: string | undefined;
  const clipPathRead = syncReadValue(clip, "mediaPath");
  if (!clipPathRead.ok) {
    if (clipPathRead.kind === "error") clipIdentityUnavailable(`Premiere clip mediaPath cannot be read synchronously inside project.lockedAccess: ${clipPathRead.reason}; nothing was written`);
  } else if (clipPathRead.value !== undefined) {
    mediaPathKnown = true;
    actualMediaPath = asString(clipPathRead.value);
  } else if (itemReadable && item !== undefined && item !== null) {
    const itemPathRead = syncReadValue(item, "getMediaFilePath", "mediaPath");
    if (!itemPathRead.ok) {
      if (itemPathRead.kind === "error") clipIdentityUnavailable(`Premiere clip media path cannot be read synchronously inside project.lockedAccess: ${itemPathRead.reason}; nothing was written`);
    } else if (itemPathRead.value !== undefined) {
      mediaPathKnown = true;
      actualMediaPath = asString(itemPathRead.value);
    }
  }
  if (mediaPathKnown && actualMediaPath !== snapshot.mediaPath) {
    clipIdentityStale("Premiere clip mediaPath changed after the snapshot was read; re-read the clip and retry");
  }

  const timeReaders: Array<[string, string[]]> = [
    ["start", ["getStartTime", "startTime", "start"]],
    ["end", ["getEndTime", "endTime", "end"]],
    ["inPoint", ["getInPoint", "inPoint"]],
    ["outPoint", ["getOutPoint", "outPoint"]],
    ["duration", ["getDuration", "duration"]]
  ];
  for (const [key, names] of timeReaders) {
    const read = syncReadValue(clip, ...names);
    if (!read.ok) {
      if (read.kind === "error") clipIdentityUnavailable(`Premiere clip ${key} cannot be read synchronously inside project.lockedAccess: ${read.reason}; nothing was written`);
      continue;
    }
    const expected = clipTickCount(property(snapshot, key));
    const actual = clipTickCount(read.value);
    const same = expected === undefined ? actual === undefined : actual !== undefined && expected === actual;
    if (!same) {
      clipIdentityStale(`Premiere clip ${key} changed after the snapshot was read; re-read the clip and retry`);
    }
  }
}

function verifyClipWriteUnderLock(guard: ClipWriteGuard, checkDeadline: () => void): void {
  checkDeadline();
  const capturedCheck = syncProjectIdentityCompare(guard.project, guard.projectIdentity);
  if (capturedCheck === "mismatch") clipIdentityMismatch("Premiere project identity changed before clip edit");
  const activeRead = syncActiveProject();
  if (activeRead.ok) {
    const active = activeRead.value;
    if (active !== guard.project) {
      const activeCheck = syncProjectIdentityCompare(active, guard.projectIdentity);
      if (activeCheck === "mismatch") clipIdentityMismatch("Active Premiere project changed before clip edit");
      if (activeCheck === "unknown") clipIdentityUnavailable("Active Premiere project identity cannot be verified synchronously inside project.lockedAccess; nothing was written");
    }
  } else if (activeRead.kind === "error") {
    clipIdentityUnavailable(`Active Premiere project cannot be read synchronously inside project.lockedAccess: ${activeRead.reason}; nothing was written`);
  }

  const sequenceIdsNow = syncSequenceIdentityStrings(guard.sequence);
  if (sequenceIdsNow.ok) {
    if (!sequenceIdsNow.value.length || !guard.sequenceIds.every((id) => sequenceIdsNow.value.includes(id))) {
      clipIdentityMismatch("Premiere parent sequence identity changed before clip edit");
    }
  } else if (sequenceIdsNow.kind === "error") {
    clipIdentityUnavailable(`Premiere parent sequence identity cannot be read synchronously inside project.lockedAccess: ${sequenceIdsNow.reason}; nothing was written`);
  }
  const sequencesRead = syncProjectSequences(guard.project);
  if (sequencesRead.ok) {
    const stillPresent = sequencesRead.items.some((candidate) => candidate === guard.sequence || guard.sequenceIds.some((id) => sequenceIdentityMatches(candidate, id)));
    if (!stillPresent) clipIdentityMismatch("Premiere parent sequence is no longer in the project");
  }
  if (guard.targetSequence !== undefined && guard.targetSequence !== guard.sequence) {
    const targetIdsNow = syncSequenceIdentityStrings(guard.targetSequence);
    if (targetIdsNow.ok) {
      if (!targetIdsNow.value.length || !(guard.targetSequenceIds ?? []).every((id) => targetIdsNow.value.includes(id))) {
        clipIdentityMismatch("Premiere target sequence identity changed before clip clone");
      }
    } else if (targetIdsNow.kind === "error") {
      clipIdentityUnavailable(`Premiere target sequence identity cannot be read synchronously inside project.lockedAccess: ${targetIdsNow.reason}; nothing was written`);
    }
    if (sequencesRead.ok) {
      const targetStillPresent = sequencesRead.items.some((candidate) => candidate === guard.targetSequence || (guard.targetSequenceIds ?? []).some((id) => sequenceIdentityMatches(candidate, id)));
      if (!targetStillPresent) clipIdentityMismatch("Premiere clone target sequence is no longer in the project");
    }
  }

  let clipToVerify = guard.target.clip;
  if (guard.nativeReference) {
    const found = syncFindNativeClip(guard.sequence, String(guard.snapshot.id));
    if (found.available) {
      if (found.ambiguous) clipIdentityAmbiguous(`Premiere clip id ${String(guard.snapshot.id)} matches more than one clip in the parent sequence`);
      if (!found.target) clipIdentityStale("Premiere clip is no longer present in the parent sequence; re-read the clip and retry");
      if (found.target.mediaType !== guard.target.mediaType || found.target.trackIndex !== guard.target.trackIndex || found.target.clipIndex !== guard.target.clipIndex) {
        clipIdentityStale("Premiere clip position changed before clip edit; re-read the clip and retry");
      }
      clipToVerify = found.target.clip;
    }
  } else {
    const atPosition = syncClipAtPosition(guard.sequence, guard.target.mediaType, guard.target.trackIndex, guard.target.clipIndex);
    if (atPosition.available) {
      if (!atPosition.clip) clipIdentityStale("Premiere clip at the referenced track/index is no longer present; re-read the clip and retry");
      clipToVerify = atPosition.clip;
    }
  }
  syncVerifyClipSnapshot(clipToVerify, guard.snapshot);
  checkDeadline();
}

// Trim a clip already on the timeline: either inPoint/outPoint (media time) or start/end (sequence time), never both
// spaces in one call, in one transaction. These are trims, not slips: in Premiere 25.6 a new inPoint moves the start
// with it and a new end moves the outPoint, so media and timeline stay in sync. A reference may be a native clip id or
// a serialized clip payload/locator carrying projectItemId and timeline start; bare derived ids and positional
// locators are rejected for writes. Every identity field the caller supplies is verified against the live clip before
// anything is written, and clipped/dependent state is rechecked immediately before and (where synchronously readable)
// inside the host project edit lock.
async function setClipRange(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const sequence = await requireSequence(request.args?.[0], project);
    const { target, snapshot } = await resolveClipTarget(sequence, request.args?.[1]);
    const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
    const field = (key: string, snake: string) => agreeAliases(payload, [key, snake], `clip range ${key}`, sameTimeAlias);
    const rawIn = field("inPoint", "in_point");
    const rawOut = field("outPoint", "out_point");
    const rawStart = field("start", "start");
    const rawEnd = field("end", "end");
    const mediaTime = rawIn !== undefined || rawOut !== undefined;
    const sequenceTime = rawStart !== undefined || rawEnd !== undefined;
    if (mediaTime && sequenceTime) {
      // Media-relative and sequence-relative times can diverge under reverse/speed or frame mapping; refuse to guess.
      unavailable("Premiere clip range (do not mix media time inPoint/outPoint with sequence time start/end)");
    }
    if (!mediaTime && !sequenceTime) unavailable("Premiere clip range (give at least one of inPoint, outPoint, start, end)");
    const steps: Array<[string, string, string, unknown]> = [
      ["inPoint", "in_point", "createSetInPointAction", rawIn],
      ["outPoint", "out_point", "createSetOutPointAction", rawOut],
      ["start", "start", "createSetStartAction", rawStart],
      ["end", "end", "createSetEndAction", rawEnd]
    ];
    const ticks: Record<string, bigint> = {};
    const plan: Array<{ methodName: string; value: unknown }> = [];
    for (const [key, , methodName, raw] of steps) {
      if (raw === undefined) continue;
      ticks[key] = clipTimeTicks(raw, `Premiere clip range ${key}`, false);
      if (!property<Callable>(target.clip, methodName)) unavailable(`Premiere clip.${methodName}`);
      plan.push({ methodName, value: premiereTickTime(raw) });
    }
    if (!plan.length) unavailable("Premiere clip range (give at least one of inPoint, outPoint, start, end)");
    const currentIn = clipTickCount(snapshot.inPoint);
    const currentOut = clipTickCount(snapshot.outPoint);
    const currentStart = clipTickCount(snapshot.start);
    const currentEnd = clipTickCount(snapshot.end);
    if (mediaTime) {
      if (ticks.inPoint !== undefined && ticks.outPoint !== undefined && ticks.inPoint >= ticks.outPoint) {
        unavailable("Premiere clip range (inPoint must be less than outPoint)");
      }
      if (ticks.inPoint !== undefined && ticks.outPoint === undefined && currentOut !== undefined && ticks.inPoint >= currentOut) {
        unavailable("Premiere clip range (inPoint must be less than the current outPoint)");
      }
      if (ticks.outPoint !== undefined && ticks.inPoint === undefined && currentIn !== undefined && ticks.outPoint <= currentIn) {
        unavailable("Premiere clip range (outPoint must be greater than the current inPoint)");
      }
    } else {
      if (ticks.start !== undefined && ticks.end !== undefined && ticks.start >= ticks.end) {
        unavailable("Premiere clip range (start must be less than end)");
      }
      if (ticks.start !== undefined && ticks.end === undefined && currentEnd !== undefined && ticks.start >= currentEnd) {
        unavailable("Premiere clip range (start must be less than the current end)");
      }
      if (ticks.end !== undefined && ticks.start === undefined && currentStart !== undefined && ticks.end <= currentStart) {
        unavailable("Premiere clip range (end must be greater than the current start)");
      }
    }
    const commandName = asString(request.options?.commandName) ?? "Set clip range";
    const rechecked = await revalidateClipBeforeLock(sequence, request.args?.[1], snapshot);
    const beforeTrackClips = await targetTrackClipSnapshots(sequence, rechecked.target.mediaType, rechecked.target.trackIndex);
    const beforeAtPosition = beforeTrackClips[rechecked.target.clipIndex];
    if (!beforeAtPosition || clipRecognitionKey(beforeAtPosition) !== clipRecognitionKey(rechecked.snapshot)) {
      clipIdentityStale("Premiere clip changed before the edit could acquire the host project lock; re-read the clip and retry");
    }
    const toleranceTicks = await clipSnapTolerance(sequence);
    const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
    const sequenceIds = sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable clip edit");
    const actions: Array<() => unknown> = [];
    for (const step of plan) {
      const create = property<Callable>(rechecked.target.clip, step.methodName);
      if (!create) unavailable(`Premiere clip.${step.methodName}`);
      actions.push(() => create.call(rechecked.target.clip, step.value));
    }
    const guard: ClipWriteGuard = {
      project,
      projectIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference
    };
    checkDeadline();
    await executeProjectActions(project, actions, commandName, () => verifyClipWriteUnderLock(guard, checkDeadline));
    const readback = await readBackClipAfterEdit(sequence, rechecked.snapshot, beforeTrackClips, rechecked.target, {
      toleranceTicks,
      requestedFields: Object.entries(ticks).map(([key, value]) => ({ key, ticks: value }))
    });
    if (!readback.snapshot) {
      return {
        editCommitted: true,
        readbackConfirmed: false,
        readbackWarnings: readback.warnings.length ? readback.warnings : ["Premiere clip readback is unconfirmed after the edit was committed"]
      };
    }
    return {
      ...readback.snapshot,
      editCommitted: true,
      readbackConfirmed: true,
      ...(readback.warnings.length ? { readbackWarnings: readback.warnings } : {})
    };
  });
}

// Move one clip in time on its own track by an offset or to a start time. Linked video/audio partners are separate
// items and are not moved implicitly.
async function moveClip(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const sequence = await requireSequence(request.args?.[0], project);
    const { target, snapshot } = await resolveClipTarget(sequence, request.args?.[1]);
    const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
    const offsetRaw = agreeAliases(payload, ["offset", "timeOffset", "time_offset"], "clip move offset", sameTimeAlias);
    const startRaw = agreeAliases(payload, ["start", "startTime", "start_time"], "clip move start", sameTimeAlias);
    if ((offsetRaw === undefined) === (startRaw === undefined)) {
      unavailable("Premiere clip move (give exactly one of offset or start)");
    }
    let currentStart = clipTickCount(snapshot.start);
    if (currentStart === undefined) {
      currentStart = clipTickCount(await readValue(target.clip, "getStartTime", "startTime", "start"));
    }
    if (currentStart === undefined) unavailable("Premiere clip start time (cannot verify the move boundary)");
    let offsetTicks: bigint;
    let offsetValue: unknown;
    if (offsetRaw !== undefined) {
      offsetTicks = clipTimeTicks(offsetRaw, "Premiere clip move offset", true);
      offsetValue = premiereTickTime(offsetRaw);
    } else {
      const targetStart = clipTimeTicks(startRaw, "Premiere clip move start", false);
      offsetTicks = targetStart - currentStart;
      offsetValue = premiereTickTime({ ticks: offsetTicks.toString() });
    }
    const expectedStart = currentStart + offsetTicks;
    if (expectedStart < BigInt(0)) unavailable("Premiere clip move (the clip would start before time zero)");
    if (!property<Callable>(target.clip, "createMoveAction")) unavailable("Premiere clip.createMoveAction");
    const commandName = asString(request.options?.commandName) ?? "Move clip";
    const rechecked = await revalidateClipBeforeLock(sequence, request.args?.[1], snapshot);
    const beforeTrackClips = await targetTrackClipSnapshots(sequence, rechecked.target.mediaType, rechecked.target.trackIndex);
    const beforeAtPosition = beforeTrackClips[rechecked.target.clipIndex];
    if (!beforeAtPosition || clipRecognitionKey(beforeAtPosition) !== clipRecognitionKey(rechecked.snapshot)) {
      clipIdentityStale("Premiere clip changed before the edit could acquire the host project lock; re-read the clip and retry");
    }
    const toleranceTicks = await clipSnapTolerance(sequence);
    const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
    const sequenceIds = sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable clip edit");
    const create = property<Callable>(rechecked.target.clip, "createMoveAction");
    if (!create) unavailable("Premiere clip.createMoveAction");
    const guard: ClipWriteGuard = {
      project,
      projectIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference
    };
    checkDeadline();
    await executeProjectActions(project, [() => create.call(rechecked.target.clip, offsetValue)], commandName, () => verifyClipWriteUnderLock(guard, checkDeadline));
    const readback = await readBackClipAfterEdit(sequence, rechecked.snapshot, beforeTrackClips, rechecked.target, {
      toleranceTicks,
      expectedStart,
      preserveMediaRange: true
    });
    if (!readback.snapshot) {
      return {
        editCommitted: true,
        readbackConfirmed: false,
        readbackWarnings: readback.warnings.length ? readback.warnings : ["Premiere clip readback is unconfirmed after the edit was committed"]
      };
    }
    return {
      ...readback.snapshot,
      editCommitted: true,
      readbackConfirmed: true,
      ...(readback.warnings.length ? { readbackWarnings: readback.warnings } : {})
    };
  });
}

function sequenceEditor(sequence: unknown) {
  const editorType = property(premiereModule(), "SequenceEditor");
  const getEditor = property<Callable>(editorType, "getEditor");
  const editor = getEditor ? getEditor.call(editorType, sequence) : undefined;
  if (!editor) unavailable("Premiere SequenceEditor");
  return editor;
}

async function targetTrackClipSnapshots(
  sequence: unknown,
  mediaType: ClipMediaType,
  trackIndex: number
): Promise<Array<Awaited<ReturnType<typeof serializeClip>>>> {
  const tracks = await sequenceTracks(sequence, mediaType);
  const track = tracks[trackIndex];
  if (!track) return [];
  const clips = await trackClipObjects(track);
  const snapshots: Array<Awaited<ReturnType<typeof serializeClip>>> = [];
  for (let index = 0; index < clips.length; index += 1) {
    snapshots.push(await serializeClip(clips[index], sequence, mediaType, trackIndex, index));
  }
  return snapshots;
}

// Copy one clip by a time offset and a track offset, optionally into another sequence in the same project. The clone
// action keeps the clip speed, in/out and effects; a track offset past the last track adds a track. The new copy is
// located by re-enumerating the whole target track and filtering by source material, media range and requested start,
// so start is the host-reported value after frame snapping; requestedStart is only an estimate.
async function cloneClip(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const sequence = await requireSequence(request.args?.[0], project);
    const { snapshot } = await resolveClipTarget(sequence, request.args?.[1]);
    const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
    const targetRef = agreeAliases(payload, ["targetSequence", "target_sequence"], "clone targetSequence", sameScalarAlias);
    const targetSequence = targetRef === undefined ? sequence : await requireSequence(targetRef, project);
    const timeOffsetRaw = agreeAliases(payload, ["timeOffset", "time_offset", "offset"], "clone time offset", sameTimeAlias);
    const timeOffsetTicks = timeOffsetRaw === undefined ? BigInt(0) : clipTimeTicks(timeOffsetRaw, "Premiere clone time offset", true);
    const timeOffsetValue = premiereTickTime(timeOffsetRaw ?? 0);
    const videoTrackOffset = clipInteger(
      agreeAliases(payload, ["videoTrackOffset", "video_track_offset"], "clone videoTrackOffset", sameIntegerAlias),
      "Premiere clone videoTrackOffset (integer)",
      0
    );
    const audioTrackOffset = clipInteger(
      agreeAliases(payload, ["audioTrackOffset", "audio_track_offset"], "clone audioTrackOffset", sameIntegerAlias),
      "Premiere clone audioTrackOffset (integer)",
      0
    );
    const alignToVideo = optionalBooleanField(payload, ["alignToVideo", "align_to_video"], false, "Premiere clone alignToVideo (boolean)");
    const insert = optionalBooleanField(payload, ["insert", "isInsert", "is_insert"], false, "Premiere clone insert (boolean)");
    const editor = sequenceEditor(targetSequence);
    if (!property<Callable>(editor, "createCloneTrackItemAction")) unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
    const commandName = asString(request.options?.commandName) ?? "Clone clip";
    const rechecked = await revalidateClipBeforeLock(sequence, request.args?.[1], snapshot);
    const finalTarget = rechecked.target;
    // R4: target track and boundary come from the final rechecked source position/media type.
    const trackIndex = finalTarget.trackIndex + (finalTarget.mediaType === "video" ? videoTrackOffset : audioTrackOffset);
    if (trackIndex < 0) unavailable("Premiere clone target track (offset goes below the first track)");
    let sourceStart = clipTickCount(rechecked.snapshot.start);
    if (sourceStart === undefined) sourceStart = clipTickCount(await readValue(finalTarget.clip, "getStartTime", "startTime", "start"));
    if (sourceStart === undefined) unavailable("Premiere clip start time (cannot verify the clone boundary)");
    if (sourceStart + timeOffsetTicks < BigInt(0)) unavailable("Premiere clone (the copy would start before time zero)");
    const beforeClips = await targetTrackClipSnapshots(targetSequence, finalTarget.mediaType, trackIndex);
    const toleranceTicks = await clipSnapTolerance(targetSequence);
    const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
    const sequenceIds = sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable clip edit");
    const targetSequenceIds = targetSequence === sequence ? sequenceIds : sequenceIdentityStrings(targetSequence);
    if (!targetSequenceIds.length) clipIdentityUnavailable("Premiere clone target sequence identity is unavailable");
    const create = property<Callable>(editor, "createCloneTrackItemAction");
    if (!create) unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
    const guard: ClipWriteGuard = {
      project,
      projectIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference,
      targetSequence,
      targetSequenceIds
    };
    checkDeadline();
    await executeProjectActions(
      project,
      [() => create.call(editor, finalTarget.clip, timeOffsetValue, videoTrackOffset, audioTrackOffset, alignToVideo, insert)],
      commandName,
      () => verifyClipWriteUnderLock(guard, checkDeadline)
    );
    const warnings: string[] = [];
    let sequencePayload: unknown = null;
    try {
      sequencePayload = await serializeSequence(targetSequence);
    } catch (error) {
      warnings.push(`target sequence readback failed: ${errorMessage(error)}`);
    }
    const requestedStartTicks = sourceStart + timeOffsetTicks;
    let copy: ClipSnapshot | null = null;
    try {
      const afterClips = await targetTrackClipSnapshots(targetSequence, finalTarget.mediaType, trackIndex);
      // Inspect the whole post-transaction target track instead of a multiset difference: an inserted copy can
      // collide with a pre-existing identical clip in beforeClips (or the first readback may omit the new copy),
      // which would leave only a shifted old clip as the diff "addition". A candidate must match the source
      // material identity, the source media range (in/out/duration within one sequence frame) and the requested
      // start within one sequence frame. Known native IDs from beforeClips cannot be the newly created copy.
      const beforeNativeIds = new Set<string>();
      for (const item of beforeClips) {
        if (item.idSource === "native") beforeNativeIds.add(String(item.id));
      }
      const sourceNativeId = rechecked.snapshot.idSource === "native" ? String(rechecked.snapshot.id) : undefined;
      const qualified = afterClips.filter((candidate) => {
        if (!clipMaterialMatches(rechecked.snapshot, candidate)) return false;
        for (const key of ["inPoint", "outPoint", "duration"]) {
          const expectedRange = clipTickCount(property(rechecked.snapshot, key));
          if (expectedRange !== undefined && !ticksWithin(clipTickCount(property(candidate, key)), expectedRange, toleranceTicks)) return false;
        }
        if (!ticksWithin(clipTickCount(candidate.start), requestedStartTicks, toleranceTicks)) return false;
        if (candidate.idSource === "native") {
          if (sourceNativeId !== undefined && String(candidate.id) === sourceNativeId) return false;
          if (beforeNativeIds.has(String(candidate.id))) return false;
        }
        return true;
      });
      if (qualified.length === 1) {
        const candidate = qualified[0];
        // A derived ID has no stable identity. If the single remaining candidate is byte-for-byte the
        // pre-transaction snapshot of an old clip on the target track, it cannot be confirmed as the new copy
        // (a first readback may have omitted the real copy without shifting the old source). Native-ID
        // candidates are already filtered by beforeNativeIds above and are not subject to this check.
        const unchangedDerivedBefore =
          candidate.idSource === "derived" && beforeClips.some((item) => clipRecognitionKey(item) === clipRecognitionKey(candidate));
        // An insert can ripple a pre-existing same-material derived clip forward by the inserted duration.
        // Its start/end fingerprint changes, so unchangedDerivedBefore no longer matches; if the first readback
        // omitted the real copy, that shifted old clip can be the only qualified candidate. Keep this check
        // conservative: do not rule out a prior solely because inPoint/outPoint/duration were unreadable or changed.
        const sourceDurationTicks = clipTickCount(rechecked.snapshot.duration);
        const candidateDurationTicks = clipTickCount(property(candidate, "duration"));
        let insertionDuration = sourceDurationTicks ?? candidateDurationTicks;
        if (insertionDuration === undefined) {
          for (const item of [rechecked.snapshot, candidate]) {
            const startTicks = clipTickCount(item.start);
            const endTicks = clipTickCount(item.end);
            if (startTicks !== undefined && endTicks !== undefined && endTicks > startTicks) {
              insertionDuration = endTicks - startTicks;
              break;
            }
          }
        }
        let insertShiftedDerivedBefore = false;
        let insertShiftedDurationUnavailable = false;
        if (candidate.idSource === "derived" && insert === true) {
          for (const prior of beforeClips) {
            if (prior.idSource !== "derived" || !clipMaterialMatches(prior, candidate)) continue;
            const priorStart = clipTickCount(prior.start);
            const candidateStart = clipTickCount(candidate.start);
            if (priorStart === undefined || candidateStart === undefined || candidateStart <= priorStart) continue;
            if (priorStart < requestedStartTicks - toleranceTicks) continue;
            if (insertionDuration === undefined) {
              insertShiftedDerivedBefore = true;
              insertShiftedDurationUnavailable = true;
              break;
            }
            if (ticksWithin(candidateStart - priorStart, insertionDuration, toleranceTicks)) {
              insertShiftedDerivedBefore = true;
              break;
            }
          }
        }
        if (unchangedDerivedBefore) {
          warnings.push("Premiere clone readback candidate is an unchanged pre-existing derived clip (its fingerprint exists in beforeClips); the new copy cannot be confirmed");
        } else if (insertShiftedDerivedBefore) {
          warnings.push(
            insertShiftedDurationUnavailable
              ? "Premiere clone readback candidate is a suspicious pre-existing derived clip shifted forward by the insert, but the inserted duration is unavailable; the new copy cannot be confirmed"
              : "Premiere clone readback candidate is a pre-existing derived clip shifted forward by the insert (matching a beforeClips clip moved by the inserted duration); the new copy cannot be confirmed"
          );
        } else if (candidate.idSource !== "native" && !hasWritableDerivedFingerprint(candidate)) {
          warnings.push("Premiere clone readback matched a derived clip without a complete writable fingerprint (projectItemId and comparable start/end/inPoint/outPoint); the clone was committed but readback is unconfirmed; re-enumerate the track before further edits");
        } else {
          copy = candidate;
        }
      } else if (qualified.length === 0) {
        warnings.push("Premiere clone readback found no clip on the target track matching the source material, media range and requested start; the clone was committed but readback is unconfirmed");
      } else {
        warnings.push(`Premiere clone readback found ${qualified.length} clips on the target track matching the source material, media range and requested start; the new copy cannot be identified`);
      }
    } catch (error) {
      warnings.push(`Premiere clone readback failed after the clone was committed: ${errorMessage(error)}`);
    }
    const requestedStart = premiereTickTime({ ticks: requestedStartTicks.toString() });
    return {
      cloned: true,
      editCommitted: true,
      readbackConfirmed: copy !== null,
      sequence: sequencePayload,
      mediaType: finalTarget.mediaType,
      trackIndex,
      source: rechecked.snapshot,
      copy,
      start: copy ? copy.start : null,
      requestedStart: serializeTime(requestedStart),
      timeOffset: serializeTime(timeOffsetValue),
      ...(warnings.length ? { readbackWarnings: warnings } : {})
    };
  });
}

async function withTrackItemSelection(clips: unknown[], use: (selection: unknown) => Promise<void>): Promise<void> {
  const selectionType = property(premiereModule(), "TrackItemSelection");
  const createEmpty = property<Callable>(selectionType, "createEmptySelection");
  if (!createEmpty) unavailable("Premiere TrackItemSelection.createEmptySelection");
  let pending: Promise<void> | undefined;
  const made = createEmpty.call(selectionType, (selection: unknown) => {
    const add = property<Callable>(selection, "addItem");
    if (!add) unavailable("Premiere TrackItemSelection.addItem");
    for (const clip of clips) {
      if (add.call(selection, clip, false) === false) unavailable("Premiere TrackItemSelection.addItem failed");
    }
    pending = use(selection);
  });
  if (made === false) {
    if (pending) await pending.catch(() => undefined);
    unavailable("Premiere TrackItemSelection.createEmptySelection failed");
  }
  if (!pending) unavailable("Premiere TrackItemSelection.createEmptySelection returned no selection");
  await pending;
}

// Remove one clip from the timeline. The selection lives inside the createEmptySelection callback, so the whole edit
// is one transaction and one undo step. The ripple option closes the resulting gap.
async function removeClip(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const sequence = await requireSequence(request.args?.[0], project);
    let ref = request.args?.[1];
    if (Array.isArray(ref)) {
      if (ref.length !== 1) unavailable("Premiere clip remove edits one clip per call");
      ref = ref[0];
    }
    if (ref === undefined || ref === null) unavailable("Premiere clip to remove");
    const { target, snapshot } = await resolveClipTarget(sequence, ref);
    const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
    const ripple = optionalBooleanField(payload, ["ripple"], false, "Premiere clip remove ripple (boolean)");
    const editor = sequenceEditor(sequence);
    if (!property<Callable>(editor, "createRemoveItemsAction")) unavailable("Premiere SequenceEditor.createRemoveItemsAction");
    const mediaTypes = property(property(premiereModule(), "Constants"), "MediaType");
    const nativeType = property(mediaTypes, target.mediaType === "video" ? "VIDEO" : "AUDIO");
    if (nativeType === undefined) unavailable("Premiere MediaType constant");
    const commandName = asString(request.options?.commandName) ?? "Remove clip";
    const rechecked = await revalidateClipBeforeLock(sequence, ref, snapshot);
    const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
    const sequenceIds = sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable clip edit");
    const create = property<Callable>(editor, "createRemoveItemsAction");
    if (!create) unavailable("Premiere SequenceEditor.createRemoveItemsAction");
    const guard: ClipWriteGuard = {
      project,
      projectIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference
    };
    checkDeadline();
    await withTrackItemSelection([rechecked.target.clip], (selection) =>
      executeProjectActions(
        project,
        [() => create.call(editor, selection, ripple, nativeType, false)],
        commandName,
        () => verifyClipWriteUnderLock(guard, checkDeadline)
      )
    );
    return { removed: [rechecked.snapshot], ripple };
  });
}

const MAX_BATCH_CLIP_OPERATIONS = 500;
const MAX_BATCH_CLIP_REFERENCES = 500;

async function withTrackItemSelections(
  entries: Array<{ clips: unknown[]; selection?: unknown }>,
  use: () => Promise<void>
): Promise<void> {
  if (entries.length === 0) return use();
  const [first, ...rest] = entries;
  return withTrackItemSelection(first.clips, (selection) => {
    first.selection = selection;
    return withTrackItemSelections(rest, use);
  });
}

interface BatchWriteGuard {
  project: unknown;
  projectIdentity: ProjectIdentity;
  sequence: unknown;
  sequenceIds: string[];
  targetSequences: Array<{ sequence: unknown; ids: string[] }>;
  clips: Array<{ target: ClipTarget; snapshot: ClipSnapshot; nativeReference: boolean }>;
}

function verifyBatchWriteUnderLock(guard: BatchWriteGuard, checkDeadline: () => void): void {
  checkDeadline();
  const capturedCheck = syncProjectIdentityCompare(guard.project, guard.projectIdentity);
  if (capturedCheck === "mismatch") clipIdentityMismatch("Premiere project identity changed before batch clip edit");
  const activeRead = syncActiveProject();
  if (activeRead.ok) {
    const active = activeRead.value;
    if (active !== guard.project) {
      const activeCheck = syncProjectIdentityCompare(active, guard.projectIdentity);
      if (activeCheck === "mismatch") clipIdentityMismatch("Active Premiere project changed before batch clip edit");
      if (activeCheck === "unknown") {
        clipIdentityUnavailable("Active Premiere project identity cannot be verified synchronously inside project.lockedAccess; nothing was written");
      }
    }
  } else if (activeRead.kind === "error") {
    clipIdentityUnavailable(`Active Premiere project cannot be read synchronously inside project.lockedAccess: ${activeRead.reason}; nothing was written`);
  }

  const sequenceIdsNow = syncSequenceIdentityStrings(guard.sequence);
  if (sequenceIdsNow.ok) {
    if (!sequenceIdsNow.value.length || !guard.sequenceIds.every((id) => sequenceIdsNow.value.includes(id))) {
      clipIdentityMismatch("Premiere parent sequence identity changed before batch clip edit");
    }
  } else if (sequenceIdsNow.kind === "error") {
    clipIdentityUnavailable(`Premiere parent sequence identity cannot be read synchronously inside project.lockedAccess: ${sequenceIdsNow.reason}; nothing was written`);
  }
  const sequencesRead = syncProjectSequences(guard.project);
  if (sequencesRead.ok) {
    const stillPresent = sequencesRead.items.some(
      (candidate) => candidate === guard.sequence || guard.sequenceIds.some((id) => sequenceIdentityMatches(candidate, id))
    );
    if (!stillPresent) clipIdentityMismatch("Premiere parent sequence is no longer in the project");
  }
  for (const target of guard.targetSequences) {
    const targetIdsNow = syncSequenceIdentityStrings(target.sequence);
    if (targetIdsNow.ok) {
      if (!targetIdsNow.value.length || !target.ids.every((id) => targetIdsNow.value.includes(id))) {
        clipIdentityMismatch("Premiere target sequence identity changed before batch clip edit");
      }
    } else if (targetIdsNow.kind === "error") {
      clipIdentityUnavailable(`Premiere target sequence identity cannot be read synchronously inside project.lockedAccess: ${targetIdsNow.reason}; nothing was written`);
    }
    if (sequencesRead.ok) {
      const targetStillPresent = sequencesRead.items.some(
        (candidate) => candidate === target.sequence || target.ids.some((id) => sequenceIdentityMatches(candidate, id))
      );
      if (!targetStillPresent) clipIdentityMismatch("Premiere clone target sequence is no longer in the project");
    }
  }

  for (const entry of guard.clips) {
    let clipToVerify = entry.target.clip;
    if (entry.nativeReference) {
      const found = syncFindNativeClip(guard.sequence, String(entry.snapshot.id));
      if (found.available) {
        if (found.ambiguous) clipIdentityAmbiguous(`Premiere clip id ${String(entry.snapshot.id)} matches more than one clip in the parent sequence`);
        if (!found.target) clipIdentityStale("Premiere clip is no longer present in the parent sequence; re-read the clip and retry");
        if (
          found.target.mediaType !== entry.target.mediaType ||
          found.target.trackIndex !== entry.target.trackIndex ||
          found.target.clipIndex !== entry.target.clipIndex
        ) {
          clipIdentityStale("Premiere clip position changed before batch clip edit; re-read the clip and retry");
        }
        clipToVerify = found.target.clip;
      }
    } else {
      const atPosition = syncClipAtPosition(guard.sequence, entry.target.mediaType, entry.target.trackIndex, entry.target.clipIndex);
      if (atPosition.available) {
        if (!atPosition.clip) clipIdentityStale("Premiere clip at the referenced track/index is no longer present; re-read the clip and retry");
        clipToVerify = atPosition.clip;
      }
    }
    syncVerifyClipSnapshot(clipToVerify, entry.snapshot);
  }
  checkDeadline();
}

function sameExpectedProjectPath(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  return normalizeProjectPath(a) === normalizeProjectPath(b);
}

function clipPositionKey(target: ClipTarget): string {
  return `${target.mediaType}:${target.trackIndex}:${target.clipIndex}`;
}

type PlannedBatchOp =
  | {
      kind: "move";
      label: string;
      ref: unknown;
      snapshot: ClipSnapshot;
      offsetRaw: unknown;
      startRaw: unknown;
    }
  | {
      kind: "trim";
      label: string;
      ref: unknown;
      snapshot: ClipSnapshot;
      mediaTime: boolean;
      ticks: Record<string, bigint>;
      steps: Array<{ key: string; methodName: string; value: unknown }>;
    }
  | {
      kind: "clone";
      label: string;
      ref: unknown;
      snapshot: ClipSnapshot;
      targetSequence: unknown;
      targetSequenceIds: string[];
      timeOffsetTicks: bigint;
      timeOffsetValue: unknown;
      videoTrackOffset: number;
      audioTrackOffset: number;
      alignToVideo: boolean;
      insert: boolean;
    }
  | {
      kind: "remove";
      label: string;
      refs: Array<{ ref: unknown; snapshot: ClipSnapshot; mediaType: ClipMediaType }>;
      ripple: boolean;
    };

// Apply multiple clip edits as ONE Premiere transaction (one undo step). Every clip reference is resolved and
// validated against the timeline as it exists BEFORE the transaction starts, so a bad reference, stale snapshot,
// or mismatched project guard changes nothing.
// Cross-track movement is a single, explicitly paired native clone/remove transaction.
async function moveClipsToTracks(
  project: unknown, identity: ProjectIdentity, sequence: unknown, sequenceIds: string[],
  operations: unknown[], checkDeadline: () => void, commandName: string,
  claim: (target: ClipTarget, snapshot: ClipSnapshot, role: "mutate", label: string) => void
) {
  type Move = { target: ClipTarget; snapshot: ClipSnapshot; nativeReference: boolean; to: number };
  const moves: Move[] = [];
  const key = (media: ClipMediaType, track: number) => `${media}:${track}`;
  const fingerprint = (s: ClipSnapshot) => JSON.stringify([clipRecognitionKey(s), s.speed, s.speedReversed, s.isEnabled]);
  const materialFingerprint = (s: ClipSnapshot) => JSON.stringify([
    s.projectItemId, s.name, s.mediaPath, clipTimeKey(s.start), clipTimeKey(s.end),
    clipTimeKey(s.inPoint), clipTimeKey(s.outPoint), clipTimeKey(s.duration),
    s.speed, s.speedReversed, s.isEnabled
  ]);
  const bounds = (s: ClipSnapshot) => {
    const start = clipTickCount(s.start), end = clipTickCount(s.end);
    if (start === undefined || end === undefined || start < BigInt(0) || end <= start) {
      unavailable("Premiere cross-track move requires a readable non-empty time range");
    }
    return { start, end };
  };
  const overlap = (a: ClipSnapshot, b: ClipSnapshot) => {
    const x = bounds(a), y = bounds(b);
    return x.start < y.end && y.start < x.end;
  };
  const snapshotTracks = async () => {
    const result = new Map<string, ClipSnapshot[]>();
    let count = 0;
    for (const media of ["video", "audio"] as const) {
      const tracks = await sequenceTracks(sequence, media, scanCollection);
      for (let i = 0; i < tracks.length; i++) {
        const clips = await trackClipObjects(tracks[i], scanCollection);
        validateCollectionCount(count += clips.length);
        const snapshots: ClipSnapshot[] = [];
        for (let j = 0; j < clips.length; j++) snapshots.push(await serializeClip(clips[j], sequence, media, i, j));
        result.set(key(media, i), snapshots);
      }
    }
    return result;
  };
  for (const op of operations) {
    if (!isObject(op) || Array.isArray(op) || property(op, "op") !== "moveToTrack" ||
        Object.keys(op).some(k => !["op", "clip", "toTrack", "to_track"].includes(k))) {
      unavailable("Premiere moveToTrack batch accepts only moveToTrack, clip, and toTrack; no mixed edits");
    }
    const to = agreeAliases(op, ["toTrack", "to_track"], "moveToTrack destination", sameScalarAlias);
    if (typeof to !== "number" || !Number.isSafeInteger(to) || to < 0) unavailable("Premiere moveToTrack requires a zero-based destination track index");
    const ref = property(op, "clip");
    const initial = await resolveClipTarget(sequence, ref);
    claim(initial.target, initial.snapshot, "mutate", "moveToTrack");
    const rechecked = await revalidateClipBeforeLock(sequence, ref, initial.snapshot);
    const s = rechecked.snapshot;
    if (s.projectItemId == null || s.speed !== 1 || s.speedReversed !== false ||
        [s.inPoint, s.outPoint, s.duration].some(v => clipTickCount(v) === undefined)) {
      unavailable("Premiere moveToTrack requires a readable ordinary-speed clip and source range");
    }
    bounds(s);
    if (to === rechecked.target.trackIndex) unavailable("Premiere moveToTrack requires a different track");
    moves.push({ ...rechecked, to });
  }
  const before = await snapshotTracks();
  const destinations = new Map<string, Move[]>();
  const removed = new Map<string, Set<number>>();
  for (const m of moves) {
    const src = key(m.target.mediaType, m.target.trackIndex), dest = key(m.target.mediaType, m.to);
    const current = before.get(src)?.[m.target.clipIndex];
    const resident = before.get(dest);
    if (!current || fingerprint(current) !== fingerprint(m.snapshot)) clipIdentityStale("Premiere moveToTrack source changed before transaction");
    if (!resident) unavailable("Premiere moveToTrack destination track does not exist");
    const other = destinations.get(dest) ?? [];
    if (resident.some(s => overlap(s, m.snapshot)) || other.some(s => overlap(s.snapshot, m.snapshot))) {
      unavailable("Premiere moveToTrack destination is occupied; nothing was changed");
    }
    other.push(m);
    destinations.set(dest, other);
    const indices = removed.get(src) ?? new Set<number>();
    indices.add(m.target.clipIndex);
    removed.set(src, indices);
  }
  const editor = sequenceEditor(sequence);
  const clone = property<Callable>(editor, "createCloneTrackItemAction");
  const remove = property<Callable>(editor, "createRemoveItemsAction");
  if (!clone || !remove) unavailable("Premiere native cross-track move actions");
  const zero = premiereTickTime({ ticks: "0" });
  const creators = moves.map(m => () => {
    const vertical = m.to - m.target.trackIndex;
    return clone.call(editor, m.target.clip, zero,
      m.target.mediaType === "video" ? vertical : 0, m.target.mediaType === "audio" ? vertical : 0, false, false);
  });
  const mediaTypes = property(property(premiereModule(), "Constants"), "MediaType");
  const selections: Array<{ clips: unknown[]; selection?: unknown }> = [];
  for (const media of ["video", "audio"] as const) {
    const clips = moves.filter(m => m.target.mediaType === media).map(m => m.target.clip);
    if (!clips.length) continue;
    const nativeType = property(mediaTypes, media === "video" ? "VIDEO" : "AUDIO");
    if (nativeType === undefined) unavailable("Premiere MediaType constant");
    const group: { clips: unknown[]; selection?: unknown } = { clips };
    selections.push(group);
    creators.push(() => remove.call(editor, group.selection, false, nativeType, false));
  }
  const finalSequences = await projectSequences(project);
  if (!finalSequences.some(s => s === sequence || sequenceIds.some(id => sequenceIdentityMatches(s, id))) ||
      !sequenceIds.every(id => sequenceIdentityStrings(sequence).includes(id))) {
    clipIdentityMismatch("Premiere moveToTrack sequence changed; nothing was written");
  }
  const finalIdentity = await checkActiveProjectIdentity(project, "cross-track move");
  if (identity.key !== finalIdentity.key) clipIdentityMismatch("Premiere moveToTrack project changed; nothing was written");
  const guard: BatchWriteGuard = { project, projectIdentity: finalIdentity, sequence, sequenceIds, targetSequences: [], clips: moves };
  await withTrackItemSelections(selections, () => executeProjectActions(project, creators, commandName, () => {
    verifyBatchWriteUnderLock(guard, checkDeadline);
    // Recheck destinations under the existing synchronous-lock contract where UXP permits it.
    for (const [dest, planned] of destinations) {
      const m = planned[0], expected = before.get(dest)!;
      const tracks = syncSequenceTracks(sequence, m.target.mediaType);
      if (!tracks.ok) {
        if (tracks.kind === "error") clipIdentityUnavailable("Premiere moveToTrack destination track read failed");
        continue;
      }
      const track = tracks.tracks[m.to];
      if (!track) clipIdentityStale("Premiere moveToTrack destination disappeared");
      const clips = syncTrackClips(track);
      if (!clips.ok) {
        if (clips.kind === "error") clipIdentityUnavailable("Premiere moveToTrack destination clips read failed");
        continue;
      }
      if (clips.clips.length !== expected.length) clipIdentityStale("Premiere moveToTrack destination changed");
      clips.clips.forEach((clip, i) => syncVerifyClipSnapshot(clip, expected[i]));
    }
  }));
  const warnings: string[] = [];
  let readbackConfirmed = false;
  try {
    const after = await snapshotTracks();
    if (after.size !== before.size) throw new Error("track count changed");
    for (const [track, unchanged] of before) {
      const actual = after.get(track)?.slice();
      if (!actual) throw new Error("track disappeared");
      const take = (match: (s: ClipSnapshot) => boolean) => {
        const index = actual.findIndex(match);
        if (index < 0) throw new Error(`clip readback mismatch on ${track}`);
        actual.splice(index, 1);
      };
      unchanged.forEach((s, i) => {
        if (!removed.get(track)?.has(i)) take(a => fingerprint(a) === fingerprint(s));
      });
      for (const m of destinations.get(track) ?? []) take(a => materialFingerprint(a) === materialFingerprint(m.snapshot));
      if (actual.length) throw new Error(`unexpected clip readback on ${track}`);
    }
    readbackConfirmed = true;
  } catch (error) {
    warnings.push(`cross-track move readback failed: ${errorMessage(error)}`);
  }
  let projectPayload: unknown = null, sequencePayload: unknown = null;
  try { projectPayload = serializeProject(project); }
  catch (error) { warnings.push(`project readback failed: ${errorMessage(error)}`); }
  try { sequencePayload = await serializeSequence(sequence); }
  catch (error) { warnings.push(`sequence readback failed: ${errorMessage(error)}`); }
  return { committed: true, editCommitted: true, operations: moves.length, actionCount: creators.length,
    readbackConfirmed, project: projectPayload, sequence: sequencePayload,
    ...(warnings.length ? { readbackWarnings: warnings } : {}) };
}

async function editClips(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const operations = request.args?.[1];
    if (!Array.isArray(operations) || operations.length === 0) {
      unavailable("Premiere clip edits (give a non-empty operations array)");
    }
    if (operations.length > MAX_BATCH_CLIP_OPERATIONS) {
      unavailable(`Premiere clip edits (at most ${MAX_BATCH_CLIP_OPERATIONS} operations)`);
    }
    const rawOptions = request.args?.[2];
    if (rawOptions !== undefined && rawOptions !== null && (!isObject(rawOptions) || Array.isArray(rawOptions))) {
      unavailable("Premiere clip edits options must be an object");
    }
    const options = isObject(rawOptions) ? rawOptions : {};
    const expectedGuidRaw = agreeAliases(
      options,
      ["expectedProjectGuid", "expected_project_guid"],
      "clip edits expectedProjectGuid",
      sameScalarAlias
    );
    let expectedGuid: string | undefined;
    if (expectedGuidRaw !== undefined) {
      if (typeof expectedGuidRaw !== "string" || expectedGuidRaw.length === 0) {
        unavailable("Premiere clip edits expectedProjectGuid must be a non-empty string");
      }
      expectedGuid = expectedGuidRaw;
    }
    const expectedPathRaw = agreeAliases(
      options,
      ["expectedProjectPath", "expected_project_path"],
      "clip edits expectedProjectPath",
      sameExpectedProjectPath
    );
    let expectedPath: string | undefined;
    if (expectedPathRaw !== undefined) {
      if (typeof expectedPathRaw !== "string" || expectedPathRaw.length === 0) {
        unavailable("Premiere clip edits expectedProjectPath must be a non-empty string");
      }
      expectedPath = normalizeProjectPath(expectedPathRaw);
      if (!expectedPath) {
        unavailable("Premiere clip edits expectedProjectPath must be a non-empty path");
      }
    }

    const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
    if (expectedGuid !== undefined && (!projectIdentity.guid || projectIdentity.guid !== expectedGuid)) {
      clipIdentityMismatch("Premiere clip edits: active project GUID does not match expectedProjectGuid; nothing was changed");
    }
    if (expectedPath !== undefined && (!projectIdentity.path || projectIdentity.path !== expectedPath)) {
      clipIdentityMismatch("Premiere clip edits: active project path does not match expectedProjectPath; nothing was changed");
    }

    const sequence = await requireSequence(request.args?.[0], project);
    const sequenceIds = sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) {
      clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable batch clip edit");
    }
    const mediaTypes = property(property(premiereModule(), "Constants"), "MediaType");
    const planned: PlannedBatchOp[] = [];
    const targetSequenceMap = new Map<unknown, string[]>();
    interface BatchClipUsage {
      mutatedBy?: string;
      clonedBy?: string;
    }
    const usageByPos = new Map<string, BatchClipUsage>();
    const usageByNativeId = new Map<string, BatchClipUsage>();
    const usageByObj = new WeakMap<object, BatchClipUsage>();
    const claimClipUsage = (
      target: ClipTarget,
      snapshot: ClipSnapshot,
      role: "mutate" | "clone",
      label: string
    ) => {
      const posKey = clipPositionKey(target);
      const nativeKey = snapshot.idSource === "native" ? String(snapshot.id) : undefined;
      let usage = usageByPos.get(posKey);
      if (!usage && nativeKey !== undefined) usage = usageByNativeId.get(nativeKey);
      if (!usage && isObject(target.clip)) usage = usageByObj.get(target.clip);
      if (!usage) usage = {};
      usageByPos.set(posKey, usage);
      if (nativeKey !== undefined) usageByNativeId.set(nativeKey, usage);
      if (isObject(target.clip)) usageByObj.set(target.clip, usage);
      if (role === "clone") {
        if (usage.mutatedBy !== undefined) {
          unavailable(`Premiere clip edit ${label}: cannot clone and modify the same clip in one batch (conflicts with ${usage.mutatedBy})`);
        }
        usage.clonedBy = usage.clonedBy ?? label;
      } else {
        if (usage.mutatedBy !== undefined) {
          unavailable(`Premiere clip edit ${label}: duplicate or conflicting edit on the same clip in one batch (conflicts with ${usage.mutatedBy})`);
        }
        if (usage.clonedBy !== undefined) {
          unavailable(`Premiere clip edit ${label}: cannot modify and clone the same clip in one batch (conflicts with ${usage.clonedBy})`);
        }
        usage.mutatedBy = label;
      }
    };
    let totalClipRefs = 0;
    const countRef = () => {
      totalClipRefs += 1;
      if (totalClipRefs > MAX_BATCH_CLIP_REFERENCES) {
        unavailable(`Premiere clip edits (at most ${MAX_BATCH_CLIP_REFERENCES} clip references per batch)`);
      }
    };

    if (operations.some(op => property(op, "op") === "moveToTrack")) {
      return moveClipsToTracks(project, projectIdentity, sequence, sequenceIds, operations,
        checkDeadline, asString(request.options?.commandName) ?? "Move clips to tracks", claimClipUsage);
    }

    for (let index = 0; index < operations.length; index += 1) {
      const operation = operations[index];
      if (!isObject(operation) || Array.isArray(operation)) {
        unavailable(`Premiere clip edit operation ${index} must be an object`);
      }
      const kind = asString(property(operation, "op"));
      const label = `operation ${index} (${kind ?? "?"})`;
      if (kind === "move") {
        countRef();
        const ref = property(operation, "clip");
        const { target, snapshot } = await resolveClipTarget(sequence, ref);
        claimClipUsage(target, snapshot, "mutate", label);
        const offsetRaw = agreeAliases(operation, ["offset", "timeOffset", "time_offset"], `${label} offset`, sameTimeAlias);
        const startRaw = agreeAliases(operation, ["start", "startTime", "start_time"], `${label} start`, sameTimeAlias);
        if ((offsetRaw === undefined) === (startRaw === undefined)) {
          unavailable(`Premiere clip edit ${label}: give exactly one of offset or start`);
        }
        let currentStart = clipTickCount(snapshot.start);
        if (currentStart === undefined) {
          currentStart = clipTickCount(await readValue(target.clip, "getStartTime", "startTime", "start"));
        }
        if (currentStart === undefined) {
          unavailable(`Premiere clip edit ${label}: clip start time is unavailable`);
        }
        const offsetTicks = offsetRaw !== undefined
          ? clipTimeTicks(offsetRaw, `Premiere clip edit ${label} offset`, true)
          : clipTimeTicks(startRaw, `Premiere clip edit ${label} start`, false) - currentStart;
        if (currentStart + offsetTicks < BigInt(0)) {
          unavailable(`Premiere clip edit ${label}: the clip would start before time zero`);
        }
        if (!property<Callable>(target.clip, "createMoveAction")) unavailable("Premiere clip.createMoveAction");
        planned.push({ kind: "move", label, ref, snapshot, offsetRaw, startRaw });
      } else if (kind === "trim") {
        countRef();
        const ref = property(operation, "clip");
        const { target, snapshot } = await resolveClipTarget(sequence, ref);
        claimClipUsage(target, snapshot, "mutate", label);
        const field = (key: string, snake: string) =>
          agreeAliases(operation, [key, snake], `${label} ${key}`, sameTimeAlias);
        const rawIn = field("inPoint", "in_point");
        const rawOut = field("outPoint", "out_point");
        const rawStart = field("start", "start");
        const rawEnd = field("end", "end");
        const mediaTime = rawIn !== undefined || rawOut !== undefined;
        const sequenceTime = rawStart !== undefined || rawEnd !== undefined;
        if (mediaTime && sequenceTime) {
          unavailable(`Premiere clip edit ${label}: do not mix media time inPoint/outPoint with sequence time start/end`);
        }
        if (!mediaTime && !sequenceTime) {
          unavailable(`Premiere clip edit ${label}: give at least one of inPoint, outPoint, start, end`);
        }
        const defs: Array<[string, string, unknown]> = [
          ["inPoint", "createSetInPointAction", rawIn],
          ["outPoint", "createSetOutPointAction", rawOut],
          ["start", "createSetStartAction", rawStart],
          ["end", "createSetEndAction", rawEnd]
        ];
        const ticks: Record<string, bigint> = {};
        const steps: Array<{ key: string; methodName: string; value: unknown }> = [];
        for (const [key, methodName, raw] of defs) {
          if (raw === undefined) continue;
          ticks[key] = clipTimeTicks(raw, `Premiere clip edit ${label} ${key}`, false);
          if (!property<Callable>(target.clip, methodName)) unavailable(`Premiere clip.${methodName}`);
          steps.push({ key, methodName, value: premiereTickTime(raw) });
        }
        const currentIn = clipTickCount(snapshot.inPoint);
        const currentOut = clipTickCount(snapshot.outPoint);
        const currentStart = clipTickCount(snapshot.start);
        const currentEnd = clipTickCount(snapshot.end);
        if (mediaTime) {
          if (ticks.inPoint !== undefined && ticks.outPoint !== undefined && ticks.inPoint >= ticks.outPoint) {
            unavailable(`Premiere clip edit ${label}: inPoint must be less than outPoint`);
          }
          if (ticks.inPoint !== undefined && ticks.outPoint === undefined && currentOut !== undefined && ticks.inPoint >= currentOut) {
            unavailable(`Premiere clip edit ${label}: inPoint must be less than the current outPoint`);
          }
          if (ticks.outPoint !== undefined && ticks.inPoint === undefined && currentIn !== undefined && ticks.outPoint <= currentIn) {
            unavailable(`Premiere clip edit ${label}: outPoint must be greater than the current inPoint`);
          }
        } else {
          if (ticks.start !== undefined && ticks.end !== undefined && ticks.start >= ticks.end) {
            unavailable(`Premiere clip edit ${label}: start must be less than end`);
          }
          if (ticks.start !== undefined && ticks.end === undefined && currentEnd !== undefined && ticks.start >= currentEnd) {
            unavailable(`Premiere clip edit ${label}: start must be less than the current end`);
          }
          if (ticks.end !== undefined && ticks.start === undefined && currentStart !== undefined && ticks.end <= currentStart) {
            unavailable(`Premiere clip edit ${label}: end must be greater than the current start`);
          }
        }
        planned.push({ kind: "trim", label, ref, snapshot, mediaTime, ticks, steps });
      } else if (kind === "clone") {
        countRef();
        const ref = property(operation, "clip");
        const { target, snapshot } = await resolveClipTarget(sequence, ref);
        claimClipUsage(target, snapshot, "clone", label);
        const targetRef = agreeAliases(operation, ["targetSequence", "target_sequence"], `${label} targetSequence`, sameScalarAlias);
        const targetSequence = targetRef === undefined ? sequence : await requireSequence(targetRef, project);
        const targetSequenceIds = targetSequence === sequence ? sequenceIds : sequenceIdentityStrings(targetSequence);
        if (!targetSequenceIds.length) {
          clipIdentityUnavailable(`Premiere clip edit ${label}: clone target sequence identity is unavailable`);
        }
        if (targetSequence !== sequence) {
          targetSequenceMap.set(targetSequence, targetSequenceIds);
        }
        const timeOffsetRaw = agreeAliases(operation, ["timeOffset", "time_offset", "offset"], `${label} time offset`, sameTimeAlias);
        const timeOffsetTicks = timeOffsetRaw === undefined ? BigInt(0) : clipTimeTicks(timeOffsetRaw, `Premiere clip edit ${label} time offset`, true);
        const timeOffsetValue = premiereTickTime(timeOffsetRaw ?? 0);
        const videoTrackOffset = clipInteger(
          agreeAliases(operation, ["videoTrackOffset", "video_track_offset"], `${label} videoTrackOffset`, sameIntegerAlias),
          `Premiere clip edit ${label}: videoTrackOffset must be an integer`,
          0
        );
        const audioTrackOffset = clipInteger(
          agreeAliases(operation, ["audioTrackOffset", "audio_track_offset"], `${label} audioTrackOffset`, sameIntegerAlias),
          `Premiere clip edit ${label}: audioTrackOffset must be an integer`,
          0
        );
        const trackIndex = target.trackIndex + (target.mediaType === "video" ? videoTrackOffset : audioTrackOffset);
        if (trackIndex < 0) {
          unavailable(`Premiere clip edit ${label}: the track offset goes below the first track`);
        }
        let sourceStart = clipTickCount(snapshot.start);
        if (sourceStart === undefined) {
          sourceStart = clipTickCount(await readValue(target.clip, "getStartTime", "startTime", "start"));
        }
        if (sourceStart === undefined) {
          unavailable(`Premiere clip edit ${label}: clip start time is unavailable`);
        }
        if (sourceStart + timeOffsetTicks < BigInt(0)) {
          unavailable(`Premiere clip edit ${label}: the copy would start before time zero`);
        }
        const alignToVideo = optionalBooleanField(operation, ["alignToVideo", "align_to_video"], false, `Premiere clip edit ${label} alignToVideo (boolean)`);
        const insert = optionalBooleanField(operation, ["insert", "isInsert", "is_insert"], false, `Premiere clip edit ${label} insert (boolean)`);
        const editor = sequenceEditor(targetSequence);
        if (!property<Callable>(editor, "createCloneTrackItemAction")) {
          unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
        }
        planned.push({
          kind: "clone",
          label,
          ref,
          snapshot,
          targetSequence,
          targetSequenceIds,
          timeOffsetTicks,
          timeOffsetValue,
          videoTrackOffset,
          audioTrackOffset,
          alignToVideo,
          insert
        });
      } else if (kind === "remove") {
        const refs = property(operation, "clips");
        if (!Array.isArray(refs) || refs.length === 0) {
          unavailable(`Premiere clip edit ${label}: give a non-empty clips array`);
        }
        const ripple = optionalBooleanField(operation, ["ripple"], false, `Premiere clip edit ${label} ripple (boolean)`);
        const editor = sequenceEditor(sequence);
        if (!property<Callable>(editor, "createRemoveItemsAction")) {
          unavailable("Premiere SequenceEditor.createRemoveItemsAction");
        }
        const removeRefs: Array<{ ref: unknown; snapshot: ClipSnapshot; mediaType: ClipMediaType }> = [];
        for (const ref of refs) {
          countRef();
          const { target, snapshot } = await resolveClipTarget(sequence, ref);
          claimClipUsage(target, snapshot, "mutate", label);
          const nativeType = property(mediaTypes, target.mediaType === "video" ? "VIDEO" : "AUDIO");
          if (nativeType === undefined) unavailable("Premiere MediaType constant");
          removeRefs.push({ ref, snapshot, mediaType: target.mediaType });
        }
        planned.push({ kind: "remove", label, refs: removeRefs, ripple });
      } else {
        unavailable(`Premiere clip edit ${label}: op must be move, trim, clone or remove`);
      }
    }

    // Revalidate every referenced clip immediately before acquiring the host project lock and build action closures
    // exclusively from the rechecked live clip objects.
    const guardMap = new Map<string, { target: ClipTarget; snapshot: ClipSnapshot; nativeReference: boolean }>();
    const recheck = async (ref: unknown, expected: ClipSnapshot) => {
      const result = await revalidateClipBeforeLock(sequence, ref, expected);
      const guardKey = `${clipPositionKey(result.target)}:${result.nativeReference ? `n:${String(result.snapshot.id)}` : "d"}`;
      if (!guardMap.has(guardKey)) {
        guardMap.set(guardKey, {
          target: result.target,
          snapshot: result.snapshot,
          nativeReference: result.nativeReference
        });
      }
      return result;
    };

    const creators: Array<() => unknown> = [];
    const removals: Array<{ clips: unknown[]; selection?: unknown }> = [];
    for (const op of planned) {
      if (op.kind === "move") {
        const rechecked = await recheck(op.ref, op.snapshot);
        let currentStart = clipTickCount(rechecked.snapshot.start);
        if (currentStart === undefined) {
          currentStart = clipTickCount(await readValue(rechecked.target.clip, "getStartTime", "startTime", "start"));
        }
        if (currentStart === undefined) {
          unavailable(`Premiere clip edit ${op.label}: clip start time is unavailable`);
        }
        let offsetValue: unknown;
        let offsetTicks: bigint;
        if (op.offsetRaw !== undefined) {
          offsetTicks = clipTimeTicks(op.offsetRaw, `Premiere clip edit ${op.label} offset`, true);
          offsetValue = premiereTickTime(op.offsetRaw);
        } else {
          const targetStart = clipTimeTicks(op.startRaw, `Premiere clip edit ${op.label} start`, false);
          offsetTicks = targetStart - currentStart;
          offsetValue = premiereTickTime({ ticks: offsetTicks.toString() });
        }
        if (currentStart + offsetTicks < BigInt(0)) {
          unavailable(`Premiere clip edit ${op.label}: the clip would start before time zero`);
        }
        const create = property<Callable>(rechecked.target.clip, "createMoveAction");
        if (!create) unavailable("Premiere clip.createMoveAction");
        creators.push(() => create.call(rechecked.target.clip, offsetValue));
      } else if (op.kind === "trim") {
        const rechecked = await recheck(op.ref, op.snapshot);
        const currentIn = clipTickCount(rechecked.snapshot.inPoint);
        const currentOut = clipTickCount(rechecked.snapshot.outPoint);
        const currentStart = clipTickCount(rechecked.snapshot.start);
        const currentEnd = clipTickCount(rechecked.snapshot.end);
        if (op.mediaTime) {
          if (op.ticks.inPoint !== undefined && op.ticks.outPoint === undefined && currentOut !== undefined && op.ticks.inPoint >= currentOut) {
            unavailable(`Premiere clip edit ${op.label}: inPoint must be less than the current outPoint`);
          }
          if (op.ticks.outPoint !== undefined && op.ticks.inPoint === undefined && currentIn !== undefined && op.ticks.outPoint <= currentIn) {
            unavailable(`Premiere clip edit ${op.label}: outPoint must be greater than the current inPoint`);
          }
        } else {
          if (op.ticks.start !== undefined && op.ticks.end === undefined && currentEnd !== undefined && op.ticks.start >= currentEnd) {
            unavailable(`Premiere clip edit ${op.label}: start must be less than the current end`);
          }
          if (op.ticks.end !== undefined && op.ticks.start === undefined && currentStart !== undefined && op.ticks.end <= currentStart) {
            unavailable(`Premiere clip edit ${op.label}: end must be greater than the current start`);
          }
        }
        for (const step of op.steps) {
          const create = property<Callable>(rechecked.target.clip, step.methodName);
          if (!create) unavailable(`Premiere clip.${step.methodName}`);
          creators.push(() => create.call(rechecked.target.clip, step.value));
        }
      } else if (op.kind === "clone") {
        const rechecked = await recheck(op.ref, op.snapshot);
        const trackIndex =
          rechecked.target.trackIndex + (rechecked.target.mediaType === "video" ? op.videoTrackOffset : op.audioTrackOffset);
        if (trackIndex < 0) {
          unavailable(`Premiere clip edit ${op.label}: the track offset goes below the first track`);
        }
        let sourceStart = clipTickCount(rechecked.snapshot.start);
        if (sourceStart === undefined) {
          sourceStart = clipTickCount(await readValue(rechecked.target.clip, "getStartTime", "startTime", "start"));
        }
        if (sourceStart === undefined) {
          unavailable(`Premiere clip edit ${op.label}: clip start time is unavailable`);
        }
        if (sourceStart + op.timeOffsetTicks < BigInt(0)) {
          unavailable(`Premiere clip edit ${op.label}: the copy would start before time zero`);
        }
        const editor = sequenceEditor(op.targetSequence);
        const create = property<Callable>(editor, "createCloneTrackItemAction");
        if (!create) unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
        creators.push(() =>
          create.call(
            editor,
            rechecked.target.clip,
            op.timeOffsetValue,
            op.videoTrackOffset,
            op.audioTrackOffset,
            op.alignToVideo,
            op.insert
          )
        );
      } else {
        const editor = sequenceEditor(sequence);
        const create = property<Callable>(editor, "createRemoveItemsAction");
        if (!create) unavailable("Premiere SequenceEditor.createRemoveItemsAction");
        const byType = new Map<ClipMediaType, unknown[]>();
        for (const entry of op.refs) {
          const rechecked = await recheck(entry.ref, entry.snapshot);
          const list = byType.get(rechecked.target.mediaType) ?? [];
          list.push(rechecked.target.clip);
          byType.set(rechecked.target.mediaType, list);
        }
        for (const [mediaType, clips] of byType) {
          const nativeType = property(mediaTypes, mediaType === "video" ? "VIDEO" : "AUDIO");
          if (nativeType === undefined) unavailable("Premiere MediaType constant");
          const group: { clips: unknown[]; selection?: unknown } = { clips };
          removals.push(group);
          creators.push(() => create.call(editor, group.selection, op.ripple, nativeType, false));
        }
      }
    }

    // Final async confirmation after all clip lookups/rechecks: verify project identity and sequence membership
    // against Promise-based Premiere UXP getters before entering the transaction.
    const finalSequences = await projectSequences(project);
    const parentStillPresent = finalSequences.some(
      (candidate) => candidate === sequence || sequenceIds.some((id) => sequenceIdentityMatches(candidate, id))
    );
    if (!parentStillPresent) {
      clipIdentityMismatch("Premiere parent sequence is no longer in the project; nothing was changed");
    }
    const parentIdsNow = sequenceIdentityStrings(sequence);
    if (!parentIdsNow.length || !sequenceIds.every((id) => parentIdsNow.includes(id))) {
      clipIdentityMismatch("Premiere parent sequence identity changed before batch clip edit; nothing was changed");
    }
    for (const [targetSeq, targetIds] of targetSequenceMap.entries()) {
      const targetStillPresent = finalSequences.some(
        (candidate) => candidate === targetSeq || targetIds.some((id) => sequenceIdentityMatches(candidate, id))
      );
      if (!targetStillPresent) {
        clipIdentityMismatch("Premiere clone target sequence is no longer in the project; nothing was changed");
      }
      const targetIdsNow = sequenceIdentityStrings(targetSeq);
      if (!targetIdsNow.length || !targetIds.every((id) => targetIdsNow.includes(id))) {
        clipIdentityMismatch("Premiere clone target sequence identity changed before batch clip edit; nothing was changed");
      }
    }
    const finalProjectIdentity = await checkActiveProjectIdentity(project, "batch clip edit");
    if (finalProjectIdentity.key !== projectIdentity.key) {
      clipIdentityMismatch("Active Premiere project identity changed before batch clip edit; nothing was changed");
    }
    if (expectedGuid !== undefined && (!finalProjectIdentity.guid || finalProjectIdentity.guid !== expectedGuid)) {
      clipIdentityMismatch("Premiere clip edits: active project GUID does not match expectedProjectGuid; nothing was changed");
    }
    if (expectedPath !== undefined && (!finalProjectIdentity.path || finalProjectIdentity.path !== expectedPath)) {
      clipIdentityMismatch("Premiere clip edits: active project path does not match expectedProjectPath; nothing was changed");
    }

    const guard: BatchWriteGuard = {
      project,
      projectIdentity: finalProjectIdentity,
      sequence,
      sequenceIds,
      targetSequences: Array.from(targetSequenceMap.entries()).map(([seq, ids]) => ({ sequence: seq, ids })),
      clips: Array.from(guardMap.values())
    };
    const commandName = asString(request.options?.commandName) ?? "Edit clips";
    checkDeadline();
    await withTrackItemSelections(removals, () =>
      executeProjectActions(project, creators, commandName, () => verifyBatchWriteUnderLock(guard, checkDeadline))
    );

    const warnings: string[] = [];
    let projectPayload: unknown = null;
    let sequencePayload: unknown = null;
    try {
      projectPayload = serializeProject(project);
    } catch (error) {
      warnings.push(`project readback failed: ${errorMessage(error)}`);
    }
    try {
      sequencePayload = await serializeSequence(sequence);
    } catch (error) {
      warnings.push(`sequence readback failed: ${errorMessage(error)}`);
    }
    return {
      committed: true,
      editCommitted: true,
      operations: operations.length,
      actionCount: creators.length,
      project: projectPayload,
      sequence: sequencePayload,
      ...(warnings.length ? { readbackWarnings: warnings } : {})
    };
  });
}

function firstDefined(payload: unknown, ...names: string[]): unknown {
  for (const name of names) {
    const value = property(payload, name);
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function optionalTickTime(value: unknown) {
  return value === undefined || value === null ? undefined : premiereTickTime(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toTicks(value: unknown): bigint | undefined {
  const ticks = asString(property(value, "ticks"));
  if (ticks !== undefined && /^-?\d+$/.test(ticks)) return BigInt(ticks);
  const seconds = asNumber(property(value, "seconds"));
  if (seconds !== undefined && Number.isFinite(seconds)) {
    return BigInt(Math.round(seconds * TICKS_PER_SECOND));
  }
  return undefined;
}

function compareTickTimes(a: unknown, b: unknown): number | undefined {
  const aTicks = asString(property(a, "ticks"));
  const bTicks = asString(property(b, "ticks"));
  if (aTicks !== undefined && bTicks !== undefined && /^-?\d+$/.test(aTicks) && /^-?\d+$/.test(bTicks)) {
    const left = BigInt(aTicks);
    const right = BigInt(bTicks);
    return left < right ? -1 : left > right ? 1 : 0;
  }
  const aSeconds = asNumber(property(a, "seconds"));
  const bSeconds = asNumber(property(b, "seconds"));
  if (aSeconds !== undefined && bSeconds !== undefined && Number.isFinite(aSeconds) && Number.isFinite(bSeconds)) {
    return aSeconds < bSeconds ? -1 : aSeconds > bSeconds ? 1 : 0;
  }
  const left = toTicks(a);
  const right = toTicks(b);
  if (left !== undefined && right !== undefined) {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  return undefined;
}

async function readBackAfterEdit(sequence: unknown, item: unknown) {
  const warnings: string[] = [];
  let serializedSequence: unknown = null;
  let serializedItem: unknown = null;
  try {
    serializedSequence = await serializeSequence(sequence);
  } catch (error) {
    warnings.push(`sequence readback failed: ${errorMessage(error)}`);
  }
  try {
    serializedItem = await serializeProjectItem(item);
  } catch (error) {
    warnings.push(`projectItem readback failed: ${errorMessage(error)}`);
  }
  return {
    sequence: serializedSequence,
    projectItem: serializedItem,
    ...(warnings.length ? { readbackWarnings: warnings } : {})
  };
}

interface ProjectIdentity {
  key: string;
  guid?: string;
  path?: string;
}

interface TaintLookup {
  projectId: ProjectIdentity;
  itemSuffix?: string;
  primaryKey?: string;
}

function normalizeProjectPath(raw: string | undefined): string {
  if (!raw) return "";
  let s = raw.trim();
  if (!s) return "";
  if (s.startsWith("\\\\?\\") || s.startsWith("//?/")) s = s.slice(4);
  s = s.replace(/\\/g, "/");
  const isUnc = s.startsWith("//");
  s = isUnc ? `//${s.slice(2).replace(/\/+/g, "/")}` : s.replace(/\/+/g, "/");
  while (s.length > 1 && s.endsWith("/") && !/^[A-Za-z]:\/$/.test(s)) {
    s = s.slice(0, -1);
  }
  if (/^[A-Za-z]:\//.test(s) || isUnc) return s.toLowerCase();
  return s;
}

async function readProjectIdentity(project: unknown, item?: unknown): Promise<ProjectIdentity> {
  let ownerProject = project;
  if (item !== undefined) {
    try {
      const itemProject = await readValue(item, "getProject", "project");
      if (itemProject !== undefined && itemProject !== null) ownerProject = itemProject;
    } catch {
      ownerProject = project;
    }
  }
  let guid = "";
  try {
    const rawGuid = serializeId(await readValue(ownerProject, "getGuid", "guid", "id"));
    if (rawGuid !== undefined && rawGuid !== null && String(rawGuid) !== "") guid = String(rawGuid);
  } catch {
    guid = "";
  }
  let normPath = "";
  try {
    normPath = normalizeProjectPath(asString(await readValue(ownerProject, "getPath", "path")));
  } catch {
    normPath = "";
  }
  if (guid && normPath) return { key: `proj:guid:${guid}|path:${normPath}`, guid, path: normPath };
  if (guid) return { key: `proj:guid:${guid}`, guid };
  if (normPath) return { key: `proj:path:${normPath}`, path: normPath };
  if (isObject(ownerProject)) {
    let oid = projectObjectIds.get(ownerProject);
    if (oid === undefined) {
      oid = ++nextProjectObjectId;
      projectObjectIds.set(ownerProject, oid);
    }
    return { key: `proj:obj:${oid}` };
  }
  return { key: "proj:unknown" };
}

async function itemTaintSuffix(item: unknown): Promise<string | undefined> {
  const id = await projectItemId(item);
  if (id !== undefined && id !== null && String(id) !== "") return `id:${String(id)}`;
  const treePath = asString(property(item, "treePath"));
  if (treePath) return `tree:${treePath}`;
  const mediaPath = await projectItemMediaPath(item);
  if (mediaPath) return `media:${mediaPath}`;
  const name = asString(property(item, "name"));
  if (name) return `name:${name}`;
  return undefined;
}

async function projectItemTaintLookup(project: unknown, item: unknown): Promise<TaintLookup> {
  const projectId = await readProjectIdentity(project, item);
  const itemSuffix = await itemTaintSuffix(item);
  const primaryKey = itemSuffix !== undefined ? `${projectId.key}|${itemSuffix}` : undefined;
  return { projectId, itemSuffix, primaryKey };
}

function propagateProjectTaints(fromProjKey: string, toProjKey: string): void {
  if (!fromProjKey || !toProjKey || fromProjKey === toProjKey) return;
  const fromPrefix = `${fromProjKey}|`;
  const copies: Array<[string, TaintedMarkState]> = [];
  for (const [key, taint] of taintedProjectItemsByKey.entries()) {
    if (!key.startsWith(fromPrefix)) continue;
    const itemSuffix = key.slice(fromPrefix.length);
    if (itemSuffix.startsWith("path:")) continue;
    copies.push([
      `${toProjKey}|${itemSuffix}`,
      {
        reason: taint.reason,
        expectedIn: taint.expectedIn,
        expectedOut: taint.expectedOut,
        taintedAfterSeq: taint.taintedAfterSeq
      }
    ]);
  }
  for (const [targetKey, copy] of copies) {
    taintedProjectItemsByKey.set(targetKey, copy);
  }
}

function getTaintedMarkState(item: unknown, key: string | undefined): TaintedMarkState | undefined {
  if (key !== undefined) return taintedProjectItemsByKey.get(key);
  if (isObject(item)) return taintedProjectItemsByRef.get(item);
  return undefined;
}

function markProjectItemTainted(item: unknown, key: string | undefined, state: TaintedMarkState): void {
  if (key !== undefined) {
    taintedProjectItemsByKey.set(key, state);
    return;
  }
  if (isObject(item)) taintedProjectItemsByRef.set(item, state);
}

function clearTaintedMarkState(item: unknown, key: string | undefined): void {
  if (key !== undefined) {
    taintedProjectItemsByKey.delete(key);
    return;
  }
  if (isObject(item)) taintedProjectItemsByRef.delete(item);
}

async function readItemMarkStates(clipItem: unknown, premiere: unknown): Promise<{ inState: MarkState; outState: MarkState }> {
  const mediaTypeEnum = property(property(premiere, "Constants") ?? property(premiere, "constants"), "MediaType");
  const videoType = property(mediaTypeEnum, "VIDEO");
  const audioType = property(mediaTypeEnum, "AUDIO");
  const mediaTargets: Array<{ label: string; value: unknown }> = [];
  if (videoType !== undefined) mediaTargets.push({ label: "video", value: videoType });
  if (audioType !== undefined) mediaTargets.push({ label: "audio", value: audioType });
  if (!mediaTargets.length) mediaTargets.push({ label: "default", value: undefined });
  const readings: Array<{ label: string; mediaType: unknown; inState: MarkState; outState: MarkState }> = [];
  const unknownDetails: string[] = [];
  for (const target of mediaTargets) {
    const inState = await readMarkState(clipItem, "getInPoint", "inPoint", target.value);
    const outState = await readMarkState(clipItem, "getOutPoint", "outPoint", target.value);
    if (inState.kind === "unknown") unknownDetails.push(`${target.label} inPoint: ${inState.reason}`);
    if (outState.kind === "unknown") unknownDetails.push(`${target.label} outPoint: ${outState.reason}`);
    readings.push({ label: target.label, mediaType: target.value, inState, outState });
  }
  if (unknownDetails.length) {
    unavailable(`Premiere project item marks could not be read (${unknownDetails.join("; ")})`);
  }
  if (readings.length === 2) {
    const [videoReading, audioReading] = readings;
    const getChain = property<Callable>(clipItem, "getComponentChain");
    if (getChain) {
      const streamPresent = async (mediaType: unknown): Promise<boolean> => {
        try {
          const chain = await maybePromise(getChain.call(clipItem, mediaType));
          return chain !== null && chain !== undefined;
        } catch {
          return true;
        }
      };
      const hasVideo = await streamPresent(videoReading.mediaType);
      const hasAudio = await streamPresent(audioReading.mediaType);
      // Premiere 25.6.3 returns unset sentinels for the absent stream on audio-only/video-only clips; only ignore
      // the absent stream when both of its marks are explicitly unset.
      if (!hasVideo && hasAudio && videoReading.inState.kind === "unset" && videoReading.outState.kind === "unset") {
        return { inState: audioReading.inState, outState: audioReading.outState };
      }
      if (!hasAudio && hasVideo && audioReading.inState.kind === "unset" && audioReading.outState.kind === "unset") {
        return { inState: videoReading.inState, outState: videoReading.outState };
      }
    }
    if (
      !markStatesEqual(videoReading.inState, audioReading.inState) ||
      !markStatesEqual(videoReading.outState, audioReading.outState)
    ) {
      unavailable("Premiere project item video and audio marks differ and cannot be restored separately");
    }
  }
  return { inState: readings[0].inState, outState: readings[0].outState };
}

async function assertProjectItemNotTainted(item: unknown, lookup: TaintLookup, requestSeq: number, premiere: unknown): Promise<void> {
  let cachedRead:
    | { loaded: true; ok: true; current: { inState: MarkState; outState: MarkState } }
    | { loaded: true; ok: false; kind: "cast" | "read"; detail: string }
    | undefined;

  const verifyAgainstTaint = async (taint: TaintedMarkState): Promise<void> => {
    if (requestSeq <= taint.taintedAfterSeq) {
      unavailable(
        `Premiere project item marks may remain modified after a previous failed restore (${taint.reason}); inspect and restore the item marks before retrying`
      );
    }
    if (!cachedRead) {
      const clipItem = await castProjectItem(item, "ClipProjectItem");
      if (!clipItem) {
        cachedRead = { loaded: true, ok: false, kind: "cast", detail: "" };
      } else {
        try {
          cachedRead = { loaded: true, ok: true, current: await readItemMarkStates(clipItem, premiere) };
        } catch (verifyError) {
          cachedRead = { loaded: true, ok: false, kind: "read", detail: errorMessage(verifyError) };
        }
      }
    }
    if (!cachedRead.ok) {
      if (cachedRead.kind === "cast") {
        unavailable(
          `Premiere project item marks could not be verified after a previous failed restore (${taint.reason}); inspect and restore the item marks before retrying`
        );
      }
      unavailable(
        `Premiere project item marks could not be verified after a previous failed restore (${taint.reason}: ${cachedRead.detail}); inspect and restore the item marks before retrying`
      );
    }
    if (
      markStatesEqual(cachedRead.current.inState, taint.expectedIn) &&
      markStatesEqual(cachedRead.current.outState, taint.expectedOut)
    ) {
      return;
    }
    unavailable(
      `Premiere project item marks still do not match their original values after a previous failed restore (${taint.reason}); inspect and restore the item marks before retrying`
    );
  };

  // 1) Exact match on canonical key (or WeakMap fallback only when no string identifier exists).
  const exact = getTaintedMarkState(item, lookup.primaryKey);
  if (exact) {
    await verifyAgainstTaint(exact);
    clearTaintedMarkState(item, lookup.primaryKey);
  }

  // 2) Pathless taint checked from a pathed project sharing the same GUID: allow this path once verified,
  //    but keep the pathless taint intact so returning to an unverified pathless state remains blocked.
  if (lookup.itemSuffix && lookup.projectId.guid && lookup.projectId.path) {
    const pathlessKey = `proj:guid:${lookup.projectId.guid}|${lookup.itemSuffix}`;
    const pathlessTaint = taintedProjectItemsByKey.get(pathlessKey);
    if (pathlessTaint && !pathlessTaint.verifiedPaths?.has(lookup.projectId.path)) {
      await verifyAgainstTaint(pathlessTaint);
      if (!pathlessTaint.verifiedPaths) pathlessTaint.verifiedPaths = new Set();
      pathlessTaint.verifiedPaths.add(lookup.projectId.path);
    }
  }

  // 3) Pathed taint(s) checked from a pathless (ambiguous) project sharing the same GUID: refuse unless verified,
  //    and never clear pathed records based on an ambiguous pathless check.
  if (lookup.itemSuffix && lookup.projectId.guid && !lookup.projectId.path) {
    const prefix = `proj:guid:${lookup.projectId.guid}|path:`;
    const suffix = `|${lookup.itemSuffix}`;
    for (const [key, taint] of taintedProjectItemsByKey.entries()) {
      if (key.startsWith(prefix) && key.endsWith(suffix)) {
        await verifyAgainstTaint(taint);
      }
    }
  }
}

function markStatesEqual(a: MarkState, b: MarkState): boolean {
  if (a.kind === "unset" && b.kind === "unset") return true;
  if (a.kind === "set" && b.kind === "set") return compareTickTimes(a.value, b.value) === 0;
  return false;
}

async function readMarkState(item: unknown, method: string, prop: string, mediaType: unknown): Promise<MarkState> {
  const getter = property<Callable>(item, method);
  if (getter) {
    try {
      const value = await maybePromise(mediaType === undefined ? getter.call(item) : getter.call(item, mediaType));
      return classifyMarkValue(value);
    } catch (error) {
      return { kind: "unknown", reason: errorMessage(error) };
    }
  }
  if (isObject(item) && prop in item) {
    try {
      const value = property(item, prop);
      return classifyMarkValue(value);
    } catch (error) {
      return { kind: "unknown", reason: errorMessage(error) };
    }
  }
  return { kind: "unknown", reason: `missing ${method}/${prop}` };
}

function classifyMarkValue(value: unknown): MarkState {
  if (value === undefined || value === null || !isObject(value)) {
    return { kind: "unknown", reason: "mark getter returned an empty or non-TickTime value" };
  }
  const rawTicks = property(value, "ticks");
  const rawSeconds = property(value, "seconds");
  const hasTicks = rawTicks !== undefined && rawTicks !== null;
  const hasSeconds = rawSeconds !== undefined && rawSeconds !== null;
  if (!hasTicks && !hasSeconds) {
    return { kind: "unknown", reason: "mark value has neither ticks nor seconds" };
  }
  let ticksValue: bigint | undefined;
  if (hasTicks) {
    if (typeof rawTicks !== "string" || !/^-?\d+$/.test(rawTicks)) {
      return { kind: "unknown", reason: "mark value has invalid ticks" };
    }
    ticksValue = BigInt(rawTicks);
  }
  let secondsValue: number | undefined;
  if (hasSeconds) {
    if (typeof rawSeconds !== "number" || !Number.isFinite(rawSeconds)) {
      return { kind: "unknown", reason: "mark value has non-finite seconds" };
    }
    secondsValue = rawSeconds;
  }
  if (ticksValue !== undefined && secondsValue !== undefined) {
    if ((ticksValue < BigInt(0)) !== (secondsValue < 0)) {
      return { kind: "unknown", reason: "mark value has contradictory ticks and seconds signs" };
    }
  }
  if ((ticksValue !== undefined && ticksValue < BigInt(0)) || (secondsValue !== undefined && secondsValue < 0)) {
    return { kind: "unset" };
  }
  return { kind: "set", value };
}

async function mediaBounds(clipItem: unknown) {
  const getMedia = property<Callable>(clipItem, "getMedia");
  const media = getMedia ? await maybePromise(getMedia.call(clipItem)) : undefined;
  if (!media) return undefined;
  const start = await maybePromise(property(media, "start"));
  const duration = await maybePromise(property(media, "duration"));
  const add = property<Callable>(start, "add");
  if (!start || !duration || !add) return undefined;
  return { start, end: add.call(start, duration) };
}

function premiereTickTime(value: unknown) {
  const tickTime = property(premiereModule(), "TickTime");
  const ticks = typeof value === "string" ? value : property(value, "ticks");
  if (ticks !== undefined) {
    const createWithTicks = property<Callable>(tickTime, "createWithTicks");
    if (typeof ticks !== "string" || !/^-?\d+$/.test(ticks) || !createWithTicks) unavailable("Premiere TickTime ticks");
    return createWithTicks.call(tickTime, ticks);
  }
  const seconds = asNumber(isObject(value) ? property(value, "seconds") : value);
  if (seconds === undefined || !Number.isFinite(seconds)) unavailable("Premiere TickTime seconds");
  const createWithSeconds = property<Callable>(tickTime, "createWithSeconds");
  if (!createWithSeconds) unavailable("Premiere TickTime.createWithSeconds");
  return createWithSeconds.call(tickTime, seconds);
}

async function executeProjectAction(project: unknown, createAction: () => unknown, commandName: string) {
  await executeProjectActions(project, [createAction], commandName);
}

// All actions go into one compound action (one undo step); they are created inside the transaction, in order.
async function executeProjectActions(
  project: unknown, createActions: Array<() => unknown>, commandName: string, beforeWrite?: () => void, requireConfirmation = false
) {
  const execute = property<Callable>(project, "executeTransaction");
  if (!execute) unavailable("Premiere project.executeTransaction");
  let result: unknown;
  let callbackRan = false;
  let transactionReturned = false;
  let callbackError: unknown;
  const run = () => {
    if (callbackRan) unavailable("Premiere project edit callback ran more than once");
    callbackRan = true;
    try {
      beforeWrite?.();
      result = execute.call(project, (compound: unknown) => {
        const add = property<Callable>(compound, "addAction") ?? property<Callable>(compound, "add");
        if (!add) unavailable("Premiere compound action");
        for (const createAction of createActions) {
          const action = createAction();
          if (!action) unavailable("Premiere action creation failed");
          if (add.call(compound, action) === false) unavailable("Premiere compound action addAction failed");
        }
      }, commandName);
      transactionReturned = true;
    } catch (error) {
      callbackError = error;
      throw error;
    }
  };
  const lockedAccess = property<Callable>(project, "lockedAccess");
  if (lockedAccess) {
    let lockResult: unknown;
    try {
      lockResult = await maybePromise(lockedAccess.call(project, run));
    } catch (error) {
      if (callbackError !== undefined) throw callbackError;
      throw error;
    }
    if (callbackError !== undefined) throw callbackError;
    if (lockResult === false) {
      if (!callbackRan) unavailable("Premiere project lockedAccess returned false without running the edit callback; nothing was written");
      if (!transactionReturned) unavailable("Premiere project lockedAccess returned false before the transaction callback completed; the edit is not confirmed");
      unavailable("Premiere project lockedAccess returned false after the transaction callback ran; the edit is not confirmed");
    }
    if (!callbackRan) unavailable("Premiere project lockedAccess did not run the edit callback; nothing was written");
    if (!transactionReturned) unavailable("Premiere project lockedAccess returned before the transaction callback completed; the edit is not confirmed");
  } else {
    run();
  }
  const committed = await maybePromise(result);
  if (committed === false) unavailable("Premiere transaction failed");
  if (requireConfirmation && committed !== true) unavailable("Premiere transaction outcome unknown. Inspect the clip before any further edit");
}

async function activeSequence(project?: unknown) {
  project = project ?? (await activeProject());
  const direct = property(project, "activeSequence") ?? property(project, "active_sequence");
  if (direct) return direct;
  const getActiveSequence = property<Callable>(project, "getActiveSequence") ?? property<Callable>(project, "getActiveSequenceProjectItem");
  if (getActiveSequence) return await maybePromise(getActiveSequence.call(project));
  const premiere = premiereModule();
  return property(premiere, "activeSequence") ?? property(property(premiere, "app"), "activeSequence");
}

async function findSequence(idOrName: unknown, project?: unknown) {
  project = project ?? (await activeProject());
  const active = await activeSequence(project);
  if (idOrName === undefined || idOrName === null) return active;
  if (sequenceIdentityMatches(active, idOrName)) return active;
  const sequences = await projectSequences(project);
  const byIdentity = sequences.find((sequence) => sequenceIdentityMatches(sequence, idOrName));
  if (byIdentity) return byIdentity;
  if (sequenceNameMatches(active, idOrName)) return active;
  return sequences.find((sequence) => sequenceNameMatches(sequence, idOrName));
}

async function requireSequence(idOrName: unknown, project?: unknown) {
  const sequence = await findSequence(idOrName, project);
  if (!sequence) unavailable("Premiere sequence");
  return sequence;
}

function sequenceMatches(sequence: unknown, idOrName: unknown): boolean {
  if (!isObject(sequence)) return false;
  if (idOrName === undefined || idOrName === null) return true;
  return sequenceIdentityMatches(sequence, idOrName) || sequenceNameMatches(sequence, idOrName);
}

function sequenceIdentityMatches(sequence: unknown, idOrName: unknown): boolean {
  if (!isObject(sequence) || idOrName === undefined || idOrName === null) return false;
  const target = String(idOrName);
  const values = [
    property(sequence, "id"),
    property(sequence, "guid"),
    property(sequence, "sequenceId"),
    property(sequence, "sequenceID")
  ];
  return values.some((value) => {
    if (value === undefined || value === null) return false;
    const serialized = serializeId(value);
    // Never let an unserializable ID become the literal string "undefined" and
    // accidentally match a caller that passed the string "undefined".
    return serialized !== undefined && String(serialized) === target;
  });
}

function sequenceNameMatches(sequence: unknown, idOrName: unknown): boolean {
  if (!isObject(sequence) || idOrName === undefined || idOrName === null) return false;
  return asString(property(sequence, "name")) === String(idOrName);
}

function isThenable(value: unknown): boolean {
  return (isObject(value) || typeof value === "function")
    && typeof (value as { then?: unknown }).then === "function";
}

function serializeProject(project: unknown) {
  if (!isObject(project)) return null;
  return {
    id: serializeId(property(project, "guid") ?? property(project, "id")),
    guid: serializeId(property(project, "guid")),
    name: asString(property(project, "name")),
    path: asString(property(project, "path")),
    itemCount: asNumber(property(project, "itemCount")) ?? asNumber(property(project, "numItems"))
  };
}

async function rootProjectItem(project?: unknown) {
  project = project ?? (await activeProject());
  const getRootItem = property<Callable>(project, "getRootItem");
  if (getRootItem) return await maybePromise(getRootItem.call(project));
  return property(project, "rootItem") ?? property(project, "root") ?? property(project, "rootProjectItem");
}

async function requireProjectItem(idOrName: unknown, project?: unknown) {
  const root = await rootProjectItem(project);
  const item = await findProjectItem(root, idOrName);
  if (!item) unavailable("Premiere project item");
  return item;
}

async function importFiles(request: RpcRequest) {
  const project = await activeProject();
  if (!project) unavailable("Premiere project");
  const payload = isObject(request.args?.[0]) ? request.args?.[0] : { filePaths: request.args?.[0] };
  const filePaths = normalizeFilePaths(property(payload, "filePaths") ?? property(payload, "paths") ?? property(payload, "path"));
  if (filePaths.length === 0) unavailable("Premiere import file paths");
  const targetBinId = property(payload, "targetBin") ?? property(payload, "target_bin") ?? property(payload, "targetBinId") ?? property(payload, "target_bin_id");
  const targetBin = targetBinId === undefined || targetBinId === null ? await rootProjectItem(project) : await requireProjectItem(targetBinId);
  const importProjectFiles = property<Callable>(project, "importFiles");
  if (!importProjectFiles) unavailable("Premiere project.importFiles");
  const suppressUI = booleanValue(property(payload, "suppressUI") ?? property(payload, "suppress_ui")) ?? true;
  const asNumberedStills = booleanValue(property(payload, "asNumberedStills") ?? property(payload, "as_numbered_stills")) ?? false;
  const result = await maybePromise(importProjectFiles.call(project, filePaths, suppressUI, targetBin, asNumberedStills));
  if (result === false) unavailable("Premiere project importFiles failed");
  const resultItems = await collectionItems(result);
  if (resultItems.length > 0) return serializeProjectItems(resultItems);
  return serializeProjectItems(await findImportedProjectItems(filePaths, targetBin ?? (await rootProjectItem(project))));
}

async function projectItemChildren(request: RpcRequest) {
  const item = request.args?.[0] === undefined || request.args?.[0] === null ? await rootProjectItem() : await requireProjectItem(request.args?.[0]);
  return serializeProjectItems(await projectItemChildObjects(item));
}

async function selectedProjectItems() {
  const premiere = premiereModule();
  const project = await activeProject();
  const projectUtils = property(premiere, "ProjectUtils") ?? property(premiere, "projectUtils");
  const getSelection = property<Callable>(projectUtils, "getSelection");
  if (getSelection) {
    const selection = await maybePromise(getSelection.call(projectUtils, project));
    return serializeProjectItems(await collectionItems((await readValue(selection, "getItems")) ?? selection, true));
  }
  const selection = property(project, "selection") ?? property(premiere, "selection");
  return serializeProjectItems(await collectionItems(selection, true));
}

async function projectItemsByMediaPath(request: RpcRequest) {
  const root = request.args?.[0] === undefined || request.args?.[0] === null ? await rootProjectItem() : await requireProjectItem(request.args?.[0]);
  const matchString = asString(request.args?.[1]) ?? "";
  const ignoreSubclips = booleanValue(request.args?.[2]) ?? false;
  if (!matchString) unavailable("Premiere media path match");
  const directFind = property<Callable>(root, "findItemsMatchingMediaPath");
  if (directFind) return serializeProjectItems(await collectionItems(await maybePromise(directFind.call(root, matchString, ignoreSubclips))));
  if (ignoreSubclips) unavailable("Premiere media path search excluding subclips");
  return serializeProjectItems(await findProjectItemsMatchingMediaPath(root, matchString));
}

async function editMediaItem(request: RpcRequest, move: boolean) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const id = editId(request.args?.[0]);
    const destination = move ? editId(request.args?.[1]) : undefined;
    const scope = request.args?.[move ? 2 : 1];
    await checkProjectScope(project, scope);
    const items = await projectItemIndex(project, scanCollection);
    const source = items.get(id);
    if (!source?.parent) unavailable("Premiere non-root project item");
    const { item, parent } = source;
    const clip = await castProjectItem(item, "ClipProjectItem");
    const direct = await readValue(item, "getMediaFilePath", "mediaPath");
    const mediaPath = direct === undefined ? await readValue(clip, "getMediaFilePath") : direct;
    if (!clip || await castProjectItem(item, "FolderItem")
      || await readValue(clip, "isSequence") !== false
      || await readValue(clip, "isMulticamClip") !== false
      || await readValue(clip, "isMergedClip") !== false
      || typeof mediaPath !== "string" || !mediaPath.trim()) {
      unavailable("Premiere ordinary file-backed media clip");
    }

    const folder = await castProjectItem(parent, "FolderItem");
    const parentId = editId(await projectItemId(parent));
    const action = move ? "createMoveItemAction" : "createRemoveItemAction";
    const create = property<Callable>(folder, action);
    if (!create) unavailable(`Premiere FolderItem.${action}`);
    let target: unknown;
    if (destination !== undefined) {
      target = await castProjectItem(items.get(destination)?.item, "FolderItem");
      if (!target || destination === parentId) unavailable("Premiere different destination bin");
    } else {
      const sequences = await sequenceIndex(project, scanCollection);
      await requireUnusedItem(sequences, items, id);
      const current = await sequenceIndex(project, scanCollection);
      if (current.size !== sequences.size || [...sequences.keys()].some(key => !current.has(key))) {
        throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequences changed during reference scan");
      }
    }
    const currentParent = await readValue(item, "getParentBin");
    if (editId(await projectItemId(currentParent)) !== parentId || editId(await projectItemId(item)) !== id) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere media item or parent changed");
    }
    const identity = await checkProjectScope(project, scope);
    const createAction = () => move ? create.call(folder, item, target) : create.call(folder, item);
    await executeProjectActions(project, [createAction], move ? "Move project item" : "Remove project item", () => {
      const active = syncActiveProject();
      if ((!active.ok && active.kind !== "promise") ||
        (active.ok && syncProjectIdentityCompare(active.value, identity) !== "matched")) {
        throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Premiere project changed before transaction");
      }
      checkDeadline();
    });

    const result = { projectItemId: id, previousParentId: parentId, targetBinId: destination };
    try {
      const after = await projectItemIndex(project, scanCollection);
      const entry = after.get(id);
      const confirmed = move ? entry && editId(await projectItemId(entry.parent)) === destination : !entry;
      await checkProjectScope(project, scope);
      if (!confirmed || after.size !== items.size - (move ? 0 : 1) || [...after.keys()].some(key => !items.has(key))) {
        throw new Error("Unexpected project tree after media edit");
      }
      return { ...result, [move ? "moved" : "removed"]: true, readbackConfirmed: true };
    } catch (error) {
      return { ...result, [move ? "moved" : "removed"]: false, editCommitted: true,
        readbackConfirmed: false, readbackWarnings: [errorMessage(error)] };
    }
  });
}

async function createBin(request: RpcRequest) {
  const project = await activeProject();
  const payload = isObject(request.args?.[0]) ? request.args?.[0] : { parentId: request.args?.[0], name: request.args?.[1] };
  const name = asString(property(payload, "name"));
  if (!name) unavailable("Premiere bin name");
  const parentId = property(payload, "parentId") ?? property(payload, "parent_id");
  const resolvedParent = parentId === undefined || parentId === null ? await rootProjectItem(project) : await requireProjectItem(parentId);
  const parent = await castProjectItem(resolvedParent, "FolderItem") ?? resolvedParent;
  if (!parent) unavailable("Premiere parent bin");
  const existingIds = new Set(await Promise.all((await projectItemChildObjects(parent)).map(projectItemId)));
  const makeUnique = booleanValue(property(payload, "makeUnique") ?? property(payload, "make_unique")) ?? true;
  const createDirect = property<Callable>(parent, "createBin");
  if (createDirect) {
    const created = await maybePromise(createDirect.call(parent, name, makeUnique));
    if (created === false) unavailable("Premiere bin creation failed");
    if (isObject(created)) return serializeProjectItem(created);
  } else {
    const createAction = property<Callable>(parent, "createBinAction");
    if (!createAction) unavailable("Premiere bin.create");
    await executeProjectAction(project, () => createAction.call(parent, name, makeUnique), asString(request.options?.commandName) ?? "Create bin");
  }
  const createdChildren = [];
  for (const child of await projectItemChildObjects(parent)) {
    const id = await projectItemId(child);
    if (id !== undefined && !existingIds.has(id)) createdChildren.push(child);
  }
  if (createdChildren.length !== 1) unavailable("Premiere newly created bin identity");
  return serializeProjectItem(createdChildren[0]);
}

async function serializeSequences(sequences: unknown[]) {
  return (await Promise.all(sequences.map(serializeSequence))).filter((sequence) => sequence !== null);
}

async function serializeSequence(sequence: unknown) {
  if (!isObject(sequence)) return null;
  const id = sequenceId(sequence);
  return {
    id,
    guid: serializeId(property(sequence, "guid")),
    sequenceId: serializeId(property(sequence, "sequenceId") ?? property(sequence, "sequenceID")) ?? id,
    name: asString(property(sequence, "name")),
    duration: serializeTime(await readValue(sequence, "getEndTime", "duration", "end")),
    timebase: await readValue(sequence, "getTimebase", "timebase", "videoDisplayFormat"),
    typename: asString(property(sequence, "typename")) ?? asString(property(sequence, "typeName"))
  };
}

function sequenceId(sequence: unknown) {
  return serializeId(property(sequence, "id") ?? property(sequence, "guid") ?? property(sequence, "sequenceId") ?? property(sequence, "sequenceID"));
}

async function sequenceTracks(sequence: unknown, mediaType: "video" | "audio", read = collectionItems): Promise<unknown[]> {
  const prefix = mediaType === "video" ? "Video" : "Audio";
  const getCount = property<Callable>(sequence, `get${prefix}TrackCount`);
  const getTrack = property<Callable>(sequence, `get${prefix}Track`);
  if (getCount || getTrack) {
    if (!getCount || !getTrack) unavailable(`Premiere ${mediaType} track enumeration`);
    const count = await maybePromise(getCount.call(sequence));
    validateCollectionCount(count);
    const tracks: unknown[] = [];
    for (let index = 0; index < count; index += 1) {
      const track = await maybePromise(getTrack.call(sequence, index));
      if (!isObject(track)) unavailable(`Premiere ${mediaType} track at index ${index}`);
      tracks.push(track);
    }
    return tracks;
  }
  const propertyName = mediaType === "video" ? "videoTracks" : "audioTracks";
  return await read(property(sequence, propertyName), true);
}

async function serializeTracks(tracks: unknown[], mediaType: "video" | "audio") {
  return Promise.all(tracks.map((track, index) => serializeTrack(track, index, mediaType)));
}

async function serializeTrack(track: unknown, index: number, mediaType: "video" | "audio") {
  if (!isObject(track)) unavailable("Premiere track object");
  return {
    id: serializeId(property(track, "id") ?? property(track, "trackID") ?? property(track, "trackId")) ?? index,
    name: asString(property(track, "name")),
    index: asNumber(await readValue(track, "getIndex", "index")) ?? index,
    mediaType,
    isLocked: booleanValue(await readValue(track, "isLocked", "locked")),
    isMuted: booleanValue(await readValue(track, "isMuted", "muted")),
    isTargeted: booleanValue(await readValue(track, "isTargeted", "targeted")),
    typename: asString(property(track, "typename")) ?? asString(property(track, "typeName"))
  };
}

// AudioTrack.setMute is a direct call. Only the clip operation uses a host action.
async function audioBoolean(receiver: unknown, getter: "isMuted" | "isDisabled") {
  const read = property<Callable>(receiver, getter);
  if (typeof read !== "function") unavailable("Premiere audio " + getter);
  const value = await maybePromise(read.call(receiver));
  if (typeof value !== "boolean") unavailable("Premiere audio " + getter + " boolean");
  return value;
}

async function audioSequence(project: unknown, key: unknown, scope: unknown) {
  await checkProjectScope(project, scope);
  const sequence = (await sequenceIndex(project)).get(editId(key));
  if (!sequence) clipIdentityMismatch("Premiere audio sequence ID does not match");
  return sequence;
}

async function setAudioTrackMute(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const [key, ref, muted, scope] = request.args ?? [];
    if (typeof muted !== "boolean" || !isObject(ref) || ref.mediaType !== "audio") unavailable("Premiere audio track and boolean mute state");
    const index = ref.index;
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) unavailable("Premiere audio track index");
    const read = async () => {
      const sequence = await audioSequence(project, key, scope);
      const track = (await sequenceTracks(sequence, "audio"))[index];
      const id = serializeId(property(track, "id") ?? property(track, "trackID") ?? property(track, "trackId"));
      if (!track || editId(id) !== editId(ref.id) || (await readValue(track, "getIndex", "index") ?? index) !== index) {
        clipIdentityMismatch("Premiere audio track ID or index changed");
      }
      const value = await audioBoolean(track, "isMuted");
      await checkProjectScope(project, scope);
      return { track, value };
    };
    const { track, value: before } = await read();
    if (before === muted) return { trackIndex: index, before, after: before, changed: false, nativeResult: null, readbackConfirmed: true };
    const set = property<Callable>(track, "setMute");
    if (typeof set !== "function") unavailable("Premiere audio track.setMute");
    if (booleanValue(await readValue(track, "isLocked", "locked")) === true) unavailable("Premiere audio track is locked");
    await checkProjectScope(project, scope);
    checkDeadline();
    const result = await maybePromise(set.call(track, muted));
    const nativeResult = typeof result === "boolean" ? result : null;
    const after = await read().then(state => state.value, () => null);
    const changed = after === null ? null : after !== before;
    return { trackIndex: index, before, after, changed, nativeResult, readbackConfirmed: nativeResult === true && after === muted };
  });
}

async function setAudioClipEnabled(request: RpcRequest) {
  return withProjectEditLock(request, async (project, checkDeadline) => {
    const [key, ref, enabled, scope] = request.args ?? [];
    if (typeof enabled !== "boolean" || !isObject(ref)) unavailable("Premiere audio clip snapshot and boolean enabled state");
    const sequence = await audioSequence(project, key, scope);
    const { target, snapshot } = await resolveClipTarget(sequence, ref);
    if (target.mediaType !== "audio") clipIdentityMismatch("Premiere audio clip required");
    const { trackIndex, clipIndex } = target;
    const read = async (parent: unknown) => {
      const current = await revalidateClipBeforeLock(parent, ref, snapshot);
      const item = current.target;
      if (item.mediaType !== "audio" || item.trackIndex !== trackIndex || item.clipIndex !== clipIndex) {
        clipIdentityStale("Premiere audio clip moved");
      }
      if (booleanValue(await readValue(item.track, "isLocked", "locked")) === true) unavailable("Premiere audio track is locked");
      const value = !(await audioBoolean(item.clip, "isDisabled"));
      if (current.snapshot.isEnabled !== value) unavailable("Premiere audio clip state is inconsistent");
      const projectIdentity = await checkProjectScope(project, scope);
      return { current, value, projectIdentity };
    };
    const { current, value: before, projectIdentity } = await read(sequence);
    if (before === enabled) {
      return { trackIndex, before, after: before, changed: false, committed: false, editCommitted: false, readbackConfirmed: true };
    }
    const create = property<Callable>(current.target.clip, "createSetDisabledAction");
    if (typeof create !== "function") unavailable("Premiere audio clip.createSetDisabledAction");
    const guard = { project, projectIdentity, sequence, sequenceIds: sequenceIdentityStrings(sequence), ...current };
    let created = false;
    await executeProjectActions(project, [() => {
      const action = create.call(current.target.clip, !enabled);
      created = Boolean(action);
      return action;
    }], "Set audio clip enabled", () => verifyClipWriteUnderLock(guard, checkDeadline), true);
    if (!created) unavailable("Premiere audio clip edit outcome unknown. Inspect the clip before any further edit");
    const after = await audioSequence(project, key, scope).then(read).then(state => state.value, () => null);
    const changed = after === null ? null : after !== before;
    return { trackIndex, before, after, changed, committed: true, editCommitted: true, readbackConfirmed: after === enabled };
  });
}

async function trackClips(request: RpcRequest) {
  const sequence = await requireSequence(request.args?.[0]);
  const mediaType = normalizeMediaType(request.args?.[1]);
  const found = await findTrack(sequence, mediaType, request.args?.[2]);
  if (!found) unavailable("Premiere track");
  const clips = await trackClipObjects(found.track);
  return Promise.all(clips.map((clip, index) => serializeClip(clip, sequence, mediaType, found.index, index)));
}

async function selectedClips(sequence: unknown) {
  const selected = [];
  let count = 0;
  for (const mediaType of ["video", "audio"] as const) {
    const tracks = await sequenceTracks(sequence, mediaType);
    for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
      const clips = await trackClipObjects(tracks[trackIndex]);
      count += clips.length;
      validateCollectionCount(count);
      for (let index = 0; index < clips.length; index += 1) {
        if (booleanValue(await readValue(clips[index], "getIsSelected", "isSelected", "selected")) === true) {
          selected.push(await serializeClip(clips[index], sequence, mediaType, trackIndex, index));
        }
      }
    }
  }
  return selected;
}

async function findTrack(sequence: unknown, mediaType: "video" | "audio", idOrIndex: unknown) {
  const tracks = await sequenceTracks(sequence, mediaType);
  let index = 0;
  if (idOrIndex !== undefined && idOrIndex !== null) {
    const matches = (value: unknown) => value !== undefined && String(value) === String(idOrIndex);
    index = tracks.findIndex((track) => matches(serializeId(property(track, "id") ?? property(track, "trackID") ?? property(track, "trackId"))));
    if (index < 0) index = tracks.findIndex((track) => matches(property(track, "name")));
    if (index < 0) {
      const indices = await Promise.all(tracks.map((track, position) => readValue(track, "getIndex", "index").then((value) => value ?? position)));
      index = indices.findIndex(matches);
    }
  }
  return index >= 0 && tracks[index] ? { track: tracks[index], index } : undefined;
}

async function trackClipObjects(track: unknown, read = collectionItems) {
  const getTrackItems = property<Callable>(track, "getTrackItems");
  if (getTrackItems) {
    const constants = property(premiereModule(), "Constants") ?? property(premiereModule(), "constants");
    const clipType = property(property(constants, "TrackItemType"), "CLIP");
    if (clipType === undefined) unavailable("Premiere TrackItemType.CLIP");
    return await read(await maybePromise(getTrackItems.call(track, clipType, false)), true);
  }
  return await read(property(track, "clips"), true);
}

async function serializeClip(clip: unknown, sequence: unknown, mediaType: "video" | "audio", trackIndex: number, clipIndex: number) {
  if (!isObject(clip)) unavailable("Premiere clip object");
  const projectItem = await readValue(clip, "getProjectItem", "projectItem");
  const nativeId = serializeId(property(clip, "id") ?? property(clip, "nodeId") ?? property(clip, "nodeID"));
  const parentSequenceId = sequenceId(sequence);
  if (nativeId === undefined && parentSequenceId === undefined) unavailable("Premiere clip sequence ID");
  let isEnabled = booleanValue(await readValue(clip, "isEnabled", "enabled"));
  if (isEnabled === undefined) {
    const disabled = booleanValue(await readValue(clip, "isDisabled"));
    if (disabled !== undefined) isEnabled = !disabled;
  }
  return {
    id: nativeId ?? `${parentSequenceId}/${mediaType}/${trackIndex}/${clipIndex}`,
    idSource: nativeId === undefined ? "derived" : "native",
    sequenceId: parentSequenceId,
    name: asString(await readValue(clip, "getName", "name")) ?? asString(property(projectItem, "name")),
    projectItemId: await projectItemId(projectItem),
    mediaPath: asString(property(clip, "mediaPath")) ?? await projectItemMediaPath(projectItem) ?? asString(property(projectItem, "treePath")),
    start: serializeTime(await readValue(clip, "getStartTime", "start")),
    end: serializeTime(await readValue(clip, "getEndTime", "end")),
    inPoint: serializeTime(await readValue(clip, "getInPoint", "inPoint")),
    outPoint: serializeTime(await readValue(clip, "getOutPoint", "outPoint")),
    duration: serializeTime(await readValue(clip, "getDuration", "duration")),
    speed: asNumber(await readValue(clip, "getSpeed", "speed")),
    speedReversed: booleanValue(await readValue(clip, "isSpeedReversed", "speedReversed")),
    isEnabled,
    isSelected: booleanValue(await readValue(clip, "getIsSelected", "isSelected", "selected")),
    typename: asString(property(clip, "typename")) ?? asString(property(clip, "typeName"))
  };
}

async function markerCollection(sequence: unknown) {
  const api = property(premiereModule(), "Markers");
  const getMarkers = property<Callable>(api, "getMarkers");
  if (getMarkers) return await maybePromise(getMarkers.call(api, sequence));
  return property(sequence, "markers") ?? property(sequence, "markerCollection");
}

async function sequenceMarkers(sequence: unknown) {
  const markers = await markerCollection(sequence);
  const getMarkers = property<Callable>(markers, "getMarkers") ?? property<Callable>(sequence, "getMarkers");
  const items = getMarkers ? await collectionItems(await maybePromise(getMarkers.call(markers ?? sequence))) : await markerItems(markers);
  return (await Promise.all(items.map(serializeMarker))).filter((marker) => marker !== null);
}

async function createMarker(request: RpcRequest) {
  const sequence = await requireSequence(request.args?.[0]);
  const payload = isObject(request.args?.[1]) ? request.args?.[1] : {};
  const markers = await markerCollection(sequence);
  const createAction = property<Callable>(markers, "createAddMarkerAction");
  if (createAction) {
    const before = new Map<string, number>();
    for (const marker of await sequenceMarkers(sequence)) {
      const key = JSON.stringify(marker);
      before.set(key, (before.get(key) ?? 0) + 1);
    }
    const start = premiereTickTime(property(payload, "start") ?? property(payload, "time") ?? 0);
    const end = property(payload, "end");
    const durationValue = property(payload, "duration");
    let duration = premiereTickTime(durationValue ?? 0);
    if (durationValue === undefined && end !== undefined) {
      const endTime = premiereTickTime(end);
      const subtract = property<Callable>(endTime, "subtract");
      if (!subtract) unavailable("Premiere TickTime.subtract");
      duration = subtract.call(endTime, start);
    }
    if ((asNumber(property(duration, "seconds")) ?? 0) < 0) unavailable("Premiere marker duration");
    const markerType = asString(property(payload, "markerType") ?? property(payload, "marker_type"))
      ?? asString(property(property(premiereModule(), "Marker"), "MARKER_TYPE_COMMENT"));
    if (!markerType) unavailable("Premiere marker type");
    const action = () => createAction.call(markers, asString(property(payload, "name")) ?? "", markerType, start, duration,
      asString(property(payload, "comments") ?? property(payload, "comment")) ?? "");
    await executeProjectAction(await activeProject(), action, asString(request.options?.commandName) ?? "Create marker");
    for (const marker of await sequenceMarkers(sequence)) {
      const key = JSON.stringify(marker);
      const count = before.get(key) ?? 0;
      if (count === 0) return marker;
      before.set(key, count - 1);
    }
    unavailable("Premiere newly created marker");
  }
  const create = property<Callable>(markers, "createMarker") ?? property<Callable>(sequence, "createMarker");
  if (!create) unavailable("Premiere marker.createMarker");
  const start = property(payload, "start") ?? property(payload, "time") ?? 0;
  const marker = await maybePromise(create.call(markers ?? sequence, start));
  if (isObject(marker)) applyMarkerPayload(marker, payload);
  return serializeMarker(marker);
}

function applyMarkerPayload(marker: Record<string, unknown>, payload: Record<string, unknown>) {
  const assignments: Array<[string, unknown]> = [
    ["name", property(payload, "name")],
    ["comments", property(payload, "comments") ?? property(payload, "comment")],
    ["end", property(payload, "end")],
    ["duration", property(payload, "duration")],
    ["markerType", property(payload, "markerType") ?? property(payload, "marker_type")]
  ];
  for (const [key, value] of assignments) {
    if (value !== undefined) marker[key] = value;
  }
}

async function markerItems(markers: unknown): Promise<unknown[]> {
  const direct = await collectionItems(markers);
  if (direct.length > 0) return direct;
  const getFirstMarker = property<Callable>(markers, "getFirstMarker");
  const getNextMarker = property<Callable>(markers, "getNextMarker");
  if (getFirstMarker && getNextMarker) {
    const result: unknown[] = [];
    let current = getFirstMarker.call(markers);
    for (let guard = 0; current && guard < 10000; guard += 1) {
      result.push(current);
      current = getNextMarker.call(markers, current);
    }
    return result;
  }
  return [];
}

async function serializeMarker(marker: unknown) {
  if (!isObject(marker)) return null;
  return {
    id: serializeId(property(marker, "id") ?? property(marker, "guid") ?? property(marker, "markerID") ?? property(marker, "markerId")),
    name: asString(await readValue(marker, "getName", "name")),
    comments: asString(await readValue(marker, "getComments", "comments", "comment")),
    start: serializeTime(await readValue(marker, "getStart", "start", "time")),
    end: serializeTime(property(marker, "end")),
    duration: serializeTime(await readValue(marker, "getDuration", "duration")),
    markerType: asString(await readValue(marker, "getType", "markerType", "marker_type")),
    typename: asString(property(marker, "typename")) ?? asString(property(marker, "typeName"))
  };
}

async function encoderManager() {
  const encoderApi = property(premiereModule(), "EncoderManager") ?? property(premiereModule(), "encoderManager");
  if (!encoderApi) unavailable("Premiere EncoderManager");
  const getManager = property<Callable>(encoderApi, "getManager");
  const manager = getManager ? await maybePromise(getManager.call(encoderApi)) : encoderApi;
  if (!manager) unavailable("Premiere EncoderManager");
  return manager;
}

async function exporterApi() {
  const exporter = property(premiereModule(), "Exporter") ?? property(premiereModule(), "exporter");
  if (!exporter) unavailable("Premiere Exporter");
  return exporter;
}

function serializeEncoderManager(manager: unknown) {
  if (!isObject(manager)) return {};
  return {
    isAMEInstalled: booleanValue(property(manager, "isAMEInstalled")),
    typename: asString(property(manager, "typename")) ?? "EncoderManager"
  };
}

function serializeExporter(exporter: unknown) {
  if (!isObject(exporter)) return {};
  return {
    typename: asString(property(exporter, "typename")) ?? "Exporter"
  };
}

async function encoderPresets() {
  const manager = await encoderManager();
  const getPresets = property<Callable>(manager, "getPresets") ?? property<Callable>(manager, "getPresetList");
  const rawPresets = getPresets ? await maybePromise(getPresets.call(manager)) : property(manager, "presets");
  return (await collectionItems(rawPresets)).map(serializeEncoderPreset);
}

async function getExportFileExtension(request: RpcRequest) {
  const payload = requestPayload(request);
  const presetPath = requiredPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file"), "Premiere encoder preset file");
  const sequence = await requireSequence(property(payload, "sequence") ?? property(payload, "sequenceId") ?? property(payload, "sequence_id"));
  const encoderApi = property(premiereModule(), "EncoderManager") ?? property(premiereModule(), "encoderManager");
  const manager = await encoderManager();
  const staticGetExtension = property<Callable>(encoderApi, "getExportFileExtension");
  const managerGetExtension = property<Callable>(manager, "getExportFileExtension");
  const getExtension = staticGetExtension ?? managerGetExtension;
  if (!getExtension) unavailable("Premiere EncoderManager.getExportFileExtension");
  return await maybePromise(getExtension.call(staticGetExtension ? encoderApi : manager, sequence, presetPath));
}

async function encodeFile(request: RpcRequest) {
  const payload = requestPayload(request);
  const sourcePath = requiredPath(
    property(payload, "sourcePath") ?? property(payload, "source_path") ?? property(payload, "filePath") ?? property(payload, "file_path") ?? property(payload, "inputPath") ?? property(payload, "input_path"),
    "Premiere encode source file"
  );
  const outputPath = requiredPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "outputFile") ?? property(payload, "output_file") ?? property(payload, "path"), "Premiere encode output file");
  const presetPath = optionalPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file") ?? property(payload, "preset"));
  const manager = await encoderManager();
  const encode = property<Callable>(manager, "encodeFile");
  if (!encode) unavailable("Premiere EncoderManager.encodeFile");
  const outPoint = property(payload, "outPoint") ?? property(payload, "out_point");
  const nativeOutPoint = outPoint === undefined ? property(property(premiereModule(), "TickTime"), "TIME_INVALID") : premiereTickTime(outPoint);
  if (!nativeOutPoint) unavailable("Premiere TickTime.TIME_INVALID");
  const result = await maybePromise(
    encode.call(
      manager,
      sourcePath,
      outputPath,
      presetPath,
      premiereTickTime(property(payload, "inPoint") ?? property(payload, "in_point") ?? 0),
      nativeOutPoint,
      asNumber(property(payload, "workArea") ?? property(payload, "work_area")) ?? 0,
      booleanValue(property(payload, "removeUponCompletion") ?? property(payload, "removeOnCompletion") ?? property(payload, "remove_on_completion")) ?? true,
      booleanValue(property(payload, "startQueueImmediately") ?? property(payload, "start_queue_immediately")) ?? true
    )
  );
  return serializeExportJob(result, { ...payload, sourcePath, outputPath, presetPath }, "encodeFile");
}

async function encodeProjectItem(request: RpcRequest) {
  const payload = requestPayload(request);
  const projectItemId =
    property(payload, "projectItem") ??
    property(payload, "project_item") ??
    property(payload, "projectItemId") ??
    property(payload, "project_item_id") ??
    property(payload, "sourceId") ??
    property(payload, "source_id");
  const projectItem = await castProjectItem(await requireProjectItem(projectItemId), "ClipProjectItem");
  if (!projectItem) unavailable("Premiere ClipProjectItem for encoder");
  const outputPath = requiredPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "outputFile") ?? property(payload, "output_file") ?? property(payload, "path"), "Premiere encode output file");
  const presetPath = optionalPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file") ?? property(payload, "preset"));
  const manager = await encoderManager();
  const encode = property<Callable>(manager, "encodeProjectItem");
  if (!encode) unavailable("Premiere EncoderManager.encodeProjectItem");
  const result = await maybePromise(
    encode.call(
      manager,
      projectItem,
      outputPath,
      presetPath,
      asNumber(property(payload, "workArea") ?? property(payload, "work_area")) ?? 0,
      booleanValue(property(payload, "removeUponCompletion") ?? property(payload, "removeOnCompletion") ?? property(payload, "remove_on_completion")) ?? true,
      booleanValue(property(payload, "startQueueImmediately") ?? property(payload, "start_queue_immediately")) ?? true
    )
  );
  return serializeExportJob(result, { ...payload, outputPath, presetPath }, "encodeProjectItem", projectItem);
}

async function exportSequence(request: RpcRequest) {
  const payload = requestPayload(request);
  const sequence = await requireSequence(property(payload, "sequence") ?? property(payload, "sequenceId") ?? property(payload, "sequence_id"));
  const outputPath = optionalPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "outputFile") ?? property(payload, "output_file") ?? property(payload, "path"));
  const presetPath = optionalPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file") ?? property(payload, "preset"));
  const manager = await encoderManager();
  const exportSequenceMethod = property<Callable>(manager, "exportSequence");
  if (!exportSequenceMethod) unavailable("Premiere EncoderManager.exportSequence");
  const exportType = resolveExportType(property(payload, "exportType") ?? property(payload, "export_type"));
  // Adobe's sequence export accepts five parameters. The two queue-control flags belong to encodeFile/encodeProjectItem.
  const immediate = exportType !== undefined && exportType === property(premiereExportTypes(), "IMMEDIATELY");
  const result = await maybePromise(
    exportSequenceMethod.call(
      manager,
      sequence,
      exportType,
      outputPath,
      presetPath,
      booleanValue(property(payload, "exportFull") ?? property(payload, "export_full")) ?? true
    )
  );
  const receipt = await serializeExportJob(result, {
    ...payload, outputPath, presetPath, exportType: exportTypeName(exportType),
    removeUponCompletion: undefined, removeOnCompletion: undefined, remove_on_completion: undefined
  }, "exportSequence", sequence);
  // Sequence export returns a Boolean acknowledgment, not a completed file or a job ID.
  receipt.started = typeof result === "boolean" ? result : undefined;
  receipt.status = result === true ? (immediate ? "accepted" : "queued") : result === false ? "failed" : "unknown";
  return receipt;
}

let exportFrameCounter = 0;

async function exportFrame(request: RpcRequest) {
  const payload = requestPayload(request);
  const sequence = await requireSequence(property(payload, "sequence") ?? property(payload, "sequenceId") ?? property(payload, "sequence_id"));
  const outputPath = requiredPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "filename") ?? property(payload, "path"), "Premiere frame output file");
  const exporter = await exporterApi();
  const exportSequenceFrame = property<Callable>(exporter, "exportSequenceFrame");
  if (!exportSequenceFrame) unavailable("Premiere Exporter.exportSequenceFrame");
  const explicitDirectory = asString(property(payload, "filepath")) ?? asString(property(payload, "filePath"));
  const target = splitExportFrameTarget(outputPath, explicitDirectory);
  const dimensions = await resolveFrameDimensions(
    sequence,
    asNumber(property(payload, "width")),
    asNumber(property(payload, "height"))
  );
  const normalized = normalizeFrameExportFileName(target.fileName);
  const lfs = target.directory && normalized.extension ? localFileSystemApi() : undefined;
  const targetFullPath = target.directory ? joinExportPath(target.directory, target.fileName, target.isWindows) : "";
  const targetBefore = lfs ? await readFileSignature(lfs, targetFullPath) : undefined;
  let exportFileName = normalized.exportFileName;
  let directExportPath = "";
  let doubledExportPath = "";
  let usingTempName = false;
  if (lfs && normalized.extension) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidateName = `adobepy_frame_${Date.now()}_${++exportFrameCounter}_${Math.floor(Math.random() * 1_000_000)}${normalized.extension}`;
      const candidateDirect = joinExportPath(target.directory, candidateName, target.isWindows);
      const candidateDoubled = joinExportPath(target.directory, `${candidateName}${normalized.extension}`, target.isWindows);
      const directExists = (await readFileSignature(lfs, candidateDirect)) !== undefined;
      const doubledExists = (await readFileSignature(lfs, candidateDoubled)) !== undefined;
      if (!directExists && !doubledExists) {
        exportFileName = candidateName;
        directExportPath = candidateDirect;
        doubledExportPath = candidateDoubled;
        usingTempName = true;
        break;
      }
    }
    if (!usingTempName) {
      unavailable("unique temporary Premiere frame output file name");
    }
  }
  let result: unknown;
  try {
    result = await maybePromise(
      exportSequenceFrame.call(
        exporter,
        sequence,
        premiereTickTime(property(payload, "time") ?? property(payload, "tickTime") ?? property(payload, "tick_time") ?? 0),
        exportFileName,
        target.directory,
        dimensions.width,
        dimensions.height
      )
    );
  } catch (error) {
    if (lfs && usingTempName) {
      await cleanupExportTempFiles(lfs, directExportPath, doubledExportPath);
    }
    throw error;
  }
  const exportOk = isExportSuccessful(result);
  if (!exportOk) {
    if (lfs && usingTempName) {
      await cleanupExportTempFiles(lfs, directExportPath, doubledExportPath);
    }
    return serializeExportJob(result, { ...payload, outputPath }, "exportFrame", sequence);
  }
  if (lfs && usingTempName) {
    try {
      await finalizeExportedFrame(
        lfs,
        target.directory,
        target.fileName,
        targetFullPath,
        targetBefore,
        directExportPath,
        doubledExportPath
      );
    } catch (error) {
      await cleanupExportTempFiles(lfs, directExportPath, doubledExportPath);
      throw error;
    }
  }
  return serializeExportJob(result, { ...payload, outputPath }, "exportFrame", sequence);
}

function isWindowsPath(path: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|\\\\|\/\/\?\/|\/\/[^/]+\/[^/]+)/.test(path);
}

function splitExportFrameTarget(
  outputPath: string,
  explicitDirectory: string | undefined
): { directory: string; fileName: string; isWindows: boolean } {
  const sepIndex = Math.max(outputPath.lastIndexOf("/"), outputPath.lastIndexOf("\\"));
  const hasDirInOutput = sepIndex >= 0;
  const rawFileName = hasDirInOutput ? outputPath.slice(sepIndex + 1) : outputPath;
  if (!rawFileName || rawFileName.trim() !== rawFileName || rawFileName === "." || rawFileName === "..") {
    unavailable("Premiere frame output file name (must not be empty or have leading/trailing whitespace)");
  }
  const rawDir = explicitDirectory ?? (hasDirInOutput ? outputPath.slice(0, sepIndex + 1) : "");
  const isWindows = isWindowsPath(rawDir) || isWindowsPath(outputPath);
  let directory = rawDir;
  if (isWindows) {
    directory = rawDir.replace(/\//g, "\\");
    if (/^[A-Za-z]:\\$/.test(directory)) {
      // Keep drive root separator intact.
    } else if (/^[A-Za-z]:$/.test(directory)) {
      directory += "\\";
    } else if (!/^\\\\[^\\]+\\[^\\]+\\?$/.test(directory)) {
      directory = directory.replace(/\\+$/, "");
    }
  } else if (directory.length > 1) {
    directory = directory.replace(/\/+$/, "");
  }
  return { directory, fileName: rawFileName, isWindows };
}

function joinExportPath(directory: string, fileName: string, isWindows: boolean): string {
  if (!directory) return fileName;
  const sep = isWindows ? "\\" : "/";
  return directory.endsWith(sep) ? `${directory}${fileName}` : `${directory}${sep}${fileName}`;
}

function normalizeFrameExportFileName(fileName: string): {
  exportFileName: string;
  extension: string | undefined;
} {
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
    return { exportFileName: fileName, extension: undefined };
  }
  const stem = fileName.slice(0, dotIndex);
  const lowerExt = fileName.slice(dotIndex + 1).toLowerCase();
  const mappedExt = lowerExt === "jpeg" ? "jpg" : lowerExt === "tiff" ? "tif" : lowerExt;
  return {
    exportFileName: `${stem}.${mappedExt}`,
    extension: `.${mappedExt}`
  };
}

async function resolveFrameDimensions(
  sequence: unknown,
  width: number | undefined,
  height: number | undefined
): Promise<{ width: number | undefined; height: number | undefined }> {
  if (width !== undefined && height !== undefined) {
    return { width, height };
  }
  const getFrameSize = property<Callable>(sequence, "getFrameSize");
  if (!getFrameSize) return { width, height };
  const size = await maybePromise(getFrameSize.call(sequence));
  if (!isObject(size)) return { width, height };
  const seqWidth = asNumber(property(size, "width"));
  const seqHeight = asNumber(property(size, "height"));
  return {
    width: width ?? (seqWidth && seqWidth > 0 ? seqWidth : undefined),
    height: height ?? (seqHeight && seqHeight > 0 ? seqHeight : undefined)
  };
}

function isExportSuccessful(result: unknown): boolean {
  if (result === false) return false;
  if (isObject(result)) {
    const started = booleanValue(property(result, "started") ?? property(result, "success") ?? property(result, "ok"));
    if (started === false) return false;
    if (asString(property(result, "status")) === "failed") return false;
  }
  return true;
}

type FileSignature = {
  entry: HostObject;
  size: number | undefined;
  modified: string | undefined;
};

function localFileSystemApi(): HostObject | undefined {
  const lfs = property<HostObject>(property(uxpModule(), "storage"), "localFileSystem");
  if (!lfs || !property<Callable>(lfs, "getEntryWithUrl")) return undefined;
  return lfs;
}

async function readFileSignature(lfs: HostObject, fullPath: string): Promise<FileSignature | undefined> {
  const getEntryWithUrl = property<Callable>(lfs, "getEntryWithUrl");
  if (!getEntryWithUrl) return undefined;
  try {
    const entry = await maybePromise(getEntryWithUrl.call(lfs, toFileUrl(fullPath)));
    if (!isObject(entry)) return undefined;
    const getMetadata = property<Callable>(entry, "getMetadata");
    const metadata = getMetadata ? await maybePromise(getMetadata.call(entry)) : undefined;
    const rawSize = isObject(metadata) ? property(metadata, "size") : property(entry, "size");
    const rawModified = isObject(metadata) ? property(metadata, "dateModified") : property(entry, "dateModified");
    const size = asNumber(rawSize);
    const modified = rawModified instanceof Date ? String(rawModified.getTime()) : asString(rawModified);
    return { entry, size, modified };
  } catch {
    return undefined;
  }
}

function sameFileSignature(a: FileSignature | undefined, b: FileSignature | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.size === b.size && a.modified === b.modified;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function cleanupExportTempFiles(lfs: HostObject, directExportPath: string, doubledExportPath: string): Promise<void> {
  for (const tempPath of [doubledExportPath, directExportPath]) {
    if (!tempPath) continue;
    try {
      const existing = await readFileSignature(lfs, tempPath);
      const deleteEntry = existing ? property<Callable>(existing.entry, "delete") : undefined;
      if (existing && deleteEntry) {
        await maybePromise(deleteEntry.call(existing.entry));
      }
    } catch {
      // Best-effort cleanup of this call's temporary file only.
    }
  }
}

async function finalizeExportedFrame(
  lfs: HostObject,
  directory: string,
  requestedFileName: string,
  targetFullPath: string,
  targetBefore: FileSignature | undefined,
  directExportPath: string,
  doubledExportPath: string
): Promise<void> {
  const deadline = Date.now() + 5000;
  const lastSeen = new Map<string, string>();
  const candidates = [doubledExportPath, directExportPath].filter(Boolean);
  while (Date.now() <= deadline) {
    for (const candidatePath of candidates) {
      const candidate = await readFileSignature(lfs, candidatePath);
      if (!candidate || candidate.size === undefined || candidate.size <= 0) {
        lastSeen.delete(candidatePath);
        continue;
      }
      const key = `${candidate.size}|${candidate.modified ?? ""}`;
      if (lastSeen.get(candidatePath) === key) {
        const targetNow = await readFileSignature(lfs, targetFullPath);
        if (!sameFileSignature(targetBefore, targetNow)) {
          throw new Error(`Premiere exportFrame refused to overwrite '${requestedFileName}' because the target changed during export`);
        }
        await renameExportedEntry(lfs, directory, candidate.entry, requestedFileName, targetBefore !== undefined);
        return;
      }
      lastSeen.set(candidatePath, key);
    }
    await delay(50);
  }
  throw new Error(`Premiere exportFrame timed out waiting for output file '${requestedFileName}'`);
}

async function renameExportedEntry(
  lfs: HostObject,
  directory: string,
  sourceEntry: HostObject,
  requestedFileName: string,
  allowOverwrite: boolean
): Promise<void> {
  const getEntryWithUrl = property<Callable>(lfs, "getEntryWithUrl");
  if (!getEntryWithUrl) return;
  const folder = await maybePromise(getEntryWithUrl.call(lfs, toFileUrl(directory)));
  const renameEntry = property<Callable>(folder, "renameEntry");
  if (!renameEntry) {
    unavailable("UXP folder.renameEntry");
  }
  await maybePromise(renameEntry.call(folder, sourceEntry, requestedFileName, { overwrite: allowOverwrite }));
}

function serializeEncoderPreset(preset: unknown) {
  if (!isObject(preset)) {
    const path = asString(preset);
    return {
      name: path?.split(/[\\/]/).filter(Boolean).pop() ?? path,
      path,
      format: undefined,
      extension: path?.split(".").pop(),
      typename: "EncoderPreset"
    };
  }
  const path = asString(property(preset, "path")) ?? asString(property(preset, "presetPath")) ?? asString(property(preset, "filePath"));
  return {
    name: asString(property(preset, "name")) ?? path?.split(/[\\/]/).filter(Boolean).pop(),
    path,
    format: asString(property(preset, "format")),
    extension: asString(property(preset, "extension")) ?? path?.split(".").pop(),
    typename: asString(property(preset, "typename")) ?? asString(property(preset, "typeName")) ?? "EncoderPreset"
  };
}

async function serializeExportJob(result: unknown, payload: Record<string, unknown>, kind: string, source?: unknown) {
  const resultObject = isObject(result) ? result : {};
  const resultJobId = property(resultObject, "jobId") ?? property(resultObject, "jobID") ?? property(resultObject, "id");
  const jobId = resultJobId ?? (typeof result === "string" || typeof result === "number" ? result : undefined);
  const started = typeof result === "boolean" ? result : booleanValue(property(resultObject, "started") ?? property(resultObject, "success") ?? property(resultObject, "ok"));
  return {
    id: jobId,
    jobId,
    status: asString(property(resultObject, "status")) ?? (started === false ? "failed" : kind === "exportFrame" ? "exported" : "queued"),
    outputPath: asString(property(resultObject, "outputPath")) ?? asString(property(resultObject, "outputFile")) ?? asString(property(payload, "outputPath")),
    presetPath: asString(property(resultObject, "presetPath")) ?? asString(property(resultObject, "presetFile")) ?? asString(property(payload, "presetPath")),
    sourceId: property(resultObject, "sourceId") ?? await projectItemId(source) ?? property(source, "id") ?? property(payload, "sourcePath"),
    sourceName: asString(property(resultObject, "sourceName")) ?? asString(property(source, "name")) ?? asString(property(payload, "sourcePath")),
    exportType: asString(property(resultObject, "exportType")) ?? asString(property(payload, "exportType")),
    removeUponCompletion: booleanValue(property(resultObject, "removeUponCompletion") ?? property(payload, "removeUponCompletion") ?? property(payload, "removeOnCompletion") ?? property(payload, "remove_on_completion")),
    started,
    typename: asString(property(resultObject, "typename")) ?? "ExportJob"
  };
}

function requestPayload(request: RpcRequest): Record<string, unknown> {
  const first = request.args?.[0];
  return isObject(first) ? first : {};
}

function requiredPath(value: unknown, label: string): string {
  const path = asString(value);
  if (!path) unavailable(label);
  return path;
}

function optionalPath(value: unknown): string | undefined {
  return asString(value);
}

function premiereExportTypes() {
  const premiere = premiereModule();
  return property(property(premiere, "Constants") ?? property(premiere, "constants"), "ExportType");
}

function resolveExportType(value: unknown): unknown {
  if (value === undefined || value === null || typeof value === "number") return value;
  const name = asString(value);
  const exportTypes = premiereExportTypes();
  if (!name) return value;
  return property(exportTypes, name) ?? property(exportTypes, name.toUpperCase()) ?? value;
}

function exportTypeName(value: unknown): string | undefined {
  const raw = asString(value);
  if (raw) return raw;
  if (value === undefined || value === null) return undefined;
  return String(value);
}

function parentDirectory(outputPath: string): string {
  const index = Math.max(outputPath.lastIndexOf("/"), outputPath.lastIndexOf("\\"));
  return index > 0 ? outputPath.slice(0, index + 1) : "";
}

async function serializeProjectItems(items: unknown[]) {
  return (await Promise.all(items.map(serializeProjectItem))).filter((item) => item !== null);
}

async function serializeProjectItem(item: unknown) {
  if (!isObject(item)) return null;
  const children = await projectItemChildObjects(item);
  const typename = asString(property(item, "typename")) ?? asString(property(item, "typeName"));
  const mediaPath = await projectItemMediaPath(item);
  const treePath = asString(property(item, "treePath")) ?? asString(property(item, "path"));
  const folder = await castProjectItem(item, "FolderItem");
  const clip = await castProjectItem(item, "ClipProjectItem");
  const isSequence = booleanValue(await readValue(clip ?? item, "isSequence"));
  const itemType = folder || property<Callable>(item, "getItems") ? "bin" : isSequence ? "sequence" : clip ? "clip" : projectItemType(item, children, typename, mediaPath);
  return {
    id: await projectItemId(item),
    name: asString(property(item, "name")),
    type: property(item, "type"),
    itemType,
    path: treePath ?? mediaPath,
    mediaPath,
    treePath,
    parentId: await projectItemId(await readValue(item, "getParentBin", "parent")),
    childCount: children.length,
    isBin: itemType === "bin",
    isClip: itemType === "clip",
    isSequence: itemType === "sequence",
    canProxy: booleanValue(await readValue(clip ?? item, "canProxy")),
    hasProxy: booleanValue(await readValue(clip ?? item, "hasProxy")),
    isOffline: booleanValue(await readValue(clip ?? item, "isOffline")),
    typename
  };
}

function projectItemType(item: unknown, children: unknown[], typename?: string, mediaPath?: string): string | undefined {
  const explicit = asString(property(item, "itemType")) ?? asString(property(item, "kind"));
  if (explicit) return explicit;
  const normalizedTypename = typename?.toLowerCase() ?? "";
  if (normalizedTypename.includes("folder") || normalizedTypename.includes("bin")) return "bin";
  if (booleanValue(property(item, "isBin")) === true || children.length > 0) return "bin";
  if (booleanValue(property(item, "isSequence")) === true || normalizedTypename.includes("sequence")) return "sequence";
  if (mediaPath || normalizedTypename.includes("clip")) return "clip";
  const type = property(item, "type");
  return type === undefined ? undefined : String(type);
}

async function projectItemId(item: unknown) {
  if (!item) return undefined;
  const direct = await readValue(item, "getId", "id", "guid", "nodeId", "nodeID");
  if (direct !== undefined && direct !== null) return serializeId(direct);
  const base = await castProjectItem(item, "ProjectItem");
  return serializeId(await readValue(base, "getId"));
}

async function projectItemMediaPath(item: unknown) {
  if (!item) return undefined;
  const direct = await readValue(item, "getMediaFilePath", "mediaPath");
  if (direct !== undefined) return asString(direct);
  const clip = await castProjectItem(item, "ClipProjectItem");
  if (!clip) return undefined;
  const getPath = property<Callable>(clip, "getMediaFilePath");
  if (!getPath) unavailable("Premiere ClipProjectItem.getMediaFilePath");
  return asString(await maybePromise(getPath.call(clip)));
}

async function castProjectItem(item: unknown, type: string) {
  const api = property(premiereModule(), type);
  const cast = property<Callable>(api, "cast");
  return cast && item ? await maybePromise(cast.call(api, item)) : undefined;
}

async function projectItemChildObjects(item: unknown, read = collectionItems): Promise<unknown[]> {
  if (!isObject(item)) unavailable("Premiere project item object");
  const direct = await readValue(item, "getItems", "getChildren", "children", "items");
  if (direct !== undefined && direct !== null) return await read(direct, true);
  const folder = await castProjectItem(item, "FolderItem");
  if (folder) {
    const getItems = property<Callable>(folder, "getItems");
    if (!getItems) unavailable("Premiere FolderItem.getItems");
    return await read(await maybePromise(getItems.call(folder)), true);
  }
  const clip = await castProjectItem(item, "ClipProjectItem");
  if (clip || await projectItemMediaPath(item) !== undefined || /clip|sequence/i.test(asString(property(item, "typename")) ?? asString(property(item, "itemType")) ?? "")) return [];
  unavailable("Premiere project item children");
}

async function findProjectItem(root: unknown, idOrName: unknown): Promise<unknown> {
  if (idOrName === undefined || idOrName === null) return root;
  const items = await collectProjectItems(root);
  const target = String(idOrName);
  for (const item of items) {
    const id = await projectItemId(item);
    if (id !== undefined && String(id) === target) return item;
  }
  for (const item of items) {
    const values = [property(item, "name"), property(item, "treePath"), property(item, "path"), await projectItemMediaPath(item)];
    if (values.some((value) => value !== undefined && String(value) === target)) return item;
  }
  return undefined;
}

async function collectProjectItems(root: unknown): Promise<unknown[]> {
  const result: unknown[] = [];
  const queue: unknown[] = root ? [root] : [];
  const seen = new Set<unknown>();
  const seenIds = new Set<string | number>();
  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index];
    if (!item || seen.has(item)) continue;
    seen.add(item);
    const id = await projectItemId(item);
    if (id !== undefined && seenIds.has(id)) continue;
    if (id !== undefined) seenIds.add(id);
    result.push(item);
    validateCollectionCount(result.length);
    for (const child of await projectItemChildObjects(item)) {
      if (seen.has(child)) continue;
      queue.push(child);
      validateCollectionCount(queue.length);
    }
  }
  return result;
}

async function findProjectItemsMatchingMediaPath(root: unknown, matchString: string): Promise<unknown[]> {
  const matches = [];
  for (const item of await collectProjectItems(root)) {
    const mediaPath = await projectItemMediaPath(item);
    if (mediaPath?.includes(matchString)) matches.push(item);
  }
  return matches;
}

async function findImportedProjectItems(filePaths: string[], root: unknown): Promise<unknown[]> {
  const candidates = await collectProjectItems(root);
  const mediaPaths = await Promise.all(candidates.map(projectItemMediaPath));
  const matches = [];
  for (const filePath of filePaths) {
    const index = mediaPaths.findIndex((path) => path?.replace(/\\/g, "/") === filePath.replace(/\\/g, "/"));
    if (index >= 0) matches.push(candidates[index]);
  }
  return matches;
}

function normalizeFilePaths(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values.map((item) => asString(item)).filter((item) => item !== undefined);
}

async function readValue(receiver: unknown, ...names: string[]): Promise<unknown> {
  for (const name of names) {
    const value = property(receiver, name);
    if (value !== undefined && value !== null) {
      return typeof value === "function" ? await maybePromise(value.call(receiver)) : value;
    }
  }
  return undefined;
}

function serializeId(value: unknown): string | number | undefined {
  if (typeof value === "string" || typeof value === "number") return value;
  if (value === undefined || value === null) return undefined;
  try {
    const toString = property<Callable>(value, "toString");
    if (typeof toString !== "function" || toString === Object.prototype.toString) return undefined;
    const converted = toString.call(value);
    // A native toString may return a Promise/thenable. An ID must be a scalar,
    // so drop it and swallow a possible rejection instead of leaking an
    // unhandled error into the RPC boundary.
    if (isThenable(converted)) {
      Promise.resolve(converted).catch(() => undefined);
      return undefined;
    }
    return typeof converted === "string" && converted.length > 0 && converted !== "[object Object]"
      ? converted
      : undefined;
  } catch {
    // ID is optional metadata. A throwing getter/toString on a native object
    // must be isolated rather than surfacing as an RPC error.
    return undefined;
  }
}

function validateCollectionCount(count: unknown): asserts count is number {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) unavailable("Premiere collection count");
  if (count > COLLECTION_LIMIT) unavailable(`Premiere collection limit ${COLLECTION_LIMIT}`);
}

/**
 * Normalize a native Premiere collection into an array. UXP 25.6 collections
 * may be Promise/thenable values with asynchronous counts and asynchronous item
 * accessors, so the whole read path is awaited instead of treating a missing
 * synchronous `numItems` as "collection read unavailable".
 */
async function collectionItems(value: unknown, required = false): Promise<unknown[]> {
  return collectItems(await maybePromise(value), required);
}

async function collectItems(value: unknown, required: boolean): Promise<unknown[]> {
  if (Array.isArray(value)) {
    validateCollectionCount(value.length);
    return value;
  }
  const iterator = isObject(value) ? (value as unknown as Iterable<unknown>)[Symbol.iterator] : undefined;
  if (typeof iterator === "function") {
    const result: unknown[] = [];
    for (const item of value as Iterable<unknown>) {
      result.push(item);
      validateCollectionCount(result.length);
    }
    return result;
  }
  const count = await readCollectionCount(value);
  if (count === undefined) {
    if (required) unavailable("Premiere collection read");
    return [];
  }
  validateCollectionCount(count);
  const at = property<Callable>(value, "at") ?? property<Callable>(value, "getAt") ?? property<Callable>(value, "item");
  const result: unknown[] = [];
  for (let index = 0; index < count; index += 1) {
    const item = await maybePromise(at ? at.call(value, index) : property(value, String(index)));
    if ((item === undefined || item === null) && required) unavailable(`Premiere collection item ${index}`);
    if (item !== undefined && item !== null) result.push(item);
  }
  return result;
}

const collectionCountNames = ["numItems", "numTracks", "numMarkers", "length"];
const collectionCountMethods = ["getNumItems", "getNumTracks", "getNumMarkers", "getItemCount", "getCount", "getLength"];

async function readCollectionCount(value: unknown): Promise<number | undefined> {
  try {
    for (const name of collectionCountNames) {
      const raw = property(value, name);
      if (raw === undefined || raw === null) continue;
      const resolved = typeof raw === "function"
        ? await maybePromise(raw.call(value))
        : await maybePromise(raw);
      const count = asNumber(resolved);
      if (count !== undefined) return count;
    }
    for (const name of collectionCountMethods) {
      const method = property<Callable>(value, name);
      if (typeof method !== "function") continue;
      const count = asNumber(await maybePromise(method.call(value)));
      if (count !== undefined) return count;
    }
  } catch {
    // A rejecting/throw-ing native count getter is not a synchronously readable
    // collection; do not turn it into an unhandled RPC error.
    return undefined;
  }
  return undefined;
}

function normalizeMediaType(value: unknown): "video" | "audio" {
  return asString(value)?.toLowerCase() === "audio" ? "audio" : "video";
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    if (value.toLowerCase() === "true") return true;
    if (value.toLowerCase() === "false") return false;
  }
  return undefined;
}

function serializeTime(value: unknown): unknown {
  if (!isObject(value)) return asNumber(value) ?? asString(value) ?? value;
  const seconds = asNumber(property(value, "seconds"));
  const ticks = asString(property(value, "ticks"));
  const ticksPerSecond = asString(property(value, "ticksPerSecond"));
  if (seconds !== undefined && ticks === undefined && ticksPerSecond === undefined) return seconds;
  const result = {
    ...(seconds === undefined ? {} : { seconds }),
    ...(ticks === undefined ? {} : { ticks }),
    ...(ticksPerSecond === undefined ? {} : { ticksPerSecond })
  };
  if (Object.keys(result).length > 0) return result;
  return asNumber(value) ?? value;
}

const effectHostDeps: PremiereEffectHostDeps = {
  premiereModule,
  withProjectEditLock,
  requireSequence,
  resolveClipTarget: async (sequence, ref) => resolveClipTarget(sequence, ref),
  revalidateClipBeforeLock: async (sequence, ref, expected) =>
    revalidateClipBeforeLock(sequence, ref, expected as ClipSnapshot),
  checkActiveProjectIdentity,
  sequenceIdentityStrings,
  verifyClipWriteUnderLock: (guard, checkDeadline) =>
    verifyClipWriteUnderLock(guard as unknown as ClipWriteGuard, checkDeadline),
  executeProjectActions,
  serializeProject,
  serializeSequence,
  normalizeProjectPath,
  sameExpectedProjectPath,
  sameScalarAlias,
  sameCaseInsensitiveStringAlias,
  sameIntegerAlias,
  agreeAliases,
  optionalBooleanField,
  clipIdentityMismatch,
  clipIdentityStale,
  clipIdentityUnavailable,
  errorMessage,
  readValue,
  booleanValue,
  validateCollectionCount
};

const keyframeHost = {
  ...effectHostDeps, checkProjectScope, editId, sequenceIndex, premiereTickTime, executeProjectActions, syncReadValue
};
export type KeyframeHost = typeof keyframeHost;
