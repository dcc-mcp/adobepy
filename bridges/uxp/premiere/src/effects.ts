import { BridgeRpcError, methodNotFound, unavailable } from "../../core/src/errors";
import { ERROR_CODES, type RpcRequest } from "../../core/src/protocol";
import { asNumber, asString, isObject, maybePromise, property } from "../../core/src/runtime";

type Callable = (...args: unknown[]) => unknown;

export type EffectMediaType = "video" | "audio";

export interface EffectClipTarget {
  clip: unknown;
  track: unknown;
  mediaType: EffectMediaType;
  trackIndex: number;
  clipIndex: number;
}

export interface EffectProjectIdentity {
  key: string;
  guid?: string;
  path?: string;
}

export interface EffectResolvedClip {
  target: EffectClipTarget;
  snapshot: Record<string, unknown>;
  nativeReference: boolean;
}

export interface EffectClipWriteGuard {
  project: unknown;
  projectIdentity: EffectProjectIdentity;
  sequence: unknown;
  sequenceIds: string[];
  target: EffectClipTarget;
  snapshot: Record<string, unknown>;
  nativeReference: boolean;
}

export interface PremiereEffectHostDeps {
  premiereModule(): unknown;
  withProjectEditLock<T>(
    request: RpcRequest,
    fn: (project: unknown, checkDeadline: () => void) => Promise<T>
  ): Promise<T>;
  requireSequence(idOrName: unknown, project?: unknown): Promise<unknown>;
  resolveClipTarget(sequence: unknown, ref: unknown): Promise<EffectResolvedClip>;
  revalidateClipBeforeLock(
    sequence: unknown,
    ref: unknown,
    expected: Record<string, unknown>
  ): Promise<EffectResolvedClip>;
  checkActiveProjectIdentity(project: unknown, action: string): Promise<EffectProjectIdentity>;
  sequenceIdentityStrings(sequence: unknown): string[];
  verifyClipWriteUnderLock(guard: EffectClipWriteGuard, checkDeadline: () => void): void;
  executeProjectActions(
    project: unknown,
    createActions: Array<() => unknown>,
    commandName: string,
    beforeWrite?: () => void
  ): Promise<void>;
  serializeProject(project: unknown): unknown;
  serializeSequence(sequence: unknown): Promise<unknown>;
  normalizeProjectPath(raw: string | undefined): string;
  sameExpectedProjectPath(a: unknown, b: unknown): boolean;
  sameScalarAlias(a: unknown, b: unknown): boolean;
  sameCaseInsensitiveStringAlias(a: unknown, b: unknown): boolean;
  sameIntegerAlias(a: unknown, b: unknown): boolean;
  agreeAliases(
    payload: unknown,
    names: readonly string[],
    label: string,
    same: (a: unknown, b: unknown) => boolean
  ): unknown;
  optionalBooleanField(payload: unknown, names: string[], fallback: boolean, label: string): boolean;
  clipIdentityMismatch(message: string): never;
  clipIdentityStale(message: string): never;
  clipIdentityUnavailable(message: string): never;
  errorMessage(error: unknown): string;
  readValue(receiver: unknown, ...names: string[]): Promise<unknown>;
  booleanValue(value: unknown): boolean | undefined;
  validateCollectionCount(count: unknown): asserts count is number;
}

export interface SerializedEffectParam {
  index: number;
  displayName: string;
  areKeyframesSupported: boolean | null;
  isTimeVarying: boolean | null;
  valueType: "number" | "boolean" | "string" | "point" | "color" | "unknown";
  value: unknown;
}

export interface SerializedEffectComponent {
  index: number;
  matchName: string | null;
  displayName: string | null;
  isIntrinsic: boolean;
  paramCount: number;
  params?: SerializedEffectParam[];
}

const INTRINSIC_VIDEO_MATCH_NAMES = new Set([
  "ae.adbe opacity",
  "ae.adbe motion",
  "ae.adbe time remapping"
]);

const INTRINSIC_AUDIO_EXACT = new Set([
  "ae.adbe volume",
  "ae.adbe panner",
  "internal volume",
  "internal panner"
]);

export function isIntrinsicComponentMatchName(matchName: string | null | undefined): boolean {
  if (!matchName) return false;
  const normalized = matchName.trim().toLowerCase();
  if (!normalized) return false;
  if (INTRINSIC_VIDEO_MATCH_NAMES.has(normalized)) return true;
  if (INTRINSIC_AUDIO_EXACT.has(normalized)) return true;
  return (
    normalized.startsWith("internal volume ") ||
    normalized.startsWith("internal channel volume ") ||
    normalized.startsWith("internal panner ")
  );
}

export async function dispatchEffectRequest(
  request: RpcRequest,
  deps: PremiereEffectHostDeps
): Promise<unknown> {
  if (request.method === "listAvailable") return listAvailableEffects(request, deps);
  if (request.method === "getEffects") return getClipEffects(request, deps);
  if (request.method === "addEffect") return addClipEffect(request, deps);
  if (request.method === "removeEffect") return removeClipEffect(request, deps);
  if (request.method === "setParameter") return setClipEffectParameter(request, deps);
  methodNotFound(request.namespace, request.method);
}

function parseExpectedProjectScope(
  rawOptions: unknown,
  label: string,
  deps: PremiereEffectHostDeps
): { expectedGuid?: string; expectedPath?: string } {
  if (rawOptions === undefined || rawOptions === null) return {};
  if (!isObject(rawOptions) || Array.isArray(rawOptions)) {
    unavailable(`Premiere ${label} options must be an object`);
  }
  const expectedGuidRaw = deps.agreeAliases(
    rawOptions,
    ["expectedProjectGuid", "expected_project_guid"],
    `${label} expectedProjectGuid`,
    deps.sameScalarAlias
  );
  let expectedGuid: string | undefined;
  if (expectedGuidRaw !== undefined) {
    if (typeof expectedGuidRaw !== "string" || expectedGuidRaw.length === 0) {
      unavailable(`Premiere ${label} expectedProjectGuid must be a non-empty string`);
    }
    expectedGuid = expectedGuidRaw;
  }
  const expectedPathRaw = deps.agreeAliases(
    rawOptions,
    ["expectedProjectPath", "expected_project_path"],
    `${label} expectedProjectPath`,
    deps.sameExpectedProjectPath
  );
  let expectedPath: string | undefined;
  if (expectedPathRaw !== undefined) {
    if (typeof expectedPathRaw !== "string" || expectedPathRaw.length === 0) {
      unavailable(`Premiere ${label} expectedProjectPath must be a non-empty string`);
    }
    expectedPath = deps.normalizeProjectPath(expectedPathRaw);
    if (!expectedPath) {
      unavailable(`Premiere ${label} expectedProjectPath must be a non-empty path`);
    }
  }
  return { expectedGuid, expectedPath };
}

