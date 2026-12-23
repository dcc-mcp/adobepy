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
  function methodNotFound(namespace, method) {
    throw new BridgeRpcError(ERROR_METHOD_NOT_FOUND, `unsupported method ${namespace}.${method}`);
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
  async function projectSequences(project) {
    if (!project) return [];
    const getSequences = property(project, "getSequences");
    if (getSequences) return await collectionItems(await maybePromise(getSequences.call(project)), true);
    const sequences = property(project, "sequences") ?? property(project, "sequenceCollection");
    return await collectionItems(sequences, true);
  }
  async function checkSaveTarget(project) {
    const before = await readProjectIdentity(project);
    const current = await activeProject();
    if (!current || current !== project && (await readProjectIdentity(current)).key !== before.key) {
      throw new BridgeRpcError(ERROR_CODES.ERROR_IDENTITY_MISMATCH, "Active Premiere project changed before save");
    }
    return before;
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
      const method = property(editor, overwrite ? "createOverwriteItemAction" : "createInsertProjectItemAction");
      if (!method) unavailable(`Premiere SequenceEditor ${overwrite ? "overwrite" : "insert"}`);
      const createEdit = () => overwrite ? method.call(editor, item, time, videoTrack, audioTrack) : method.call(editor, item, time, videoTrack, audioTrack, booleanValue(property(payload, "limitShift") ?? property(payload, "limit_shift")) ?? false);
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
    const ticks = asString(property(value, "ticks"));
    if (ticks !== void 0 && /^-?\d+$/.test(ticks)) return BigInt(ticks);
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
  async function readMarkState(item, method, prop, mediaType) {
    const getter = property(item, method);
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
    return { kind: "unknown", reason: `missing ${method}/${prop}` };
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
    const ticks = typeof value === "string" ? value : property(value, "ticks");
    if (ticks !== void 0) {
      const createWithTicks = property(tickTime, "createWithTicks");
      if (typeof ticks !== "string" || !/^-?\d+$/.test(ticks) || !createWithTicks) unavailable("Premiere TickTime ticks");
      return createWithTicks.call(tickTime, ticks);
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
  async function executeProjectActions(project, createActions, commandName, beforeWrite) {
    const execute = property(project, "executeTransaction");
    if (!execute) unavailable("Premiere project.executeTransaction");
    let result;
    const run = () => {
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
    };
    const lockedAccess = property(project, "lockedAccess");
    if (lockedAccess) await maybePromise(lockedAccess.call(project, run));
    else run();
    if (await maybePromise(result) === false) unavailable("Premiere transaction failed");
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
  function isThenable(value) {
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
  async function sequenceTracks(sequence, mediaType) {
    const prefix = mediaType === "video" ? "Video" : "Audio";
    const getCount = property(sequence, `get${prefix}TrackCount`);
    const getTrack = property(sequence, `get${prefix}Track`);
    if (getCount || getTrack) {
      if (!getCount || !getTrack) unavailable(`Premiere ${mediaType} track enumeration`);
      const count = await maybePromise(getCount.call(sequence));
      validateCollectionCount(count);
      const tracks = [];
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
  async function serializeTracks(tracks, mediaType) {
    return Promise.all(tracks.map((track, index) => serializeTrack(track, index, mediaType)));
  }
  async function serializeTrack(track, index, mediaType) {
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
  async function trackClips(request) {
    const sequence = await requireSequence(request.args?.[0]);
    const mediaType = normalizeMediaType(request.args?.[1]);
    const found = await findTrack(sequence, mediaType, request.args?.[2]);
    if (!found) unavailable("Premiere track");
    const clips = await trackClipObjects(found.track);
    return Promise.all(clips.map((clip, index) => serializeClip(clip, sequence, mediaType, found.index, index)));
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
        for (let index = 0; index < clips.length; index += 1) {
          if (booleanValue(await readValue(clips[index], "getIsSelected", "isSelected", "selected")) === true) {
            selected.push(await serializeClip(clips[index], sequence, mediaType, trackIndex, index));
          }
        }
      }
    }
    return selected;
  }
  async function findTrack(sequence, mediaType, idOrIndex) {
    const tracks = await sequenceTracks(sequence, mediaType);
    let index = 0;
    if (idOrIndex !== void 0 && idOrIndex !== null) {
      const matches = (value) => value !== void 0 && String(value) === String(idOrIndex);
      index = tracks.findIndex((track) => matches(serializeId(property(track, "id") ?? property(track, "trackID") ?? property(track, "trackId"))));
      if (index < 0) index = tracks.findIndex((track) => matches(property(track, "name")));
      if (index < 0) {
        const indices = await Promise.all(tracks.map((track, position) => readValue(track, "getIndex", "index").then((value) => value ?? position)));
        index = indices.findIndex(matches);
      }
    }
    return index >= 0 && tracks[index] ? { track: tracks[index], index } : void 0;
  }
  async function trackClipObjects(track) {
    const getTrackItems = property(track, "getTrackItems");
    if (getTrackItems) {
      const constants = property(premiereModule(), "Constants") ?? property(premiereModule(), "constants");
      const clipType = property(property(constants, "TrackItemType"), "CLIP");
      if (clipType === void 0) unavailable("Premiere TrackItemType.CLIP");
      return await collectionItems(await maybePromise(getTrackItems.call(track, clipType, false)), true);
    }
    return await collectionItems(property(track, "clips"), true);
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
  function resolveExportType(value) {
    if (value === void 0 || value === null) return value;
    const name = asString(value);
    if (!name) return value;
    const exportTypes = property(property(premiereModule(), "constants"), "ExportType");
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
  async function projectItemChildObjects(item) {
    if (!isObject(item)) unavailable("Premiere project item object");
    const direct = await readValue(item, "getItems", "getChildren", "children", "items");
    if (direct !== void 0 && direct !== null) return await collectionItems(direct, true);
    const folder = await castProjectItem(item, "FolderItem");
    if (folder) {
      const getItems = property(folder, "getItems");
      if (!getItems) unavailable("Premiere FolderItem.getItems");
      return await collectionItems(await maybePromise(getItems.call(folder)), true);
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
    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index];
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
      const index = mediaPaths.findIndex((path) => path?.replace(/\\/g, "/") === filePath.replace(/\\/g, "/"));
      if (index >= 0) matches.push(candidates[index]);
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
      if (isThenable(converted)) {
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
    for (let index = 0; index < count; index += 1) {
      const item = await maybePromise(at ? at.call(value, index) : property(value, String(index)));
      if ((item === void 0 || item === null) && required) unavailable(`Premiere collection item ${index}`);
      if (item !== void 0 && item !== null) result.push(item);
    }
    return result;
  }
  async function readCollectionCount(value) {
    const countNames = ["numItems", "numTracks", "numMarkers", "length"];
    const methodNames = ["getNumItems", "getNumTracks", "getNumMarkers", "getItemCount", "getCount", "getLength"];
    try {
      for (const name of countNames) {
        const raw = property(value, name);
        if (raw === void 0 || raw === null) continue;
        const resolved = typeof raw === "function" ? await maybePromise(raw.call(value)) : await maybePromise(raw);
        const count = asNumber(resolved);
        if (count !== void 0) return count;
      }
      for (const name of methodNames) {
        const method = property(value, name);
        if (typeof method !== "function") continue;
        const count = asNumber(await maybePromise(method.call(value)));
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
    const ticks = asString(property(value, "ticks"));
    const ticksPerSecond = asString(property(value, "ticksPerSecond"));
    if (seconds !== void 0 && ticks === void 0 && ticksPerSecond === void 0) return seconds;
    const result = {
      ...seconds === void 0 ? {} : { seconds },
      ...ticks === void 0 ? {} : { ticks },
      ...ticksPerSecond === void 0 ? {} : { ticksPerSecond }
    };
    if (Object.keys(result).length > 0) return result;
    return asNumber(value) ?? value;
  }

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
