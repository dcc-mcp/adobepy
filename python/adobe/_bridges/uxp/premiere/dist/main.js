"use strict";
(() => {
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined") return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });

  // bridges/uxp/core/src/protocol.ts
  var ERROR_CODES = Object.freeze({
    ERROR_PARSE: -32700,
    ERROR_INVALID_REQUEST: -32600,
    ERROR_METHOD_NOT_FOUND: -32601,
    ERROR_HOST_NOT_RUNNING: -32001,
    ERROR_BRIDGE_NOT_INSTALLED: -32002,
    ERROR_CAPABILITY: -32003,
    ERROR_HOST_SCRIPT: -32004,
    ERROR_PERMISSION: -32005,
    ERROR_MODAL_REQUIRED: -32006,
    ERROR_TIMEOUT: -32007,
    ERROR_SERIALIZATION: -32008,
    ERROR_UNAUTHORIZED: -32009,
    ERROR_IDENTITY_UNAVAILABLE: -32010,
    ERROR_IDENTITY_STALE: -32011,
    ERROR_IDENTITY_AMBIGUOUS: -32012,
    ERROR_IDENTITY_MISMATCH: -32013
  });

  // bridges/uxp/core/src/errors.ts
  var ERROR_METHOD_NOT_FOUND = ERROR_CODES.ERROR_METHOD_NOT_FOUND;
  var ERROR_HOST_SCRIPT = ERROR_CODES.ERROR_HOST_SCRIPT;
  var BridgeRpcError = class extends Error {
    constructor(code, message, data) {
      super(message);
      this.name = "BridgeRpcError";
      this.code = code;
      this.data = data;
    }
  };
  function methodNotFound(namespace, method3) {
    throw new BridgeRpcError(ERROR_METHOD_NOT_FOUND, `unsupported method ${namespace}.${method3}`);
  }
  function unavailable(feature) {
    throw new BridgeRpcError(ERROR_HOST_SCRIPT, `${feature} is unavailable in this host runtime`);
  }

  // bridges/uxp/core/src/rpc.ts
  function connectBridge(adapter, identityProvider, onStatus) {
    onStatus?.("starting");
    const url = globalThis.__ADOBEPY_BROKER_URL || `ws://127.0.0.1:47391/v1/bridge/${adapter.capabilities().host}/ws`;
    const token = globalThis.__ADOBEPY_TOKEN;
    if (typeof token !== "string" || token.trim() === "") {
      onStatus?.("error");
      console.error("[adobepy] ADOBEPY_TOKEN is missing; install the bridge with --token or configure adobepy.config.js.");
      return;
    }
    const target = globalThis.__ADOBEPY_TARGET || "default";
    const initialRetryDelayMs = 500;
    const maxRetryDelayMs = 3e4;
    let retryDelayMs = initialRetryDelayMs;
    let reconnectTimer;
    let terminalFailure = false;
    let socket;
    const scheduleReconnect = () => {
      if (terminalFailure || reconnectTimer !== void 0) return;
      const delay2 = retryDelayMs;
      retryDelayMs = Math.min(maxRetryDelayMs, retryDelayMs * 2);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = void 0;
        openSocket();
      }, delay2);
      reconnectTimer.unref?.();
    };
    const reportTerminalFailure = (candidate, reason, notifyBroker = true) => {
      if (candidate !== socket) return;
      terminalFailure = true;
      onStatus?.("error");
      if (reason) console.error(`[adobepy] ${reason}`);
      if (notifyBroker) {
        try {
          candidate.send(JSON.stringify({
            type: "error",
            error: {
              jsonrpc: "2.0",
              id: null,
              error: { code: ERROR_CODES.ERROR_PARSE, message: "Invalid bridge frame" }
            }
          }));
        } catch {
        }
      }
      if (typeof candidate.close === "function") candidate.close();
    };
    const scheduleTransportRetry = (candidate) => {
      if (candidate !== socket || terminalFailure) return;
      try {
        if (typeof candidate.close === "function") candidate.close();
      } catch {
      }
      scheduleReconnect();
    };
    function openSocket() {
      if (terminalFailure) return;
      onStatus?.("connecting");
      try {
        socket = new WebSocket(url);
      } catch {
        onStatus?.("error");
        scheduleReconnect();
        return;
      }
      const candidate = socket;
      let transportFailed = false;
      candidate.addEventListener("error", () => {
        if (candidate !== socket || terminalFailure) return;
        transportFailed = true;
        onStatus?.("error");
        scheduleTransportRetry(candidate);
      });
      candidate.addEventListener("close", () => {
        if (candidate !== socket) return;
        if (terminalFailure) {
          onStatus?.("error");
          return;
        }
        onStatus?.(transportFailed ? "error" : "disconnected");
        scheduleReconnect();
      });
      candidate.addEventListener("open", async () => {
        if (candidate !== socket || terminalFailure) return;
        let identity;
        try {
          identity = await identityProvider?.();
        } catch {
          reportTerminalFailure(candidate, "runtime identity is unavailable; exact-instance verification will fail closed.", false);
          return;
        }
        if (candidate !== socket || terminalFailure || candidate.readyState !== 1) return;
        const bootstrapNonce = boundedBootstrapNonce(globalThis.__ADOBEPY_BOOTSTRAP_NONCE);
        try {
          candidate.send(JSON.stringify({
            type: "hello",
            token,
            target,
            capabilities: adapter.capabilities(),
            ...identity ? { identity } : {},
            ...bootstrapNonce ? { bootstrapNonce } : {}
          }));
        } catch {
          transportFailed = true;
          onStatus?.("error");
          scheduleTransportRetry(candidate);
          return;
        }
        onStatus?.("ready");
      });
      candidate.addEventListener("message", async (event) => {
        if (candidate !== socket || terminalFailure) return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          reportTerminalFailure(candidate, "Invalid JSON frame from broker");
          return;
        }
        if (!isBridgeEnvelope(message)) {
          reportTerminalFailure(candidate, "Invalid bridge frame from broker");
          return;
        }
        retryDelayMs = initialRetryDelayMs;
        if (isBrokerError(message)) {
          reportTerminalFailure(candidate, void 0, false);
          return;
        }
        if (message.type !== "request") return;
        const request = message.request;
        try {
          const result = await adapter.dispatch(request);
          if (candidate !== socket || candidate.readyState !== 1) return;
          candidate.send(JSON.stringify({ type: "response", response: { jsonrpc: "2.0", id: request.id, result: result ?? null } }));
        } catch (error) {
          if (candidate !== socket || candidate.readyState !== 1) return;
          try {
            candidate.send(JSON.stringify({ type: "error", error: hostError(request.id, error) }));
          } catch {
            transportFailed = true;
            onStatus?.("error");
            scheduleTransportRetry(candidate);
          }
        }
      });
    }
    openSocket();
  }
  function isBridgeEnvelope(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isBrokerError(message) {
    return Boolean(message.error) && (message.type === "error" || message.jsonrpc === "2.0");
  }
  function boundedBootstrapNonce(value) {
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : void 0;
  }
  function hostError(id, error) {
    const code = error instanceof BridgeRpcError ? error.code : ERROR_HOST_SCRIPT;
    const message = error instanceof Error ? error.message : String(error);
    const data = error instanceof BridgeRpcError ? error.data : void 0;
    return { jsonrpc: "2.0", id, error: { code, message, ...data === void 0 ? {} : { data } } };
  }

  // bridges/uxp/core/src/runtime.ts
  function optionalRequire(moduleName) {
    const loader = globalThis.require ?? __require;
    if (typeof loader !== "function") return void 0;
    try {
      const loaded = loader(moduleName);
      return isObject(loaded) ? loaded : void 0;
    } catch {
      return void 0;
    }
  }
  function isObject(value) {
    return typeof value === "object" && value !== null;
  }
  function asString(value) {
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return void 0;
  }
  function asNumber(value) {
    if (typeof value === "number") return value;
    if (isObject(value) && typeof value.valueOf === "function") {
      const converted = value.valueOf();
      if (typeof converted === "number") return converted;
    }
    return void 0;
  }
  var BLOCKED_MEMBERS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
  function readMember(value, name) {
    if (!isObject(value) && typeof value !== "function" || BLOCKED_MEMBERS.has(String(name))) {
      return void 0;
    }
    if (typeof value === "function" && !Object.prototype.hasOwnProperty.call(value, name)) {
      return void 0;
    }
    return value[name];
  }
  function property(value, name) {
    return readMember(value, name);
  }
  async function maybePromise(value) {
    return await value;
  }
  function toFileUrl(path) {
    if (/^file:\/\//i.test(path)) return path;
    const normalized = path.replace(/\\/g, "/");
    if (/^[A-Za-z]:\//.test(normalized)) return `file:///${normalized}`;
    if (normalized.startsWith("/")) return `file://${normalized}`;
    return normalized;
  }
  async function evalJavaScript(source, args) {
    try {
      return await (0, eval)(source);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      const fn = new Function("args", source);
      return await fn(args);
    }
  }

  // bridges/uxp/core/src/dom.ts
  var REFERENCE_KEY = "$adobepyRef";
  var TYPE_KEY = "$adobepyType";
  var DomRuntime = class {
    constructor(options) {
      this.options = options;
      this.references = /* @__PURE__ */ new Map();
      this.reverseReferences = /* @__PURE__ */ new WeakMap();
      this.nextReference = 1;
    }
    async dispatch(request) {
      if (request.namespace !== "dom") {
        throw new BridgeRpcError(ERROR_HOST_SCRIPT, `invalid DOM namespace ${request.namespace}`);
      }
      if (request.method === "root") {
        const name = requiredString(request.args?.[0], "root name");
        const value = this.options.roots(name);
        if (value === void 0 || value === null) {
          throw new BridgeRpcError(ERROR_HOST_SCRIPT, `official DOM root '${name}' is unavailable`);
        }
        return this.encode(value);
      }
      if (request.method === "get") {
        const receiver = this.resolve(request.args?.[0]);
        const member = requiredMember(request.args?.[1]);
        return this.encode(await maybePromise(readMember2(receiver, member)));
      }
      if (request.method === "set") {
        return this.runMutation(request, "Set official DOM property", async () => {
          const receiver = this.resolve(request.args?.[0]);
          const member = requiredMember(request.args?.[1]);
          const value = this.decode(request.args?.[2]);
          writeMember(receiver, member, value);
          return this.encode(await maybePromise(readMember2(receiver, member)));
        });
      }
      if (request.method === "call") {
        const operation = async () => {
          const receiver = this.resolve(request.args?.[0]);
          const member = requiredMember(request.args?.[1]);
          const callable = readMember2(receiver, member);
          if (typeof callable !== "function") {
            throw new BridgeRpcError(ERROR_HOST_SCRIPT, `official DOM member '${String(member)}' is not callable`);
          }
          const args = this.decodeArgs(request.args?.[2]);
          return this.encode(await maybePromise(callable.apply(receiver, args)));
        };
        if (request.options?.modal === true || typeof request.options?.commandName === "string") {
          return this.runMutation(request, `Call official DOM method ${String(request.args?.[1] ?? "")}`, operation);
        }
        return operation();
      }
      if (request.method === "construct") {
        return this.runMutation(request, "Construct official DOM object", async () => {
          const receiver = this.resolve(request.args?.[0]);
          const member = requiredMember(request.args?.[1]);
          const constructor = readMember2(receiver, member);
          if (typeof constructor !== "function") {
            throw new BridgeRpcError(ERROR_HOST_SCRIPT, `official DOM member '${String(member)}' is not a constructor`);
          }
          return this.encode(Reflect.construct(constructor, this.decodeArgs(request.args?.[2])));
        });
      }
      if (request.method === "keys") {
        return collectKeys(this.resolve(request.args?.[0]));
      }
      if (request.method === "snapshot") {
        const receiver = this.resolve(request.args?.[0]);
        const requested = request.args?.[1];
        const members = Array.isArray(requested) ? requested.map(requiredMember) : collectSnapshotKeys(receiver);
        const snapshot = {};
        for (const member of members) {
          try {
            const value = await maybePromise(readMember2(receiver, member));
            if (typeof value !== "function") snapshot[String(member)] = this.encode(value);
          } catch (error) {
            snapshot[String(member)] = {
              $adobepyError: error instanceof Error ? error.message : String(error)
            };
          }
        }
        return snapshot;
      }
      if (request.method === "release") {
        const reference = referenceId(request.args?.[0]);
        const value = this.references.get(reference);
        if (typeof value === "object" && value !== null || typeof value === "function") {
          this.reverseReferences.delete(value);
        }
        return this.references.delete(reference);
      }
      methodNotFound("dom", request.method);
    }
    async runMutation(request, defaultCommandName, operation) {
      if (this.options.runMutation) {
        return this.options.runMutation(request, defaultCommandName, operation);
      }
      return operation();
    }
    encode(value) {
      if (value === void 0 || value === null) return null;
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
      if (typeof value === "bigint") return value.toString();
      if (typeof value === "symbol") return value.description ?? value.toString();
      if (Array.isArray(value)) return value.map((item) => this.encode(item));
      const objectValue = value;
      const existing = this.reverseReferences.get(objectValue);
      if (existing) {
        return {
          [REFERENCE_KEY]: existing,
          [TYPE_KEY]: domTypeName(value)
        };
      }
      const reference = `uxp_${this.nextReference++}`;
      this.references.set(reference, value);
      this.reverseReferences.set(objectValue, reference);
      return {
        [REFERENCE_KEY]: reference,
        [TYPE_KEY]: domTypeName(value)
      };
    }
    decode(value) {
      if (Array.isArray(value)) return value.map((item) => this.decode(item));
      if (!isObject(value)) return value;
      if (typeof value[REFERENCE_KEY] === "string") return this.resolve(value);
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, this.decode(item)]));
    }
    decodeArgs(value) {
      if (value === void 0) return [];
      if (!Array.isArray(value)) {
        throw new BridgeRpcError(ERROR_HOST_SCRIPT, "official DOM call arguments must be an array");
      }
      return value.map((item) => this.decode(item));
    }
    resolve(value) {
      const reference = referenceId(value);
      if (!this.references.has(reference)) {
        throw new BridgeRpcError(ERROR_HOST_SCRIPT, `official DOM reference '${reference}' is stale or unknown`);
      }
      return this.references.get(reference);
    }
  };
  function referenceId(value) {
    const reference = isObject(value) ? value[REFERENCE_KEY] : void 0;
    if (typeof reference !== "string" || reference.length === 0) {
      throw new BridgeRpcError(ERROR_HOST_SCRIPT, `expected an object containing '${REFERENCE_KEY}'`);
    }
    return reference;
  }
  function requiredString(value, label) {
    const result = asString(value);
    if (!result) throw new BridgeRpcError(ERROR_HOST_SCRIPT, `${label} is required`);
    return result;
  }
  function requiredMember(value) {
    if (typeof value !== "string" && typeof value !== "number") {
      throw new BridgeRpcError(ERROR_HOST_SCRIPT, "official DOM member must be a string or array index");
    }
    if (typeof value === "string" && BLOCKED_MEMBERS.has(value)) {
      throw new BridgeRpcError(ERROR_HOST_SCRIPT, `official DOM member '${value}' is not accessible`);
    }
    return value;
  }
  function readMember2(receiver, member) {
    if (typeof receiver !== "object" && typeof receiver !== "function" || receiver === null) {
      throw new BridgeRpcError(ERROR_HOST_SCRIPT, `cannot read '${String(member)}' from a primitive value`);
    }
    return readMember(receiver, member);
  }
  function writeMember(receiver, member, value) {
    if (typeof receiver !== "object" && typeof receiver !== "function" || receiver === null) {
      throw new BridgeRpcError(ERROR_HOST_SCRIPT, `cannot write '${String(member)}' on a primitive value`);
    }
    receiver[member] = value;
  }
  function collectKeys(value) {
    if (typeof value !== "object" && typeof value !== "function" || value === null) return [];
    const keys = /* @__PURE__ */ new Set();
    const maxDepth = typeof value === "function" ? 1 : 8;
    let current = value;
    for (let depth = 0; current && depth < maxDepth; depth += 1) {
      try {
        for (const key of Object.getOwnPropertyNames(current)) {
          if (!BLOCKED_MEMBERS.has(key) && key !== "constructor") keys.add(key);
        }
        current = Object.getPrototypeOf(current);
      } catch {
        break;
      }
    }
    return Array.from(keys).sort();
  }
  function collectSnapshotKeys(value) {
    if (typeof value !== "object" && typeof value !== "function" || value === null) return [];
    try {
      return Object.keys(value).filter((key) => !BLOCKED_MEMBERS.has(key)).sort();
    } catch {
      return [];
    }
  }
  function domTypeName(value) {
    if (typeof value === "function") return value.name || "Function";
    if (!isObject(value)) return typeof value;
    const typename = asString(property(value, "typename")) ?? asString(property(value, "typeName"));
    if (typename) return typename;
    try {
      const prototype = Object.getPrototypeOf(value);
      return asString(prototype?.constructor?.name) ?? "Object";
    } catch {
      return "Object";
    }
  }

  // bridges/uxp/premiere/src/effects.ts
  var INTRINSIC_VIDEO_MATCH_NAMES = /* @__PURE__ */ new Set([
    "ae.adbe opacity",
    "ae.adbe motion",
    "ae.adbe time remapping"
  ]);
  var INTRINSIC_AUDIO_EXACT = /* @__PURE__ */ new Set([
    "ae.adbe volume",
    "ae.adbe panner",
    "internal volume",
    "internal panner"
  ]);
  function isIntrinsicComponentMatchName(matchName) {
    if (!matchName) return false;
    const normalized = matchName.trim().toLowerCase();
    if (!normalized) return false;
    if (INTRINSIC_VIDEO_MATCH_NAMES.has(normalized)) return true;
    if (INTRINSIC_AUDIO_EXACT.has(normalized)) return true;
    return normalized.startsWith("internal volume ") || normalized.startsWith("internal channel volume ") || normalized.startsWith("internal panner ");
  }
  async function dispatchEffectRequest(request, deps) {
    if (request.method === "listAvailable") return listAvailableEffects(request, deps);
    if (request.method === "getEffects") return getClipEffects(request, deps);
    if (request.method === "addEffect") return addClipEffect(request, deps);
    if (request.method === "removeEffect") return removeClipEffect(request, deps);
    if (request.method === "setParameter") return setClipEffectParameter(request, deps);
    methodNotFound(request.namespace, request.method);
  }
  function parseExpectedProjectScope(rawOptions, label, deps) {
    if (rawOptions === void 0 || rawOptions === null) return {};
    if (!isObject(rawOptions) || Array.isArray(rawOptions)) {
      unavailable(`Premiere ${label} options must be an object`);
    }
    const expectedGuidRaw = deps.agreeAliases(
      rawOptions,
      ["expectedProjectGuid", "expected_project_guid"],
      `${label} expectedProjectGuid`,
      deps.sameScalarAlias
    );
    let expectedGuid;
    if (expectedGuidRaw !== void 0) {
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
    let expectedPath;
    if (expectedPathRaw !== void 0) {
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
  function assertProjectScopeMatches(identity, scope, label, deps) {
    if (scope.expectedGuid !== void 0 && (!identity.guid || identity.guid !== scope.expectedGuid)) {
      deps.clipIdentityMismatch(
        `Premiere ${label}: active project GUID does not match expectedProjectGuid; nothing was changed`
      );
    }
    if (scope.expectedPath !== void 0 && (!identity.path || identity.path !== scope.expectedPath)) {
      deps.clipIdentityMismatch(
        `Premiere ${label}: active project path does not match expectedProjectPath; nothing was changed`
      );
    }
  }
  function nonNegativeInteger(value, label) {
    const parsed = asNumber(value);
    if (parsed === void 0 || !Number.isInteger(parsed) || parsed < 0) {
      unavailable(`Premiere ${label} (non-negative integer)`);
    }
    return parsed;
  }
  function unwrapParamStartValue(raw) {
    if (raw === void 0 || raw === null) {
      return { valueType: "unknown", value: null };
    }
    if (typeof raw === "number") return { valueType: "number", value: raw };
    if (typeof raw === "boolean") return { valueType: "boolean", value: raw };
    if (typeof raw === "string") return { valueType: "string", value: raw };
    if (!isObject(raw)) return { valueType: "unknown", value: null };
    const valueProp = property(raw, "value");
    if (valueProp !== void 0) {
      const inner = isObject(valueProp) && "value" in valueProp ? property(valueProp, "value") : valueProp;
      if (typeof inner === "number") return { valueType: "number", value: inner };
      if (typeof inner === "boolean") return { valueType: "boolean", value: inner };
      if (typeof inner === "string") return { valueType: "string", value: inner };
      if (Array.isArray(inner) && inner.length === 2 && typeof inner[0] === "number" && typeof inner[1] === "number" && Number.isFinite(inner[0]) && Number.isFinite(inner[1])) {
        return { valueType: "point", value: [inner[0], inner[1]] };
      }
      return { valueType: "unknown", value: null };
    }
    const red = asNumber(property(raw, "red"));
    const green = asNumber(property(raw, "green"));
    const blue = asNumber(property(raw, "blue"));
    if (red !== void 0 && green !== void 0 && blue !== void 0) {
      const alpha = asNumber(property(raw, "alpha"));
      return {
        valueType: "color",
        value: { red, green, blue, ...alpha === void 0 ? {} : { alpha } }
      };
    }
    return { valueType: "unknown", value: null };
  }
  async function readComponentChain(clip) {
    const getChain = property(clip, "getComponentChain");
    if (!getChain) unavailable("Premiere clip.getComponentChain");
    const chain = await maybePromise(getChain.call(clip));
    if (!isObject(chain)) unavailable("Premiere clip component chain");
    return chain;
  }
  function readChainCount(chain, deps) {
    const getCount = property(chain, "getComponentCount");
    if (!getCount) unavailable("Premiere ComponentChain.getComponentCount");
    const count = getCount.call(chain);
    deps.validateCollectionCount(count);
    return count;
  }
  function readComponentAt(chain, index2) {
    const getAt = property(chain, "getComponentAtIndex");
    if (!getAt) unavailable("Premiere ComponentChain.getComponentAtIndex");
    const component = getAt.call(chain, index2);
    if (!isObject(component)) unavailable(`Premiere component at index ${index2}`);
    return component;
  }
  function isThenable(value) {
    return (typeof value === "object" || typeof value === "function") && value !== null && typeof value.then === "function";
  }
  function readSyncString(receiver, ...names) {
    for (const name of names) {
      try {
        const candidate = property(receiver, name);
        if (candidate === void 0 || candidate === null) continue;
        const value = typeof candidate === "function" ? candidate.call(receiver) : candidate;
        if (isThenable(value)) {
          Promise.resolve(value).catch(() => void 0);
          continue;
        }
        if (typeof value === "string") return value;
      } catch {
      }
    }
    return void 0;
  }
  function readSyncScalarId(receiver) {
    for (const name of ["getId", "id", "guid", "nodeId", "nodeID"]) {
      try {
        const candidate = property(receiver, name);
        if (candidate === void 0 || candidate === null) continue;
        const value = typeof candidate === "function" ? candidate.call(receiver) : candidate;
        if (isThenable(value)) {
          Promise.resolve(value).catch(() => void 0);
          continue;
        }
        if (typeof value === "string" && value.length > 0) return value;
        if (typeof value === "number" && Number.isFinite(value)) return value;
      } catch {
      }
    }
    return void 0;
  }
  function readSyncParamSignature(component, deps) {
    const getParamCount = property(component, "getParamCount");
    if (!getParamCount) unavailable("Premiere Component.getParamCount");
    const paramCount = getParamCount.call(component);
    deps.validateCollectionCount(paramCount);
    const getParam = property(component, "getParam");
    const displayNames = [];
    if (getParam) {
      for (let i = 0; i < paramCount; i += 1) {
        const param = getParam.call(component, i);
        const rawDisplay = isObject(param) ? property(param, "displayName") : void 0;
        displayNames.push(typeof rawDisplay === "string" ? rawDisplay : null);
      }
    }
    return { paramCount, displayNames };
  }
  function sameSyncParamSignature(a, b) {
    if (a.paramCount !== b.paramCount || a.displayNames.length !== b.displayNames.length) return false;
    for (let i = 0; i < a.displayNames.length; i += 1) {
      if (a.displayNames[i] !== b.displayNames[i]) return false;
    }
    return true;
  }
  async function serializeComponentParam(param, index2, deps) {
    const rawDisplay = property(param, "displayName");
    const displayName = typeof rawDisplay === "string" ? rawDisplay : "";
    let areKeyframesSupported = null;
    try {
      const supported = deps.booleanValue(await deps.readValue(param, "areKeyframesSupported"));
      areKeyframesSupported = supported ?? null;
    } catch {
      areKeyframesSupported = null;
    }
    let isTimeVarying = null;
    try {
      const tv = deps.booleanValue(await deps.readValue(param, "isTimeVarying"));
      isTimeVarying = tv ?? null;
    } catch {
      isTimeVarying = null;
    }
    let valueType = "unknown";
    let value = null;
    try {
      const getStartValue = property(param, "getStartValue");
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
      index: index2,
      displayName,
      areKeyframesSupported,
      isTimeVarying,
      valueType,
      value
    };
  }
  async function serializeComponent(component, index2, includeParams, deps) {
    let matchName = null;
    try {
      const value = await deps.readValue(component, "getMatchName", "matchName");
      if (typeof value === "string" && value.length > 0) matchName = value;
    } catch {
      matchName = null;
    }
    let displayName = null;
    try {
      const value = await deps.readValue(component, "getDisplayName", "displayName");
      if (typeof value === "string") displayName = value;
    } catch {
      displayName = null;
    }
    const getParamCount = property(component, "getParamCount");
    if (!getParamCount) unavailable("Premiere Component.getParamCount");
    const paramCount = getParamCount.call(component);
    deps.validateCollectionCount(paramCount);
    const entry = {
      index: index2,
      matchName,
      displayName,
      isIntrinsic: isIntrinsicComponentMatchName(matchName),
      paramCount
    };
    if (includeParams) {
      const getParam = property(component, "getParam");
      if (!getParam) unavailable("Premiere Component.getParam");
      const params = [];
      for (let paramIndex = 0; paramIndex < paramCount; paramIndex += 1) {
        const param = getParam.call(component, paramIndex);
        if (!isObject(param)) unavailable(`Premiere Component.getParam(${paramIndex})`);
        params.push(await serializeComponentParam(param, paramIndex, deps));
      }
      entry.params = params;
    }
    return entry;
  }
  async function serializeComponentChain(chain, includeParams, deps) {
    const count = readChainCount(chain, deps);
    const effects = [];
    for (let index2 = 0; index2 < count; index2 += 1) {
      const component = readComponentAt(chain, index2);
      effects.push(await serializeComponent(component, index2, includeParams, deps));
    }
    return effects;
  }
  async function readStringArray(factory, methodName, label, deps) {
    const method3 = property(factory, methodName);
    if (!method3) unavailable(`Premiere ${label}.${methodName}`);
    const raw = await maybePromise(method3.call(factory));
    if (!Array.isArray(raw)) unavailable(`Premiere ${label}.${methodName} array`);
    deps.validateCollectionCount(raw.length);
    return raw.map((item) => {
      if (typeof item !== "string") unavailable(`Premiere ${label}.${methodName} string entry`);
      return item;
    });
  }
  async function listAvailableEffects(request, deps) {
    const rawArg = request.args?.[0];
    let mediaTypeRaw = "all";
    if (typeof rawArg === "string") {
      mediaTypeRaw = rawArg;
    } else if (isObject(rawArg) && !Array.isArray(rawArg)) {
      const candidate = deps.agreeAliases(
        rawArg,
        ["mediaType", "media_type"],
        "listAvailable mediaType",
        deps.sameCaseInsensitiveStringAlias
      );
      if (candidate !== void 0) mediaTypeRaw = candidate;
    } else if (rawArg !== void 0 && rawArg !== null) {
      unavailable("Premiere effect.listAvailable mediaType ('video', 'audio', or 'all')");
    }
    const mediaType = asString(mediaTypeRaw)?.toLowerCase();
    if (mediaType !== "video" && mediaType !== "audio" && mediaType !== "all") {
      unavailable("Premiere effect.listAvailable mediaType ('video', 'audio', or 'all')");
    }
    const premiere = deps.premiereModule();
    const response = {
      mediaType,
      audioLookupByDisplayNameOnly: true
    };
    if (mediaType === "video" || mediaType === "all") {
      const videoFactory = property(premiere, "VideoFilterFactory");
      if (!videoFactory) unavailable("Premiere VideoFilterFactory");
      const matchNames = await readStringArray(videoFactory, "getMatchNames", "VideoFilterFactory", deps);
      let displayNames;
      if (property(videoFactory, "getDisplayNames")) {
        displayNames = await readStringArray(videoFactory, "getDisplayNames", "VideoFilterFactory", deps);
      }
      const video = matchNames.map((matchName, index2) => ({
        matchName,
        displayName: displayNames && index2 < displayNames.length ? displayNames[index2] : null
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
  async function getClipEffects(request, deps) {
    const sequence = await deps.requireSequence(request.args?.[0]);
    const { target, snapshot } = await deps.resolveClipTarget(sequence, request.args?.[1]);
    const rawOptions = request.args?.[2];
    if (rawOptions !== void 0 && rawOptions !== null && (!isObject(rawOptions) || Array.isArray(rawOptions))) {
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
  function leadingIntrinsicPrefixCount(effects) {
    let count = 0;
    while (count < effects.length && effects[count].isIntrinsic) {
      count += 1;
    }
    return count;
  }
  async function addClipEffect(request, deps) {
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
      const insertIndex = indexRaw === void 0 ? void 0 : nonNegativeInteger(indexRaw, "effect.addEffect index");
      const premiere = deps.premiereModule();
      let requestedMatchName;
      let requestedDisplayName;
      if (mediaType === "video") {
        if (typeof matchNameRaw !== "string" || matchNameRaw.length === 0) {
          unavailable(
            "Premiere video effect.addEffect requires a non-empty matchName (from effect.listAvailable('video'))"
          );
        }
        if (displayNameRaw !== void 0) {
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
        if (matchNameRaw !== void 0) {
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
      if (insertIndex !== void 0) {
        if (insertIndex > beforeCount) {
          unavailable(`Premiere effect.addEffect index ${insertIndex} exceeds current component count ${beforeCount}`);
        }
        if (insertIndex < minInsertIndex) {
          unavailable(
            `Premiere effect.addEffect cannot insert at index ${insertIndex} before built-in intrinsic components (minimum index ${minInsertIndex})`
          );
        }
      }
      const expectedIndex = insertIndex === void 0 ? beforeCount : insertIndex;
      const actionMethodName = insertIndex === void 0 ? "createAppendComponentAction" : "createInsertComponentAction";
      const createActionMethod = property(beforeChain, actionMethodName);
      if (!createActionMethod) unavailable(`Premiere ComponentChain.${actionMethodName}`);
      let newComponent;
      if (mediaType === "video") {
        const videoFactory = property(premiere, "VideoFilterFactory");
        const createComponent = property(videoFactory, "createComponent");
        if (!createComponent) unavailable("Premiere VideoFilterFactory.createComponent");
        newComponent = await maybePromise(createComponent.call(videoFactory, requestedMatchName));
      } else {
        const audioFactory = property(premiere, "AudioFilterFactory");
        const createComponent = property(audioFactory, "createComponentByDisplayName");
        if (!createComponent) unavailable("Premiere AudioFilterFactory.createComponentByDisplayName");
        newComponent = await maybePromise(
          createComponent.call(audioFactory, requestedDisplayName, rechecked.target.clip)
        );
      }
      if (!isObject(newComponent)) unavailable("Premiere effect component creation failed");
      const finalIdentity = await deps.checkActiveProjectIdentity(project, "add clip effect");
      assertProjectScopeMatches(finalIdentity, scope, "effect.addEffect", deps);
      const guard = {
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
          () => insertIndex === void 0 ? createActionMethod.call(beforeChain, newComponent) : createActionMethod.call(beforeChain, newComponent, insertIndex)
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
      const warnings = [];
      let readbackConfirmed = false;
      let addedEffect = null;
      let afterCount = null;
      try {
        const afterChain = await readComponentChain(rechecked.target.clip);
        const afterEffects = await serializeComponentChain(afterChain, true, deps);
        afterCount = afterEffects.length;
        if (afterCount !== beforeCount + 1) {
          warnings.push(`expected ${beforeCount + 1} components after addEffect, got ${afterCount}`);
        } else {
          const candidate = afterEffects[expectedIndex];
          const identityOk = mediaType === "video" ? candidate.matchName === requestedMatchName : candidate.displayName === requestedDisplayName;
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
      let projectPayload = null;
      let sequencePayload = null;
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
        ...warnings.length ? { readbackWarnings: warnings } : {}
      };
    });
  }
  async function removeClipEffect(request, deps) {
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
      if (expectedMatchName !== void 0 && (typeof expectedMatchName !== "string" || !expectedMatchName)) {
        unavailable("Premiere effect.removeEffect expectedMatchName must be a non-empty string");
      }
      if (expectedDisplayName !== void 0 && typeof expectedDisplayName !== "string") {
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
      const beforeEffects = [];
      for (let index2 = 0; index2 < beforeCount; index2 += 1) {
        const component = index2 === componentIndex ? verifiedComponent : readComponentAt(chain, index2);
        beforeEffects.push(await serializeComponent(component, index2, false, deps));
      }
      const targetEffect = beforeEffects[componentIndex];
      if (expectedMatchName !== void 0 && targetEffect.matchName !== expectedMatchName) {
        deps.clipIdentityStale(
          `Premiere effect at index ${componentIndex} has matchName '${targetEffect.matchName ?? ""}', not '${expectedMatchName}'; re-read effects and retry`
        );
      }
      if (expectedDisplayName !== void 0 && targetEffect.displayName !== expectedDisplayName) {
        deps.clipIdentityStale(
          `Premiere effect at index ${componentIndex} has displayName '${targetEffect.displayName ?? ""}', not '${expectedDisplayName}'; re-read effects and retry`
        );
      }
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
      const createRemove = property(chain, "createRemoveComponentAction");
      if (!createRemove) unavailable("Premiere ComponentChain.createRemoveComponentAction");
      const guard = {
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
      let lockedTargetComponent;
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
          if (lockedMatchName !== void 0) {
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
          if (lockedDisplayName !== void 0) {
            if (targetEffect.displayName !== null && lockedDisplayName !== targetEffect.displayName || expectedDisplayName !== void 0 && lockedDisplayName !== expectedDisplayName) {
              deps.clipIdentityStale(
                `Premiere effect at index ${componentIndex} displayName changed before removeEffect transaction; re-read effects and retry`
              );
            }
          }
          if (verifiedSyncId !== void 0 && lockedSyncId !== void 0 && lockedSyncId !== verifiedSyncId) {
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
          const sameHostId = verifiedSyncId !== void 0 && lockedSyncId !== void 0 && lockedSyncId === verifiedSyncId;
          const sameSyncIdentity = lockedMatchName !== void 0 && lockedMatchName === targetEffect.matchName && (expectedDisplayName === void 0 || lockedDisplayName !== void 0 && lockedDisplayName === expectedDisplayName) && (targetEffect.displayName === null || lockedDisplayName === void 0 || lockedDisplayName === targetEffect.displayName);
          if (!sameObject && !sameHostId && !sameSyncIdentity) {
            deps.clipIdentityUnavailable(
              `Premiere effect at index ${componentIndex} cannot be confirmed synchronously inside project.lockedAccess before removeEffect; nothing was written`
            );
          }
          lockedTargetComponent = sameObject ? verifiedComponent : currentAtIndex;
        }
      );
      const warnings = [];
      let readbackConfirmed = false;
      let afterCount = null;
      try {
        const afterChain = await readComponentChain(rechecked.target.clip);
        const afterEffects = await serializeComponentChain(afterChain, false, deps);
        afterCount = afterEffects.length;
        const expectedRemaining = beforeEffects.filter((_, idx) => idx !== componentIndex).map((item) => `${item.matchName ?? ""}|${item.displayName ?? ""}`);
        const actualRemaining = afterEffects.map((item) => `${item.matchName ?? ""}|${item.displayName ?? ""}`);
        if (afterCount === beforeCount - 1 && expectedRemaining.length === actualRemaining.length && expectedRemaining.every((sig, idx) => sig === actualRemaining[idx])) {
          readbackConfirmed = true;
        } else {
          warnings.push(
            `unexpected component chain after removeEffect (expected ${beforeCount - 1} components matching remaining chain, got ${afterCount})`
          );
        }
      } catch (error) {
        warnings.push(`effect readback failed after removeEffect: ${deps.errorMessage(error)}`);
      }
      let projectPayload = null;
      let sequencePayload = null;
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
        ...warnings.length ? { readbackWarnings: warnings } : {}
      };
    });
  }
  function numbersClose(actual, expected) {
    if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
    const tol = Math.max(1e-5, 1e-5 * Math.abs(expected));
    return Math.abs(actual - expected) <= tol;
  }
  function paramValuesMatch(valueType, actual, expected) {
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
      return Array.isArray(actual) && Array.isArray(expected) && actual.length === 2 && expected.length === 2 && typeof actual[0] === "number" && typeof actual[1] === "number" && typeof expected[0] === "number" && typeof expected[1] === "number" && numbersClose(actual[0], expected[0]) && numbersClose(actual[1], expected[1]);
    }
    return false;
  }
  async function setClipEffectParameter(request, deps) {
    return deps.withProjectEditLock(request, async (project, checkDeadline) => {
      const spec = request.args?.[2];
      if (!isObject(spec) || Array.isArray(spec)) {
        unavailable("Premiere effect.setParameter specification must be an object");
      }
      if (!("value" in spec) || spec.value === void 0) {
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
      if (expectedMatchName !== void 0 && (typeof expectedMatchName !== "string" || !expectedMatchName)) {
        unavailable("Premiere effect.setParameter expectedMatchName must be a non-empty string");
      }
      if (expectedComponentDisplayName !== void 0 && typeof expectedComponentDisplayName !== "string") {
        unavailable("Premiere effect.setParameter expectedComponentDisplayName must be a string");
      }
      if (expectedParamDisplayName !== void 0 && typeof expectedParamDisplayName !== "string") {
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
      if (expectedMatchName !== void 0 && componentSnapshot.matchName !== expectedMatchName) {
        deps.clipIdentityStale(
          `Premiere effect at index ${componentIndex} has matchName '${componentSnapshot.matchName ?? ""}', not '${expectedMatchName}'; re-read effects and retry`
        );
      }
      if (expectedComponentDisplayName !== void 0 && componentSnapshot.displayName !== expectedComponentDisplayName) {
        deps.clipIdentityStale(
          `Premiere effect at index ${componentIndex} has displayName '${componentSnapshot.displayName ?? ""}', not '${expectedComponentDisplayName}'; re-read effects and retry`
        );
      }
      if (paramIndex >= componentSnapshot.paramCount) {
        deps.clipIdentityStale(
          `Premiere effect paramIndex ${paramIndex} is out of range (paramCount=${componentSnapshot.paramCount})`
        );
      }
      const getParam = property(component, "getParam");
      if (!getParam) unavailable("Premiere Component.getParam");
      const param = getParam.call(component, paramIndex);
      if (!isObject(param)) unavailable(`Premiere Component.getParam(${paramIndex})`);
      const paramBefore = await serializeComponentParam(param, paramIndex, deps);
      if (expectedParamDisplayName !== void 0 && paramBefore.displayName !== expectedParamDisplayName) {
        deps.clipIdentityStale(
          `Premiere effect parameter at index ${paramIndex} has displayName '${paramBefore.displayName}', not '${expectedParamDisplayName}'; re-read effects and retry`
        );
      }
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
      const createKeyframe = property(param, "createKeyframe");
      const createSetValueAction = property(param, "createSetValueAction");
      if (!createKeyframe) unavailable("Premiere ComponentParam.createKeyframe");
      if (!createSetValueAction) unavailable("Premiere ComponentParam.createSetValueAction");
      let keyframeInput;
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
        if (!Array.isArray(requestedValue) || requestedValue.length !== 2 || typeof requestedValue[0] !== "number" || typeof requestedValue[1] !== "number" || !Number.isFinite(requestedValue[0]) || !Number.isFinite(requestedValue[1])) {
          unavailable(
            `Premiere effect.setParameter expected a [x, y] pair of finite numbers for point param ${paramIndex}`
          );
        }
        const PointF = property(deps.premiereModule(), "PointF");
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
      const guard = {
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
          const isTvFn = property(param, "isTimeVarying");
          if (isTvFn && deps.booleanValue(isTvFn.call(param)) !== false) {
            throw new BridgeRpcError(
              ERROR_CODES.ERROR_HOST_SCRIPT,
              "Premiere parameter became time-varying before setParameter transaction; nothing was written"
            );
          }
        }
      );
      const warnings = [];
      let readbackConfirmed = false;
      let paramAfter = null;
      try {
        const afterChain = await readComponentChain(rechecked.target.clip);
        const afterComp = readComponentAt(afterChain, componentIndex);
        const afterGetParam = property(afterComp, "getParam");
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
      let projectPayload = null;
      let sequencePayload = null;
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
        ...warnings.length ? { readbackWarnings: warnings } : {}
      };
    });
  }

  // bridges/uxp/premiere/src/keyframes.ts
  var modes = ["linear", "hold", "bezier"];
  function method(receiver, name) {
    const fn = property(receiver, name);
    if (typeof fn !== "function") unavailable("Premiere " + name);
    return fn.bind(receiver);
  }
  function fields(value, allowed) {
    if (!isObject(value) || Array.isArray(value) || Object.keys(value).some((k) => !allowed.includes(k))) {
      unavailable("Premiere keyframe fields (expected " + allowed.join(", ") + ")");
    }
  }
  function ticks(value) {
    if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) {
      unavailable("Premiere keyframe sourceTicks (non-negative decimal string)");
    }
    return value;
  }
  function index(value) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) unavailable("Premiere keyframe index");
    return value;
  }
  function validValue(type, value) {
    return type === "number" ? typeof value === "number" && Number.isFinite(value) : type === "point" && Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
  }
  function sameValue(actual, expected) {
    const equal = (a, b) => a === b || a === Math.fround(b);
    return typeof actual === "number" ? typeof expected === "number" && equal(actual, expected) : Array.isArray(expected) && equal(actual[0], expected[0]) && equal(actual[1], expected[1]);
  }
  function times(param, host) {
    const list = method(param, "getKeyframeListAsTickTimes")();
    if (!Array.isArray(list)) unavailable("Premiere keyframe list");
    host.validateCollectionCount(list.length);
    const result = list.map((time) => ({ time, sourceTicks: ticks(property(time, "ticks")) }));
    if (new Set(result.map((k) => k.sourceTicks)).size !== list.length) unavailable("Distinct Premiere keyframe times");
    return result.sort((a, b) => BigInt(a.sourceTicks) < BigInt(b.sourceTicks) ? -1 : 1);
  }
  async function readFrames(param, info, host, constants) {
    const frames = [];
    for (const { time, sourceTicks } of times(param, host)) {
      if (!info.isTimeVarying) unavailable("Premiere static parameter with stored keys");
      const sample = await method(param, "getValueAtTime")(time);
      const { value } = unwrapParamStartValue(sample);
      if (!validValue(info.valueType, value)) unavailable("Premiere keyframe value");
      let interpolation = null;
      if (info.valueType === "number") {
        const ptr = method(param, "getKeyframePtr")(time);
        if (property(property(ptr, "position"), "ticks") !== sourceTicks) unavailable("Premiere keyframe position");
        const mode = await method(ptr, "getTemporalInterpolationMode")();
        if (typeof mode !== "number") unavailable("Premiere temporal interpolation mode");
        interpolation = modes.find((name) => property(constants, name.toUpperCase()) === mode) ?? null;
      }
      frames.push({ sourceTicks, value, interpolation });
    }
    return frames;
  }
  async function readParameter(clip, spec, write, host, constants) {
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
    if (write && (!entry.matchName || spec.expectedMatchName !== entry.matchName || typeof property(param, "displayName") !== "string" || spec.expectedParamDisplayName !== info.displayName)) {
      host.clipIdentityStale("Premiere keyframe component or parameter changed");
    }
    if (info.areKeyframesSupported !== true || info.isTimeVarying === null || info.valueType !== "number" && info.valueType !== "point") {
      unavailable("Premiere keyframe support for this parameter (number or PointF required)");
    }
    const frames = await readFrames(param, info, host, constants);
    const data = {
      component: entry,
      parameter: info,
      isTimeVarying: info.isTimeVarying,
      keyframes: frames,
      timeSpace: "source",
      interpolationVerified: info.valueType === "number" && frames.every((f) => f.interpolation !== null)
    };
    return { chain, count, component, stable, param, data };
  }
  function checkUnderLock(state, host) {
    const { chain, count, component, stable, param, data } = state;
    const current = readComponentAt(chain, data.component.index);
    const name = readSyncString(current, "matchName", "getMatchName");
    const currentParam = method(current, "getParam")(data.parameter.index);
    if (readChainCount(chain, host) !== count || current !== component && (stable || name !== data.component.matchName) || name !== void 0 && name !== data.component.matchName || property(currentParam, "displayName") !== data.parameter.displayName || method(param, "isTimeVarying")() !== data.isTimeVarying) {
      host.clipIdentityStale("Premiere keyframe target changed before transaction");
    }
    const list = times(param, host);
    if (list.length !== data.keyframes.length || list.some((k, i) => k.sourceTicks !== data.keyframes[i].sourceTicks)) {
      host.clipIdentityStale("Premiere keyframe times changed before transaction");
    }
  }
  async function plan(state, spec, remove, host, constants) {
    const { data, param } = state;
    const expected = new Map(data.keyframes.map((frame) => [frame.sourceTicks, frame]));
    const actions = [];
    const ppro = host.premiereModule();
    const toggle = remove ? spec.disableTimeVarying : spec.enableTimeVarying;
    if (toggle !== void 0 && typeof toggle !== "boolean") unavailable("Boolean time-varying option");
    const varying = remove ? data.isTimeVarying && !toggle : true;
    if (!remove && !data.isTimeVarying) {
      if (!toggle) unavailable("Explicit enableTimeVarying for a static parameter");
      const enable = method(param, "createSetTimeVaryingAction");
      actions.push(() => enable(true));
    }
    const range = remove ? spec.sourceRange : spec.clearRange;
    const deleting = /* @__PURE__ */ new Set();
    if (remove && range === void 0 === (spec.sourceTicks === void 0)) {
      unavailable("Exactly one of sourceTicks or sourceRange");
    }
    if (range !== void 0) {
      if (!Array.isArray(range) || range.length !== 2) unavailable("Premiere source tick range");
      const [start, end] = range.map((t) => BigInt(ticks(t)));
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
    const nativeTime = (sourceTicks) => {
      const time = host.premiereTickTime({ ticks: sourceTicks });
      if (property(time, "ticks") !== sourceTicks) unavailable("Exact source tick time");
      return time;
    };
    let unverifiedMode = false;
    if (!remove) {
      if (!Array.isArray(spec.keyframes) || !spec.keyframes.length) unavailable("Non-empty Premiere keyframe batch");
      host.validateCollectionCount(spec.keyframes.length);
      const seen = /* @__PURE__ */ new Set();
      for (const item of spec.keyframes) {
        fields(item, ["sourceTicks", "value", "interpolation"]);
        const t = ticks(item.sourceTicks);
        if (seen.has(t)) unavailable("Distinct Premiere source ticks");
        seen.add(t);
        const prior = expected.get(t);
        const { value, interpolation } = item;
        if (value === void 0 && (!prior || interpolation === void 0)) unavailable("Value for a new keyframe");
        if (interpolation !== void 0 && (typeof interpolation !== "string" || !modes.includes(interpolation))) {
          unavailable("Premiere interpolation (linear, hold or bezier)");
        }
        if (!prior && interpolation === "hold" && spec.keyframes.length > 1) {
          unavailable("Premiere HOLD on a new key in a multi-key batch");
        }
        const time = nativeTime(t);
        deleting.delete(t);
        let changedValue = false;
        let targetInterpolation = interpolation;
        let detachedMode = false;
        if (value !== void 0) {
          if (!validValue(data.parameter.valueType, value)) unavailable("Premiere keyframe value type");
          if (data.component.matchName?.startsWith("Internal Volume ") && data.parameter.index === 1 && typeof value === "number" && (value < 0 || value > 1)) unavailable("Premiere Volume level in [0, 1]");
          changedValue = !prior || !sameValue(prior.value, value);
          targetInterpolation = interpolation ?? (prior && changedValue ? prior.interpolation ?? void 0 : void 0);
          const newHold = !prior && interpolation === "hold";
          detachedMode = newHold || changedValue && data.parameter.valueType === "number" && targetInterpolation !== void 0;
          if (changedValue) {
            if (prior && interpolation === void 0 && prior.interpolation === null) {
              unavailable("Premiere interpolation for value-only update on an existing key with unreadable mode");
            }
            const create = method(param, "createKeyframe");
            const add = method(param, "createAddKeyframeAction");
            let input = value;
            if (Array.isArray(value)) {
              const PointF = property(ppro, "PointF");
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
              const frame = makeFrame();
              const mode = property(constants, targetInterpolation.toUpperCase());
              if (typeof mode !== "number" || await method(frame, "setTemporalInterpolationMode")(mode) !== true || await method(frame, "getTemporalInterpolationMode")() !== mode || property(frame.position, "ticks") !== t) {
                unavailable("Premiere detached " + targetInterpolation.toUpperCase() + " keyframe");
              }
              actions.push(() => add(frame));
            } else {
              actions.push(() => add(makeFrame()));
            }
          }
        }
        if (!detachedMode && targetInterpolation !== void 0 && (changedValue || targetInterpolation !== prior?.interpolation)) {
          const mode = property(constants, targetInterpolation.toUpperCase());
          if (typeof mode !== "number") unavailable("Premiere InterpolationMode");
          const set = method(param, "createSetInterpolationAtKeyframeAction");
          actions.push(() => set(time, mode, true));
          if (data.parameter.valueType === "point") unverifiedMode = true;
        }
        expected.set(t, { sourceTicks: t, value: value ?? prior.value, interpolation: interpolation ?? prior?.interpolation ?? null });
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
    const matches = (after) => !unverifiedMode && after.count === state.count && after.data.parameter.valueType === data.parameter.valueType && after.data.isTimeVarying === varying && after.data.keyframes.length === expected.size && after.data.keyframes.every((frame) => {
      const wanted = expected.get(frame.sourceTicks);
      return wanted && sameValue(frame.value, wanted.value) && (wanted.interpolation === null || frame.interpolation === wanted.interpolation);
    });
    return { actions, matches };
  }
  async function dispatchKeyframeRequest(request, host) {
    const remove = request.method === "remove";
    const write = request.method !== "list";
    if (write && !remove && request.method !== "set") methodNotFound(request.namespace, request.method);
    const [sequenceId2, ref, spec, scope] = request.args ?? [];
    const allowed = ["componentIndex", "paramIndex"];
    if (write) allowed.push("expectedMatchName", "expectedParamDisplayName", ...remove ? ["sourceTicks", "sourceRange", "disableTimeVarying"] : ["keyframes", "clearRange", "enableTimeVarying"]);
    fields(spec, allowed);
    if (request.args?.length !== 4 || !isObject(ref) || Array.isArray(ref)) unavailable("Premiere clip snapshot");
    const id = host.editId(sequenceId2);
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
        if (target.mediaType !== initial.target.mediaType || target.trackIndex !== initial.target.trackIndex || target.clipIndex !== initial.target.clipIndex) host.clipIdentityStale("Premiere keyframe clip moved");
        const state2 = await readParameter(target.clip, spec, write, host, constants);
        const locked = host.booleanValue(await host.readValue(target.track, "isLocked", "locked")) ?? null;
        const projectIdentity = await host.checkProjectScope(project, scope);
        return {
          state: state2,
          guard: { project, projectIdentity, sequence: seq, sequenceIds: host.sequenceIdentityStrings(seq), ...current },
          result: { clip: current.snapshot, trackLocked: locked, ...state2.data }
        };
      };
      const { state, guard, result } = await read();
      if (!write) return result;
      if (result.trackLocked) unavailable("Premiere keyframes on a locked track");
      const { actions, matches } = await plan(state, spec, remove, host, constants);
      if (!actions.length) return { ...result, committed: false, editCommitted: false, readbackConfirmed: true };
      const command = asString(request.options?.commandName) ?? (remove ? "Remove clip keyframes" : "Set clip keyframes");
      let created = 0;
      await host.executeProjectActions(project, actions.map((make) => () => {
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
        return {
          ...receipt,
          ...after.result,
          readbackConfirmed: false,
          readbackWarnings: ["Keyframe values, times or interpolation could not be confirmed. Inspect before editing."]
        };
      } catch (error) {
        return { ...receipt, readbackConfirmed: false, readbackWarnings: ["Readback failed after commit: " + host.errorMessage(error)] };
      }
    });
  }

  // bridges/uxp/premiere/src/video-transitions.ts
  function method2(receiver, name) {
    const fn = property(receiver, name);
    if (typeof fn !== "function") unavailable(`Premiere ${name}`);
    return fn.bind(receiver);
  }
  async function videoTransitionMatchNames(ppro) {
    const names = await method2(property(ppro, "TransitionFactory"), "getVideoTransitionMatchNames")();
    if (!Array.isArray(names) || !names.every((name) => typeof name === "string" && name.trim())) {
      unavailable("Premiere video transition match names");
    }
    return names;
  }
  async function transitionCount(track, constants, host) {
    const type = property(property(constants, "TrackItemType"), "TRANSITION");
    if (type == null) unavailable("Premiere TrackItemType.TRANSITION");
    const entries = await method2(track, "getTrackItems")(type, false);
    if (!Array.isArray(entries)) unavailable("Premiere transition array");
    return (await host.collectionItems(entries, true)).length;
  }
  function clipSpan(snapshot, host) {
    const start = host.clipTickCount(snapshot.start);
    const end = host.clipTickCount(snapshot.end);
    if (start === void 0 || end === void 0 || start < 0n || end <= start) {
      unavailable("Premiere video clip boundaries");
    }
    return { start, end };
  }
  async function prepareAdd(ppro, payload, atStart, sequence, initial, host) {
    const { matchName, durationFrames, forceSingleSided, alignment } = payload;
    if (durationFrames !== void 0 && (typeof durationFrames !== "number" || !Number.isSafeInteger(durationFrames) || durationFrames <= 0)) {
      unavailable("Premiere transition durationFrames (positive integer required)");
    }
    if (forceSingleSided !== void 0 && typeof forceSingleSided !== "boolean") {
      unavailable("Premiere transition forceSingleSided (boolean required)");
    }
    if (alignment !== void 0 && (typeof alignment !== "number" || !Number.isFinite(alignment) || alignment < 0 || alignment > 1)) {
      unavailable("Premiere transition alignment");
    }
    if (typeof matchName !== "string" || !(await videoTransitionMatchNames(ppro)).includes(matchName)) {
      unavailable("Premiere video transition matchName");
    }
    const { target, snapshot } = initial;
    const { start, end } = clipSpan(snapshot, host);
    if (typeof property(sequence, "getTimebase") !== "function" && property(sequence, "timebase") == null) {
      unavailable("Premiere sequence timebase");
    }
    const frame = await host.clipSnapTolerance(sequence);
    const ticks2 = durationFrames === void 0 ? void 0 : BigInt(durationFrames) * frame;
    if (frame <= 0n || (atStart ? start : end) % frame !== 0n || ticks2 !== void 0 && ticks2 > end - start) {
      unavailable("Premiere transition duration or frame boundary");
    }
    let neighbor;
    if (!forceSingleSided) {
      const index2 = target.clipIndex + (atStart ? -1 : 1);
      const adjacent = (await host.trackClipObjects(target.track))[index2];
      if (!adjacent) unavailable("Premiere shared cut (use forceSingleSided for an isolated edge)");
      neighbor = await host.serializeClip(adjacent, sequence, "video", target.trackIndex, index2);
      const other = clipSpan(neighbor, host);
      if ((atStart ? other.end !== start : other.start !== end) || ticks2 !== void 0 && ticks2 > other.end - other.start) {
        unavailable("Premiere shared cut (requires touching clips long enough for the transition)");
      }
    }
    const factory = property(ppro, "TransitionFactory");
    const transition = await method2(factory, "createVideoTransition")(matchName);
    if (!transition) unavailable("Premiere video transition");
    const options = method2(ppro, "AddTransitionOptions")();
    method2(options, "setApplyToStart")(atStart);
    if (forceSingleSided !== void 0) method2(options, "setForceSingleSided")(forceSingleSided);
    if (ticks2 !== void 0) method2(options, "setDuration")(host.premiereTickTime({ ticks: ticks2.toString() }));
    if (alignment !== void 0) method2(options, "setTransitionAlignment")(alignment);
    const verifyOptions = () => {
      if (property(options, "applyToStart") !== atStart || forceSingleSided !== void 0 && property(options, "forceSingleSided") !== forceSingleSided || ticks2 !== void 0 && property(property(options, "duration"), "ticks") !== ticks2.toString() || alignment !== void 0 && property(options, "transitionAlignment") !== alignment) {
        unavailable("Premiere transition options do not match the requested edge, duration or alignment");
      }
    };
    return { transition, options, neighbor, frame, verifyOptions };
  }
  async function editVideoTransition(request, host) {
    return host.withProjectEditLock(request, async (project, checkDeadline) => {
      const [sequenceId2, ref, payload, scope] = request.args ?? [];
      const remove = request.method === "removeVideo";
      const fields2 = remove ? ["position"] : ["position", "matchName", "durationFrames", "forceSingleSided", "alignment"];
      if (request.args?.length !== 4 || !isObject(payload) || Array.isArray(payload) || Object.keys(payload).some((key) => !fields2.includes(key)) || payload.position !== "start" && payload.position !== "end") {
        unavailable("Premiere transition settings (position must be start or end)");
      }
      const atStart = payload.position === "start";
      const ppro = host.premiereModule();
      const constants = property(ppro, "Constants");
      await host.checkProjectScope(project, scope);
      const id = host.editId(sequenceId2);
      const sequence = (await host.sequenceIndex(project)).get(id);
      if (!sequence) host.clipIdentityStale("Premiere sequence ID not found");
      const initial = await host.resolveClipTarget(sequence, ref);
      if (initial.target.mediaType !== "video") unavailable("Premiere video transition on a non-video clip");
      if (remove) clipSpan(initial.snapshot, host);
      const add = remove ? void 0 : await prepareAdd(ppro, payload, atStart, sequence, initial, host);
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
        const adjacent = neighbor.target;
        const span = clipSpan(clip.snapshot, host);
        const other = clipSpan(neighbor.snapshot, host);
        if (adjacent.mediaType !== "video" || adjacent.trackIndex !== target.trackIndex || adjacent.clipIndex !== target.clipIndex + (atStart ? -1 : 1) || (atStart ? other.end !== span.start : other.start !== span.end)) {
          host.clipIdentityStale("Premiere neighboring clip moved away from the requested cut");
        }
      }
      if ((await host.serializeTrack(target.track, target.trackIndex, "video")).isLocked === true) {
        unavailable("Premiere video transition on a locked track");
      }
      const before = await transitionCount(target.track, constants, host);
      if (remove && before === 0) unavailable("Premiere track has no video transitions");
      const create = method2(target.clip, remove ? "createRemoveVideoTransitionAction" : "createAddVideoTransitionAction");
      const projectIdentity = await host.checkProjectScope(project, scope);
      const guard = { project, projectIdentity, sequence: current, sequenceIds: host.sequenceIdentityStrings(current) };
      const command = asString(request.options?.commandName) ?? (remove ? "Remove video transition" : "Add video transition");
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
      let after = null;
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
        committed: true,
        editCommitted: true,
        readbackDetailAvailable: false,
        readbackConfirmed: false,
        readbackWarnings: warnings,
        trackIndex: target.trackIndex,
        trackTransitionCountBefore: before,
        trackTransitionCountAfter: after
      };
    });
  }

  // bridges/uxp/premiere/src/host.ts
  var COLLECTION_LIMIT = 1e4;
  var TICKS_PER_SECOND = 254016e6;
  var projectEditTail = Promise.resolve();
  var editRequestCounter = 0;
  var nextProjectObjectId = 0;
  var projectObjectIds = /* @__PURE__ */ new WeakMap();
  var taintedProjectItemsByKey = /* @__PURE__ */ new Map();
  var taintedProjectItemsByRef = /* @__PURE__ */ new WeakMap();
  async function withProjectEditLock(request, fn) {
    const deadline = Date.now() + (request.options?.timeoutMs ?? 3e4);
    const checkDeadline = () => {
      if (Date.now() >= deadline) throw new BridgeRpcError(ERROR_CODES.ERROR_TIMEOUT, "Premiere edit expired before writing");
    };
    const previous = projectEditTail;
    let release;
    const slot = new Promise((resolve) => {
      release = resolve;
    });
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
  var domRuntime = new DomRuntime({
    roots(name) {
      if (name === "app" || name === "module" || name === "premierepro") return premiereModule();
      if (name === "uxp") return uxpModule();
      return void 0;
    }
  });
  var premiereAdapter = {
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
    async dispatch(request) {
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
  var videoTransitionHost = {
    premiereModule,
    withProjectEditLock,
    checkProjectScope,
    editId,
    sequenceIndex,
    sequenceIdentityStrings,
    resolveClipTarget,
    revalidateClipBeforeLock,
    verifyClipWriteUnderLock,
    executeProjectActions,
    clipIdentityStale,
    clipTickCount,
    clipSnapTolerance,
    premiereTickTime,
    trackClipObjects,
    serializeClip,
    serializeTrack,
    collectionItems,
    syncReadValue,
    booleanValue
  };
  function premiereModule() {
    return optionalRequire("premierepro") ?? globalThis.premierepro ?? {};
  }
  function uxpModule() {
    return optionalRequire("uxp") ?? globalThis.uxp ?? {};
  }
  function premiereVersion() {
    const premiere = premiereModule();
    const host = property(uxpModule(), "host");
    return asString(property(premiere, "version")) ?? asString(property(host, "version")) ?? "unknown";
  }
  async function activeProject() {
    const premiere = premiereModule();
    const projectApi = property(premiere, "Project");
    const getActiveProject = property(projectApi, "getActiveProject") ?? property(projectApi, "getActive");
    if (getActiveProject) return await maybePromise(getActiveProject.call(projectApi));
    return property(premiere, "project") ?? property(property(premiere, "app"), "project");
  }
  async function projectSequences(project, read = collectionItems) {
    if (!project) return [];
    const getSequences = property(project, "getSequences");
    if (getSequences) return await read(await maybePromise(getSequences.call(project)), true);
    const sequences = property(project, "sequences") ?? property(project, "sequenceCollection");
    return await read(sequences, true);
  }
  async function checkActiveProjectIdentity(project, action) {
    const before = await readProjectIdentity(project);
    const current = await activeProject();
    if (!current || current !== project && (await readProjectIdentity(current)).key !== before.key) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, `Active Premiere project changed before ${action}`);
    }
    return before;
  }
  async function checkSaveTarget(project) {
    return await checkActiveProjectIdentity(project, "save");
  }
  async function saveProject(request) {
    return await withProjectEditLock(request, async (project, checkDeadline) => {
      const save = property(project, "save");
      if (!save) unavailable("Premiere project save");
      const beforeId = await checkSaveTarget(project);
      checkDeadline();
      if (await maybePromise(save.call(project)) === false) unavailable("Premiere project save failed");
      const afterId = await readProjectIdentity(project);
      propagateProjectTaints(beforeId.key, afterId.key);
      return serializeProject(project);
    });
  }
  async function saveProjectAs(request) {
    return await withProjectEditLock(request, async (project, checkDeadline) => {
      const path = asString(request.args?.[0]);
      const saveAs = property(project, "saveAs");
      if (!path || !saveAs) unavailable("Premiere project saveAs");
      const beforeId = await checkSaveTarget(project);
      checkDeadline();
      if (await maybePromise(saveAs.call(project, path)) === false) unavailable("Premiere project saveAs failed");
      const afterId = await readProjectIdentity(project);
      propagateProjectTaints(beforeId.key, afterId.key);
      const targetPath = normalizeProjectPath(path);
      if (targetPath) {
        const effectiveGuid = afterId.guid ?? beforeId.guid;
        const requestedKey = effectiveGuid ? `proj:guid:${effectiveGuid}|path:${targetPath}` : `proj:path:${targetPath}`;
        propagateProjectTaints(beforeId.key, requestedKey);
      }
      return serializeProject(project);
    });
  }
  async function openProject(request) {
    const premiere = premiereModule();
    const payload = isObject(request.args?.[0]) ? request.args?.[0] : { path: request.args?.[0] };
    const path = asString(property(payload, "path"));
    if (!path) unavailable("Premiere project path");
    const projectApi = property(premiere, "Project");
    const open = property(projectApi, "open");
    if (!open) unavailable("Premiere Project.open");
    const Options = property(premiere, "OpenProjectOptions");
    const flag = (camel, snake, fallback) => booleanValue(property(payload, camel) ?? property(payload, snake)) ?? fallback;
    let options;
    if (Options) {
      options = new Options();
      const settings = [
        ["setShowLocateFileDialog", flag("showLocateFileDialog", "show_locate_file_dialog", false)],
        ["setShowWarningDialog", flag("showWarningDialog", "show_warning_dialog", false)],
        ["setShowConvertProjectDialog", flag("showConvertProjectDialog", "show_convert_project_dialog", false)],
        ["setAddToMRUList", flag("addToMRUList", "add_to_mru_list", true)]
      ];
      for (const [setter, value] of settings) property(options, setter)?.call(options, value);
    }
    const project = await maybePromise(options === void 0 ? open.call(projectApi, path) : open.call(projectApi, path, options));
    if (!project) unavailable("Premiere Project.open failed");
    return serializeProject(project);
  }
  async function changeProjectItemMediaPath(request) {
    const item = await requireProjectItem(request.args?.[0]);
    const payload = isObject(request.args?.[1]) ? request.args?.[1] : { path: request.args?.[1] };
    const path = asString(property(payload, "path") ?? property(payload, "mediaPath") ?? property(payload, "media_path"));
    if (!path) unavailable("Premiere media path");
    const clip = await castProjectItem(item, "ClipProjectItem");
    if (!clip) unavailable("Premiere clip project item");
    const canChange = property(clip, "canChangeMediaPath");
    if (canChange && await maybePromise(canChange.call(clip)) === false) unavailable("Premiere cannot change this item's media path");
    const change = property(clip, "changeMediaFilePath");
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
  async function createSequence(request) {
    const project = await activeProject();
    const payload = isObject(request.args?.[0]) ? request.args?.[0] : { name: request.args?.[0] };
    const name = asString(property(payload, "name"));
    const presetPath = asString(property(payload, "presetPath") ?? property(payload, "preset_path"));
    if (!name) unavailable("Premiere sequence name");
    const createWithPreset = property(project, "createSequenceWithPresetPath");
    const create = property(project, "createSequence");
    if (presetPath && createWithPreset) return serializeSequence(await maybePromise(createWithPreset.call(project, name, presetPath)));
    if (!create) unavailable("Premiere project.createSequence");
    const created = presetPath ? create.call(project, name, presetPath) : create.call(project, name);
    return serializeSequence(await maybePromise(created));
  }
  function editId(value) {
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_UNAVAILABLE, "Premiere edit requires a stable ID");
  }
  async function checkProjectScope(project, scope) {
    const actual = await checkActiveProjectIdentity(project, "project edit");
    const guid = property(scope, "guid");
    const path = property(scope, "path");
    if (!guid && !path || guid !== void 0 && (!guid || guid !== actual.guid) || path !== void 0 && (!actual.path || !sameExpectedProjectPath(path, actual.path))) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Premiere project GUID or path does not match");
    }
    return actual;
  }
  async function sequenceIndex(project, read = collectionItems) {
    const result = /* @__PURE__ */ new Map();
    for (const sequence of await projectSequences(project, read)) {
      const id = editId(sequenceId(sequence));
      if (result.has(id)) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_AMBIGUOUS, "Duplicate Premiere sequence ID");
      result.set(id, sequence);
    }
    return result;
  }
  async function projectItemIndex(project, read = collectionItems) {
    const result = /* @__PURE__ */ new Map();
    const queue = [{ item: await rootProjectItem(project) }];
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
  async function scanCollection(value) {
    const raw = await maybePromise(value);
    const items = await collectionItems(raw, true);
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
  async function requireUnusedItem(sequences, items, itemId, exceptSequence) {
    const owners = /* @__PURE__ */ new Map();
    for (const [id, sequence] of sequences) {
      const linked = editId(await projectItemId(await readValue(sequence, "getProjectItem")));
      if (owners.has(linked) || !items.get(linked)?.parent || linked === itemId !== (id === exceptSequence)) {
        throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Conflicting Premiere sequence project item");
      }
      owners.set(linked, id);
    }
    for (const [key, { item, parent }] of items) {
      if (!parent) continue;
      const clip = await castProjectItem(item, "ClipProjectItem") ?? item;
      const isSequence = await readValue(clip, "isSequence");
      const owner = owners.get(key);
      if (isSequence === void 0 && owner === void 0 && await castProjectItem(item, "FolderItem")) continue;
      if (typeof isSequence !== "boolean" || isSequence !== (owner !== void 0)) {
        unavailable("Complete Premiere sequence list");
      }
      if (isSequence && property(clip, "getSequence") && editId(sequenceId(await readValue(clip, "getSequence"))) !== owner) {
        throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Conflicting Premiere sequence identity");
      }
    }
    let scanned = 0;
    for (const [id, sequence] of sequences) {
      if (id === exceptSequence) continue;
      for (const media of ["video", "audio"]) {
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
  async function openSequence(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const id = editId(request.args?.[0]);
      const sequence = (await sequenceIndex(project)).get(id);
      if (!sequence) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequence ID not found");
      const open = property(project, "openSequence");
      const activate = property(project, "setActiveSequence");
      if (!open) unavailable("Premiere project.openSequence");
      await checkActiveProjectIdentity(project, "open sequence");
      checkDeadline();
      if (await maybePromise(open.call(project, sequence)) !== true) unavailable("Premiere openSequence failed");
      let active = await activeSequence(project);
      if (sequenceId(active)?.toString() !== id && activate) {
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
  async function deleteSequence(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const id = editId(request.args?.[0]);
      const scope = request.args?.[1];
      await checkProjectScope(project, scope);
      const remove = property(project, "deleteSequence");
      if (!remove) unavailable("Premiere project.deleteSequence");
      const sequences = await sequenceIndex(project, scanCollection);
      const sequence = sequences.get(id);
      if (!sequence) throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequence ID not found");
      const snapshot = await serializeSequence(sequence);
      const itemId = editId(await projectItemId(await readValue(sequence, "getProjectItem")));
      const items = await projectItemIndex(project, scanCollection);
      await requireUnusedItem(sequences, items, itemId, id);
      const current = await sequenceIndex(project, scanCollection);
      const target = current.get(id);
      if (current.size !== sequences.size || [...sequences.keys()].some((key) => !current.has(key)) || editId(await projectItemId(await readValue(target, "getProjectItem"))) !== itemId) {
        throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, "Premiere sequences changed during reference scan");
      }
      await checkProjectScope(project, scope);
      checkDeadline();
      if (await maybePromise(remove.call(project, target)) !== true) unavailable("Premiere deleteSequence failed");
      try {
        const remaining = await sequenceIndex(project, scanCollection);
        await checkProjectScope(project, scope);
        if (remaining.size !== sequences.size - 1 || remaining.has(id) || [...remaining.keys()].some((key) => !sequences.has(key))) {
          throw new Error("Unexpected sequence list after deleteSequence");
        }
        return { deleted: true, sequence: snapshot, readbackConfirmed: true };
      } catch (error) {
        return { deleted: false, sequence: snapshot, hostAccepted: true, readbackConfirmed: false, readbackWarnings: [errorMessage(error)] };
      }
    });
  }
  async function editProjectItem(request, overwrite) {
    const requestSeq = ++editRequestCounter;
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const sequence = await requireSequence(request.args?.[0], project);
      const payload = isObject(request.args?.[1]) ? request.args?.[1] : {};
      const item = await requireProjectItem(property(payload, "projectItem") ?? property(payload, "project_item"), project);
      const time = premiereTickTime(property(payload, "time") ?? 0);
      const videoTrack = asNumber(property(payload, "videoTrack") ?? property(payload, "video_track")) ?? 0;
      const audioTrack = asNumber(property(payload, "audioTrack") ?? property(payload, "audio_track")) ?? 0;
      const sourceIn = optionalTickTime(firstDefined(payload, "sourceIn", "source_in", "inPoint", "in_point"));
      const sourceOut = optionalTickTime(firstDefined(payload, "sourceOut", "source_out", "outPoint", "out_point"));
      const scaleToFrameSize = booleanValue(firstDefined(payload, "scaleToFrameSize", "scale_to_frame_size")) === true;
      const premiere = premiereModule();
      const editorType = property(premiere, "SequenceEditor");
      const getEditor = property(editorType, "getEditor");
      const editor = getEditor ? getEditor.call(editorType, sequence) : null;
      const method3 = property(editor, overwrite ? "createOverwriteItemAction" : "createInsertProjectItemAction");
      if (!method3) unavailable(`Premiere SequenceEditor ${overwrite ? "overwrite" : "insert"}`);
      const createEdit = () => overwrite ? method3.call(editor, item, time, videoTrack, audioTrack) : method3.call(editor, item, time, videoTrack, audioTrack, booleanValue(property(payload, "limitShift") ?? property(payload, "limit_shift")) ?? false);
      const ranged = sourceIn !== void 0 || sourceOut !== void 0;
      const lookup = await projectItemTaintLookup(project, item);
      await assertProjectItemNotTainted(item, lookup, requestSeq, premiere);
      if (!ranged && !scaleToFrameSize) {
        const command = asString(request.options?.commandName) ?? (overwrite ? "Overwrite project item" : "Insert project item");
        await executeProjectActions(project, [createEdit], command, checkDeadline);
        const readback2 = await readBackAfterEdit(sequence, item);
        return { edited: true, mode: overwrite ? "overwrite" : "insert", ...readback2 };
      }
      const clipItem = await castProjectItem(item, "ClipProjectItem");
      if (!clipItem) unavailable("Premiere ClipProjectItem (source range / scale to frame size need a media clip)");
      const setInOut = property(clipItem, "createSetInOutPointsAction");
      const setInPoint = property(clipItem, "createSetInPointAction");
      const setOutPoint = property(clipItem, "createSetOutPointAction");
      const clearInOut = property(clipItem, "createClearInOutPointsAction");
      const setScale = property(clipItem, "createSetScaleToFrameSizeAction");
      if (ranged && !setInOut) unavailable("Premiere ClipProjectItem.createSetInOutPointsAction");
      if (scaleToFrameSize && !setScale) unavailable("Premiere ClipProjectItem.createSetScaleToFrameSizeAction");
      const commandName = asString(request.options?.commandName) ?? (overwrite ? "Overwrite project item range" : "Insert project item range");
      let previousIn = { kind: "unset" };
      let previousOut = { kind: "unset" };
      let rangeIn = sourceIn;
      let rangeOut = sourceOut;
      const restoreActions = [];
      if (ranged) {
        const currentMarks = await readItemMarkStates(clipItem, premiere);
        previousIn = currentMarks.inState;
        previousOut = currentMarks.outState;
        const bothSet = previousIn.kind === "set" && previousOut.kind === "set";
        const bothUnset = previousIn.kind === "unset" && previousOut.kind === "unset";
        const singleIn = previousIn.kind === "set" && previousOut.kind === "unset";
        const singleOut = previousIn.kind === "unset" && previousOut.kind === "set";
        let timeInvalid;
        let hasTimeInvalid = false;
        if (singleIn || singleOut) {
          timeInvalid = property(property(premiere, "TickTime"), "TIME_INVALID");
          hasTimeInvalid = timeInvalid !== void 0 && timeInvalid !== null;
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
        if (rangeIn === void 0 || rangeOut === void 0) {
          const bounds = await mediaBounds(clipItem);
          if (rangeIn === void 0) rangeIn = bounds?.start;
          if (rangeOut === void 0) rangeOut = bounds?.end;
          if (rangeIn === void 0 || rangeOut === void 0) unavailable("Premiere media start/duration (give both sourceIn and sourceOut)");
        }
        const order = compareTickTimes(rangeIn, rangeOut);
        if (order === void 0) unavailable("Premiere source range (cannot compare sourceIn and sourceOut)");
        if (order >= 0) unavailable("Premiere source range (sourceIn must be less than sourceOut)");
        if (bothSet && previousIn.kind === "set" && previousOut.kind === "set") {
          const savedIn = previousIn.value;
          const savedOut = previousOut.value;
          restoreActions.push(() => setInOut.call(clipItem, savedIn, savedOut));
        } else if (bothUnset) {
          restoreActions.push(() => clearInOut.call(clipItem));
        } else if (singleIn && previousIn.kind === "set") {
          const savedIn = previousIn.value;
          if (hasTimeInvalid) {
            restoreActions.push(() => setInOut.call(clipItem, savedIn, timeInvalid));
          } else {
            restoreActions.push(() => clearInOut.call(clipItem));
            restoreActions.push(() => setInPoint.call(clipItem, savedIn));
          }
        } else if (previousOut.kind === "set") {
          const savedOut = previousOut.value;
          if (hasTimeInvalid) {
            restoreActions.push(() => setInOut.call(clipItem, timeInvalid, savedOut));
          } else {
            restoreActions.push(() => clearInOut.call(clipItem));
            restoreActions.push(() => setOutPoint.call(clipItem, savedOut));
          }
        }
      }
      const prepare = [];
      if (scaleToFrameSize) prepare.push(() => setScale.call(clipItem));
      if (ranged) prepare.push(() => setInOut.call(clipItem, rangeIn, rangeOut));
      await executeProjectActions(project, prepare, commandName, checkDeadline);
      try {
        await executeProjectActions(project, ranged ? [createEdit, ...restoreActions] : [createEdit], commandName);
      } catch (error) {
        const notes = [];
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
        sourceIn: sourceIn === void 0 ? void 0 : serializeTime(sourceIn),
        sourceOut: sourceOut === void 0 ? void 0 : serializeTime(sourceOut),
        scaleToFrameSize,
        transactionsCommitted: 2,
        marksRestored: ranged,
        ...readback
      };
    });
  }
  function clipIdentityMismatch(message) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, message);
  }
  function clipIdentityStale(message) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_STALE, message);
  }
  function clipIdentityAmbiguous(message) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_AMBIGUOUS, message);
  }
  function clipIdentityUnavailable(message) {
    throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_UNAVAILABLE, message);
  }
  function aliasEntries(payload, names) {
    const entries = [];
    const seen = /* @__PURE__ */ new Set();
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const value = property(payload, name);
      if (value !== void 0 && value !== null) entries.push({ name, value });
    }
    return entries;
  }
  function sameScalarAlias(a, b) {
    if (a === b) return true;
    if (isObject(a) && isObject(b)) {
      try {
        return JSON.stringify(a) === JSON.stringify(b);
      } catch {
        return false;
      }
    }
    if (a === void 0 || a === null || b === void 0 || b === null) return false;
    return String(a) === String(b);
  }
  function sameCaseInsensitiveStringAlias(a, b) {
    return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
  }
  function sameTimeAlias(a, b) {
    const left = clipTickCount(a);
    const right = clipTickCount(b);
    return left !== void 0 && right !== void 0 && left === right;
  }
  function sameIntegerAlias(a, b) {
    const left = asNumber(a);
    const right = asNumber(b);
    return left !== void 0 && right !== void 0 && left === right;
  }
  function sameBooleanAlias(a, b) {
    const left = booleanValue(a);
    return left !== void 0 && left === booleanValue(b);
  }
  function agreeAliases(payload, names, label, same) {
    const entries = aliasEntries(payload, names);
    if (!entries.length) return void 0;
    for (let index2 = 1; index2 < entries.length; index2 += 1) {
      if (!same(entries[0].value, entries[index2].value)) {
        unavailable(`Premiere ${label}: conflicting values for ${entries[0].name} and ${entries[index2].name}`);
      }
    }
    return entries[0].value;
  }
  function clipScalarClaim(value, label) {
    if (value === void 0) return void 0;
    if (typeof value === "string" && value.length > 0) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    unavailable(label);
  }
  function clipNonNegativeIntegerClaim(value, label) {
    if (value === void 0) return void 0;
    const parsed = asNumber(value);
    if (parsed === void 0 || !Number.isInteger(parsed) || parsed < 0) unavailable(label);
    return parsed;
  }
  function clipInteger(value, label, fallback) {
    if (value === void 0) {
      if (fallback !== void 0) return fallback;
      unavailable(label);
    }
    const parsed = asNumber(value);
    if (parsed === void 0 || !Number.isInteger(parsed)) unavailable(label);
    return parsed;
  }
  function clipMediaTypeClaim(value) {
    if (value === void 0) return void 0;
    const text = asString(value)?.toLowerCase();
    if (text !== "video" && text !== "audio") unavailable("Premiere clip reference media type (video or audio)");
    return text;
  }
  function optionalBooleanField(payload, names, fallback, label) {
    const value = agreeAliases(payload, names, label, sameBooleanAlias);
    if (value === void 0) return fallback;
    const parsed = booleanValue(value);
    if (parsed === void 0) unavailable(label);
    return parsed;
  }
  function parseClipReference(ref) {
    if (typeof ref === "string" || typeof ref === "number" && Number.isFinite(ref)) {
      if (typeof ref === "string" && ref.length === 0) unavailable("Premiere clip id");
      return { id: ref, timeClaims: [] };
    }
    if (!isObject(ref) || Array.isArray(ref)) unavailable("Premiere clip reference");
    const idValue = firstDefined(ref, "id");
    let id;
    if (idValue !== void 0) {
      if (typeof idValue === "string" && idValue.length > 0) id = idValue;
      else if (typeof idValue === "number" && Number.isFinite(idValue)) id = idValue;
      else unavailable("Premiere clip id");
    }
    let idSource;
    const idSourceValue = agreeAliases(ref, ["idSource", "id_source"], "clip reference idSource", sameCaseInsensitiveStringAlias);
    if (idSourceValue !== void 0) {
      const parsed = asString(idSourceValue)?.toLowerCase();
      if (parsed !== "native" && parsed !== "derived") unavailable("Premiere clip idSource (native or derived)");
      idSource = parsed;
    }
    if (idSource !== void 0 && id === void 0) unavailable("Premiere clip idSource without a clip id");
    const nameValue = firstDefined(ref, "name");
    if (nameValue !== void 0 && typeof nameValue !== "string") unavailable("Premiere clip reference name");
    const mediaPathValue = agreeAliases(ref, ["mediaPath", "media_path"], "clip reference mediaPath", sameScalarAlias);
    if (mediaPathValue !== void 0 && typeof mediaPathValue !== "string") unavailable("Premiere clip reference mediaPath");
    const timeClaims = [];
    for (const [key, snake] of [
      ["start", "start"],
      ["end", "end"],
      ["inPoint", "in_point"],
      ["outPoint", "out_point"],
      ["duration", "duration"]
    ]) {
      const value = agreeAliases(ref, [key, snake], `clip reference ${key}`, sameTimeAlias);
      if (value !== void 0) timeClaims.push([key, value]);
    }
    return {
      id,
      idSource,
      projectItemId: clipScalarClaim(agreeAliases(ref, ["projectItemId", "project_item_id"], "clip reference projectItemId", sameScalarAlias), "Premiere clip projectItemId"),
      sequenceId: clipScalarClaim(agreeAliases(ref, ["sequenceId", "sequence_id", "parentSequenceId", "parent_sequence_id"], "clip reference sequenceId", sameScalarAlias), "Premiere clip sequenceId"),
      mediaType: clipMediaTypeClaim(agreeAliases(ref, ["mediaType", "media_type"], "clip reference mediaType", sameCaseInsensitiveStringAlias)),
      trackIndex: clipNonNegativeIntegerClaim(agreeAliases(ref, ["track", "trackIndex", "track_index"], "clip reference track", sameIntegerAlias), "Premiere clip reference track (non-negative integer)"),
      clipIndex: clipNonNegativeIntegerClaim(agreeAliases(ref, ["index", "clipIndex", "clip_index"], "clip reference index", sameIntegerAlias), "Premiere clip reference index (non-negative integer)"),
      name: nameValue,
      mediaPath: mediaPathValue,
      timeClaims
    };
  }
  function sequenceIdentityStrings(sequence) {
    const values = [
      property(sequence, "id"),
      property(sequence, "guid"),
      property(sequence, "sequenceId"),
      property(sequence, "sequenceID")
    ];
    const result = [];
    for (const value of values) {
      const serialized = serializeId(value);
      if (serialized !== void 0 && String(serialized).length > 0) result.push(String(serialized));
    }
    return result;
  }
  function parseDerivedClipLocator(id) {
    const parts = id.split("/");
    if (parts.length < 4) return void 0;
    const mediaText = parts[parts.length - 3].toLowerCase();
    if (mediaText !== "video" && mediaText !== "audio") return void 0;
    const trackText = parts[parts.length - 2];
    const clipText = parts[parts.length - 1];
    if (!/^\d+$/.test(trackText) || !/^\d+$/.test(clipText)) return void 0;
    const trackIndex = Number(trackText);
    const clipIndex = Number(clipText);
    if (!Number.isSafeInteger(trackIndex) || !Number.isSafeInteger(clipIndex)) return void 0;
    const sequenceId2 = parts.slice(0, parts.length - 3).join("/");
    if (!sequenceId2) return void 0;
    return { sequenceId: sequenceId2, mediaType: mediaText, trackIndex, clipIndex };
  }
  function clipTickCount(value) {
    if (typeof value === "number") {
      return Number.isFinite(value) ? BigInt(Math.round(value * TICKS_PER_SECOND)) : void 0;
    }
    if (typeof value === "string") return /^-?\d+$/.test(value) ? BigInt(value) : void 0;
    if (!isObject(value)) return void 0;
    const ticks2 = asString(property(value, "ticks"));
    if (ticks2 !== void 0 && /^-?\d+$/.test(ticks2)) return BigInt(ticks2);
    const seconds = asNumber(property(value, "seconds"));
    if (seconds !== void 0 && Number.isFinite(seconds)) return BigInt(Math.round(seconds * TICKS_PER_SECOND));
    return void 0;
  }
  function clipTimeTicks(value, label, allowNegative) {
    const ticks2 = clipTickCount(value);
    if (ticks2 === void 0) unavailable(`${label} (seconds or {ticks})`);
    if (!allowNegative && ticks2 < BigInt(0)) unavailable(`${label} (must not be negative)`);
    return ticks2;
  }
  async function clipAtPosition(sequence, mediaType, trackIndex, clipIndex) {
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
  async function findClipByNativeId(sequence, nativeId) {
    let found;
    for (const mediaType of ["video", "audio"]) {
      const tracks = await sequenceTracks(sequence, mediaType);
      for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
        const clips = await trackClipObjects(tracks[trackIndex]);
        for (let clipIndex = 0; clipIndex < clips.length; clipIndex += 1) {
          const clip = clips[clipIndex];
          const candidate = serializeId(property(clip, "id") ?? property(clip, "nodeId") ?? property(clip, "nodeID"));
          if (candidate === void 0 || String(candidate) !== nativeId) continue;
          if (found) clipIdentityAmbiguous(`Premiere clip id ${nativeId} matches more than one clip in the parent sequence`);
          found = { clip, track: tracks[trackIndex], mediaType, trackIndex, clipIndex };
        }
      }
    }
    if (!found) clipIdentityMismatch(`Premiere clip ${nativeId} was not found in the parent sequence`);
    return found;
  }
  async function resolveClipTarget(sequence, ref) {
    const claims = parseClipReference(ref);
    const sequenceIds = sequenceIdentityStrings(sequence);
    if (claims.sequenceId !== void 0 && !sequenceIds.includes(claims.sequenceId)) {
      clipIdentityMismatch(`Premiere clip reference belongs to sequence ${claims.sequenceId}, not the parent sequence`);
    }
    const idText = claims.id === void 0 ? void 0 : String(claims.id);
    let derived;
    if (idText !== void 0 && claims.idSource !== "native") derived = parseDerivedClipLocator(idText);
    if (claims.idSource === "derived" && !derived) {
      unavailable("Premiere clip reference id is not a derived clip locator");
    }
    const nativeReference = idText !== void 0 && !derived;
    if (!nativeReference) {
      const requiredClaims = ["start", "end", "inPoint", "outPoint"];
      const hasComparableRange = requiredClaims.every((key) => {
        const entry = claims.timeClaims.find(([name]) => name === key);
        return entry !== void 0 && clipTickCount(entry[1]) !== void 0;
      });
      const hasVerifiableFingerprint = claims.projectItemId !== void 0 && hasComparableRange;
      if (!hasVerifiableFingerprint) {
        clipIdentityUnavailable(
          "Premiere clip reference has no verifiable identity: a derived id or track/index locator is positional only; pass a serialized clip snapshot with projectItemId and comparable media inPoint/outPoint plus sequence start/end (or a native clip id)"
        );
      }
    }
    let target;
    if (derived) {
      if (!sequenceIds.includes(derived.sequenceId)) {
        clipIdentityMismatch(`Premiere clip ${idText} belongs to sequence ${derived.sequenceId}, not the parent sequence`);
      }
      target = await clipAtPosition(sequence, derived.mediaType, derived.trackIndex, derived.clipIndex);
    } else if (idText !== void 0) {
      target = await findClipByNativeId(sequence, idText);
    } else {
      if (claims.mediaType === void 0 || claims.trackIndex === void 0 || claims.clipIndex === void 0) {
        unavailable("Premiere clip reference (give a clip id or mediaType, track and index)");
      }
      target = await clipAtPosition(sequence, claims.mediaType, claims.trackIndex, claims.clipIndex);
    }
    if (claims.mediaType !== void 0 && claims.mediaType !== target.mediaType) {
      clipIdentityMismatch(`Premiere clip media type ${claims.mediaType} does not match the referenced clip`);
    }
    if (claims.trackIndex !== void 0 && claims.trackIndex !== target.trackIndex) {
      clipIdentityMismatch(`Premiere clip track ${claims.trackIndex} does not match the referenced clip`);
    }
    if (claims.clipIndex !== void 0 && claims.clipIndex !== target.clipIndex) {
      clipIdentityMismatch(`Premiere clip index ${claims.clipIndex} does not match the referenced clip`);
    }
    const snapshot = await serializeClip(target.clip, sequence, target.mediaType, target.trackIndex, target.clipIndex);
    if (claims.idSource === "native" && (snapshot.idSource !== "native" || String(snapshot.id) !== String(claims.id))) {
      clipIdentityMismatch("Premiere clip id does not match the referenced clip");
    }
    if (claims.projectItemId !== void 0 && (snapshot.projectItemId === void 0 || snapshot.projectItemId === null || String(snapshot.projectItemId) !== claims.projectItemId)) {
      clipIdentityMismatch("Premiere clip projectItemId does not match the referenced clip; re-read the clip and retry");
    }
    if (claims.name !== void 0 && snapshot.name !== claims.name) {
      clipIdentityMismatch("Premiere clip name does not match the referenced clip; re-read the clip and retry");
    }
    if (claims.mediaPath !== void 0 && snapshot.mediaPath !== claims.mediaPath) {
      clipIdentityMismatch("Premiere clip mediaPath does not match the referenced clip; re-read the clip and retry");
    }
    for (const [key, claimed] of claims.timeClaims) {
      const actual = property(snapshot, key);
      const left = clipTickCount(claimed);
      const right = clipTickCount(actual);
      if (left === void 0 || right === void 0) {
        clipIdentityStale(`Premiere clip ${key} identity cannot be compared; re-read the clip and retry`);
      }
      if (left !== right) {
        clipIdentityStale(`Premiere clip ${key} changed since the clip reference was read; re-read the clip and retry`);
      }
    }
    return { target, claims, snapshot, nativeReference };
  }
  function syncReadValue(receiver, ...names) {
    for (const name of names) {
      const raw = property(receiver, name);
      if (raw === void 0 || raw === null) continue;
      if (typeof raw === "function") {
        let value;
        try {
          value = raw.call(receiver);
        } catch (error) {
          return { ok: false, kind: "error", reason: `${name} threw: ${errorMessage(error)}` };
        }
        if (isThenable2(value)) {
          Promise.resolve(value).catch(() => void 0);
          return { ok: false, kind: "promise", reason: `${name} returned a Promise` };
        }
        return { ok: true, value };
      }
      if (isThenable2(raw)) {
        Promise.resolve(raw).catch(() => void 0);
        return { ok: false, kind: "promise", reason: `${name} is a Promise` };
      }
      return { ok: true, value: raw };
    }
    return { ok: true, value: void 0 };
  }
  function syncActiveProject() {
    const premiere = premiereModule();
    const projectApi = property(premiere, "Project");
    const getActive = property(projectApi, "getActiveProject") ?? property(projectApi, "getActive");
    if (getActive) {
      let value;
      try {
        value = getActive.call(projectApi);
      } catch (error) {
        return { ok: false, kind: "error", reason: `Project.getActiveProject threw: ${errorMessage(error)}` };
      }
      if (isThenable2(value)) {
        Promise.resolve(value).catch(() => void 0);
        return { ok: false, kind: "promise", reason: "Project.getActiveProject returned a Promise" };
      }
      if (value !== void 0 && value !== null) return { ok: true, value };
    }
    const fallback = property(premiere, "project") ?? property(property(premiere, "app"), "project");
    if (fallback !== void 0 && fallback !== null) {
      if (isThenable2(fallback)) {
        Promise.resolve(fallback).catch(() => void 0);
        return { ok: false, kind: "promise", reason: "Premiere project is a Promise" };
      }
      return { ok: true, value: fallback };
    }
    return { ok: false, kind: "unavailable", reason: "active Premiere project is unavailable" };
  }
  function syncProjectIdentityCompare(project, expected) {
    let compared = false;
    const guidRead = syncReadValue(project, "getGuid", "guid", "id");
    if (!guidRead.ok) {
      if (guidRead.kind === "error") clipIdentityUnavailable(`Premiere project guid cannot be read synchronously inside project.lockedAccess: ${guidRead.reason}; nothing was written`);
    } else if (guidRead.value !== void 0) {
      const actual = serializeId(guidRead.value);
      if (actual === void 0) clipIdentityUnavailable("Premiere project guid is not a scalar ID; nothing was written");
      if (expected.guid !== void 0) {
        compared = true;
        if (String(actual) !== expected.guid) return "mismatch";
      }
    }
    const pathRead = syncReadValue(project, "getPath", "path");
    if (!pathRead.ok) {
      if (pathRead.kind === "error") clipIdentityUnavailable(`Premiere project path cannot be read synchronously inside project.lockedAccess: ${pathRead.reason}; nothing was written`);
    } else if (pathRead.value !== void 0) {
      const normPath = normalizeProjectPath(asString(pathRead.value));
      if (expected.path !== void 0) {
        compared = true;
        if (normPath !== expected.path) return "mismatch";
      }
    }
    return compared ? "matched" : "unknown";
  }
  function syncSequenceIdentityStrings(sequence) {
    try {
      return { ok: true, value: sequenceIdentityStrings(sequence) };
    } catch (error) {
      return { ok: false, kind: "error", reason: `sequence identity threw: ${errorMessage(error)}` };
    }
  }
  function syncCollectionItems(value) {
    if (Array.isArray(value)) return { ok: true, items: value };
    if (!isObject(value)) return { ok: false, kind: "unavailable", reason: "not a synchronous collection" };
    try {
      const iterator = value[Symbol.iterator];
      if (typeof iterator === "function") {
        const items2 = [];
        for (const item of value) {
          items2.push(item);
          validateCollectionCount(items2.length);
        }
        return { ok: true, items: items2 };
      }
      const countNames = ["numItems", "numTracks", "numMarkers", "length"];
      let count;
      for (const name of countNames) {
        const raw = property(value, name);
        if (raw === void 0 || raw === null) continue;
        if (isThenable2(raw)) {
          Promise.resolve(raw).catch(() => void 0);
          return { ok: false, kind: "promise", reason: `collection ${name} is a Promise` };
        }
        let resolved = raw;
        if (typeof raw === "function") {
          try {
            resolved = raw.call(value);
          } catch (error) {
            return { ok: false, kind: "error", reason: `collection ${name} threw: ${errorMessage(error)}` };
          }
          if (isThenable2(resolved)) {
            Promise.resolve(resolved).catch(() => void 0);
            return { ok: false, kind: "promise", reason: `collection ${name} returned a Promise` };
          }
        }
        count = asNumber(resolved);
        if (count !== void 0) break;
      }
      if (count === void 0) return { ok: false, kind: "unavailable", reason: "collection count unavailable synchronously" };
      validateCollectionCount(count);
      const at = property(value, "at") ?? property(value, "getAt") ?? property(value, "item");
      const items = [];
      for (let index2 = 0; index2 < count; index2 += 1) {
        let item;
        if (at) {
          item = at.call(value, index2);
          if (isThenable2(item)) {
            Promise.resolve(item).catch(() => void 0);
            return { ok: false, kind: "promise", reason: "collection item access returned a Promise" };
          }
        } else {
          item = property(value, String(index2));
          if (isThenable2(item)) {
            Promise.resolve(item).catch(() => void 0);
            return { ok: false, kind: "promise", reason: "collection item is a Promise" };
          }
        }
        if (item !== void 0 && item !== null) items.push(item);
      }
      return { ok: true, items };
    } catch (error) {
      return { ok: false, kind: "error", reason: errorMessage(error) };
    }
  }
  function syncProjectSequences(project) {
    const getSequences = property(project, "getSequences");
    if (getSequences) {
      let raw2;
      try {
        raw2 = getSequences.call(project);
      } catch (error) {
        return { ok: false, kind: "error", reason: `project.getSequences threw: ${errorMessage(error)}` };
      }
      if (isThenable2(raw2)) {
        Promise.resolve(raw2).catch(() => void 0);
        return { ok: false, kind: "promise", reason: "project.getSequences returned a Promise" };
      }
      const list2 = syncCollectionItems(raw2);
      if (!list2.ok) return list2;
      return { ok: true, items: list2.items };
    }
    const raw = property(project, "sequences") ?? property(project, "sequenceCollection");
    if (isThenable2(raw)) {
      Promise.resolve(raw).catch(() => void 0);
      return { ok: false, kind: "promise", reason: "project.sequences is a Promise" };
    }
    const list = syncCollectionItems(raw);
    if (!list.ok) return list;
    return { ok: true, items: list.items };
  }
  function syncSequenceTracks(sequence, mediaType) {
    const prefix = mediaType === "video" ? "Video" : "Audio";
    const getCount = property(sequence, `get${prefix}TrackCount`);
    const getTrack = property(sequence, `get${prefix}Track`);
    if (getCount || getTrack) {
      if (!getCount || !getTrack) return { ok: false, kind: "unavailable", reason: `${mediaType} track access unavailable synchronously` };
      let rawCount;
      try {
        rawCount = getCount.call(sequence);
      } catch (error) {
        return { ok: false, kind: "error", reason: `get${prefix}TrackCount threw: ${errorMessage(error)}` };
      }
      if (isThenable2(rawCount)) {
        Promise.resolve(rawCount).catch(() => void 0);
        return { ok: false, kind: "promise", reason: `sequence.get${prefix}TrackCount returned a Promise` };
      }
      const count = asNumber(rawCount);
      if (count === void 0 || !Number.isInteger(count) || count < 0 || count > COLLECTION_LIMIT) {
        return { ok: false, kind: "unavailable", reason: `sequence.get${prefix}TrackCount unavailable synchronously` };
      }
      const tracks = [];
      for (let index2 = 0; index2 < count; index2 += 1) {
        let track;
        try {
          track = getTrack.call(sequence, index2);
        } catch (error) {
          return { ok: false, kind: "error", reason: `get${prefix}Track threw: ${errorMessage(error)}` };
        }
        if (isThenable2(track)) {
          Promise.resolve(track).catch(() => void 0);
          return { ok: false, kind: "promise", reason: `sequence.get${prefix}Track returned a Promise` };
        }
        if (!isObject(track)) return { ok: false, kind: "unavailable", reason: `sequence.get${prefix}Track unavailable synchronously` };
        tracks.push(track);
      }
      return { ok: true, tracks };
    }
    const propertyName = mediaType === "video" ? "videoTracks" : "audioTracks";
    const raw = property(sequence, propertyName);
    if (isThenable2(raw)) {
      Promise.resolve(raw).catch(() => void 0);
      return { ok: false, kind: "promise", reason: `sequence.${propertyName} is a Promise` };
    }
    const list = syncCollectionItems(raw);
    if (!list.ok) return list;
    return { ok: true, tracks: list.items };
  }
  function syncTrackClips(track) {
    const getTrackItems = property(track, "getTrackItems");
    if (getTrackItems) {
      const constants = property(premiereModule(), "Constants") ?? property(premiereModule(), "constants");
      const clipType = property(property(constants, "TrackItemType"), "CLIP");
      if (clipType === void 0) return { ok: false, kind: "unavailable", reason: "TrackItemType.CLIP unavailable synchronously" };
      let raw2;
      try {
        raw2 = getTrackItems.call(track, clipType, false);
      } catch (error) {
        return { ok: false, kind: "error", reason: `track.getTrackItems threw: ${errorMessage(error)}` };
      }
      if (isThenable2(raw2)) {
        Promise.resolve(raw2).catch(() => void 0);
        return { ok: false, kind: "promise", reason: "track.getTrackItems returned a Promise" };
      }
      const list2 = syncCollectionItems(raw2);
      if (!list2.ok) return list2;
      return { ok: true, clips: list2.items };
    }
    const raw = property(track, "clips");
    if (isThenable2(raw)) {
      Promise.resolve(raw).catch(() => void 0);
      return { ok: false, kind: "promise", reason: "track.clips is a Promise" };
    }
    const list = syncCollectionItems(raw);
    if (!list.ok) return list;
    return { ok: true, clips: list.items };
  }
  function clipNativeId(clip) {
    const id = serializeId(property(clip, "id") ?? property(clip, "nodeId") ?? property(clip, "nodeID"));
    return id === void 0 ? void 0 : String(id);
  }
  function syncFindNativeClip(sequence, nativeId) {
    const matches = [];
    for (const mediaType of ["video", "audio"]) {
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
  function syncClipAtPosition(sequence, mediaType, trackIndex, clipIndex) {
    const tracksResult = syncSequenceTracks(sequence, mediaType);
    if (!tracksResult.ok) return { available: false };
    const track = tracksResult.tracks[trackIndex];
    if (!track) return { available: true };
    const clipsResult = syncTrackClips(track);
    if (!clipsResult.ok) return { available: false };
    return { available: true, clip: clipsResult.clips[clipIndex] };
  }
  function clipTimeKey(value) {
    const ticks2 = clipTickCount(value);
    return ticks2 === void 0 ? "?" : ticks2.toString();
  }
  function clipRecognitionKey(snapshot) {
    return JSON.stringify([
      snapshot.idSource === "native" ? String(snapshot.id) : "",
      snapshot.projectItemId === void 0 || snapshot.projectItemId === null ? "" : String(snapshot.projectItemId),
      snapshot.name ?? "",
      snapshot.mediaPath ?? "",
      clipTimeKey(snapshot.start),
      clipTimeKey(snapshot.end),
      clipTimeKey(snapshot.inPoint),
      clipTimeKey(snapshot.outPoint),
      clipTimeKey(snapshot.duration)
    ]);
  }
  async function clipSnapTolerance(sequence) {
    try {
      const raw = await readValue(sequence, "getTimebase", "timebase", "videoDisplayFormat");
      let perFrame;
      if (typeof raw === "number") perFrame = raw;
      else if (typeof raw === "string") {
        const text = raw.trim();
        const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
        if (fraction) {
          const numerator = Number(fraction[1]);
          const denominator = Number(fraction[2]);
          if (numerator > 0 && denominator > 0) return BigInt(Math.round(TICKS_PER_SECOND * denominator / numerator));
        } else if (/^\d+(\.\d+)?$/.test(text)) perFrame = Number(text);
      }
      if (perFrame === void 0 || !Number.isFinite(perFrame) || perFrame <= 0) return BigInt(0);
      if (perFrame >= 1e6) return BigInt(Math.round(perFrame));
      return BigInt(Math.round(TICKS_PER_SECOND / perFrame));
    } catch {
      return BigInt(0);
    }
  }
  function ticksWithin(actual, expected, tolerance) {
    if (actual === void 0) return false;
    const diff = actual >= expected ? actual - expected : expected - actual;
    return diff <= tolerance;
  }
  function clipMaterialMatches(expected, actual) {
    if (expected.projectItemId !== void 0 && expected.projectItemId !== null) {
      if (actual.projectItemId === void 0 || actual.projectItemId === null || String(actual.projectItemId) !== String(expected.projectItemId)) return false;
    }
    if (expected.name !== void 0 && expected.name !== null && actual.name !== expected.name) return false;
    if (expected.mediaPath !== void 0 && expected.mediaPath !== null && actual.mediaPath !== expected.mediaPath) return false;
    return true;
  }
  function clipSameClipStableMatches(expected, actual) {
    if (expected.idSource !== actual.idSource) return false;
    if (expected.idSource === "native" && String(expected.id) !== String(actual.id)) return false;
    return clipMaterialMatches(expected, actual);
  }
  function clipEditOutcomeMatches(candidate, before, expectation) {
    if (expectation.requestedFields) {
      for (const item of expectation.requestedFields) {
        const actual = clipTickCount(property(candidate, item.key));
        if (!ticksWithin(actual, item.ticks, expectation.toleranceTicks)) return false;
      }
    }
    if (expectation.expectedStart !== void 0) {
      const start = clipTickCount(candidate.start);
      if (!ticksWithin(start, expectation.expectedStart, expectation.toleranceTicks)) return false;
      if (expectation.preserveMediaRange) {
        for (const key of ["inPoint", "outPoint", "duration"]) {
          const expected = clipTickCount(property(before, key));
          const actual = clipTickCount(property(candidate, key));
          if (expected !== void 0 && (actual === void 0 || actual !== expected)) return false;
        }
      }
    }
    return true;
  }
  function diffNewSnapshots(before, after) {
    const remaining = /* @__PURE__ */ new Map();
    for (const item of before) {
      const key = clipRecognitionKey(item);
      remaining.set(key, (remaining.get(key) ?? 0) + 1);
    }
    const added = [];
    for (const item of after) {
      const key = clipRecognitionKey(item);
      const left = remaining.get(key) ?? 0;
      if (left > 0) remaining.set(key, left - 1);
      else added.push(item);
    }
    return added;
  }
  async function collectNativeClipMatches(sequence, nativeId) {
    const matches = [];
    for (const mediaType of ["video", "audio"]) {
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
  var DERIVED_WRITABLE_TIME_KEYS = ["start", "end", "inPoint", "outPoint"];
  function hasWritableDerivedFingerprint(snapshot) {
    if (snapshot.projectItemId === void 0 || snapshot.projectItemId === null) return false;
    if (typeof snapshot.projectItemId === "string" && snapshot.projectItemId.length === 0) return false;
    if (typeof snapshot.projectItemId === "number" && !Number.isFinite(snapshot.projectItemId)) return false;
    return DERIVED_WRITABLE_TIME_KEYS.every((key) => clipTickCount(property(snapshot, key)) !== void 0);
  }
  async function readBackClipAfterEdit(sequence, before, beforeTrackClips, target, expectation) {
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
      const qualifies = (candidate) => clipSameClipStableMatches(before, candidate) && clipEditOutcomeMatches(candidate, before, expectation);
      const incompleteFingerprintWarning = "Premiere clip readback matched a derived clip without a complete writable fingerprint (projectItemId and comparable start/end/inPoint/outPoint); the edit was committed but readback is unconfirmed; re-enumerate the track before further edits";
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
  async function revalidateClipBeforeLock(sequence, ref, expected) {
    const rechecked = await resolveClipTarget(sequence, ref);
    if (clipRecognitionKey(rechecked.snapshot) !== clipRecognitionKey(expected)) {
      clipIdentityStale("Premiere clip changed before the edit could acquire the host project lock; re-read the clip and retry");
    }
    return rechecked;
  }
  function syncVerifyClipSnapshot(clip, snapshot) {
    const expectedNativeId = snapshot.idSource === "native" ? String(snapshot.id) : void 0;
    const actualNativeId = clipNativeId(clip);
    if (expectedNativeId !== void 0) {
      if (actualNativeId === void 0 || actualNativeId !== expectedNativeId) {
        clipIdentityStale("Premiere clip id changed after the snapshot was read; re-read the clip and retry");
      }
    } else if (actualNativeId !== void 0) {
      clipIdentityStale("Premiere clip id changed after the snapshot was read; re-read the clip and retry");
    }
    const itemRead = syncReadValue(clip, "getProjectItem", "projectItem");
    let item;
    let itemReadable = false;
    if (!itemRead.ok) {
      if (itemRead.kind === "error") clipIdentityUnavailable(`Premiere clip projectItem cannot be read synchronously inside project.lockedAccess: ${itemRead.reason}; nothing was written`);
    } else {
      item = itemRead.value;
      itemReadable = true;
    }
    const expectedItemId = snapshot.projectItemId === void 0 || snapshot.projectItemId === null ? void 0 : String(snapshot.projectItemId);
    if (itemReadable) {
      if (expectedItemId !== void 0 && (item === void 0 || item === null)) {
        clipIdentityStale("Premiere clip projectItem is missing after the snapshot was read; re-read the clip and retry");
      }
      let actualItemId;
      let itemIdKnown = false;
      if (item !== void 0 && item !== null) {
        const idRead = syncReadValue(item, "getId", "id", "guid", "nodeId", "nodeID");
        if (!idRead.ok) {
          if (idRead.kind === "error") clipIdentityUnavailable(`Premiere project item id cannot be read synchronously inside project.lockedAccess: ${idRead.reason}; nothing was written`);
        } else {
          itemIdKnown = true;
          if (idRead.value !== void 0) {
            const parsed = serializeId(idRead.value);
            actualItemId = parsed === void 0 ? void 0 : String(parsed);
          }
        }
      }
      if (expectedItemId !== void 0 && itemIdKnown && actualItemId !== expectedItemId) {
        clipIdentityStale("Premiere clip projectItemId changed or is not readable after the snapshot was read; re-read the clip and retry");
      }
    }
    const nameRead = syncReadValue(clip, "getName", "name");
    let actualName;
    let nameKnown = false;
    if (!nameRead.ok) {
      if (nameRead.kind === "error") clipIdentityUnavailable(`Premiere clip name cannot be read synchronously inside project.lockedAccess: ${nameRead.reason}; nothing was written`);
    } else if (nameRead.value !== void 0) {
      actualName = asString(nameRead.value);
      nameKnown = true;
    } else if (itemReadable && item !== void 0 && item !== null) {
      const itemName = property(item, "name");
      if (itemName !== void 0 && itemName !== null) {
        actualName = asString(itemName);
        nameKnown = true;
      }
    }
    if (nameKnown && actualName !== snapshot.name) {
      clipIdentityStale("Premiere clip name changed after the snapshot was read; re-read the clip and retry");
    }
    let mediaPathKnown = false;
    let actualMediaPath;
    const clipPathRead = syncReadValue(clip, "mediaPath");
    if (!clipPathRead.ok) {
      if (clipPathRead.kind === "error") clipIdentityUnavailable(`Premiere clip mediaPath cannot be read synchronously inside project.lockedAccess: ${clipPathRead.reason}; nothing was written`);
    } else if (clipPathRead.value !== void 0) {
      mediaPathKnown = true;
      actualMediaPath = asString(clipPathRead.value);
    } else if (itemReadable && item !== void 0 && item !== null) {
      const itemPathRead = syncReadValue(item, "getMediaFilePath", "mediaPath");
      if (!itemPathRead.ok) {
        if (itemPathRead.kind === "error") clipIdentityUnavailable(`Premiere clip media path cannot be read synchronously inside project.lockedAccess: ${itemPathRead.reason}; nothing was written`);
      } else if (itemPathRead.value !== void 0) {
        mediaPathKnown = true;
        actualMediaPath = asString(itemPathRead.value);
      }
    }
    if (mediaPathKnown && actualMediaPath !== snapshot.mediaPath) {
      clipIdentityStale("Premiere clip mediaPath changed after the snapshot was read; re-read the clip and retry");
    }
    const timeReaders = [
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
      const same = expected === void 0 ? actual === void 0 : actual !== void 0 && expected === actual;
      if (!same) {
        clipIdentityStale(`Premiere clip ${key} changed after the snapshot was read; re-read the clip and retry`);
      }
    }
  }
  function verifyClipWriteUnderLock(guard, checkDeadline) {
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
    if (guard.targetSequence !== void 0 && guard.targetSequence !== guard.sequence) {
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
  async function setClipRange(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const sequence = await requireSequence(request.args?.[0], project);
      const { target, snapshot } = await resolveClipTarget(sequence, request.args?.[1]);
      const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
      const field = (key, snake) => agreeAliases(payload, [key, snake], `clip range ${key}`, sameTimeAlias);
      const rawIn = field("inPoint", "in_point");
      const rawOut = field("outPoint", "out_point");
      const rawStart = field("start", "start");
      const rawEnd = field("end", "end");
      const mediaTime = rawIn !== void 0 || rawOut !== void 0;
      const sequenceTime = rawStart !== void 0 || rawEnd !== void 0;
      if (mediaTime && sequenceTime) {
        unavailable("Premiere clip range (do not mix media time inPoint/outPoint with sequence time start/end)");
      }
      if (!mediaTime && !sequenceTime) unavailable("Premiere clip range (give at least one of inPoint, outPoint, start, end)");
      const steps = [
        ["inPoint", "in_point", "createSetInPointAction", rawIn],
        ["outPoint", "out_point", "createSetOutPointAction", rawOut],
        ["start", "start", "createSetStartAction", rawStart],
        ["end", "end", "createSetEndAction", rawEnd]
      ];
      const ticks2 = {};
      const plan2 = [];
      for (const [key, , methodName, raw] of steps) {
        if (raw === void 0) continue;
        ticks2[key] = clipTimeTicks(raw, `Premiere clip range ${key}`, false);
        if (!property(target.clip, methodName)) unavailable(`Premiere clip.${methodName}`);
        plan2.push({ methodName, value: premiereTickTime(raw) });
      }
      if (!plan2.length) unavailable("Premiere clip range (give at least one of inPoint, outPoint, start, end)");
      const currentIn = clipTickCount(snapshot.inPoint);
      const currentOut = clipTickCount(snapshot.outPoint);
      const currentStart = clipTickCount(snapshot.start);
      const currentEnd = clipTickCount(snapshot.end);
      if (mediaTime) {
        if (ticks2.inPoint !== void 0 && ticks2.outPoint !== void 0 && ticks2.inPoint >= ticks2.outPoint) {
          unavailable("Premiere clip range (inPoint must be less than outPoint)");
        }
        if (ticks2.inPoint !== void 0 && ticks2.outPoint === void 0 && currentOut !== void 0 && ticks2.inPoint >= currentOut) {
          unavailable("Premiere clip range (inPoint must be less than the current outPoint)");
        }
        if (ticks2.outPoint !== void 0 && ticks2.inPoint === void 0 && currentIn !== void 0 && ticks2.outPoint <= currentIn) {
          unavailable("Premiere clip range (outPoint must be greater than the current inPoint)");
        }
      } else {
        if (ticks2.start !== void 0 && ticks2.end !== void 0 && ticks2.start >= ticks2.end) {
          unavailable("Premiere clip range (start must be less than end)");
        }
        if (ticks2.start !== void 0 && ticks2.end === void 0 && currentEnd !== void 0 && ticks2.start >= currentEnd) {
          unavailable("Premiere clip range (start must be less than the current end)");
        }
        if (ticks2.end !== void 0 && ticks2.start === void 0 && currentStart !== void 0 && ticks2.end <= currentStart) {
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
      const actions = [];
      for (const step of plan2) {
        const create = property(rechecked.target.clip, step.methodName);
        if (!create) unavailable(`Premiere clip.${step.methodName}`);
        actions.push(() => create.call(rechecked.target.clip, step.value));
      }
      const guard = {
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
        requestedFields: Object.entries(ticks2).map(([key, value]) => ({ key, ticks: value }))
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
        ...readback.warnings.length ? { readbackWarnings: readback.warnings } : {}
      };
    });
  }
  async function moveClip(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const sequence = await requireSequence(request.args?.[0], project);
      const { target, snapshot } = await resolveClipTarget(sequence, request.args?.[1]);
      const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
      const offsetRaw = agreeAliases(payload, ["offset", "timeOffset", "time_offset"], "clip move offset", sameTimeAlias);
      const startRaw = agreeAliases(payload, ["start", "startTime", "start_time"], "clip move start", sameTimeAlias);
      if (offsetRaw === void 0 === (startRaw === void 0)) {
        unavailable("Premiere clip move (give exactly one of offset or start)");
      }
      let currentStart = clipTickCount(snapshot.start);
      if (currentStart === void 0) {
        currentStart = clipTickCount(await readValue(target.clip, "getStartTime", "startTime", "start"));
      }
      if (currentStart === void 0) unavailable("Premiere clip start time (cannot verify the move boundary)");
      let offsetTicks;
      let offsetValue;
      if (offsetRaw !== void 0) {
        offsetTicks = clipTimeTicks(offsetRaw, "Premiere clip move offset", true);
        offsetValue = premiereTickTime(offsetRaw);
      } else {
        const targetStart = clipTimeTicks(startRaw, "Premiere clip move start", false);
        offsetTicks = targetStart - currentStart;
        offsetValue = premiereTickTime({ ticks: offsetTicks.toString() });
      }
      const expectedStart = currentStart + offsetTicks;
      if (expectedStart < BigInt(0)) unavailable("Premiere clip move (the clip would start before time zero)");
      if (!property(target.clip, "createMoveAction")) unavailable("Premiere clip.createMoveAction");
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
      const create = property(rechecked.target.clip, "createMoveAction");
      if (!create) unavailable("Premiere clip.createMoveAction");
      const guard = {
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
        ...readback.warnings.length ? { readbackWarnings: readback.warnings } : {}
      };
    });
  }
  function sequenceEditor(sequence) {
    const editorType = property(premiereModule(), "SequenceEditor");
    const getEditor = property(editorType, "getEditor");
    const editor = getEditor ? getEditor.call(editorType, sequence) : void 0;
    if (!editor) unavailable("Premiere SequenceEditor");
    return editor;
  }
  async function targetTrackClipSnapshots(sequence, mediaType, trackIndex) {
    const tracks = await sequenceTracks(sequence, mediaType);
    const track = tracks[trackIndex];
    if (!track) return [];
    const clips = await trackClipObjects(track);
    const snapshots = [];
    for (let index2 = 0; index2 < clips.length; index2 += 1) {
      snapshots.push(await serializeClip(clips[index2], sequence, mediaType, trackIndex, index2));
    }
    return snapshots;
  }
  async function cloneClip(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const sequence = await requireSequence(request.args?.[0], project);
      const { snapshot } = await resolveClipTarget(sequence, request.args?.[1]);
      const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
      const targetRef = agreeAliases(payload, ["targetSequence", "target_sequence"], "clone targetSequence", sameScalarAlias);
      const targetSequence = targetRef === void 0 ? sequence : await requireSequence(targetRef, project);
      const timeOffsetRaw = agreeAliases(payload, ["timeOffset", "time_offset", "offset"], "clone time offset", sameTimeAlias);
      const timeOffsetTicks = timeOffsetRaw === void 0 ? BigInt(0) : clipTimeTicks(timeOffsetRaw, "Premiere clone time offset", true);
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
      if (!property(editor, "createCloneTrackItemAction")) unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
      const commandName = asString(request.options?.commandName) ?? "Clone clip";
      const rechecked = await revalidateClipBeforeLock(sequence, request.args?.[1], snapshot);
      const finalTarget = rechecked.target;
      const trackIndex = finalTarget.trackIndex + (finalTarget.mediaType === "video" ? videoTrackOffset : audioTrackOffset);
      if (trackIndex < 0) unavailable("Premiere clone target track (offset goes below the first track)");
      let sourceStart = clipTickCount(rechecked.snapshot.start);
      if (sourceStart === void 0) sourceStart = clipTickCount(await readValue(finalTarget.clip, "getStartTime", "startTime", "start"));
      if (sourceStart === void 0) unavailable("Premiere clip start time (cannot verify the clone boundary)");
      if (sourceStart + timeOffsetTicks < BigInt(0)) unavailable("Premiere clone (the copy would start before time zero)");
      const beforeClips = await targetTrackClipSnapshots(targetSequence, finalTarget.mediaType, trackIndex);
      const toleranceTicks = await clipSnapTolerance(targetSequence);
      const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
      const sequenceIds = sequenceIdentityStrings(sequence);
      if (!sequenceIds.length) clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable clip edit");
      const targetSequenceIds = targetSequence === sequence ? sequenceIds : sequenceIdentityStrings(targetSequence);
      if (!targetSequenceIds.length) clipIdentityUnavailable("Premiere clone target sequence identity is unavailable");
      const create = property(editor, "createCloneTrackItemAction");
      if (!create) unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
      const guard = {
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
      const warnings = [];
      let sequencePayload = null;
      try {
        sequencePayload = await serializeSequence(targetSequence);
      } catch (error) {
        warnings.push(`target sequence readback failed: ${errorMessage(error)}`);
      }
      const requestedStartTicks = sourceStart + timeOffsetTicks;
      let copy = null;
      try {
        const afterClips = await targetTrackClipSnapshots(targetSequence, finalTarget.mediaType, trackIndex);
        const beforeNativeIds = /* @__PURE__ */ new Set();
        for (const item of beforeClips) {
          if (item.idSource === "native") beforeNativeIds.add(String(item.id));
        }
        const sourceNativeId = rechecked.snapshot.idSource === "native" ? String(rechecked.snapshot.id) : void 0;
        const qualified = afterClips.filter((candidate) => {
          if (!clipMaterialMatches(rechecked.snapshot, candidate)) return false;
          for (const key of ["inPoint", "outPoint", "duration"]) {
            const expectedRange = clipTickCount(property(rechecked.snapshot, key));
            if (expectedRange !== void 0 && !ticksWithin(clipTickCount(property(candidate, key)), expectedRange, toleranceTicks)) return false;
          }
          if (!ticksWithin(clipTickCount(candidate.start), requestedStartTicks, toleranceTicks)) return false;
          if (candidate.idSource === "native") {
            if (sourceNativeId !== void 0 && String(candidate.id) === sourceNativeId) return false;
            if (beforeNativeIds.has(String(candidate.id))) return false;
          }
          return true;
        });
        if (qualified.length === 1) {
          const candidate = qualified[0];
          const unchangedDerivedBefore = candidate.idSource === "derived" && beforeClips.some((item) => clipRecognitionKey(item) === clipRecognitionKey(candidate));
          const sourceDurationTicks = clipTickCount(rechecked.snapshot.duration);
          const candidateDurationTicks = clipTickCount(property(candidate, "duration"));
          let insertionDuration = sourceDurationTicks ?? candidateDurationTicks;
          if (insertionDuration === void 0) {
            for (const item of [rechecked.snapshot, candidate]) {
              const startTicks = clipTickCount(item.start);
              const endTicks = clipTickCount(item.end);
              if (startTicks !== void 0 && endTicks !== void 0 && endTicks > startTicks) {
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
              if (priorStart === void 0 || candidateStart === void 0 || candidateStart <= priorStart) continue;
              if (priorStart < requestedStartTicks - toleranceTicks) continue;
              if (insertionDuration === void 0) {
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
              insertShiftedDurationUnavailable ? "Premiere clone readback candidate is a suspicious pre-existing derived clip shifted forward by the insert, but the inserted duration is unavailable; the new copy cannot be confirmed" : "Premiere clone readback candidate is a pre-existing derived clip shifted forward by the insert (matching a beforeClips clip moved by the inserted duration); the new copy cannot be confirmed"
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
        ...warnings.length ? { readbackWarnings: warnings } : {}
      };
    });
  }
  async function withTrackItemSelection(clips, use) {
    const selectionType = property(premiereModule(), "TrackItemSelection");
    const createEmpty = property(selectionType, "createEmptySelection");
    if (!createEmpty) unavailable("Premiere TrackItemSelection.createEmptySelection");
    let pending;
    const made = createEmpty.call(selectionType, (selection) => {
      const add = property(selection, "addItem");
      if (!add) unavailable("Premiere TrackItemSelection.addItem");
      for (const clip of clips) {
        if (add.call(selection, clip, false) === false) unavailable("Premiere TrackItemSelection.addItem failed");
      }
      pending = use(selection);
    });
    if (made === false) {
      if (pending) await pending.catch(() => void 0);
      unavailable("Premiere TrackItemSelection.createEmptySelection failed");
    }
    if (!pending) unavailable("Premiere TrackItemSelection.createEmptySelection returned no selection");
    await pending;
  }
  async function removeClip(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const sequence = await requireSequence(request.args?.[0], project);
      let ref = request.args?.[1];
      if (Array.isArray(ref)) {
        if (ref.length !== 1) unavailable("Premiere clip remove edits one clip per call");
        ref = ref[0];
      }
      if (ref === void 0 || ref === null) unavailable("Premiere clip to remove");
      const { target, snapshot } = await resolveClipTarget(sequence, ref);
      const payload = isObject(request.args?.[2]) ? request.args?.[2] : {};
      const ripple = optionalBooleanField(payload, ["ripple"], false, "Premiere clip remove ripple (boolean)");
      const editor = sequenceEditor(sequence);
      if (!property(editor, "createRemoveItemsAction")) unavailable("Premiere SequenceEditor.createRemoveItemsAction");
      const mediaTypes = property(property(premiereModule(), "Constants"), "MediaType");
      const nativeType = property(mediaTypes, target.mediaType === "video" ? "VIDEO" : "AUDIO");
      if (nativeType === void 0) unavailable("Premiere MediaType constant");
      const commandName = asString(request.options?.commandName) ?? "Remove clip";
      const rechecked = await revalidateClipBeforeLock(sequence, ref, snapshot);
      const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
      const sequenceIds = sequenceIdentityStrings(sequence);
      if (!sequenceIds.length) clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable clip edit");
      const create = property(editor, "createRemoveItemsAction");
      if (!create) unavailable("Premiere SequenceEditor.createRemoveItemsAction");
      const guard = {
        project,
        projectIdentity,
        sequence,
        sequenceIds,
        target: rechecked.target,
        snapshot: rechecked.snapshot,
        nativeReference: rechecked.nativeReference
      };
      checkDeadline();
      await withTrackItemSelection(
        [rechecked.target.clip],
        (selection) => executeProjectActions(
          project,
          [() => create.call(editor, selection, ripple, nativeType, false)],
          commandName,
          () => verifyClipWriteUnderLock(guard, checkDeadline)
        )
      );
      return { removed: [rechecked.snapshot], ripple };
    });
  }
  var MAX_BATCH_CLIP_OPERATIONS = 500;
  var MAX_BATCH_CLIP_REFERENCES = 500;
  async function withTrackItemSelections(entries, use) {
    if (entries.length === 0) return use();
    const [first, ...rest] = entries;
    return withTrackItemSelection(first.clips, (selection) => {
      first.selection = selection;
      return withTrackItemSelections(rest, use);
    });
  }
  function verifyBatchWriteUnderLock(guard, checkDeadline) {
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
          if (found.target.mediaType !== entry.target.mediaType || found.target.trackIndex !== entry.target.trackIndex || found.target.clipIndex !== entry.target.clipIndex) {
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
  function sameExpectedProjectPath(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    return normalizeProjectPath(a) === normalizeProjectPath(b);
  }
  function clipPositionKey(target) {
    return `${target.mediaType}:${target.trackIndex}:${target.clipIndex}`;
  }
  async function moveClipsToTracks(project, identity, sequence, sequenceIds, operations, checkDeadline, commandName, claim) {
    const moves = [];
    const key = (media, track) => `${media}:${track}`;
    const fingerprint = (s) => JSON.stringify([clipRecognitionKey(s), s.speed, s.speedReversed, s.isEnabled]);
    const materialFingerprint = (s) => JSON.stringify([
      s.projectItemId,
      s.name,
      s.mediaPath,
      clipTimeKey(s.start),
      clipTimeKey(s.end),
      clipTimeKey(s.inPoint),
      clipTimeKey(s.outPoint),
      clipTimeKey(s.duration),
      s.speed,
      s.speedReversed,
      s.isEnabled
    ]);
    const bounds = (s) => {
      const start = clipTickCount(s.start), end = clipTickCount(s.end);
      if (start === void 0 || end === void 0 || start < BigInt(0) || end <= start) {
        unavailable("Premiere cross-track move requires a readable non-empty time range");
      }
      return { start, end };
    };
    const overlap = (a, b) => {
      const x = bounds(a), y = bounds(b);
      return x.start < y.end && y.start < x.end;
    };
    const snapshotTracks = async () => {
      const result = /* @__PURE__ */ new Map();
      let count = 0;
      for (const media of ["video", "audio"]) {
        const tracks = await sequenceTracks(sequence, media, scanCollection);
        for (let i = 0; i < tracks.length; i++) {
          const clips = await trackClipObjects(tracks[i], scanCollection);
          validateCollectionCount(count += clips.length);
          const snapshots = [];
          for (let j = 0; j < clips.length; j++) snapshots.push(await serializeClip(clips[j], sequence, media, i, j));
          result.set(key(media, i), snapshots);
        }
      }
      return result;
    };
    for (const op of operations) {
      if (!isObject(op) || Array.isArray(op) || property(op, "op") !== "moveToTrack" || Object.keys(op).some((k) => !["op", "clip", "toTrack", "to_track"].includes(k))) {
        unavailable("Premiere moveToTrack batch accepts only moveToTrack, clip, and toTrack; no mixed edits");
      }
      const to = agreeAliases(op, ["toTrack", "to_track"], "moveToTrack destination", sameScalarAlias);
      if (typeof to !== "number" || !Number.isSafeInteger(to) || to < 0) unavailable("Premiere moveToTrack requires a zero-based destination track index");
      const ref = property(op, "clip");
      const initial = await resolveClipTarget(sequence, ref);
      claim(initial.target, initial.snapshot, "mutate", "moveToTrack");
      const rechecked = await revalidateClipBeforeLock(sequence, ref, initial.snapshot);
      const s = rechecked.snapshot;
      if (s.projectItemId == null || s.speed !== 1 || s.speedReversed !== false || [s.inPoint, s.outPoint, s.duration].some((v) => clipTickCount(v) === void 0)) {
        unavailable("Premiere moveToTrack requires a readable ordinary-speed clip and source range");
      }
      bounds(s);
      if (to === rechecked.target.trackIndex) unavailable("Premiere moveToTrack requires a different track");
      moves.push({ ...rechecked, to });
    }
    const before = await snapshotTracks();
    const destinations = /* @__PURE__ */ new Map();
    const removed = /* @__PURE__ */ new Map();
    for (const m of moves) {
      const src = key(m.target.mediaType, m.target.trackIndex), dest = key(m.target.mediaType, m.to);
      const current = before.get(src)?.[m.target.clipIndex];
      const resident = before.get(dest);
      if (!current || fingerprint(current) !== fingerprint(m.snapshot)) clipIdentityStale("Premiere moveToTrack source changed before transaction");
      if (!resident) unavailable("Premiere moveToTrack destination track does not exist");
      const other = destinations.get(dest) ?? [];
      if (resident.some((s) => overlap(s, m.snapshot)) || other.some((s) => overlap(s.snapshot, m.snapshot))) {
        unavailable("Premiere moveToTrack destination is occupied; nothing was changed");
      }
      other.push(m);
      destinations.set(dest, other);
      const indices = removed.get(src) ?? /* @__PURE__ */ new Set();
      indices.add(m.target.clipIndex);
      removed.set(src, indices);
    }
    const editor = sequenceEditor(sequence);
    const clone = property(editor, "createCloneTrackItemAction");
    const remove = property(editor, "createRemoveItemsAction");
    if (!clone || !remove) unavailable("Premiere native cross-track move actions");
    const zero = premiereTickTime({ ticks: "0" });
    const creators = moves.map((m) => () => {
      const vertical = m.to - m.target.trackIndex;
      return clone.call(
        editor,
        m.target.clip,
        zero,
        m.target.mediaType === "video" ? vertical : 0,
        m.target.mediaType === "audio" ? vertical : 0,
        false,
        false
      );
    });
    const mediaTypes = property(property(premiereModule(), "Constants"), "MediaType");
    const selections = [];
    for (const media of ["video", "audio"]) {
      const clips = moves.filter((m) => m.target.mediaType === media).map((m) => m.target.clip);
      if (!clips.length) continue;
      const nativeType = property(mediaTypes, media === "video" ? "VIDEO" : "AUDIO");
      if (nativeType === void 0) unavailable("Premiere MediaType constant");
      const group = { clips };
      selections.push(group);
      creators.push(() => remove.call(editor, group.selection, false, nativeType, false));
    }
    const finalSequences = await projectSequences(project);
    if (!finalSequences.some((s) => s === sequence || sequenceIds.some((id) => sequenceIdentityMatches(s, id))) || !sequenceIds.every((id) => sequenceIdentityStrings(sequence).includes(id))) {
      clipIdentityMismatch("Premiere moveToTrack sequence changed; nothing was written");
    }
    const finalIdentity = await checkActiveProjectIdentity(project, "cross-track move");
    if (identity.key !== finalIdentity.key) clipIdentityMismatch("Premiere moveToTrack project changed; nothing was written");
    const guard = { project, projectIdentity: finalIdentity, sequence, sequenceIds, targetSequences: [], clips: moves };
    await withTrackItemSelections(selections, () => executeProjectActions(project, creators, commandName, () => {
      verifyBatchWriteUnderLock(guard, checkDeadline);
      for (const [dest, planned] of destinations) {
        const m = planned[0], expected = before.get(dest);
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
    const warnings = [];
    let readbackConfirmed = false;
    try {
      const after = await snapshotTracks();
      if (after.size !== before.size) throw new Error("track count changed");
      for (const [track, unchanged] of before) {
        const actual = after.get(track)?.slice();
        if (!actual) throw new Error("track disappeared");
        const take = (match) => {
          const index2 = actual.findIndex(match);
          if (index2 < 0) throw new Error(`clip readback mismatch on ${track}`);
          actual.splice(index2, 1);
        };
        unchanged.forEach((s, i) => {
          if (!removed.get(track)?.has(i)) take((a) => fingerprint(a) === fingerprint(s));
        });
        for (const m of destinations.get(track) ?? []) take((a) => materialFingerprint(a) === materialFingerprint(m.snapshot));
        if (actual.length) throw new Error(`unexpected clip readback on ${track}`);
      }
      readbackConfirmed = true;
    } catch (error) {
      warnings.push(`cross-track move readback failed: ${errorMessage(error)}`);
    }
    let projectPayload = null, sequencePayload = null;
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
      operations: moves.length,
      actionCount: creators.length,
      readbackConfirmed,
      project: projectPayload,
      sequence: sequencePayload,
      ...warnings.length ? { readbackWarnings: warnings } : {}
    };
  }
  async function editClips(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const operations = request.args?.[1];
      if (!Array.isArray(operations) || operations.length === 0) {
        unavailable("Premiere clip edits (give a non-empty operations array)");
      }
      if (operations.length > MAX_BATCH_CLIP_OPERATIONS) {
        unavailable(`Premiere clip edits (at most ${MAX_BATCH_CLIP_OPERATIONS} operations)`);
      }
      const rawOptions = request.args?.[2];
      if (rawOptions !== void 0 && rawOptions !== null && (!isObject(rawOptions) || Array.isArray(rawOptions))) {
        unavailable("Premiere clip edits options must be an object");
      }
      const options = isObject(rawOptions) ? rawOptions : {};
      const expectedGuidRaw = agreeAliases(
        options,
        ["expectedProjectGuid", "expected_project_guid"],
        "clip edits expectedProjectGuid",
        sameScalarAlias
      );
      let expectedGuid;
      if (expectedGuidRaw !== void 0) {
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
      let expectedPath;
      if (expectedPathRaw !== void 0) {
        if (typeof expectedPathRaw !== "string" || expectedPathRaw.length === 0) {
          unavailable("Premiere clip edits expectedProjectPath must be a non-empty string");
        }
        expectedPath = normalizeProjectPath(expectedPathRaw);
        if (!expectedPath) {
          unavailable("Premiere clip edits expectedProjectPath must be a non-empty path");
        }
      }
      const projectIdentity = await checkActiveProjectIdentity(project, "clip edit");
      if (expectedGuid !== void 0 && (!projectIdentity.guid || projectIdentity.guid !== expectedGuid)) {
        clipIdentityMismatch("Premiere clip edits: active project GUID does not match expectedProjectGuid; nothing was changed");
      }
      if (expectedPath !== void 0 && (!projectIdentity.path || projectIdentity.path !== expectedPath)) {
        clipIdentityMismatch("Premiere clip edits: active project path does not match expectedProjectPath; nothing was changed");
      }
      const sequence = await requireSequence(request.args?.[0], project);
      const sequenceIds = sequenceIdentityStrings(sequence);
      if (!sequenceIds.length) {
        clipIdentityUnavailable("Premiere parent sequence identity is unavailable for a verifiable batch clip edit");
      }
      const mediaTypes = property(property(premiereModule(), "Constants"), "MediaType");
      const planned = [];
      const targetSequenceMap = /* @__PURE__ */ new Map();
      const usageByPos = /* @__PURE__ */ new Map();
      const usageByNativeId = /* @__PURE__ */ new Map();
      const usageByObj = /* @__PURE__ */ new WeakMap();
      const claimClipUsage = (target, snapshot, role, label) => {
        const posKey = clipPositionKey(target);
        const nativeKey = snapshot.idSource === "native" ? String(snapshot.id) : void 0;
        let usage = usageByPos.get(posKey);
        if (!usage && nativeKey !== void 0) usage = usageByNativeId.get(nativeKey);
        if (!usage && isObject(target.clip)) usage = usageByObj.get(target.clip);
        if (!usage) usage = {};
        usageByPos.set(posKey, usage);
        if (nativeKey !== void 0) usageByNativeId.set(nativeKey, usage);
        if (isObject(target.clip)) usageByObj.set(target.clip, usage);
        if (role === "clone") {
          if (usage.mutatedBy !== void 0) {
            unavailable(`Premiere clip edit ${label}: cannot clone and modify the same clip in one batch (conflicts with ${usage.mutatedBy})`);
          }
          usage.clonedBy = usage.clonedBy ?? label;
        } else {
          if (usage.mutatedBy !== void 0) {
            unavailable(`Premiere clip edit ${label}: duplicate or conflicting edit on the same clip in one batch (conflicts with ${usage.mutatedBy})`);
          }
          if (usage.clonedBy !== void 0) {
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
      if (operations.some((op) => property(op, "op") === "moveToTrack")) {
        return moveClipsToTracks(
          project,
          projectIdentity,
          sequence,
          sequenceIds,
          operations,
          checkDeadline,
          asString(request.options?.commandName) ?? "Move clips to tracks",
          claimClipUsage
        );
      }
      for (let index2 = 0; index2 < operations.length; index2 += 1) {
        const operation = operations[index2];
        if (!isObject(operation) || Array.isArray(operation)) {
          unavailable(`Premiere clip edit operation ${index2} must be an object`);
        }
        const kind = asString(property(operation, "op"));
        const label = `operation ${index2} (${kind ?? "?"})`;
        if (kind === "move") {
          countRef();
          const ref = property(operation, "clip");
          const { target, snapshot } = await resolveClipTarget(sequence, ref);
          claimClipUsage(target, snapshot, "mutate", label);
          const offsetRaw = agreeAliases(operation, ["offset", "timeOffset", "time_offset"], `${label} offset`, sameTimeAlias);
          const startRaw = agreeAliases(operation, ["start", "startTime", "start_time"], `${label} start`, sameTimeAlias);
          if (offsetRaw === void 0 === (startRaw === void 0)) {
            unavailable(`Premiere clip edit ${label}: give exactly one of offset or start`);
          }
          let currentStart = clipTickCount(snapshot.start);
          if (currentStart === void 0) {
            currentStart = clipTickCount(await readValue(target.clip, "getStartTime", "startTime", "start"));
          }
          if (currentStart === void 0) {
            unavailable(`Premiere clip edit ${label}: clip start time is unavailable`);
          }
          const offsetTicks = offsetRaw !== void 0 ? clipTimeTicks(offsetRaw, `Premiere clip edit ${label} offset`, true) : clipTimeTicks(startRaw, `Premiere clip edit ${label} start`, false) - currentStart;
          if (currentStart + offsetTicks < BigInt(0)) {
            unavailable(`Premiere clip edit ${label}: the clip would start before time zero`);
          }
          if (!property(target.clip, "createMoveAction")) unavailable("Premiere clip.createMoveAction");
          planned.push({ kind: "move", label, ref, snapshot, offsetRaw, startRaw });
        } else if (kind === "trim") {
          countRef();
          const ref = property(operation, "clip");
          const { target, snapshot } = await resolveClipTarget(sequence, ref);
          claimClipUsage(target, snapshot, "mutate", label);
          const field = (key, snake) => agreeAliases(operation, [key, snake], `${label} ${key}`, sameTimeAlias);
          const rawIn = field("inPoint", "in_point");
          const rawOut = field("outPoint", "out_point");
          const rawStart = field("start", "start");
          const rawEnd = field("end", "end");
          const mediaTime = rawIn !== void 0 || rawOut !== void 0;
          const sequenceTime = rawStart !== void 0 || rawEnd !== void 0;
          if (mediaTime && sequenceTime) {
            unavailable(`Premiere clip edit ${label}: do not mix media time inPoint/outPoint with sequence time start/end`);
          }
          if (!mediaTime && !sequenceTime) {
            unavailable(`Premiere clip edit ${label}: give at least one of inPoint, outPoint, start, end`);
          }
          const defs = [
            ["inPoint", "createSetInPointAction", rawIn],
            ["outPoint", "createSetOutPointAction", rawOut],
            ["start", "createSetStartAction", rawStart],
            ["end", "createSetEndAction", rawEnd]
          ];
          const ticks2 = {};
          const steps = [];
          for (const [key, methodName, raw] of defs) {
            if (raw === void 0) continue;
            ticks2[key] = clipTimeTicks(raw, `Premiere clip edit ${label} ${key}`, false);
            if (!property(target.clip, methodName)) unavailable(`Premiere clip.${methodName}`);
            steps.push({ key, methodName, value: premiereTickTime(raw) });
          }
          const currentIn = clipTickCount(snapshot.inPoint);
          const currentOut = clipTickCount(snapshot.outPoint);
          const currentStart = clipTickCount(snapshot.start);
          const currentEnd = clipTickCount(snapshot.end);
          if (mediaTime) {
            if (ticks2.inPoint !== void 0 && ticks2.outPoint !== void 0 && ticks2.inPoint >= ticks2.outPoint) {
              unavailable(`Premiere clip edit ${label}: inPoint must be less than outPoint`);
            }
            if (ticks2.inPoint !== void 0 && ticks2.outPoint === void 0 && currentOut !== void 0 && ticks2.inPoint >= currentOut) {
              unavailable(`Premiere clip edit ${label}: inPoint must be less than the current outPoint`);
            }
            if (ticks2.outPoint !== void 0 && ticks2.inPoint === void 0 && currentIn !== void 0 && ticks2.outPoint <= currentIn) {
              unavailable(`Premiere clip edit ${label}: outPoint must be greater than the current inPoint`);
            }
          } else {
            if (ticks2.start !== void 0 && ticks2.end !== void 0 && ticks2.start >= ticks2.end) {
              unavailable(`Premiere clip edit ${label}: start must be less than end`);
            }
            if (ticks2.start !== void 0 && ticks2.end === void 0 && currentEnd !== void 0 && ticks2.start >= currentEnd) {
              unavailable(`Premiere clip edit ${label}: start must be less than the current end`);
            }
            if (ticks2.end !== void 0 && ticks2.start === void 0 && currentStart !== void 0 && ticks2.end <= currentStart) {
              unavailable(`Premiere clip edit ${label}: end must be greater than the current start`);
            }
          }
          planned.push({ kind: "trim", label, ref, snapshot, mediaTime, ticks: ticks2, steps });
        } else if (kind === "clone") {
          countRef();
          const ref = property(operation, "clip");
          const { target, snapshot } = await resolveClipTarget(sequence, ref);
          claimClipUsage(target, snapshot, "clone", label);
          const targetRef = agreeAliases(operation, ["targetSequence", "target_sequence"], `${label} targetSequence`, sameScalarAlias);
          const targetSequence = targetRef === void 0 ? sequence : await requireSequence(targetRef, project);
          const targetSequenceIds = targetSequence === sequence ? sequenceIds : sequenceIdentityStrings(targetSequence);
          if (!targetSequenceIds.length) {
            clipIdentityUnavailable(`Premiere clip edit ${label}: clone target sequence identity is unavailable`);
          }
          if (targetSequence !== sequence) {
            targetSequenceMap.set(targetSequence, targetSequenceIds);
          }
          const timeOffsetRaw = agreeAliases(operation, ["timeOffset", "time_offset", "offset"], `${label} time offset`, sameTimeAlias);
          const timeOffsetTicks = timeOffsetRaw === void 0 ? BigInt(0) : clipTimeTicks(timeOffsetRaw, `Premiere clip edit ${label} time offset`, true);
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
          if (sourceStart === void 0) {
            sourceStart = clipTickCount(await readValue(target.clip, "getStartTime", "startTime", "start"));
          }
          if (sourceStart === void 0) {
            unavailable(`Premiere clip edit ${label}: clip start time is unavailable`);
          }
          if (sourceStart + timeOffsetTicks < BigInt(0)) {
            unavailable(`Premiere clip edit ${label}: the copy would start before time zero`);
          }
          const alignToVideo = optionalBooleanField(operation, ["alignToVideo", "align_to_video"], false, `Premiere clip edit ${label} alignToVideo (boolean)`);
          const insert = optionalBooleanField(operation, ["insert", "isInsert", "is_insert"], false, `Premiere clip edit ${label} insert (boolean)`);
          const editor = sequenceEditor(targetSequence);
          if (!property(editor, "createCloneTrackItemAction")) {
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
          if (!property(editor, "createRemoveItemsAction")) {
            unavailable("Premiere SequenceEditor.createRemoveItemsAction");
          }
          const removeRefs = [];
          for (const ref of refs) {
            countRef();
            const { target, snapshot } = await resolveClipTarget(sequence, ref);
            claimClipUsage(target, snapshot, "mutate", label);
            const nativeType = property(mediaTypes, target.mediaType === "video" ? "VIDEO" : "AUDIO");
            if (nativeType === void 0) unavailable("Premiere MediaType constant");
            removeRefs.push({ ref, snapshot, mediaType: target.mediaType });
          }
          planned.push({ kind: "remove", label, refs: removeRefs, ripple });
        } else {
          unavailable(`Premiere clip edit ${label}: op must be move, trim, clone or remove`);
        }
      }
      const guardMap = /* @__PURE__ */ new Map();
      const recheck = async (ref, expected) => {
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
      const creators = [];
      const removals = [];
      for (const op of planned) {
        if (op.kind === "move") {
          const rechecked = await recheck(op.ref, op.snapshot);
          let currentStart = clipTickCount(rechecked.snapshot.start);
          if (currentStart === void 0) {
            currentStart = clipTickCount(await readValue(rechecked.target.clip, "getStartTime", "startTime", "start"));
          }
          if (currentStart === void 0) {
            unavailable(`Premiere clip edit ${op.label}: clip start time is unavailable`);
          }
          let offsetValue;
          let offsetTicks;
          if (op.offsetRaw !== void 0) {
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
          const create = property(rechecked.target.clip, "createMoveAction");
          if (!create) unavailable("Premiere clip.createMoveAction");
          creators.push(() => create.call(rechecked.target.clip, offsetValue));
        } else if (op.kind === "trim") {
          const rechecked = await recheck(op.ref, op.snapshot);
          const currentIn = clipTickCount(rechecked.snapshot.inPoint);
          const currentOut = clipTickCount(rechecked.snapshot.outPoint);
          const currentStart = clipTickCount(rechecked.snapshot.start);
          const currentEnd = clipTickCount(rechecked.snapshot.end);
          if (op.mediaTime) {
            if (op.ticks.inPoint !== void 0 && op.ticks.outPoint === void 0 && currentOut !== void 0 && op.ticks.inPoint >= currentOut) {
              unavailable(`Premiere clip edit ${op.label}: inPoint must be less than the current outPoint`);
            }
            if (op.ticks.outPoint !== void 0 && op.ticks.inPoint === void 0 && currentIn !== void 0 && op.ticks.outPoint <= currentIn) {
              unavailable(`Premiere clip edit ${op.label}: outPoint must be greater than the current inPoint`);
            }
          } else {
            if (op.ticks.start !== void 0 && op.ticks.end === void 0 && currentEnd !== void 0 && op.ticks.start >= currentEnd) {
              unavailable(`Premiere clip edit ${op.label}: start must be less than the current end`);
            }
            if (op.ticks.end !== void 0 && op.ticks.start === void 0 && currentStart !== void 0 && op.ticks.end <= currentStart) {
              unavailable(`Premiere clip edit ${op.label}: end must be greater than the current start`);
            }
          }
          for (const step of op.steps) {
            const create = property(rechecked.target.clip, step.methodName);
            if (!create) unavailable(`Premiere clip.${step.methodName}`);
            creators.push(() => create.call(rechecked.target.clip, step.value));
          }
        } else if (op.kind === "clone") {
          const rechecked = await recheck(op.ref, op.snapshot);
          const trackIndex = rechecked.target.trackIndex + (rechecked.target.mediaType === "video" ? op.videoTrackOffset : op.audioTrackOffset);
          if (trackIndex < 0) {
            unavailable(`Premiere clip edit ${op.label}: the track offset goes below the first track`);
          }
          let sourceStart = clipTickCount(rechecked.snapshot.start);
          if (sourceStart === void 0) {
            sourceStart = clipTickCount(await readValue(rechecked.target.clip, "getStartTime", "startTime", "start"));
          }
          if (sourceStart === void 0) {
            unavailable(`Premiere clip edit ${op.label}: clip start time is unavailable`);
          }
          if (sourceStart + op.timeOffsetTicks < BigInt(0)) {
            unavailable(`Premiere clip edit ${op.label}: the copy would start before time zero`);
          }
          const editor = sequenceEditor(op.targetSequence);
          const create = property(editor, "createCloneTrackItemAction");
          if (!create) unavailable("Premiere SequenceEditor.createCloneTrackItemAction");
          creators.push(
            () => create.call(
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
          const create = property(editor, "createRemoveItemsAction");
          if (!create) unavailable("Premiere SequenceEditor.createRemoveItemsAction");
          const byType = /* @__PURE__ */ new Map();
          for (const entry of op.refs) {
            const rechecked = await recheck(entry.ref, entry.snapshot);
            const list = byType.get(rechecked.target.mediaType) ?? [];
            list.push(rechecked.target.clip);
            byType.set(rechecked.target.mediaType, list);
          }
          for (const [mediaType, clips] of byType) {
            const nativeType = property(mediaTypes, mediaType === "video" ? "VIDEO" : "AUDIO");
            if (nativeType === void 0) unavailable("Premiere MediaType constant");
            const group = { clips };
            removals.push(group);
            creators.push(() => create.call(editor, group.selection, op.ripple, nativeType, false));
          }
        }
      }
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
      if (expectedGuid !== void 0 && (!finalProjectIdentity.guid || finalProjectIdentity.guid !== expectedGuid)) {
        clipIdentityMismatch("Premiere clip edits: active project GUID does not match expectedProjectGuid; nothing was changed");
      }
      if (expectedPath !== void 0 && (!finalProjectIdentity.path || finalProjectIdentity.path !== expectedPath)) {
        clipIdentityMismatch("Premiere clip edits: active project path does not match expectedProjectPath; nothing was changed");
      }
      const guard = {
        project,
        projectIdentity: finalProjectIdentity,
        sequence,
        sequenceIds,
        targetSequences: Array.from(targetSequenceMap.entries()).map(([seq, ids]) => ({ sequence: seq, ids })),
        clips: Array.from(guardMap.values())
      };
      const commandName = asString(request.options?.commandName) ?? "Edit clips";
      checkDeadline();
      await withTrackItemSelections(
        removals,
        () => executeProjectActions(project, creators, commandName, () => verifyBatchWriteUnderLock(guard, checkDeadline))
      );
      const warnings = [];
      let projectPayload = null;
      let sequencePayload = null;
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
        ...warnings.length ? { readbackWarnings: warnings } : {}
      };
    });
  }
  function firstDefined(payload, ...names) {
    for (const name of names) {
      const value = property(payload, name);
      if (value !== void 0 && value !== null) return value;
    }
    return void 0;
  }
  function optionalTickTime(value) {
    return value === void 0 || value === null ? void 0 : premiereTickTime(value);
  }
  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }
  function toTicks(value) {
    const ticks2 = asString(property(value, "ticks"));
    if (ticks2 !== void 0 && /^-?\d+$/.test(ticks2)) return BigInt(ticks2);
    const seconds = asNumber(property(value, "seconds"));
    if (seconds !== void 0 && Number.isFinite(seconds)) {
      return BigInt(Math.round(seconds * TICKS_PER_SECOND));
    }
    return void 0;
  }
  function compareTickTimes(a, b) {
    const aTicks = asString(property(a, "ticks"));
    const bTicks = asString(property(b, "ticks"));
    if (aTicks !== void 0 && bTicks !== void 0 && /^-?\d+$/.test(aTicks) && /^-?\d+$/.test(bTicks)) {
      const left2 = BigInt(aTicks);
      const right2 = BigInt(bTicks);
      return left2 < right2 ? -1 : left2 > right2 ? 1 : 0;
    }
    const aSeconds = asNumber(property(a, "seconds"));
    const bSeconds = asNumber(property(b, "seconds"));
    if (aSeconds !== void 0 && bSeconds !== void 0 && Number.isFinite(aSeconds) && Number.isFinite(bSeconds)) {
      return aSeconds < bSeconds ? -1 : aSeconds > bSeconds ? 1 : 0;
    }
    const left = toTicks(a);
    const right = toTicks(b);
    if (left !== void 0 && right !== void 0) {
      return left < right ? -1 : left > right ? 1 : 0;
    }
    return void 0;
  }
  async function readBackAfterEdit(sequence, item) {
    const warnings = [];
    let serializedSequence = null;
    let serializedItem = null;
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
      ...warnings.length ? { readbackWarnings: warnings } : {}
    };
  }
  function normalizeProjectPath(raw) {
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
  async function readProjectIdentity(project, item) {
    let ownerProject = project;
    if (item !== void 0) {
      try {
        const itemProject = await readValue(item, "getProject", "project");
        if (itemProject !== void 0 && itemProject !== null) ownerProject = itemProject;
      } catch {
        ownerProject = project;
      }
    }
    let guid = "";
    try {
      const rawGuid = serializeId(await readValue(ownerProject, "getGuid", "guid", "id"));
      if (rawGuid !== void 0 && rawGuid !== null && String(rawGuid) !== "") guid = String(rawGuid);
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
      if (oid === void 0) {
        oid = ++nextProjectObjectId;
        projectObjectIds.set(ownerProject, oid);
      }
      return { key: `proj:obj:${oid}` };
    }
    return { key: "proj:unknown" };
  }
  async function itemTaintSuffix(item) {
    const id = await projectItemId(item);
    if (id !== void 0 && id !== null && String(id) !== "") return `id:${String(id)}`;
    const treePath = asString(property(item, "treePath"));
    if (treePath) return `tree:${treePath}`;
    const mediaPath = await projectItemMediaPath(item);
    if (mediaPath) return `media:${mediaPath}`;
    const name = asString(property(item, "name"));
    if (name) return `name:${name}`;
    return void 0;
  }
  async function projectItemTaintLookup(project, item) {
    const projectId = await readProjectIdentity(project, item);
    const itemSuffix = await itemTaintSuffix(item);
    const primaryKey = itemSuffix !== void 0 ? `${projectId.key}|${itemSuffix}` : void 0;
    return { projectId, itemSuffix, primaryKey };
  }
  function propagateProjectTaints(fromProjKey, toProjKey) {
    if (!fromProjKey || !toProjKey || fromProjKey === toProjKey) return;
    const fromPrefix = `${fromProjKey}|`;
    const copies = [];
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
  function getTaintedMarkState(item, key) {
    if (key !== void 0) return taintedProjectItemsByKey.get(key);
    if (isObject(item)) return taintedProjectItemsByRef.get(item);
    return void 0;
  }
  function markProjectItemTainted(item, key, state) {
    if (key !== void 0) {
      taintedProjectItemsByKey.set(key, state);
      return;
    }
    if (isObject(item)) taintedProjectItemsByRef.set(item, state);
  }
  function clearTaintedMarkState(item, key) {
    if (key !== void 0) {
      taintedProjectItemsByKey.delete(key);
      return;
    }
    if (isObject(item)) taintedProjectItemsByRef.delete(item);
  }
  async function readItemMarkStates(clipItem, premiere) {
    const mediaTypeEnum = property(property(premiere, "Constants") ?? property(premiere, "constants"), "MediaType");
    const videoType = property(mediaTypeEnum, "VIDEO");
    const audioType = property(mediaTypeEnum, "AUDIO");
    const mediaTargets = [];
    if (videoType !== void 0) mediaTargets.push({ label: "video", value: videoType });
    if (audioType !== void 0) mediaTargets.push({ label: "audio", value: audioType });
    if (!mediaTargets.length) mediaTargets.push({ label: "default", value: void 0 });
    const readings = [];
    const unknownDetails = [];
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
      const getChain = property(clipItem, "getComponentChain");
      if (getChain) {
        const streamPresent = async (mediaType) => {
          try {
            const chain = await maybePromise(getChain.call(clipItem, mediaType));
            return chain !== null && chain !== void 0;
          } catch {
            return true;
          }
        };
        const hasVideo = await streamPresent(videoReading.mediaType);
        const hasAudio = await streamPresent(audioReading.mediaType);
        if (!hasVideo && hasAudio && videoReading.inState.kind === "unset" && videoReading.outState.kind === "unset") {
          return { inState: audioReading.inState, outState: audioReading.outState };
        }
        if (!hasAudio && hasVideo && audioReading.inState.kind === "unset" && audioReading.outState.kind === "unset") {
          return { inState: videoReading.inState, outState: videoReading.outState };
        }
      }
      if (!markStatesEqual(videoReading.inState, audioReading.inState) || !markStatesEqual(videoReading.outState, audioReading.outState)) {
        unavailable("Premiere project item video and audio marks differ and cannot be restored separately");
      }
    }
    return { inState: readings[0].inState, outState: readings[0].outState };
  }
  async function assertProjectItemNotTainted(item, lookup, requestSeq, premiere) {
    let cachedRead;
    const verifyAgainstTaint = async (taint) => {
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
      if (markStatesEqual(cachedRead.current.inState, taint.expectedIn) && markStatesEqual(cachedRead.current.outState, taint.expectedOut)) {
        return;
      }
      unavailable(
        `Premiere project item marks still do not match their original values after a previous failed restore (${taint.reason}); inspect and restore the item marks before retrying`
      );
    };
    const exact = getTaintedMarkState(item, lookup.primaryKey);
    if (exact) {
      await verifyAgainstTaint(exact);
      clearTaintedMarkState(item, lookup.primaryKey);
    }
    if (lookup.itemSuffix && lookup.projectId.guid && lookup.projectId.path) {
      const pathlessKey = `proj:guid:${lookup.projectId.guid}|${lookup.itemSuffix}`;
      const pathlessTaint = taintedProjectItemsByKey.get(pathlessKey);
      if (pathlessTaint && !pathlessTaint.verifiedPaths?.has(lookup.projectId.path)) {
        await verifyAgainstTaint(pathlessTaint);
        if (!pathlessTaint.verifiedPaths) pathlessTaint.verifiedPaths = /* @__PURE__ */ new Set();
        pathlessTaint.verifiedPaths.add(lookup.projectId.path);
      }
    }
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
  function markStatesEqual(a, b) {
    if (a.kind === "unset" && b.kind === "unset") return true;
    if (a.kind === "set" && b.kind === "set") return compareTickTimes(a.value, b.value) === 0;
    return false;
  }
  async function readMarkState(item, method3, prop, mediaType) {
    const getter = property(item, method3);
    if (getter) {
      try {
        const value = await maybePromise(mediaType === void 0 ? getter.call(item) : getter.call(item, mediaType));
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
    return { kind: "unknown", reason: `missing ${method3}/${prop}` };
  }
  function classifyMarkValue(value) {
    if (value === void 0 || value === null || !isObject(value)) {
      return { kind: "unknown", reason: "mark getter returned an empty or non-TickTime value" };
    }
    const rawTicks = property(value, "ticks");
    const rawSeconds = property(value, "seconds");
    const hasTicks = rawTicks !== void 0 && rawTicks !== null;
    const hasSeconds = rawSeconds !== void 0 && rawSeconds !== null;
    if (!hasTicks && !hasSeconds) {
      return { kind: "unknown", reason: "mark value has neither ticks nor seconds" };
    }
    let ticksValue;
    if (hasTicks) {
      if (typeof rawTicks !== "string" || !/^-?\d+$/.test(rawTicks)) {
        return { kind: "unknown", reason: "mark value has invalid ticks" };
      }
      ticksValue = BigInt(rawTicks);
    }
    let secondsValue;
    if (hasSeconds) {
      if (typeof rawSeconds !== "number" || !Number.isFinite(rawSeconds)) {
        return { kind: "unknown", reason: "mark value has non-finite seconds" };
      }
      secondsValue = rawSeconds;
    }
    if (ticksValue !== void 0 && secondsValue !== void 0) {
      if (ticksValue < BigInt(0) !== secondsValue < 0) {
        return { kind: "unknown", reason: "mark value has contradictory ticks and seconds signs" };
      }
    }
    if (ticksValue !== void 0 && ticksValue < BigInt(0) || secondsValue !== void 0 && secondsValue < 0) {
      return { kind: "unset" };
    }
    return { kind: "set", value };
  }
  async function mediaBounds(clipItem) {
    const getMedia = property(clipItem, "getMedia");
    const media = getMedia ? await maybePromise(getMedia.call(clipItem)) : void 0;
    if (!media) return void 0;
    const start = await maybePromise(property(media, "start"));
    const duration = await maybePromise(property(media, "duration"));
    const add = property(start, "add");
    if (!start || !duration || !add) return void 0;
    return { start, end: add.call(start, duration) };
  }
  function premiereTickTime(value) {
    const tickTime = property(premiereModule(), "TickTime");
    const ticks2 = typeof value === "string" ? value : property(value, "ticks");
    if (ticks2 !== void 0) {
      const createWithTicks = property(tickTime, "createWithTicks");
      if (typeof ticks2 !== "string" || !/^-?\d+$/.test(ticks2) || !createWithTicks) unavailable("Premiere TickTime ticks");
      return createWithTicks.call(tickTime, ticks2);
    }
    const seconds = asNumber(isObject(value) ? property(value, "seconds") : value);
    if (seconds === void 0 || !Number.isFinite(seconds)) unavailable("Premiere TickTime seconds");
    const createWithSeconds = property(tickTime, "createWithSeconds");
    if (!createWithSeconds) unavailable("Premiere TickTime.createWithSeconds");
    return createWithSeconds.call(tickTime, seconds);
  }
  async function executeProjectAction(project, createAction, commandName) {
    await executeProjectActions(project, [createAction], commandName);
  }
  async function executeProjectActions(project, createActions, commandName, beforeWrite, requireConfirmation = false) {
    const execute = property(project, "executeTransaction");
    if (!execute) unavailable("Premiere project.executeTransaction");
    let result;
    let callbackRan = false;
    let transactionReturned = false;
    let callbackError;
    const run = () => {
      if (callbackRan) unavailable("Premiere project edit callback ran more than once");
      callbackRan = true;
      try {
        beforeWrite?.();
        result = execute.call(project, (compound) => {
          const add = property(compound, "addAction") ?? property(compound, "add");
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
    const lockedAccess = property(project, "lockedAccess");
    if (lockedAccess) {
      let lockResult;
      try {
        lockResult = await maybePromise(lockedAccess.call(project, run));
      } catch (error) {
        if (callbackError !== void 0) throw callbackError;
        throw error;
      }
      if (callbackError !== void 0) throw callbackError;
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
  async function activeSequence(project) {
    project = project ?? await activeProject();
    const direct = property(project, "activeSequence") ?? property(project, "active_sequence");
    if (direct) return direct;
    const getActiveSequence = property(project, "getActiveSequence") ?? property(project, "getActiveSequenceProjectItem");
    if (getActiveSequence) return await maybePromise(getActiveSequence.call(project));
    const premiere = premiereModule();
    return property(premiere, "activeSequence") ?? property(property(premiere, "app"), "activeSequence");
  }
  async function findSequence(idOrName, project) {
    project = project ?? await activeProject();
    const active = await activeSequence(project);
    if (idOrName === void 0 || idOrName === null) return active;
    if (sequenceIdentityMatches(active, idOrName)) return active;
    const sequences = await projectSequences(project);
    const byIdentity = sequences.find((sequence) => sequenceIdentityMatches(sequence, idOrName));
    if (byIdentity) return byIdentity;
    if (sequenceNameMatches(active, idOrName)) return active;
    return sequences.find((sequence) => sequenceNameMatches(sequence, idOrName));
  }
  async function requireSequence(idOrName, project) {
    const sequence = await findSequence(idOrName, project);
    if (!sequence) unavailable("Premiere sequence");
    return sequence;
  }
  function sequenceIdentityMatches(sequence, idOrName) {
    if (!isObject(sequence) || idOrName === void 0 || idOrName === null) return false;
    const target = String(idOrName);
    const values = [
      property(sequence, "id"),
      property(sequence, "guid"),
      property(sequence, "sequenceId"),
      property(sequence, "sequenceID")
    ];
    return values.some((value) => {
      if (value === void 0 || value === null) return false;
      const serialized = serializeId(value);
      return serialized !== void 0 && String(serialized) === target;
    });
  }
  function sequenceNameMatches(sequence, idOrName) {
    if (!isObject(sequence) || idOrName === void 0 || idOrName === null) return false;
    return asString(property(sequence, "name")) === String(idOrName);
  }
  function isThenable2(value) {
    return (isObject(value) || typeof value === "function") && typeof value.then === "function";
  }
  function serializeProject(project) {
    if (!isObject(project)) return null;
    return {
      id: serializeId(property(project, "guid") ?? property(project, "id")),
      guid: serializeId(property(project, "guid")),
      name: asString(property(project, "name")),
      path: asString(property(project, "path")),
      itemCount: asNumber(property(project, "itemCount")) ?? asNumber(property(project, "numItems"))
    };
  }
  async function rootProjectItem(project) {
    project = project ?? await activeProject();
    const getRootItem = property(project, "getRootItem");
    if (getRootItem) return await maybePromise(getRootItem.call(project));
    return property(project, "rootItem") ?? property(project, "root") ?? property(project, "rootProjectItem");
  }
  async function requireProjectItem(idOrName, project) {
    const root = await rootProjectItem(project);
    const item = await findProjectItem(root, idOrName);
    if (!item) unavailable("Premiere project item");
    return item;
  }
  async function importFiles(request) {
    const project = await activeProject();
    if (!project) unavailable("Premiere project");
    const payload = isObject(request.args?.[0]) ? request.args?.[0] : { filePaths: request.args?.[0] };
    const filePaths = normalizeFilePaths(property(payload, "filePaths") ?? property(payload, "paths") ?? property(payload, "path"));
    if (filePaths.length === 0) unavailable("Premiere import file paths");
    const targetBinId = property(payload, "targetBin") ?? property(payload, "target_bin") ?? property(payload, "targetBinId") ?? property(payload, "target_bin_id");
    const targetBin = targetBinId === void 0 || targetBinId === null ? await rootProjectItem(project) : await requireProjectItem(targetBinId);
    const importProjectFiles = property(project, "importFiles");
    if (!importProjectFiles) unavailable("Premiere project.importFiles");
    const suppressUI = booleanValue(property(payload, "suppressUI") ?? property(payload, "suppress_ui")) ?? true;
    const asNumberedStills = booleanValue(property(payload, "asNumberedStills") ?? property(payload, "as_numbered_stills")) ?? false;
    const result = await maybePromise(importProjectFiles.call(project, filePaths, suppressUI, targetBin, asNumberedStills));
    if (result === false) unavailable("Premiere project importFiles failed");
    const resultItems = await collectionItems(result);
    if (resultItems.length > 0) return serializeProjectItems(resultItems);
    return serializeProjectItems(await findImportedProjectItems(filePaths, targetBin ?? await rootProjectItem(project)));
  }
  async function projectItemChildren(request) {
    const item = request.args?.[0] === void 0 || request.args?.[0] === null ? await rootProjectItem() : await requireProjectItem(request.args?.[0]);
    return serializeProjectItems(await projectItemChildObjects(item));
  }
  async function selectedProjectItems() {
    const premiere = premiereModule();
    const project = await activeProject();
    const projectUtils = property(premiere, "ProjectUtils") ?? property(premiere, "projectUtils");
    const getSelection = property(projectUtils, "getSelection");
    if (getSelection) {
      const selection2 = await maybePromise(getSelection.call(projectUtils, project));
      return serializeProjectItems(await collectionItems(await readValue(selection2, "getItems") ?? selection2, true));
    }
    const selection = property(project, "selection") ?? property(premiere, "selection");
    return serializeProjectItems(await collectionItems(selection, true));
  }
  async function projectItemsByMediaPath(request) {
    const root = request.args?.[0] === void 0 || request.args?.[0] === null ? await rootProjectItem() : await requireProjectItem(request.args?.[0]);
    const matchString = asString(request.args?.[1]) ?? "";
    const ignoreSubclips = booleanValue(request.args?.[2]) ?? false;
    if (!matchString) unavailable("Premiere media path match");
    const directFind = property(root, "findItemsMatchingMediaPath");
    if (directFind) return serializeProjectItems(await collectionItems(await maybePromise(directFind.call(root, matchString, ignoreSubclips))));
    if (ignoreSubclips) unavailable("Premiere media path search excluding subclips");
    return serializeProjectItems(await findProjectItemsMatchingMediaPath(root, matchString));
  }
  async function editMediaItem(request, move) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const id = editId(request.args?.[0]);
      const destination = move ? editId(request.args?.[1]) : void 0;
      const scope = request.args?.[move ? 2 : 1];
      await checkProjectScope(project, scope);
      const items = await projectItemIndex(project, scanCollection);
      const source = items.get(id);
      if (!source?.parent) unavailable("Premiere non-root project item");
      const { item, parent } = source;
      const clip = await castProjectItem(item, "ClipProjectItem");
      const direct = await readValue(item, "getMediaFilePath", "mediaPath");
      const mediaPath = direct === void 0 ? await readValue(clip, "getMediaFilePath") : direct;
      if (!clip || await castProjectItem(item, "FolderItem") || await readValue(clip, "isSequence") !== false || await readValue(clip, "isMulticamClip") !== false || await readValue(clip, "isMergedClip") !== false || typeof mediaPath !== "string" || !mediaPath.trim()) {
        unavailable("Premiere ordinary file-backed media clip");
      }
      const folder = await castProjectItem(parent, "FolderItem");
      const parentId = editId(await projectItemId(parent));
      const action = move ? "createMoveItemAction" : "createRemoveItemAction";
      const create = property(folder, action);
      if (!create) unavailable(`Premiere FolderItem.${action}`);
      let target;
      if (destination !== void 0) {
        target = await castProjectItem(items.get(destination)?.item, "FolderItem");
        if (!target || destination === parentId) unavailable("Premiere different destination bin");
      } else {
        const sequences = await sequenceIndex(project, scanCollection);
        await requireUnusedItem(sequences, items, id);
        const current = await sequenceIndex(project, scanCollection);
        if (current.size !== sequences.size || [...sequences.keys()].some((key) => !current.has(key))) {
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
        if (!active.ok && active.kind !== "promise" || active.ok && syncProjectIdentityCompare(active.value, identity) !== "matched") {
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
        if (!confirmed || after.size !== items.size - (move ? 0 : 1) || [...after.keys()].some((key) => !items.has(key))) {
          throw new Error("Unexpected project tree after media edit");
        }
        return { ...result, [move ? "moved" : "removed"]: true, readbackConfirmed: true };
      } catch (error) {
        return {
          ...result,
          [move ? "moved" : "removed"]: false,
          editCommitted: true,
          readbackConfirmed: false,
          readbackWarnings: [errorMessage(error)]
        };
      }
    });
  }
  async function createBin(request) {
    const project = await activeProject();
    const payload = isObject(request.args?.[0]) ? request.args?.[0] : { parentId: request.args?.[0], name: request.args?.[1] };
    const name = asString(property(payload, "name"));
    if (!name) unavailable("Premiere bin name");
    const parentId = property(payload, "parentId") ?? property(payload, "parent_id");
    const resolvedParent = parentId === void 0 || parentId === null ? await rootProjectItem(project) : await requireProjectItem(parentId);
    const parent = await castProjectItem(resolvedParent, "FolderItem") ?? resolvedParent;
    if (!parent) unavailable("Premiere parent bin");
    const existingIds = new Set(await Promise.all((await projectItemChildObjects(parent)).map(projectItemId)));
    const makeUnique = booleanValue(property(payload, "makeUnique") ?? property(payload, "make_unique")) ?? true;
    const createDirect = property(parent, "createBin");
    if (createDirect) {
      const created = await maybePromise(createDirect.call(parent, name, makeUnique));
      if (created === false) unavailable("Premiere bin creation failed");
      if (isObject(created)) return serializeProjectItem(created);
    } else {
      const createAction = property(parent, "createBinAction");
      if (!createAction) unavailable("Premiere bin.create");
      await executeProjectAction(project, () => createAction.call(parent, name, makeUnique), asString(request.options?.commandName) ?? "Create bin");
    }
    const createdChildren = [];
    for (const child of await projectItemChildObjects(parent)) {
      const id = await projectItemId(child);
      if (id !== void 0 && !existingIds.has(id)) createdChildren.push(child);
    }
    if (createdChildren.length !== 1) unavailable("Premiere newly created bin identity");
    return serializeProjectItem(createdChildren[0]);
  }
  async function serializeSequences(sequences) {
    return (await Promise.all(sequences.map(serializeSequence))).filter((sequence) => sequence !== null);
  }
  async function serializeSequence(sequence) {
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
  function sequenceId(sequence) {
    return serializeId(property(sequence, "id") ?? property(sequence, "guid") ?? property(sequence, "sequenceId") ?? property(sequence, "sequenceID"));
  }
  async function sequenceTracks(sequence, mediaType, read = collectionItems) {
    const prefix = mediaType === "video" ? "Video" : "Audio";
    const getCount = property(sequence, `get${prefix}TrackCount`);
    const getTrack = property(sequence, `get${prefix}Track`);
    if (getCount || getTrack) {
      if (!getCount || !getTrack) unavailable(`Premiere ${mediaType} track enumeration`);
      const count = await maybePromise(getCount.call(sequence));
      validateCollectionCount(count);
      const tracks = [];
      for (let index2 = 0; index2 < count; index2 += 1) {
        const track = await maybePromise(getTrack.call(sequence, index2));
        if (!isObject(track)) unavailable(`Premiere ${mediaType} track at index ${index2}`);
        tracks.push(track);
      }
      return tracks;
    }
    const propertyName = mediaType === "video" ? "videoTracks" : "audioTracks";
    return await read(property(sequence, propertyName), true);
  }
  async function serializeTracks(tracks, mediaType) {
    return Promise.all(tracks.map((track, index2) => serializeTrack(track, index2, mediaType)));
  }
  async function serializeTrack(track, index2, mediaType) {
    if (!isObject(track)) unavailable("Premiere track object");
    return {
      id: serializeId(property(track, "id") ?? property(track, "trackID") ?? property(track, "trackId")) ?? index2,
      name: asString(property(track, "name")),
      index: asNumber(await readValue(track, "getIndex", "index")) ?? index2,
      mediaType,
      isLocked: booleanValue(await readValue(track, "isLocked", "locked")),
      isMuted: booleanValue(await readValue(track, "isMuted", "muted")),
      isTargeted: booleanValue(await readValue(track, "isTargeted", "targeted")),
      typename: asString(property(track, "typename")) ?? asString(property(track, "typeName"))
    };
  }
  async function audioBoolean(receiver, getter) {
    const read = property(receiver, getter);
    if (typeof read !== "function") unavailable("Premiere audio " + getter);
    const value = await maybePromise(read.call(receiver));
    if (typeof value !== "boolean") unavailable("Premiere audio " + getter + " boolean");
    return value;
  }
  async function audioSequence(project, key, scope) {
    await checkProjectScope(project, scope);
    const sequence = (await sequenceIndex(project)).get(editId(key));
    if (!sequence) clipIdentityMismatch("Premiere audio sequence ID does not match");
    return sequence;
  }
  async function setAudioTrackMute(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const [key, ref, muted, scope] = request.args ?? [];
      if (typeof muted !== "boolean" || !isObject(ref) || ref.mediaType !== "audio") unavailable("Premiere audio track and boolean mute state");
      const index2 = ref.index;
      if (typeof index2 !== "number" || !Number.isSafeInteger(index2) || index2 < 0) unavailable("Premiere audio track index");
      const read = async () => {
        const sequence = await audioSequence(project, key, scope);
        const track2 = (await sequenceTracks(sequence, "audio"))[index2];
        const id = serializeId(property(track2, "id") ?? property(track2, "trackID") ?? property(track2, "trackId"));
        if (!track2 || editId(id) !== editId(ref.id) || (await readValue(track2, "getIndex", "index") ?? index2) !== index2) {
          clipIdentityMismatch("Premiere audio track ID or index changed");
        }
        const value = await audioBoolean(track2, "isMuted");
        await checkProjectScope(project, scope);
        return { track: track2, value };
      };
      const { track, value: before } = await read();
      if (before === muted) return { trackIndex: index2, before, after: before, changed: false, nativeResult: null, readbackConfirmed: true };
      const set = property(track, "setMute");
      if (typeof set !== "function") unavailable("Premiere audio track.setMute");
      if (booleanValue(await readValue(track, "isLocked", "locked")) === true) unavailable("Premiere audio track is locked");
      await checkProjectScope(project, scope);
      checkDeadline();
      const result = await maybePromise(set.call(track, muted));
      const nativeResult = typeof result === "boolean" ? result : null;
      const after = await read().then((state) => state.value, () => null);
      const changed = after === null ? null : after !== before;
      return { trackIndex: index2, before, after, changed, nativeResult, readbackConfirmed: nativeResult === true && after === muted };
    });
  }
  async function setAudioClipEnabled(request) {
    return withProjectEditLock(request, async (project, checkDeadline) => {
      const [key, ref, enabled, scope] = request.args ?? [];
      if (typeof enabled !== "boolean" || !isObject(ref)) unavailable("Premiere audio clip snapshot and boolean enabled state");
      const sequence = await audioSequence(project, key, scope);
      const { target, snapshot } = await resolveClipTarget(sequence, ref);
      if (target.mediaType !== "audio") clipIdentityMismatch("Premiere audio clip required");
      const { trackIndex, clipIndex } = target;
      const read = async (parent) => {
        const current2 = await revalidateClipBeforeLock(parent, ref, snapshot);
        const item = current2.target;
        if (item.mediaType !== "audio" || item.trackIndex !== trackIndex || item.clipIndex !== clipIndex) {
          clipIdentityStale("Premiere audio clip moved");
        }
        if (booleanValue(await readValue(item.track, "isLocked", "locked")) === true) unavailable("Premiere audio track is locked");
        const value = !await audioBoolean(item.clip, "isDisabled");
        if (current2.snapshot.isEnabled !== value) unavailable("Premiere audio clip state is inconsistent");
        const projectIdentity2 = await checkProjectScope(project, scope);
        return { current: current2, value, projectIdentity: projectIdentity2 };
      };
      const { current, value: before, projectIdentity } = await read(sequence);
      if (before === enabled) {
        return { trackIndex, before, after: before, changed: false, committed: false, editCommitted: false, readbackConfirmed: true };
      }
      const create = property(current.target.clip, "createSetDisabledAction");
      if (typeof create !== "function") unavailable("Premiere audio clip.createSetDisabledAction");
      const guard = { project, projectIdentity, sequence, sequenceIds: sequenceIdentityStrings(sequence), ...current };
      let created = false;
      await executeProjectActions(project, [() => {
        const action = create.call(current.target.clip, !enabled);
        created = Boolean(action);
        return action;
      }], "Set audio clip enabled", () => verifyClipWriteUnderLock(guard, checkDeadline), true);
      if (!created) unavailable("Premiere audio clip edit outcome unknown. Inspect the clip before any further edit");
      const after = await audioSequence(project, key, scope).then(read).then((state) => state.value, () => null);
      const changed = after === null ? null : after !== before;
      return { trackIndex, before, after, changed, committed: true, editCommitted: true, readbackConfirmed: after === enabled };
    });
  }
  async function trackClips(request) {
    const sequence = await requireSequence(request.args?.[0]);
    const mediaType = normalizeMediaType(request.args?.[1]);
    const found = await findTrack(sequence, mediaType, request.args?.[2]);
    if (!found) unavailable("Premiere track");
    const clips = await trackClipObjects(found.track);
    return Promise.all(clips.map((clip, index2) => serializeClip(clip, sequence, mediaType, found.index, index2)));
  }
  async function selectedClips(sequence) {
    const selected = [];
    let count = 0;
    for (const mediaType of ["video", "audio"]) {
      const tracks = await sequenceTracks(sequence, mediaType);
      for (let trackIndex = 0; trackIndex < tracks.length; trackIndex += 1) {
        const clips = await trackClipObjects(tracks[trackIndex]);
        count += clips.length;
        validateCollectionCount(count);
        for (let index2 = 0; index2 < clips.length; index2 += 1) {
          if (booleanValue(await readValue(clips[index2], "getIsSelected", "isSelected", "selected")) === true) {
            selected.push(await serializeClip(clips[index2], sequence, mediaType, trackIndex, index2));
          }
        }
      }
    }
    return selected;
  }
  async function findTrack(sequence, mediaType, idOrIndex) {
    const tracks = await sequenceTracks(sequence, mediaType);
    let index2 = 0;
    if (idOrIndex !== void 0 && idOrIndex !== null) {
      const matches = (value) => value !== void 0 && String(value) === String(idOrIndex);
      index2 = tracks.findIndex((track) => matches(serializeId(property(track, "id") ?? property(track, "trackID") ?? property(track, "trackId"))));
      if (index2 < 0) index2 = tracks.findIndex((track) => matches(property(track, "name")));
      if (index2 < 0) {
        const indices = await Promise.all(tracks.map((track, position) => readValue(track, "getIndex", "index").then((value) => value ?? position)));
        index2 = indices.findIndex(matches);
      }
    }
    return index2 >= 0 && tracks[index2] ? { track: tracks[index2], index: index2 } : void 0;
  }
  async function trackClipObjects(track, read = collectionItems) {
    const getTrackItems = property(track, "getTrackItems");
    if (getTrackItems) {
      const constants = property(premiereModule(), "Constants") ?? property(premiereModule(), "constants");
      const clipType = property(property(constants, "TrackItemType"), "CLIP");
      if (clipType === void 0) unavailable("Premiere TrackItemType.CLIP");
      return await read(await maybePromise(getTrackItems.call(track, clipType, false)), true);
    }
    return await read(property(track, "clips"), true);
  }
  async function serializeClip(clip, sequence, mediaType, trackIndex, clipIndex) {
    if (!isObject(clip)) unavailable("Premiere clip object");
    const projectItem = await readValue(clip, "getProjectItem", "projectItem");
    const nativeId = serializeId(property(clip, "id") ?? property(clip, "nodeId") ?? property(clip, "nodeID"));
    const parentSequenceId = sequenceId(sequence);
    if (nativeId === void 0 && parentSequenceId === void 0) unavailable("Premiere clip sequence ID");
    let isEnabled = booleanValue(await readValue(clip, "isEnabled", "enabled"));
    if (isEnabled === void 0) {
      const disabled = booleanValue(await readValue(clip, "isDisabled"));
      if (disabled !== void 0) isEnabled = !disabled;
    }
    return {
      id: nativeId ?? `${parentSequenceId}/${mediaType}/${trackIndex}/${clipIndex}`,
      idSource: nativeId === void 0 ? "derived" : "native",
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
  async function markerCollection(sequence) {
    const api = property(premiereModule(), "Markers");
    const getMarkers = property(api, "getMarkers");
    if (getMarkers) return await maybePromise(getMarkers.call(api, sequence));
    return property(sequence, "markers") ?? property(sequence, "markerCollection");
  }
  async function sequenceMarkers(sequence) {
    const markers = await markerCollection(sequence);
    const getMarkers = property(markers, "getMarkers") ?? property(sequence, "getMarkers");
    const items = getMarkers ? await collectionItems(await maybePromise(getMarkers.call(markers ?? sequence))) : await markerItems(markers);
    return (await Promise.all(items.map(serializeMarker))).filter((marker) => marker !== null);
  }
  async function createMarker(request) {
    const sequence = await requireSequence(request.args?.[0]);
    const payload = isObject(request.args?.[1]) ? request.args?.[1] : {};
    const markers = await markerCollection(sequence);
    const createAction = property(markers, "createAddMarkerAction");
    if (createAction) {
      const before = /* @__PURE__ */ new Map();
      for (const marker2 of await sequenceMarkers(sequence)) {
        const key = JSON.stringify(marker2);
        before.set(key, (before.get(key) ?? 0) + 1);
      }
      const start2 = premiereTickTime(property(payload, "start") ?? property(payload, "time") ?? 0);
      const end = property(payload, "end");
      const durationValue = property(payload, "duration");
      let duration = premiereTickTime(durationValue ?? 0);
      if (durationValue === void 0 && end !== void 0) {
        const endTime = premiereTickTime(end);
        const subtract = property(endTime, "subtract");
        if (!subtract) unavailable("Premiere TickTime.subtract");
        duration = subtract.call(endTime, start2);
      }
      if ((asNumber(property(duration, "seconds")) ?? 0) < 0) unavailable("Premiere marker duration");
      const markerType = asString(property(payload, "markerType") ?? property(payload, "marker_type")) ?? asString(property(property(premiereModule(), "Marker"), "MARKER_TYPE_COMMENT"));
      if (!markerType) unavailable("Premiere marker type");
      const action = () => createAction.call(
        markers,
        asString(property(payload, "name")) ?? "",
        markerType,
        start2,
        duration,
        asString(property(payload, "comments") ?? property(payload, "comment")) ?? ""
      );
      await executeProjectAction(await activeProject(), action, asString(request.options?.commandName) ?? "Create marker");
      for (const marker2 of await sequenceMarkers(sequence)) {
        const key = JSON.stringify(marker2);
        const count = before.get(key) ?? 0;
        if (count === 0) return marker2;
        before.set(key, count - 1);
      }
      unavailable("Premiere newly created marker");
    }
    const create = property(markers, "createMarker") ?? property(sequence, "createMarker");
    if (!create) unavailable("Premiere marker.createMarker");
    const start = property(payload, "start") ?? property(payload, "time") ?? 0;
    const marker = await maybePromise(create.call(markers ?? sequence, start));
    if (isObject(marker)) applyMarkerPayload(marker, payload);
    return serializeMarker(marker);
  }
  function applyMarkerPayload(marker, payload) {
    const assignments = [
      ["name", property(payload, "name")],
      ["comments", property(payload, "comments") ?? property(payload, "comment")],
      ["end", property(payload, "end")],
      ["duration", property(payload, "duration")],
      ["markerType", property(payload, "markerType") ?? property(payload, "marker_type")]
    ];
    for (const [key, value] of assignments) {
      if (value !== void 0) marker[key] = value;
    }
  }
  async function markerItems(markers) {
    const direct = await collectionItems(markers);
    if (direct.length > 0) return direct;
    const getFirstMarker = property(markers, "getFirstMarker");
    const getNextMarker = property(markers, "getNextMarker");
    if (getFirstMarker && getNextMarker) {
      const result = [];
      let current = getFirstMarker.call(markers);
      for (let guard = 0; current && guard < 1e4; guard += 1) {
        result.push(current);
        current = getNextMarker.call(markers, current);
      }
      return result;
    }
    return [];
  }
  async function serializeMarker(marker) {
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
    const getManager = property(encoderApi, "getManager");
    const manager = getManager ? await maybePromise(getManager.call(encoderApi)) : encoderApi;
    if (!manager) unavailable("Premiere EncoderManager");
    return manager;
  }
  async function exporterApi() {
    const exporter = property(premiereModule(), "Exporter") ?? property(premiereModule(), "exporter");
    if (!exporter) unavailable("Premiere Exporter");
    return exporter;
  }
  function serializeEncoderManager(manager) {
    if (!isObject(manager)) return {};
    return {
      isAMEInstalled: booleanValue(property(manager, "isAMEInstalled")),
      typename: asString(property(manager, "typename")) ?? "EncoderManager"
    };
  }
  function serializeExporter(exporter) {
    if (!isObject(exporter)) return {};
    return {
      typename: asString(property(exporter, "typename")) ?? "Exporter"
    };
  }
  async function encoderPresets() {
    const manager = await encoderManager();
    const getPresets = property(manager, "getPresets") ?? property(manager, "getPresetList");
    const rawPresets = getPresets ? await maybePromise(getPresets.call(manager)) : property(manager, "presets");
    return (await collectionItems(rawPresets)).map(serializeEncoderPreset);
  }
  async function getExportFileExtension(request) {
    const payload = requestPayload(request);
    const presetPath = requiredPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file"), "Premiere encoder preset file");
    const sequence = await requireSequence(property(payload, "sequence") ?? property(payload, "sequenceId") ?? property(payload, "sequence_id"));
    const encoderApi = property(premiereModule(), "EncoderManager") ?? property(premiereModule(), "encoderManager");
    const manager = await encoderManager();
    const staticGetExtension = property(encoderApi, "getExportFileExtension");
    const managerGetExtension = property(manager, "getExportFileExtension");
    const getExtension = staticGetExtension ?? managerGetExtension;
    if (!getExtension) unavailable("Premiere EncoderManager.getExportFileExtension");
    return await maybePromise(getExtension.call(staticGetExtension ? encoderApi : manager, sequence, presetPath));
  }
  async function encodeFile(request) {
    const payload = requestPayload(request);
    const sourcePath = requiredPath(
      property(payload, "sourcePath") ?? property(payload, "source_path") ?? property(payload, "filePath") ?? property(payload, "file_path") ?? property(payload, "inputPath") ?? property(payload, "input_path"),
      "Premiere encode source file"
    );
    const outputPath = requiredPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "outputFile") ?? property(payload, "output_file") ?? property(payload, "path"), "Premiere encode output file");
    const presetPath = optionalPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file") ?? property(payload, "preset"));
    const manager = await encoderManager();
    const encode = property(manager, "encodeFile");
    if (!encode) unavailable("Premiere EncoderManager.encodeFile");
    const outPoint = property(payload, "outPoint") ?? property(payload, "out_point");
    const nativeOutPoint = outPoint === void 0 ? property(property(premiereModule(), "TickTime"), "TIME_INVALID") : premiereTickTime(outPoint);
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
  async function encodeProjectItem(request) {
    const payload = requestPayload(request);
    const projectItemId2 = property(payload, "projectItem") ?? property(payload, "project_item") ?? property(payload, "projectItemId") ?? property(payload, "project_item_id") ?? property(payload, "sourceId") ?? property(payload, "source_id");
    const projectItem = await castProjectItem(await requireProjectItem(projectItemId2), "ClipProjectItem");
    if (!projectItem) unavailable("Premiere ClipProjectItem for encoder");
    const outputPath = requiredPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "outputFile") ?? property(payload, "output_file") ?? property(payload, "path"), "Premiere encode output file");
    const presetPath = optionalPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file") ?? property(payload, "preset"));
    const manager = await encoderManager();
    const encode = property(manager, "encodeProjectItem");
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
  async function exportSequence(request) {
    const payload = requestPayload(request);
    const sequence = await requireSequence(property(payload, "sequence") ?? property(payload, "sequenceId") ?? property(payload, "sequence_id"));
    const outputPath = optionalPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "outputFile") ?? property(payload, "output_file") ?? property(payload, "path"));
    const presetPath = optionalPath(property(payload, "presetPath") ?? property(payload, "preset_path") ?? property(payload, "presetFile") ?? property(payload, "preset_file") ?? property(payload, "preset"));
    const manager = await encoderManager();
    const exportSequenceMethod = property(manager, "exportSequence");
    if (!exportSequenceMethod) unavailable("Premiere EncoderManager.exportSequence");
    const exportType = resolveExportType(property(payload, "exportType") ?? property(payload, "export_type"));
    const immediate = exportType !== void 0 && exportType === property(premiereExportTypes(), "IMMEDIATELY");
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
      ...payload,
      outputPath,
      presetPath,
      exportType: exportTypeName(exportType),
      removeUponCompletion: void 0,
      removeOnCompletion: void 0,
      remove_on_completion: void 0
    }, "exportSequence", sequence);
    receipt.started = typeof result === "boolean" ? result : void 0;
    receipt.status = result === true ? immediate ? "accepted" : "queued" : result === false ? "failed" : "unknown";
    return receipt;
  }
  var exportFrameCounter = 0;
  async function exportFrame(request) {
    const payload = requestPayload(request);
    const sequence = await requireSequence(property(payload, "sequence") ?? property(payload, "sequenceId") ?? property(payload, "sequence_id"));
    const outputPath = requiredPath(property(payload, "outputPath") ?? property(payload, "output_path") ?? property(payload, "filename") ?? property(payload, "path"), "Premiere frame output file");
    const exporter = await exporterApi();
    const exportSequenceFrame = property(exporter, "exportSequenceFrame");
    if (!exportSequenceFrame) unavailable("Premiere Exporter.exportSequenceFrame");
    const explicitDirectory = asString(property(payload, "filepath")) ?? asString(property(payload, "filePath"));
    const target = splitExportFrameTarget(outputPath, explicitDirectory);
    const dimensions = await resolveFrameDimensions(
      sequence,
      asNumber(property(payload, "width")),
      asNumber(property(payload, "height"))
    );
    const normalized = normalizeFrameExportFileName(target.fileName);
    const lfs = target.directory && normalized.extension ? localFileSystemApi() : void 0;
    const targetFullPath = target.directory ? joinExportPath(target.directory, target.fileName, target.isWindows) : "";
    const targetBefore = lfs ? await readFileSignature(lfs, targetFullPath) : void 0;
    let exportFileName = normalized.exportFileName;
    let directExportPath = "";
    let doubledExportPath = "";
    let usingTempName = false;
    if (lfs && normalized.extension) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const candidateName = `adobepy_frame_${Date.now()}_${++exportFrameCounter}_${Math.floor(Math.random() * 1e6)}${normalized.extension}`;
        const candidateDirect = joinExportPath(target.directory, candidateName, target.isWindows);
        const candidateDoubled = joinExportPath(target.directory, `${candidateName}${normalized.extension}`, target.isWindows);
        const directExists = await readFileSignature(lfs, candidateDirect) !== void 0;
        const doubledExists = await readFileSignature(lfs, candidateDoubled) !== void 0;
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
    let result;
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
  function isWindowsPath(path) {
    return /^(?:[A-Za-z]:[\\/]|\\\\|\/\/\?\/|\/\/[^/]+\/[^/]+)/.test(path);
  }
  function splitExportFrameTarget(outputPath, explicitDirectory) {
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
  function joinExportPath(directory, fileName, isWindows) {
    if (!directory) return fileName;
    const sep = isWindows ? "\\" : "/";
    return directory.endsWith(sep) ? `${directory}${fileName}` : `${directory}${sep}${fileName}`;
  }
  function normalizeFrameExportFileName(fileName) {
    const dotIndex = fileName.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === fileName.length - 1) {
      return { exportFileName: fileName, extension: void 0 };
    }
    const stem = fileName.slice(0, dotIndex);
    const lowerExt = fileName.slice(dotIndex + 1).toLowerCase();
    const mappedExt = lowerExt === "jpeg" ? "jpg" : lowerExt === "tiff" ? "tif" : lowerExt;
    return {
      exportFileName: `${stem}.${mappedExt}`,
      extension: `.${mappedExt}`
    };
  }
  async function resolveFrameDimensions(sequence, width, height) {
    if (width !== void 0 && height !== void 0) {
      return { width, height };
    }
    const getFrameSize = property(sequence, "getFrameSize");
    if (!getFrameSize) return { width, height };
    const size = await maybePromise(getFrameSize.call(sequence));
    if (!isObject(size)) return { width, height };
    const seqWidth = asNumber(property(size, "width"));
    const seqHeight = asNumber(property(size, "height"));
    return {
      width: width ?? (seqWidth && seqWidth > 0 ? seqWidth : void 0),
      height: height ?? (seqHeight && seqHeight > 0 ? seqHeight : void 0)
    };
  }
  function isExportSuccessful(result) {
    if (result === false) return false;
    if (isObject(result)) {
      const started = booleanValue(property(result, "started") ?? property(result, "success") ?? property(result, "ok"));
      if (started === false) return false;
      if (asString(property(result, "status")) === "failed") return false;
    }
    return true;
  }
  function localFileSystemApi() {
    const lfs = property(property(uxpModule(), "storage"), "localFileSystem");
    if (!lfs || !property(lfs, "getEntryWithUrl")) return void 0;
    return lfs;
  }
  async function readFileSignature(lfs, fullPath) {
    const getEntryWithUrl = property(lfs, "getEntryWithUrl");
    if (!getEntryWithUrl) return void 0;
    try {
      const entry = await maybePromise(getEntryWithUrl.call(lfs, toFileUrl(fullPath)));
      if (!isObject(entry)) return void 0;
      const getMetadata = property(entry, "getMetadata");
      const metadata = getMetadata ? await maybePromise(getMetadata.call(entry)) : void 0;
      const rawSize = isObject(metadata) ? property(metadata, "size") : property(entry, "size");
      const rawModified = isObject(metadata) ? property(metadata, "dateModified") : property(entry, "dateModified");
      const size = asNumber(rawSize);
      const modified = rawModified instanceof Date ? String(rawModified.getTime()) : asString(rawModified);
      return { entry, size, modified };
    } catch {
      return void 0;
    }
  }
  function sameFileSignature(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return a.size === b.size && a.modified === b.modified;
  }
  function delay(ms) {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }
  async function cleanupExportTempFiles(lfs, directExportPath, doubledExportPath) {
    for (const tempPath of [doubledExportPath, directExportPath]) {
      if (!tempPath) continue;
      try {
        const existing = await readFileSignature(lfs, tempPath);
        const deleteEntry = existing ? property(existing.entry, "delete") : void 0;
        if (existing && deleteEntry) {
          await maybePromise(deleteEntry.call(existing.entry));
        }
      } catch {
      }
    }
  }
  async function finalizeExportedFrame(lfs, directory, requestedFileName, targetFullPath, targetBefore, directExportPath, doubledExportPath) {
    const deadline = Date.now() + 5e3;
    const lastSeen = /* @__PURE__ */ new Map();
    const candidates = [doubledExportPath, directExportPath].filter(Boolean);
    while (Date.now() <= deadline) {
      for (const candidatePath of candidates) {
        const candidate = await readFileSignature(lfs, candidatePath);
        if (!candidate || candidate.size === void 0 || candidate.size <= 0) {
          lastSeen.delete(candidatePath);
          continue;
        }
        const key = `${candidate.size}|${candidate.modified ?? ""}`;
        if (lastSeen.get(candidatePath) === key) {
          const targetNow = await readFileSignature(lfs, targetFullPath);
          if (!sameFileSignature(targetBefore, targetNow)) {
            throw new Error(`Premiere exportFrame refused to overwrite '${requestedFileName}' because the target changed during export`);
          }
          await renameExportedEntry(lfs, directory, candidate.entry, requestedFileName, targetBefore !== void 0);
          return;
        }
        lastSeen.set(candidatePath, key);
      }
      await delay(50);
    }
    throw new Error(`Premiere exportFrame timed out waiting for output file '${requestedFileName}'`);
  }
  async function renameExportedEntry(lfs, directory, sourceEntry, requestedFileName, allowOverwrite) {
    const getEntryWithUrl = property(lfs, "getEntryWithUrl");
    if (!getEntryWithUrl) return;
    const folder = await maybePromise(getEntryWithUrl.call(lfs, toFileUrl(directory)));
    const renameEntry = property(folder, "renameEntry");
    if (!renameEntry) {
      unavailable("UXP folder.renameEntry");
    }
    await maybePromise(renameEntry.call(folder, sourceEntry, requestedFileName, { overwrite: allowOverwrite }));
  }
  function serializeEncoderPreset(preset) {
    if (!isObject(preset)) {
      const path2 = asString(preset);
      return {
        name: path2?.split(/[\\/]/).filter(Boolean).pop() ?? path2,
        path: path2,
        format: void 0,
        extension: path2?.split(".").pop(),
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
  async function serializeExportJob(result, payload, kind, source) {
    const resultObject = isObject(result) ? result : {};
    const resultJobId = property(resultObject, "jobId") ?? property(resultObject, "jobID") ?? property(resultObject, "id");
    const jobId = resultJobId ?? (typeof result === "string" || typeof result === "number" ? result : void 0);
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
  function requestPayload(request) {
    const first = request.args?.[0];
    return isObject(first) ? first : {};
  }
  function requiredPath(value, label) {
    const path = asString(value);
    if (!path) unavailable(label);
    return path;
  }
  function optionalPath(value) {
    return asString(value);
  }
  function premiereExportTypes() {
    const premiere = premiereModule();
    return property(property(premiere, "Constants") ?? property(premiere, "constants"), "ExportType");
  }
  function resolveExportType(value) {
    if (value === void 0 || value === null || typeof value === "number") return value;
    const name = asString(value);
    const exportTypes = premiereExportTypes();
    if (!name) return value;
    return property(exportTypes, name) ?? property(exportTypes, name.toUpperCase()) ?? value;
  }
  function exportTypeName(value) {
    const raw = asString(value);
    if (raw) return raw;
    if (value === void 0 || value === null) return void 0;
    return String(value);
  }
  async function serializeProjectItems(items) {
    return (await Promise.all(items.map(serializeProjectItem))).filter((item) => item !== null);
  }
  async function serializeProjectItem(item) {
    if (!isObject(item)) return null;
    const children = await projectItemChildObjects(item);
    const typename = asString(property(item, "typename")) ?? asString(property(item, "typeName"));
    const mediaPath = await projectItemMediaPath(item);
    const treePath = asString(property(item, "treePath")) ?? asString(property(item, "path"));
    const folder = await castProjectItem(item, "FolderItem");
    const clip = await castProjectItem(item, "ClipProjectItem");
    const isSequence = booleanValue(await readValue(clip ?? item, "isSequence"));
    const itemType = folder || property(item, "getItems") ? "bin" : isSequence ? "sequence" : clip ? "clip" : projectItemType(item, children, typename, mediaPath);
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
  function projectItemType(item, children, typename, mediaPath) {
    const explicit = asString(property(item, "itemType")) ?? asString(property(item, "kind"));
    if (explicit) return explicit;
    const normalizedTypename = typename?.toLowerCase() ?? "";
    if (normalizedTypename.includes("folder") || normalizedTypename.includes("bin")) return "bin";
    if (booleanValue(property(item, "isBin")) === true || children.length > 0) return "bin";
    if (booleanValue(property(item, "isSequence")) === true || normalizedTypename.includes("sequence")) return "sequence";
    if (mediaPath || normalizedTypename.includes("clip")) return "clip";
    const type = property(item, "type");
    return type === void 0 ? void 0 : String(type);
  }
  async function projectItemId(item) {
    if (!item) return void 0;
    const direct = await readValue(item, "getId", "id", "guid", "nodeId", "nodeID");
    if (direct !== void 0 && direct !== null) return serializeId(direct);
    const base = await castProjectItem(item, "ProjectItem");
    return serializeId(await readValue(base, "getId"));
  }
  async function projectItemMediaPath(item) {
    if (!item) return void 0;
    const direct = await readValue(item, "getMediaFilePath", "mediaPath");
    if (direct !== void 0) return asString(direct);
    const clip = await castProjectItem(item, "ClipProjectItem");
    if (!clip) return void 0;
    const getPath = property(clip, "getMediaFilePath");
    if (!getPath) unavailable("Premiere ClipProjectItem.getMediaFilePath");
    return asString(await maybePromise(getPath.call(clip)));
  }
  async function castProjectItem(item, type) {
    const api = property(premiereModule(), type);
    const cast = property(api, "cast");
    return cast && item ? await maybePromise(cast.call(api, item)) : void 0;
  }
  async function projectItemChildObjects(item, read = collectionItems) {
    if (!isObject(item)) unavailable("Premiere project item object");
    const direct = await readValue(item, "getItems", "getChildren", "children", "items");
    if (direct !== void 0 && direct !== null) return await read(direct, true);
    const folder = await castProjectItem(item, "FolderItem");
    if (folder) {
      const getItems = property(folder, "getItems");
      if (!getItems) unavailable("Premiere FolderItem.getItems");
      return await read(await maybePromise(getItems.call(folder)), true);
    }
    const clip = await castProjectItem(item, "ClipProjectItem");
    if (clip || await projectItemMediaPath(item) !== void 0 || /clip|sequence/i.test(asString(property(item, "typename")) ?? asString(property(item, "itemType")) ?? "")) return [];
    unavailable("Premiere project item children");
  }
  async function findProjectItem(root, idOrName) {
    if (idOrName === void 0 || idOrName === null) return root;
    const items = await collectProjectItems(root);
    const target = String(idOrName);
    for (const item of items) {
      const id = await projectItemId(item);
      if (id !== void 0 && String(id) === target) return item;
    }
    for (const item of items) {
      const values = [property(item, "name"), property(item, "treePath"), property(item, "path"), await projectItemMediaPath(item)];
      if (values.some((value) => value !== void 0 && String(value) === target)) return item;
    }
    return void 0;
  }
  async function collectProjectItems(root) {
    const result = [];
    const queue = root ? [root] : [];
    const seen = /* @__PURE__ */ new Set();
    const seenIds = /* @__PURE__ */ new Set();
    for (let index2 = 0; index2 < queue.length; index2 += 1) {
      const item = queue[index2];
      if (!item || seen.has(item)) continue;
      seen.add(item);
      const id = await projectItemId(item);
      if (id !== void 0 && seenIds.has(id)) continue;
      if (id !== void 0) seenIds.add(id);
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
  async function findProjectItemsMatchingMediaPath(root, matchString) {
    const matches = [];
    for (const item of await collectProjectItems(root)) {
      const mediaPath = await projectItemMediaPath(item);
      if (mediaPath?.includes(matchString)) matches.push(item);
    }
    return matches;
  }
  async function findImportedProjectItems(filePaths, root) {
    const candidates = await collectProjectItems(root);
    const mediaPaths = await Promise.all(candidates.map(projectItemMediaPath));
    const matches = [];
    for (const filePath of filePaths) {
      const index2 = mediaPaths.findIndex((path) => path?.replace(/\\/g, "/") === filePath.replace(/\\/g, "/"));
      if (index2 >= 0) matches.push(candidates[index2]);
    }
    return matches;
  }
  function normalizeFilePaths(value) {
    const values = Array.isArray(value) ? value : [value];
    return values.map((item) => asString(item)).filter((item) => item !== void 0);
  }
  async function readValue(receiver, ...names) {
    for (const name of names) {
      const value = property(receiver, name);
      if (value !== void 0 && value !== null) {
        return typeof value === "function" ? await maybePromise(value.call(receiver)) : value;
      }
    }
    return void 0;
  }
  function serializeId(value) {
    if (typeof value === "string" || typeof value === "number") return value;
    if (value === void 0 || value === null) return void 0;
    try {
      const toString = property(value, "toString");
      if (typeof toString !== "function" || toString === Object.prototype.toString) return void 0;
      const converted = toString.call(value);
      if (isThenable2(converted)) {
        Promise.resolve(converted).catch(() => void 0);
        return void 0;
      }
      return typeof converted === "string" && converted.length > 0 && converted !== "[object Object]" ? converted : void 0;
    } catch {
      return void 0;
    }
  }
  function validateCollectionCount(count) {
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) unavailable("Premiere collection count");
    if (count > COLLECTION_LIMIT) unavailable(`Premiere collection limit ${COLLECTION_LIMIT}`);
  }
  async function collectionItems(value, required = false) {
    return collectItems(await maybePromise(value), required);
  }
  async function collectItems(value, required) {
    if (Array.isArray(value)) {
      validateCollectionCount(value.length);
      return value;
    }
    const iterator = isObject(value) ? value[Symbol.iterator] : void 0;
    if (typeof iterator === "function") {
      const result2 = [];
      for (const item of value) {
        result2.push(item);
        validateCollectionCount(result2.length);
      }
      return result2;
    }
    const count = await readCollectionCount(value);
    if (count === void 0) {
      if (required) unavailable("Premiere collection read");
      return [];
    }
    validateCollectionCount(count);
    const at = property(value, "at") ?? property(value, "getAt") ?? property(value, "item");
    const result = [];
    for (let index2 = 0; index2 < count; index2 += 1) {
      const item = await maybePromise(at ? at.call(value, index2) : property(value, String(index2)));
      if ((item === void 0 || item === null) && required) unavailable(`Premiere collection item ${index2}`);
      if (item !== void 0 && item !== null) result.push(item);
    }
    return result;
  }
  var collectionCountNames = ["numItems", "numTracks", "numMarkers", "length"];
  var collectionCountMethods = ["getNumItems", "getNumTracks", "getNumMarkers", "getItemCount", "getCount", "getLength"];
  async function readCollectionCount(value) {
    try {
      for (const name of collectionCountNames) {
        const raw = property(value, name);
        if (raw === void 0 || raw === null) continue;
        const resolved = typeof raw === "function" ? await maybePromise(raw.call(value)) : await maybePromise(raw);
        const count = asNumber(resolved);
        if (count !== void 0) return count;
      }
      for (const name of collectionCountMethods) {
        const method3 = property(value, name);
        if (typeof method3 !== "function") continue;
        const count = asNumber(await maybePromise(method3.call(value)));
        if (count !== void 0) return count;
      }
    } catch {
      return void 0;
    }
    return void 0;
  }
  function normalizeMediaType(value) {
    return asString(value)?.toLowerCase() === "audio" ? "audio" : "video";
  }
  function booleanValue(value) {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") {
      if (value.toLowerCase() === "true") return true;
      if (value.toLowerCase() === "false") return false;
    }
    return void 0;
  }
  function serializeTime(value) {
    if (!isObject(value)) return asNumber(value) ?? asString(value) ?? value;
    const seconds = asNumber(property(value, "seconds"));
    const ticks2 = asString(property(value, "ticks"));
    const ticksPerSecond = asString(property(value, "ticksPerSecond"));
    if (seconds !== void 0 && ticks2 === void 0 && ticksPerSecond === void 0) return seconds;
    const result = {
      ...seconds === void 0 ? {} : { seconds },
      ...ticks2 === void 0 ? {} : { ticks: ticks2 },
      ...ticksPerSecond === void 0 ? {} : { ticksPerSecond }
    };
    if (Object.keys(result).length > 0) return result;
    return asNumber(value) ?? value;
  }
  var effectHostDeps = {
    premiereModule,
    withProjectEditLock,
    requireSequence,
    resolveClipTarget: async (sequence, ref) => resolveClipTarget(sequence, ref),
    revalidateClipBeforeLock: async (sequence, ref, expected) => revalidateClipBeforeLock(sequence, ref, expected),
    checkActiveProjectIdentity,
    sequenceIdentityStrings,
    verifyClipWriteUnderLock: (guard, checkDeadline) => verifyClipWriteUnderLock(guard, checkDeadline),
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
  var keyframeHost = {
    ...effectHostDeps,
    checkProjectScope,
    editId,
    sequenceIndex,
    premiereTickTime,
    executeProjectActions,
    syncReadValue
  };

  // bridges/shared/status.ts
  var statusText = {
    starting: "Starting bridge\u2026",
    connecting: "Connecting to broker\u2026",
    ready: "Bridge service ready. Broker/client connection is not verified.",
    disconnected: "Disconnected from broker. Check bridge and broker logs.",
    error: "Bridge not ready. Check bridge configuration and broker logs."
  };
  function showBridgeStatus(status) {
    const element = globalThis.document?.getElementById("adobepy-bridge-status");
    if (element) element.textContent = statusText[status];
  }

  // bridges/uxp/premiere/src/main.ts
  var config = globalThis;
  config.__ADOBEPY_BROKER_URL = config.__ADOBEPY_BROKER_URL || "ws://localhost:47391/v1/bridge/premiere/ws";
  connectBridge(premiereAdapter, void 0, showBridgeStatus);
})();
//# sourceMappingURL=main.js.map