function assertProjectScopeMatches(
  identity: EffectProjectIdentity,
  scope: { expectedGuid?: string; expectedPath?: string },
  label: string,
  deps: PremiereEffectHostDeps
): void {
  if (scope.expectedGuid !== undefined && (!identity.guid || identity.guid !== scope.expectedGuid)) {
    deps.clipIdentityMismatch(
      `Premiere ${label}: active project GUID does not match expectedProjectGuid; nothing was changed`
    );
  }
  if (scope.expectedPath !== undefined && (!identity.path || identity.path !== scope.expectedPath)) {
    deps.clipIdentityMismatch(
      `Premiere ${label}: active project path does not match expectedProjectPath; nothing was changed`
    );
  }
}

function nonNegativeInteger(value: unknown, label: string): number {
  const parsed = asNumber(value);
  if (parsed === undefined || !Number.isInteger(parsed) || parsed < 0) {
    unavailable(`Premiere ${label} (non-negative integer)`);
  }
  return parsed;
}

export function unwrapParamStartValue(raw: unknown): {
  valueType: SerializedEffectParam["valueType"];
  value: unknown;
} {
  if (raw === undefined || raw === null) {
    return { valueType: "unknown", value: null };
  }
  if (typeof raw === "number") return { valueType: "number", value: raw };
  if (typeof raw === "boolean") return { valueType: "boolean", value: raw };
  if (typeof raw === "string") return { valueType: "string", value: raw };
  if (!isObject(raw)) return { valueType: "unknown", value: null };

  // Premiere 25.6.3 Keyframe / PointKeyframe expose `.value` as `{ value: scalar | [x, y] }`.
  const valueProp = property(raw, "value");
  if (valueProp !== undefined) {
    const inner = isObject(valueProp) && "value" in valueProp ? property(valueProp, "value") : valueProp;
    if (typeof inner === "number") return { valueType: "number", value: inner };
    if (typeof inner === "boolean") return { valueType: "boolean", value: inner };
    if (typeof inner === "string") return { valueType: "string", value: inner };
    if (
      Array.isArray(inner) &&
      inner.length === 2 &&
      typeof inner[0] === "number" &&
      typeof inner[1] === "number" &&
      Number.isFinite(inner[0]) &&
      Number.isFinite(inner[1])
    ) {
      return { valueType: "point", value: [inner[0], inner[1]] };
    }
    return { valueType: "unknown", value: null };
  }

  // Color instance (read-only serialization).
  const red = asNumber(property(raw, "red"));
  const green = asNumber(property(raw, "green"));
  const blue = asNumber(property(raw, "blue"));
  if (red !== undefined && green !== undefined && blue !== undefined) {
    const alpha = asNumber(property(raw, "alpha"));
    return {
      valueType: "color",
      value: { red, green, blue, ...(alpha === undefined ? {} : { alpha }) }
    };
  }
  return { valueType: "unknown", value: null };
}

export async function readComponentChain(clip: unknown): Promise<unknown> {
  const getChain = property<Callable>(clip, "getComponentChain");
  if (!getChain) unavailable("Premiere clip.getComponentChain");
  const chain = await maybePromise(getChain.call(clip));
  if (!isObject(chain)) unavailable("Premiere clip component chain");
  return chain;
}

export function readChainCount(chain: unknown, deps: PremiereEffectHostDeps): number {
  const getCount = property<Callable>(chain, "getComponentCount");
  if (!getCount) unavailable("Premiere ComponentChain.getComponentCount");
  const count = getCount.call(chain);
  deps.validateCollectionCount(count);
  return count;
}

export function readComponentAt(chain: unknown, index: number): unknown {
  const getAt = property<Callable>(chain, "getComponentAtIndex");
  if (!getAt) unavailable("Premiere ComponentChain.getComponentAtIndex");
  const component = getAt.call(chain, index);
  if (!isObject(component)) unavailable(`Premiere component at index ${index}`);
  return component;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function";
}

export function readSyncString(receiver: unknown, ...names: string[]): string | undefined {
  for (const name of names) {
    try {
      const candidate = property(receiver, name);
      if (candidate === undefined || candidate === null) continue;
      const value = typeof candidate === "function" ? (candidate as Callable).call(receiver) : candidate;
      if (isThenable(value)) {
        Promise.resolve(value).catch(() => undefined);
        continue;
      }
      if (typeof value === "string") return value;
    } catch {
      // Ignore throwing getters/methods and treat sync read as unavailable.
    }
  }
  return undefined;
}

function readSyncScalarId(receiver: unknown): string | number | undefined {
  for (const name of ["getId", "id", "guid", "nodeId", "nodeID"]) {
    try {
      const candidate = property(receiver, name);
      if (candidate === undefined || candidate === null) continue;
      const value = typeof candidate === "function" ? (candidate as Callable).call(receiver) : candidate;
      if (isThenable(value)) {
        Promise.resolve(value).catch(() => undefined);
        continue;
      }
      if (typeof value === "string" && value.length > 0) return value;
      if (typeof value === "number" && Number.isFinite(value)) return value;
    } catch {
      // Ignore throwing getters/methods and treat sync ID as unavailable.
    }
  }
  return undefined;
}

interface SyncParamSignature {
  paramCount: number;
  displayNames: Array<string | null>;
}

function readSyncParamSignature(component: unknown, deps: PremiereEffectHostDeps): SyncParamSignature {
  const getParamCount = property<Callable>(component, "getParamCount");
  if (!getParamCount) unavailable("Premiere Component.getParamCount");
  const paramCount = getParamCount.call(component);
  deps.validateCollectionCount(paramCount);
  const getParam = property<Callable>(component, "getParam");
  const displayNames: Array<string | null> = [];
  if (getParam) {
    for (let i = 0; i < paramCount; i += 1) {
      const param = getParam.call(component, i);
      const rawDisplay = isObject(param) ? property(param, "displayName") : undefined;
      displayNames.push(typeof rawDisplay === "string" ? rawDisplay : null);
    }
  }
  return { paramCount, displayNames };
}

function sameSyncParamSignature(a: SyncParamSignature, b: SyncParamSignature): boolean {
  if (a.paramCount !== b.paramCount || a.displayNames.length !== b.displayNames.length) return false;
  for (let i = 0; i < a.displayNames.length; i += 1) {
    if (a.displayNames[i] !== b.displayNames[i]) return false;
  }
  return true;
}

