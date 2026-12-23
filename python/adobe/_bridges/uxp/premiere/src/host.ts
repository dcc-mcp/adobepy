import { BridgeRpcError, methodNotFound, unavailable } from "../../core/src/errors";
import { DomRuntime } from "../../core/src/dom";
import type { HostAdapter } from "../../core/src/host-adapter";
import { ERROR_CODES, type RpcRequest } from "../../core/src/protocol";
import { asNumber, asString, evalJavaScript, isObject, maybePromise, optionalRequire, property, toFileUrl, type HostObject } from "../../core/src/runtime";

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
      namespaces: ["app", "project", "sequence", "track", "clip", "projectItem", "bin", "marker", "encoder", "export", "dom", "raw"],
      features: ["project", "sequence", "track", "clip", "projectItem", "bin", "marker", "encoder", "export", "structuredDom", "sourceRangeEdit", "scaleToFrameSizeEdit"],
      methods: {
        app: ["getVersion"],
        project: ["getActive", "getSequences", "getActiveSequence", "getRootItem", "save", "saveAs", "createSequence", "importFiles", "open"],
        sequence: [
          "getVideoTracks",
          "getAudioTracks",
          "insertProjectItem",
          "overwriteProjectItem",
          "insertProjectItemWithOptions",
          "overwriteProjectItemWithOptions"
        ],
        track: ["getClips"],
        clip: ["getSelected"],
        projectItem: ["getChildren", "getSelected", "findByMediaPath", "changeMediaPath"],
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
    if (request.namespace === "track" && request.method === "getClips") return trackClips(request);
    if (request.namespace === "clip" && request.method === "getSelected") return selectedClips(await requireSequence(request.args?.[0]));
    if (request.namespace === "projectItem" && request.method === "getChildren") return projectItemChildren(request);
    if (request.namespace === "projectItem" && request.method === "getSelected") return selectedProjectItems();
    if (request.namespace === "projectItem" && request.method === "findByMediaPath") return projectItemsByMediaPath(request);
    if (request.namespace === "projectItem" && request.method === "changeMediaPath") return changeProjectItemMediaPath(request);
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

async function projectSequences(project: unknown): Promise<unknown[]> {
  if (!project) return [];
  const getSequences = property<Callable>(project, "getSequences");
  if (getSequences) return await collectionItems(await maybePromise(getSequences.call(project)), true);
  const sequences = property(project, "sequences") ?? property(project, "sequenceCollection");
  return await collectionItems(sequences, true);
}

async function checkSaveTarget(project: unknown) {
  const before = await readProjectIdentity(project);
  const current = await activeProject();
  if (!current || (current !== project && (await readProjectIdentity(current)).key !== before.key)) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Active Premiere project changed before save");
  }
  return before;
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
  project: unknown, createActions: Array<() => unknown>, commandName: string, beforeWrite?: () => void
) {
  const execute = property<Callable>(project, "executeTransaction");
  if (!execute) unavailable("Premiere project.executeTransaction");
  let result: unknown;
  const run = () => {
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
  };
  const lockedAccess = property<Callable>(project, "lockedAccess");
  if (lockedAccess) await maybePromise(lockedAccess.call(project, run));
  else run();
  if (await maybePromise(result) === false) unavailable("Premiere transaction failed");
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

async function sequenceTracks(sequence: unknown, mediaType: "video" | "audio"): Promise<unknown[]> {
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
  return await collectionItems(property(sequence, propertyName), true);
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

async function trackClipObjects(track: unknown) {
  const getTrackItems = property<Callable>(track, "getTrackItems");
  if (getTrackItems) {
    const constants = property(premiereModule(), "Constants") ?? property(premiereModule(), "constants");
    const clipType = property(property(constants, "TrackItemType"), "CLIP");
    if (clipType === undefined) unavailable("Premiere TrackItemType.CLIP");
    return await collectionItems(await maybePromise(getTrackItems.call(track, clipType, false)), true);
  }
  return await collectionItems(property(track, "clips"), true);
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
  const result = await maybePromise(
    exportSequenceMethod.call(
      manager,
      sequence,
      exportType,
      outputPath,
      presetPath,
      booleanValue(property(payload, "exportFull") ?? property(payload, "export_full")) ?? true,
      booleanValue(property(payload, "removeUponCompletion") ?? property(payload, "removeOnCompletion") ?? property(payload, "remove_on_completion")) ?? true,
      booleanValue(property(payload, "startQueueImmediately") ?? property(payload, "start_queue_immediately")) ?? true
    )
  );
  return serializeExportJob(result, { ...payload, outputPath, presetPath, exportType: exportTypeName(exportType) }, "exportSequence", sequence);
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

function resolveExportType(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  const name = asString(value);
  if (!name) return value;
  const exportTypes = property(property(premiereModule(), "constants"), "ExportType");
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

async function projectItemChildObjects(item: unknown): Promise<unknown[]> {
  if (!isObject(item)) unavailable("Premiere project item object");
  const direct = await readValue(item, "getItems", "getChildren", "children", "items");
  if (direct !== undefined && direct !== null) return await collectionItems(direct, true);
  const folder = await castProjectItem(item, "FolderItem");
  if (folder) {
    const getItems = property<Callable>(folder, "getItems");
    if (!getItems) unavailable("Premiere FolderItem.getItems");
    return await collectionItems(await maybePromise(getItems.call(folder)), true);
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

async function readCollectionCount(value: unknown): Promise<number | undefined> {
  const countNames = ["numItems", "numTracks", "numMarkers", "length"];
  const methodNames = ["getNumItems", "getNumTracks", "getNumMarkers", "getItemCount", "getCount", "getLength"];
  try {
    for (const name of countNames) {
      const raw = property(value, name);
      if (raw === undefined || raw === null) continue;
      const resolved = typeof raw === "function"
        ? await maybePromise(raw.call(value))
        : await maybePromise(raw);
      const count = asNumber(resolved);
      if (count !== undefined) return count;
    }
    for (const name of methodNames) {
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