export async function serializeComponentParam(
  param: unknown,
  index: number,
  deps: PremiereEffectHostDeps
): Promise<SerializedEffectParam> {
  const rawDisplay = property(param, "displayName");
  const displayName = typeof rawDisplay === "string" ? rawDisplay : "";
  let areKeyframesSupported: boolean | null = null;
  try {
    const supported = deps.booleanValue(await deps.readValue(param, "areKeyframesSupported"));
    areKeyframesSupported = supported ?? null;
  } catch {
    areKeyframesSupported = null;
  }
  let isTimeVarying: boolean | null = null;
  try {
    const tv = deps.booleanValue(await deps.readValue(param, "isTimeVarying"));
    isTimeVarying = tv ?? null;
  } catch {
    isTimeVarying = null;
  }
  let valueType: SerializedEffectParam["valueType"] = "unknown";
  let value: unknown = null;
  try {
    const getStartValue = property<Callable>(param, "getStartValue");
    if (getStartValue) {
      const startVal = await maybePromise(getStartValue.call(param));
      const unwrapped = unwrapParamStartValue(startVal);
      valueType = unwrapped.valueType;
      value = unwrapped.value;
    }
  } catch {
    valueType = "unknown";
    value = null;
  }
  return {
    index,
    displayName,
    areKeyframesSupported,
    isTimeVarying,
    valueType,
    value
  };
}

export async function serializeComponent(
  component: unknown,
  index: number,
  includeParams: boolean,
  deps: PremiereEffectHostDeps
): Promise<SerializedEffectComponent> {
  let matchName: string | null = null;
  try {
    const value = await deps.readValue(component, "getMatchName", "matchName");
    if (typeof value === "string" && value.length > 0) matchName = value;
  } catch {
    matchName = null;
  }
  let displayName: string | null = null;
  try {
    const value = await deps.readValue(component, "getDisplayName", "displayName");
    if (typeof value === "string") displayName = value;
  } catch {
    displayName = null;
  }
  const getParamCount = property<Callable>(component, "getParamCount");
  if (!getParamCount) unavailable("Premiere Component.getParamCount");
  const paramCount = getParamCount.call(component);
  deps.validateCollectionCount(paramCount);

  const entry: SerializedEffectComponent = {
    index,
    matchName,
    displayName,
    isIntrinsic: isIntrinsicComponentMatchName(matchName),
    paramCount
  };
  if (includeParams) {
    const getParam = property<Callable>(component, "getParam");
    if (!getParam) unavailable("Premiere Component.getParam");
    const params: SerializedEffectParam[] = [];
    for (let paramIndex = 0; paramIndex < paramCount; paramIndex += 1) {
      const param = getParam.call(component, paramIndex);
      if (!isObject(param)) unavailable(`Premiere Component.getParam(${paramIndex})`);
      params.push(await serializeComponentParam(param, paramIndex, deps));
    }
    entry.params = params;
  }
  return entry;
}

async function serializeComponentChain(
  chain: unknown,
  includeParams: boolean,
  deps: PremiereEffectHostDeps
): Promise<SerializedEffectComponent[]> {
  const count = readChainCount(chain, deps);
  const effects: SerializedEffectComponent[] = [];
  for (let index = 0; index < count; index += 1) {
    const component = readComponentAt(chain, index);
    effects.push(await serializeComponent(component, index, includeParams, deps));
  }
  return effects;
}

async function readStringArray(
  factory: unknown,
  methodName: string,
  label: string,
  deps: PremiereEffectHostDeps
): Promise<string[]> {
  const method = property<Callable>(factory, methodName);
  if (!method) unavailable(`Premiere ${label}.${methodName}`);
  const raw = await maybePromise(method.call(factory));
  if (!Array.isArray(raw)) unavailable(`Premiere ${label}.${methodName} array`);
  deps.validateCollectionCount(raw.length);
  return raw.map((item) => {
    if (typeof item !== "string") unavailable(`Premiere ${label}.${methodName} string entry`);
    return item;
  });
}

async function listAvailableEffects(request: RpcRequest, deps: PremiereEffectHostDeps) {
  const rawArg = request.args?.[0];
  let mediaTypeRaw: unknown = "all";
  if (typeof rawArg === "string") {
    mediaTypeRaw = rawArg;
  } else if (isObject(rawArg) && !Array.isArray(rawArg)) {
    const candidate = deps.agreeAliases(
      rawArg,
      ["mediaType", "media_type"],
      "listAvailable mediaType",
      deps.sameCaseInsensitiveStringAlias
    );
    if (candidate !== undefined) mediaTypeRaw = candidate;
  } else if (rawArg !== undefined && rawArg !== null) {
    unavailable("Premiere effect.listAvailable mediaType ('video', 'audio', or 'all')");
  }
  const mediaType = asString(mediaTypeRaw)?.toLowerCase();
  if (mediaType !== "video" && mediaType !== "audio" && mediaType !== "all") {
    unavailable("Premiere effect.listAvailable mediaType ('video', 'audio', or 'all')");
  }

  const premiere = deps.premiereModule();
  const response: Record<string, unknown> = {
    mediaType,
    audioLookupByDisplayNameOnly: true
  };

  if (mediaType === "video" || mediaType === "all") {
    const videoFactory = property(premiere, "VideoFilterFactory");
    if (!videoFactory) unavailable("Premiere VideoFilterFactory");
    const matchNames = await readStringArray(videoFactory, "getMatchNames", "VideoFilterFactory", deps);
    let displayNames: string[] | undefined;
    if (property<Callable>(videoFactory, "getDisplayNames")) {
      displayNames = await readStringArray(videoFactory, "getDisplayNames", "VideoFilterFactory", deps);
    }
    const video = matchNames.map((matchName, index) => ({
      matchName,
      displayName: displayNames && index < displayNames.length ? displayNames[index] : null
    }));
    response.video = video;
    response.videoCount = video.length;
  }

  if (mediaType === "audio" || mediaType === "all") {
    const audioFactory = property(premiere, "AudioFilterFactory");
    if (!audioFactory) unavailable("Premiere AudioFilterFactory");
    const displayNames = await readStringArray(audioFactory, "getDisplayNames", "AudioFilterFactory", deps);
    const audio = displayNames.map((displayName) => ({
      displayName,
      matchName: null
    }));
    response.audio = audio;
    response.audioCount = audio.length;
  }

  return response;
}

async function getClipEffects(request: RpcRequest, deps: PremiereEffectHostDeps) {
  const sequence = await deps.requireSequence(request.args?.[0]);
  const { target, snapshot } = await deps.resolveClipTarget(sequence, request.args?.[1]);
  const rawOptions = request.args?.[2];
  if (rawOptions !== undefined && rawOptions !== null && (!isObject(rawOptions) || Array.isArray(rawOptions))) {
    unavailable("Premiere effect.getEffects options must be an object");
  }
  const includeParams = deps.optionalBooleanField(
    isObject(rawOptions) ? rawOptions : {},
    ["includeParams", "include_params"],
    true,
    "effect.getEffects includeParams (boolean)"
  );
  const chain = await readComponentChain(target.clip);
  const effects = await serializeComponentChain(chain, includeParams, deps);
  return {
    sequence: await deps.serializeSequence(sequence),
    clip: snapshot,
    mediaType: target.mediaType,
    componentCount: effects.length,
    effects
  };
}

function leadingIntrinsicPrefixCount(effects: SerializedEffectComponent[]): number {
  let count = 0;
  while (count < effects.length && effects[count].isIntrinsic) {
    count += 1;
  }
  return count;
}

async function addClipEffect(request: RpcRequest, deps: PremiereEffectHostDeps) {
  return deps.withProjectEditLock(request, async (project, checkDeadline) => {
    const spec = request.args?.[2];
    if (!isObject(spec) || Array.isArray(spec)) {
      unavailable("Premiere effect.addEffect specification must be an object");
    }
    const scope = parseExpectedProjectScope(request.args?.[3], "effect.addEffect", deps);
    const projectIdentity = await deps.checkActiveProjectIdentity(project, "add clip effect");
    assertProjectScopeMatches(projectIdentity, scope, "effect.addEffect", deps);

    const sequence = await deps.requireSequence(request.args?.[0], project);
    const sequenceIds = deps.sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) {
      deps.clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable effect edit");
    }
    const initial = await deps.resolveClipTarget(sequence, request.args?.[1]);
    const mediaType = initial.target.mediaType;

    const matchNameRaw = deps.agreeAliases(
      spec,
      ["matchName", "match_name"],
      "effect.addEffect matchName",
      deps.sameScalarAlias
    );
    const displayNameRaw = deps.agreeAliases(
      spec,
      ["displayName", "display_name"],
      "effect.addEffect displayName",
      deps.sameScalarAlias
    );
    const indexRaw = deps.agreeAliases(
      spec,
      ["index", "componentIndex", "component_index"],
      "effect.addEffect index",
      deps.sameIntegerAlias
    );
    const insertIndex = indexRaw === undefined ? undefined : nonNegativeInteger(indexRaw, "effect.addEffect index");

    const premiere = deps.premiereModule();
    let requestedMatchName: string | undefined;
    let requestedDisplayName: string | undefined;

    if (mediaType === "video") {
      if (typeof matchNameRaw !== "string" || matchNameRaw.length === 0) {
        unavailable(
          "Premiere video effect.addEffect requires a non-empty matchName (from effect.listAvailable('video'))"
        );
      }
      if (displayNameRaw !== undefined) {
        unavailable("Premiere video effect.addEffect accepts matchName, not displayName");
      }
      const videoFactory = property(premiere, "VideoFilterFactory");
      if (!videoFactory) unavailable("Premiere VideoFilterFactory");
      const available = await readStringArray(videoFactory, "getMatchNames", "VideoFilterFactory", deps);
      if (!available.includes(matchNameRaw)) {
        unavailable(`Premiere video effect matchName not found: ${matchNameRaw}`);
      }
      requestedMatchName = matchNameRaw;
    } else {
      if (typeof displayNameRaw !== "string" || displayNameRaw.length === 0) {
        unavailable(
          "Premiere audio effect.addEffect requires an exact displayName (from effect.listAvailable('audio'); Premiere 25.6 AudioFilterFactory has no matchName lookup)"
        );
      }
      if (matchNameRaw !== undefined) {
        unavailable(
          "Premiere audio effect.addEffect accepts displayName only (Premiere 25.6 AudioFilterFactory has no matchName lookup)"
        );
      }
      const audioFactory = property(premiere, "AudioFilterFactory");
      if (!audioFactory) unavailable("Premiere AudioFilterFactory");
      const available = await readStringArray(audioFactory, "getDisplayNames", "AudioFilterFactory", deps);
      if (!available.includes(displayNameRaw)) {
        unavailable(`Premiere audio effect displayName not found: ${displayNameRaw}`);
      }
      requestedDisplayName = displayNameRaw;
    }

    const rechecked = await deps.revalidateClipBeforeLock(sequence, request.args?.[1], initial.snapshot);
    const beforeChain = await readComponentChain(rechecked.target.clip);
    const beforeEffects = await serializeComponentChain(beforeChain, false, deps);
    const beforeCount = beforeEffects.length;
    const minInsertIndex = leadingIntrinsicPrefixCount(beforeEffects);
    if (insertIndex !== undefined) {
      if (insertIndex > beforeCount) {
        unavailable(`Premiere effect.addEffect index ${insertIndex} exceeds current component count ${beforeCount}`);
      }
      if (insertIndex < minInsertIndex) {
        unavailable(
          `Premiere effect.addEffect cannot insert at index ${insertIndex} before built-in intrinsic components (minimum index ${minInsertIndex})`
        );
      }
    }

    const expectedIndex = insertIndex === undefined ? beforeCount : insertIndex;
    const actionMethodName = insertIndex === undefined ? "createAppendComponentAction" : "createInsertComponentAction";
    const createActionMethod = property<Callable>(beforeChain, actionMethodName);
    if (!createActionMethod) unavailable(`Premiere ComponentChain.${actionMethodName}`);

    let newComponent: unknown;
    if (mediaType === "video") {
      const videoFactory = property(premiere, "VideoFilterFactory");
      const createComponent = property<Callable>(videoFactory, "createComponent");
      if (!createComponent) unavailable("Premiere VideoFilterFactory.createComponent");
      newComponent = await maybePromise(createComponent.call(videoFactory, requestedMatchName));
    } else {
      const audioFactory = property(premiere, "AudioFilterFactory");
      const createComponent = property<Callable>(audioFactory, "createComponentByDisplayName");
      if (!createComponent) unavailable("Premiere AudioFilterFactory.createComponentByDisplayName");
      newComponent = await maybePromise(
        createComponent.call(audioFactory, requestedDisplayName, rechecked.target.clip)
      );
    }
    if (!isObject(newComponent)) unavailable("Premiere effect component creation failed");

    const finalIdentity = await deps.checkActiveProjectIdentity(project, "add clip effect");
    assertProjectScopeMatches(finalIdentity, scope, "effect.addEffect", deps);

    const guard: EffectClipWriteGuard = {
      project,
      projectIdentity: finalIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference
    };
    const commandName = asString(request.options?.commandName) ?? "Add clip effect";
    checkDeadline();

    await deps.executeProjectActions(
      project,
      [
        () =>
          insertIndex === undefined
            ? createActionMethod.call(beforeChain, newComponent)
            : createActionMethod.call(beforeChain, newComponent, insertIndex)
      ],
      commandName,
      () => {
        deps.verifyClipWriteUnderLock(guard, checkDeadline);
        if (readChainCount(beforeChain, deps) !== beforeCount) {
          deps.clipIdentityStale(
            "Premiere clip component chain changed before addEffect transaction; re-read effects and retry"
          );
        }
      }
    );

    const warnings: string[] = [];
    let readbackConfirmed = false;
    let addedEffect: SerializedEffectComponent | null = null;
    let afterCount: number | null = null;
    try {
      const afterChain = await readComponentChain(rechecked.target.clip);
      const afterEffects = await serializeComponentChain(afterChain, true, deps);
      afterCount = afterEffects.length;
      if (afterCount !== beforeCount + 1) {
        warnings.push(`expected ${beforeCount + 1} components after addEffect, got ${afterCount}`);
      } else {
        const candidate = afterEffects[expectedIndex];
        const identityOk =
          mediaType === "video"
            ? candidate.matchName === requestedMatchName
            : candidate.displayName === requestedDisplayName;
        if (!identityOk) {
          warnings.push(
            `component at index ${expectedIndex} did not match requested ${mediaType} effect after addEffect`
          );
        } else {
          addedEffect = candidate;
          readbackConfirmed = true;
        }
      }
    } catch (error) {
      warnings.push(`effect readback failed after addEffect: ${deps.errorMessage(error)}`);
    }

    let projectPayload: unknown = null;
    let sequencePayload: unknown = null;
    try {
      projectPayload = deps.serializeProject(project);
    } catch (error) {
      warnings.push(`project readback failed: ${deps.errorMessage(error)}`);
    }
    try {
      sequencePayload = await deps.serializeSequence(sequence);
    } catch (error) {
      warnings.push(`sequence readback failed: ${deps.errorMessage(error)}`);
    }

    return {
      committed: true,
      editCommitted: true,
      readbackConfirmed,
      mediaType,
      componentCountBefore: beforeCount,
      componentCountAfter: afterCount,
      effect: addedEffect,
      clip: rechecked.snapshot,
      project: projectPayload,
      sequence: sequencePayload,
      ...(warnings.length ? { readbackWarnings: warnings } : {})
    };
  });
}

async function removeClipEffect(request: RpcRequest, deps: PremiereEffectHostDeps) {
  return deps.withProjectEditLock(request, async (project, checkDeadline) => {
    const spec = request.args?.[2];
    if (!isObject(spec) || Array.isArray(spec)) {
      unavailable("Premiere effect.removeEffect specification must be an object");
    }
    const scope = parseExpectedProjectScope(request.args?.[3], "effect.removeEffect", deps);
    const projectIdentity = await deps.checkActiveProjectIdentity(project, "remove clip effect");
    assertProjectScopeMatches(projectIdentity, scope, "effect.removeEffect", deps);

    const sequence = await deps.requireSequence(request.args?.[0], project);
    const sequenceIds = deps.sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) {
      deps.clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable effect edit");
    }
    const initial = await deps.resolveClipTarget(sequence, request.args?.[1]);

    const componentIndexRaw = deps.agreeAliases(
      spec,
      ["componentIndex", "component_index", "index"],
      "effect.removeEffect componentIndex",
      deps.sameIntegerAlias
    );
    const componentIndex = nonNegativeInteger(componentIndexRaw, "effect.removeEffect componentIndex");
    const expectedMatchName = deps.agreeAliases(
      spec,
      ["expectedMatchName", "expected_match_name"],
      "effect.removeEffect expectedMatchName",
      deps.sameScalarAlias
    );
    const expectedDisplayName = deps.agreeAliases(
      spec,
      ["expectedDisplayName", "expected_display_name"],
      "effect.removeEffect expectedDisplayName",
      deps.sameScalarAlias
    );
    if (expectedMatchName !== undefined && (typeof expectedMatchName !== "string" || !expectedMatchName)) {
      unavailable("Premiere effect.removeEffect expectedMatchName must be a non-empty string");
    }
    if (expectedDisplayName !== undefined && typeof expectedDisplayName !== "string") {
      unavailable("Premiere effect.removeEffect expectedDisplayName must be a string");
    }

    const rechecked = await deps.revalidateClipBeforeLock(sequence, request.args?.[1], initial.snapshot);
    const finalIdentity = await deps.checkActiveProjectIdentity(project, "remove clip effect");
    assertProjectScopeMatches(finalIdentity, scope, "effect.removeEffect", deps);

    const chain = await readComponentChain(rechecked.target.clip);
    const beforeCount = readChainCount(chain, deps);
    if (componentIndex >= beforeCount) {
      deps.clipIdentityStale(
        `Premiere effect componentIndex ${componentIndex} is out of range (componentCount=${beforeCount})`
      );
    }
    const verifiedComponent = readComponentAt(chain, componentIndex);
    const stableObjectIdentity = readComponentAt(chain, componentIndex) === verifiedComponent;
    const beforeEffects: SerializedEffectComponent[] = [];
    for (let index = 0; index < beforeCount; index += 1) {
      const component = index === componentIndex ? verifiedComponent : readComponentAt(chain, index);
      beforeEffects.push(await serializeComponent(component, index, false, deps));
    }
    const targetEffect = beforeEffects[componentIndex];
    if (expectedMatchName !== undefined && targetEffect.matchName !== expectedMatchName) {
      deps.clipIdentityStale(
        `Premiere effect at index ${componentIndex} has matchName '${targetEffect.matchName ?? ""}', not '${expectedMatchName}'; re-read effects and retry`
      );
    }
    if (expectedDisplayName !== undefined && targetEffect.displayName !== expectedDisplayName) {
      deps.clipIdentityStale(
        `Premiere effect at index ${componentIndex} has displayName '${targetEffect.displayName ?? ""}', not '${expectedDisplayName}'; re-read effects and retry`
      );
    }
    // Premiere 25.6.3 allows createRemoveComponentAction to silently delete built-in intrinsic components
    // (such as AE.ADBE Opacity or Internal Volume Stereo). Refuse unconditionally before any write.
    if (!targetEffect.matchName) {
      throw new BridgeRpcError(
        ERROR_CODES.ERROR_HOST_SCRIPT,
        `Refusing to remove Premiere effect at index ${componentIndex}: component matchName is unavailable so built-in intrinsic protection cannot be verified`
      );
    }
    if (targetEffect.isIntrinsic) {
      throw new BridgeRpcError(
        ERROR_CODES.ERROR_HOST_SCRIPT,
        `Refusing to remove built-in intrinsic Premiere component '${targetEffect.matchName}' at index ${componentIndex}`
      );
    }
    const verifiedSyncId = readSyncScalarId(verifiedComponent);
    const verifiedParamSig = readSyncParamSignature(verifiedComponent, deps);

    const createRemove = property<Callable>(chain, "createRemoveComponentAction");
    if (!createRemove) unavailable("Premiere ComponentChain.createRemoveComponentAction");

    const guard: EffectClipWriteGuard = {
      project,
      projectIdentity: finalIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference
    };
    const commandName = asString(request.options?.commandName) ?? "Remove clip effect";
    checkDeadline();

    let lockedTargetComponent: unknown;
    await deps.executeProjectActions(
      project,
      [
        () => {
          if (!lockedTargetComponent) {
            deps.clipIdentityUnavailable(
              "Premiere removeEffect target component was not bound inside project.lockedAccess"
            );
          }
          return createRemove.call(chain, lockedTargetComponent);
        }
      ],
      commandName,
      () => {
        deps.verifyClipWriteUnderLock(guard, checkDeadline);
        if (readChainCount(chain, deps) !== beforeCount) {
          deps.clipIdentityStale(
            "Premiere clip component chain changed before removeEffect transaction; re-read effects and retry"
          );
        }
        const currentAtIndex = readComponentAt(chain, componentIndex);
        const lockedMatchName = readSyncString(currentAtIndex, "getMatchName", "matchName");
        const lockedDisplayName = readSyncString(currentAtIndex, "getDisplayName", "displayName");
        const lockedSyncId = readSyncScalarId(currentAtIndex);
        const lockedParamSig = readSyncParamSignature(currentAtIndex, deps);

        if (lockedMatchName !== undefined) {
          if (!lockedMatchName || isIntrinsicComponentMatchName(lockedMatchName)) {
            throw new BridgeRpcError(
              ERROR_CODES.ERROR_HOST_SCRIPT,
              `Refusing to remove built-in intrinsic Premiere component '${lockedMatchName}' at index ${componentIndex}`
            );
          }
          if (lockedMatchName !== targetEffect.matchName) {
            deps.clipIdentityStale(
              `Premiere effect at index ${componentIndex} changed from '${targetEffect.matchName}' to '${lockedMatchName}' before removeEffect transaction; re-read effects and retry`
            );
          }
        }
        if (lockedDisplayName !== undefined) {
          if (
            (targetEffect.displayName !== null && lockedDisplayName !== targetEffect.displayName) ||
            (expectedDisplayName !== undefined && lockedDisplayName !== expectedDisplayName)
          ) {
            deps.clipIdentityStale(
              `Premiere effect at index ${componentIndex} displayName changed before removeEffect transaction; re-read effects and retry`
            );
          }
        }
        if (verifiedSyncId !== undefined && lockedSyncId !== undefined && lockedSyncId !== verifiedSyncId) {
          deps.clipIdentityStale(
            `Premiere effect identity at index ${componentIndex} changed before removeEffect transaction; re-read effects and retry`
          );
        }
        if (!sameSyncParamSignature(verifiedParamSig, lockedParamSig)) {
          deps.clipIdentityStale(
            `Premiere effect parameters at index ${componentIndex} changed before removeEffect transaction; re-read effects and retry`
          );
        }

        const sameObject = currentAtIndex === verifiedComponent;
        if (stableObjectIdentity && !sameObject) {
          deps.clipIdentityStale(
            `Premiere effect at index ${componentIndex} changed before removeEffect transaction; re-read effects and retry`
          );
        }
        const sameHostId =
          verifiedSyncId !== undefined && lockedSyncId !== undefined && lockedSyncId === verifiedSyncId;
        const sameSyncIdentity =
          lockedMatchName !== undefined &&
          lockedMatchName === targetEffect.matchName &&
          (expectedDisplayName === undefined ||
            (lockedDisplayName !== undefined && lockedDisplayName === expectedDisplayName)) &&
          (targetEffect.displayName === null ||
            lockedDisplayName === undefined ||
            lockedDisplayName === targetEffect.displayName);
        if (!sameObject && !sameHostId && !sameSyncIdentity) {
          deps.clipIdentityUnavailable(
            `Premiere effect at index ${componentIndex} cannot be confirmed synchronously inside project.lockedAccess before removeEffect; nothing was written`
          );
        }
        lockedTargetComponent = sameObject ? verifiedComponent : currentAtIndex;
      }
    );

    const warnings: string[] = [];
    let readbackConfirmed = false;
    let afterCount: number | null = null;
    try {
      const afterChain = await readComponentChain(rechecked.target.clip);
      const afterEffects = await serializeComponentChain(afterChain, false, deps);
      afterCount = afterEffects.length;
      const expectedRemaining = beforeEffects
        .filter((_, idx) => idx !== componentIndex)
        .map((item) => `${item.matchName ?? ""}|${item.displayName ?? ""}`);
      const actualRemaining = afterEffects.map((item) => `${item.matchName ?? ""}|${item.displayName ?? ""}`);
      if (
        afterCount === beforeCount - 1 &&
        expectedRemaining.length === actualRemaining.length &&
        expectedRemaining.every((sig, idx) => sig === actualRemaining[idx])
      ) {
        readbackConfirmed = true;
      } else {
        warnings.push(
          `unexpected component chain after removeEffect (expected ${beforeCount - 1} components matching remaining chain, got ${afterCount})`
        );
      }
    } catch (error) {
      warnings.push(`effect readback failed after removeEffect: ${deps.errorMessage(error)}`);
    }

    let projectPayload: unknown = null;
    let sequencePayload: unknown = null;
    try {
      projectPayload = deps.serializeProject(project);
    } catch (error) {
      warnings.push(`project readback failed: ${deps.errorMessage(error)}`);
    }
    try {
      sequencePayload = await deps.serializeSequence(sequence);
    } catch (error) {
      warnings.push(`sequence readback failed: ${deps.errorMessage(error)}`);
    }

    return {
      committed: true,
      editCommitted: true,
      readbackConfirmed,
      removed: targetEffect,
      componentCountBefore: beforeCount,
      componentCountAfter: afterCount,
      clip: rechecked.snapshot,
      project: projectPayload,
      sequence: sequencePayload,
      ...(warnings.length ? { readbackWarnings: warnings } : {})
    };
  });
}

function numbersClose(actual: number, expected: number): boolean {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  const tol = Math.max(1e-5, 1e-5 * Math.abs(expected));
  return Math.abs(actual - expected) <= tol;
}

function paramValuesMatch(
  valueType: SerializedEffectParam["valueType"],
  actual: unknown,
  expected: unknown
): boolean {
  if (valueType === "number") {
    return typeof actual === "number" && typeof expected === "number" && numbersClose(actual, expected);
  }
  if (valueType === "boolean") {
    return typeof actual === "boolean" && actual === expected;
  }
  if (valueType === "string") {
    return typeof actual === "string" && actual === expected;
  }
  if (valueType === "point") {
    return (
      Array.isArray(actual) &&
      Array.isArray(expected) &&
      actual.length === 2 &&
      expected.length === 2 &&
      typeof actual[0] === "number" &&
      typeof actual[1] === "number" &&
      typeof expected[0] === "number" &&
      typeof expected[1] === "number" &&
      numbersClose(actual[0], expected[0]) &&
      numbersClose(actual[1], expected[1])
    );
  }
  return false;
}

async function setClipEffectParameter(request: RpcRequest, deps: PremiereEffectHostDeps) {
  return deps.withProjectEditLock(request, async (project, checkDeadline) => {
    const spec = request.args?.[2];
    if (!isObject(spec) || Array.isArray(spec)) {
      unavailable("Premiere effect.setParameter specification must be an object");
    }
    if (!("value" in spec) || spec.value === undefined) {
      unavailable("Premiere effect.setParameter requires a value");
    }
    const requestedValue = spec.value;

    const scope = parseExpectedProjectScope(request.args?.[3], "effect.setParameter", deps);
    const projectIdentity = await deps.checkActiveProjectIdentity(project, "set effect parameter");
    assertProjectScopeMatches(projectIdentity, scope, "effect.setParameter", deps);

    const sequence = await deps.requireSequence(request.args?.[0], project);
    const sequenceIds = deps.sequenceIdentityStrings(sequence);
    if (!sequenceIds.length) {
      deps.clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable effect edit");
    }
    const initial = await deps.resolveClipTarget(sequence, request.args?.[1]);

    const componentIndex = nonNegativeInteger(
      deps.agreeAliases(
        spec,
        ["componentIndex", "component_index"],
        "effect.setParameter componentIndex",
        deps.sameIntegerAlias
      ),
      "effect.setParameter componentIndex"
    );
    const paramIndex = nonNegativeInteger(
      deps.agreeAliases(
        spec,
        ["paramIndex", "param_index"],
        "effect.setParameter paramIndex",
        deps.sameIntegerAlias
      ),
      "effect.setParameter paramIndex"
    );
    const expectedMatchName = deps.agreeAliases(
      spec,
      ["expectedMatchName", "expected_match_name"],
      "effect.setParameter expectedMatchName",
      deps.sameScalarAlias
    );
    const expectedComponentDisplayName = deps.agreeAliases(
      spec,
      ["expectedComponentDisplayName", "expected_component_display_name"],
      "effect.setParameter expectedComponentDisplayName",
      deps.sameScalarAlias
    );
    const expectedParamDisplayName = deps.agreeAliases(
      spec,
      ["expectedParamDisplayName", "expected_param_display_name"],
      "effect.setParameter expectedParamDisplayName",
      deps.sameScalarAlias
    );
    if (expectedMatchName !== undefined && (typeof expectedMatchName !== "string" || !expectedMatchName)) {
      unavailable("Premiere effect.setParameter expectedMatchName must be a non-empty string");
    }
    if (expectedComponentDisplayName !== undefined && typeof expectedComponentDisplayName !== "string") {
      unavailable("Premiere effect.setParameter expectedComponentDisplayName must be a string");
    }
    if (expectedParamDisplayName !== undefined && typeof expectedParamDisplayName !== "string") {
      unavailable("Premiere effect.setParameter expectedParamDisplayName must be a string");
    }

    const rechecked = await deps.revalidateClipBeforeLock(sequence, request.args?.[1], initial.snapshot);
    const chain = await readComponentChain(rechecked.target.clip);
    const beforeCount = readChainCount(chain, deps);
    if (componentIndex >= beforeCount) {
      deps.clipIdentityStale(
        `Premiere effect componentIndex ${componentIndex} is out of range (componentCount=${beforeCount})`
      );
    }
    const component = readComponentAt(chain, componentIndex);
    const componentSnapshot = await serializeComponent(component, componentIndex, false, deps);
    if (expectedMatchName !== undefined && componentSnapshot.matchName !== expectedMatchName) {
      deps.clipIdentityStale(
        `Premiere effect at index ${componentIndex} has matchName '${componentSnapshot.matchName ?? ""}', not '${expectedMatchName}'; re-read effects and retry`
      );
    }
    if (
      expectedComponentDisplayName !== undefined &&
      componentSnapshot.displayName !== expectedComponentDisplayName
    ) {
      deps.clipIdentityStale(
        `Premiere effect at index ${componentIndex} has displayName '${componentSnapshot.displayName ?? ""}', not '${expectedComponentDisplayName}'; re-read effects and retry`
      );
    }
    if (paramIndex >= componentSnapshot.paramCount) {
      deps.clipIdentityStale(
        `Premiere effect paramIndex ${paramIndex} is out of range (paramCount=${componentSnapshot.paramCount})`
      );
    }

    const getParam = property<Callable>(component, "getParam");
    if (!getParam) unavailable("Premiere Component.getParam");
    const param = getParam.call(component, paramIndex);
    if (!isObject(param)) unavailable(`Premiere Component.getParam(${paramIndex})`);
    const paramBefore = await serializeComponentParam(param, paramIndex, deps);
    if (expectedParamDisplayName !== undefined && paramBefore.displayName !== expectedParamDisplayName) {
      deps.clipIdentityStale(
        `Premiere effect parameter at index ${paramIndex} has displayName '${paramBefore.displayName}', not '${expectedParamDisplayName}'; re-read effects and retry`
      );
    }

    // Premiere 25.6.3 silently accepts createSetValueAction when isTimeVarying() is true without
    // modifying the animated curve. Refuse any non-static parameter write before touching the host.
    if (paramBefore.isTimeVarying === true) {
      throw new BridgeRpcError(
        ERROR_CODES.ERROR_HOST_SCRIPT,
        `Refusing to write static value to time-varying parameter '${paramBefore.displayName}' (component ${componentIndex}, param ${paramIndex}): createSetValueAction has no effect on animated parameters`
      );
    }
    if (paramBefore.isTimeVarying !== false) {
      throw new BridgeRpcError(
        ERROR_CODES.ERROR_HOST_SCRIPT,
        `Refusing to write static value to parameter '${paramBefore.displayName}' (component ${componentIndex}, param ${paramIndex}): time-varying state is unavailable`
      );
    }

    const createKeyframe = property<Callable>(param, "createKeyframe");
    const createSetValueAction = property<Callable>(param, "createSetValueAction");
    if (!createKeyframe) unavailable("Premiere ComponentParam.createKeyframe");
    if (!createSetValueAction) unavailable("Premiere ComponentParam.createSetValueAction");

    let keyframeInput: unknown;
    if (paramBefore.valueType === "number") {
      if (typeof requestedValue !== "number" || !Number.isFinite(requestedValue)) {
        unavailable(`Premiere effect.setParameter expected a finite number for param ${paramIndex}`);
      }
      keyframeInput = requestedValue;
    } else if (paramBefore.valueType === "boolean") {
      if (typeof requestedValue !== "boolean") {
        unavailable(`Premiere effect.setParameter expected a boolean for param ${paramIndex}`);
      }
      keyframeInput = requestedValue;
    } else if (paramBefore.valueType === "string") {
      if (typeof requestedValue !== "string") {
        unavailable(`Premiere effect.setParameter expected a string for param ${paramIndex}`);
      }
      keyframeInput = requestedValue;
    } else if (paramBefore.valueType === "point") {
      if (
        !Array.isArray(requestedValue) ||
        requestedValue.length !== 2 ||
        typeof requestedValue[0] !== "number" ||
        typeof requestedValue[1] !== "number" ||
        !Number.isFinite(requestedValue[0]) ||
        !Number.isFinite(requestedValue[1])
      ) {
        unavailable(
          `Premiere effect.setParameter expected a [x, y] pair of finite numbers for point param ${paramIndex}`
        );
      }
      const PointF = property<new (x: number, y: number) => unknown>(deps.premiereModule(), "PointF");
      if (!PointF) unavailable("Premiere PointF constructor");
      keyframeInput = new PointF(requestedValue[0], requestedValue[1]);
    } else {
      throw new BridgeRpcError(
        ERROR_CODES.ERROR_HOST_SCRIPT,
        `Premiere effect.setParameter does not support parameter valueType '${paramBefore.valueType}' at component ${componentIndex}, param ${paramIndex}`
      );
    }

    const finalIdentity = await deps.checkActiveProjectIdentity(project, "set effect parameter");
    assertProjectScopeMatches(finalIdentity, scope, "effect.setParameter", deps);

    const guard: EffectClipWriteGuard = {
      project,
      projectIdentity: finalIdentity,
      sequence,
      sequenceIds,
      target: rechecked.target,
      snapshot: rechecked.snapshot,
      nativeReference: rechecked.nativeReference
    };
    const commandName = asString(request.options?.commandName) ?? "Set effect parameter";
    checkDeadline();

    await deps.executeProjectActions(
      project,
      [
        () => {
          const kf = createKeyframe.call(param, keyframeInput);
          if (!kf) unavailable("Premiere ComponentParam.createKeyframe failed");
          return createSetValueAction.call(param, kf, true);
        }
      ],
      commandName,
      () => {
        deps.verifyClipWriteUnderLock(guard, checkDeadline);
        if (readChainCount(chain, deps) !== beforeCount) {
          deps.clipIdentityStale(
            "Premiere clip component chain changed before setParameter transaction; re-read effects and retry"
          );
        }
        const isTvFn = property<Callable>(param, "isTimeVarying");
        if (isTvFn && deps.booleanValue(isTvFn.call(param)) !== false) {
          throw new BridgeRpcError(
            ERROR_CODES.ERROR_HOST_SCRIPT,
            "Premiere parameter became time-varying before setParameter transaction; nothing was written"
          );
        }
      }
    );

    const warnings: string[] = [];
    let readbackConfirmed = false;
    let paramAfter: SerializedEffectParam | null = null;
    try {
      const afterChain = await readComponentChain(rechecked.target.clip);
      const afterComp = readComponentAt(afterChain, componentIndex);
      const afterGetParam = property<Callable>(afterComp, "getParam");
      if (!afterGetParam) throw new Error("Component.getParam unavailable during readback");
      const afterParamObj = afterGetParam.call(afterComp, paramIndex);
      paramAfter = await serializeComponentParam(afterParamObj, paramIndex, deps);
      if (paramAfter.isTimeVarying !== false) {
        warnings.push("parameter isTimeVarying is not false after static setParameter");
      } else if (!paramValuesMatch(paramBefore.valueType, paramAfter.value, requestedValue)) {
        warnings.push(
          `parameter readback value ${JSON.stringify(paramAfter.value)} differs from requested value ${JSON.stringify(requestedValue)} (host may have clamped or rejected the value)`
        );
      } else {
        readbackConfirmed = true;
      }
    } catch (error) {
      warnings.push(`parameter readback failed after setParameter: ${deps.errorMessage(error)}`);
    }

    let projectPayload: unknown = null;
    let sequencePayload: unknown = null;
    try {
      projectPayload = deps.serializeProject(project);
    } catch (error) {
      warnings.push(`project readback failed: ${deps.errorMessage(error)}`);
    }
    try {
      sequencePayload = await deps.serializeSequence(sequence);
    } catch (error) {
      warnings.push(`sequence readback failed: ${deps.errorMessage(error)}`);
    }

    return {
      committed: true,
      editCommitted: true,
      readbackConfirmed,
      component: {
        index: componentIndex,
        matchName: componentSnapshot.matchName,
        displayName: componentSnapshot.displayName,
        isIntrinsic: componentSnapshot.isIntrinsic
      },
      parameter: {
        index: paramIndex,
        displayName: paramAfter?.displayName ?? paramBefore.displayName,
        valueType: paramAfter?.valueType ?? paramBefore.valueType,
        beforeValue: paramBefore.value,
        requestedValue,
        value: paramAfter ? paramAfter.value : null,
        isTimeVarying: paramAfter ? paramAfter.isTimeVarying : null
      },
      clip: rechecked.snapshot,
      project: projectPayload,
      sequence: sequencePayload,
      ...(warnings.length ? { readbackWarnings: warnings } : {})
    };
  });
}
