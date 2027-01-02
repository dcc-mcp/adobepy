"use strict";
(() => {
  // bridges/cep/core/src/protocol.ts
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

  // bridges/cep/core/src/system-path.ts
  function cepSystemPath(value) {
    if (typeof value !== "string") return void 0;
    let path = value;
    if (/^file:\/\//i.test(path)) {
      try {
        path = decodeURI(path).replace(/^file:\/\//i, "");
      } catch (e) {
        return void 0;
      }
      if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    }
    path = path.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!path || path.length > 32768 || path.trim() !== path || /[\u0000-\u001f\u007f]/.test(path)) return void 0;
    if (!path.startsWith("/") && !/^[A-Za-z]:\//.test(path)) return void 0;
    if (path.split("/").some((part) => part === "." || part === "..")) return void 0;
    return path;
  }

  // bridges/cep/core/src/rpc.ts
  function startCepBridge(config) {
    var _a, _b, _c, _d;
    (_a = config.onStatus) == null ? void 0 : _a.call(config, "starting");
    const cep = globalThis.__adobe_cep__;
    if (!cep || typeof cep.evalScript !== "function") {
      (_b = config.onStatus) == null ? void 0 : _b.call(config, "error");
      throw new Error("Adobe CEP evalScript API unavailable");
    }
    if (typeof config.token !== "string" || config.token.trim() === "") {
      (_c = config.onStatus) == null ? void 0 : _c.call(config, "error");
      throw new Error("ADOBEPY_TOKEN is missing; install the bridge with --token or configure adobepy.config.js.");
    }
    const extensionPath = cepSystemPath(cep.getSystemPath("extension"));
    if (!extensionPath) {
      (_d = config.onStatus) == null ? void 0 : _d.call(config, "error");
      throw new Error("Adobe CEP extension path unavailable");
    }
    const connect = async () => {
      var _a2, _b2, _c2;
      (_a2 = config.onStatus) == null ? void 0 : _a2.call(config, "connecting");
      let failed = false;
      let identity;
      if (config.identityProvider) {
        try {
          const provided = config.identityProvider();
          identity = provided && typeof provided.then === "function" ? await provided : provided;
        } catch (e) {
          failed = true;
          (_b2 = config.onStatus) == null ? void 0 : _b2.call(config, "error");
          console.error("[adobepy] runtime identity is unavailable; exact-instance verification will fail closed.");
        }
      }
      const bootstrapNonce = boundedBootstrapNonce(globalThis.__ADOBEPY_BOOTSTRAP_NONCE);
      const capabilities = (identity == null ? void 0 : identity.host.hostVersion) ? { ...config.capabilities, hostVersion: identity.host.hostVersion } : config.capabilities;
      let socket;
      try {
        socket = new WebSocket(config.brokerUrl);
      } catch (error) {
        (_c2 = config.onStatus) == null ? void 0 : _c2.call(config, "error");
        throw error;
      }
      let greeted = false;
      const greet = () => {
        var _a3, _b3;
        if (greeted || socket.readyState !== 1) return;
        greeted = true;
        try {
          socket.send(JSON.stringify({
            type: "hello",
            token: config.token,
            target: config.target,
            capabilities,
            ...identity ? { identity } : {},
            ...bootstrapNonce ? { bootstrapNonce } : {}
          }));
        } catch (error) {
          failed = true;
          (_a3 = config.onStatus) == null ? void 0 : _a3.call(config, "error");
          throw error;
        }
        (_b3 = config.onStatus) == null ? void 0 : _b3.call(config, failed ? "error" : "ready");
        console.log("adobepy CEP bridge hello sent; connection verification pending", capabilities);
      };
      socket.onopen = greet;
      socket.onerror = () => {
        var _a3;
        failed = true;
        (_a3 = config.onStatus) == null ? void 0 : _a3.call(config, "error");
      };
      socket.onclose = () => {
        var _a3;
        return (_a3 = config.onStatus) == null ? void 0 : _a3.call(config, failed ? "error" : "disconnected");
      };
      setTimeout(greet, 0);
      const reportProtocolViolation = (reason) => {
        var _a3;
        failed = true;
        (_a3 = config.onStatus) == null ? void 0 : _a3.call(config, "error");
        console.error("[adobepy] ".concat(reason));
        try {
          socket.send(JSON.stringify({
            type: "error",
            error: {
              jsonrpc: "2.0",
              id: null,
              error: { code: ERROR_CODES.ERROR_PARSE, message: "Invalid bridge frame" }
            }
          }));
        } catch (e) {
        }
        if (typeof socket.close === "function") socket.close();
      };
      socket.onmessage = (event) => {
        var _a3, _b3;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch (e) {
          reportProtocolViolation("Invalid JSON frame from broker");
          return;
        }
        if (!isBridgeEnvelope(message)) {
          reportProtocolViolation("Invalid bridge frame from broker");
          return;
        }
        if (isBrokerError(message)) {
          failed = true;
          (_a3 = config.onStatus) == null ? void 0 : _a3.call(config, "error");
          return;
        }
        if (message.type !== "request") return;
        const request = message.request;
        const requestLiteral = JSON.stringify(JSON.stringify(request)).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
        const idLiteral = JSON.stringify((_b3 = request.id) != null ? _b3 : null).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
        const dispatchScript = config.runtimeChecks && config.runtimeChecks.length > 0 ? "(function(){if(!(".concat(config.runtimeChecks.join(" && "), ')){return JSON.stringify({jsonrpc:"2.0",id:').concat(idLiteral, ",error:{code:").concat(ERROR_CODES.ERROR_HOST_SCRIPT, ',message:"Adobe CEP host dispatcher runtime mismatch; refusing dispatch"}});}return adobepyDispatch(').concat(requestLiteral, ");})()") : "adobepyDispatch(".concat(requestLiteral, ")");
        try {
          cep.evalScript(dispatchScript, (raw) => {
            var _a4;
            try {
              if (typeof raw !== "string" || raw.trim() === "") {
                throw new Error("Adobe CEP evalScript returned no JSON response");
              }
              if (raw.trim() === "EvalScript error.") {
                throw new Error("Adobe CEP evalScript failed");
              }
              const parsed = JSON.parse(raw);
              if (parsed.error) {
                socket.send(JSON.stringify({ type: "error", error: { ...parsed, id: (_a4 = parsed.id) != null ? _a4 : request.id } }));
                return;
              }
              if (!Object.prototype.hasOwnProperty.call(parsed, "result")) parsed.result = null;
              socket.send(JSON.stringify({ type: "response", response: parsed }));
            } catch (error) {
              socket.send(JSON.stringify({ type: "error", error: hostScriptError(request.id, error) }));
            }
          });
        } catch (error) {
          socket.send(JSON.stringify({ type: "error", error: hostScriptError(request.id, error) }));
        }
      };
    };
    const verifyRuntime = () => {
      const probe = [
        'typeof adobepyDispatch === "function"',
        'typeof adobepyDomHasMethod === "function"',
        'typeof JSON === "object"',
        'typeof JSON.parse === "function"',
        'typeof JSON.stringify === "function"',
        ...config.runtimeChecks || []
      ].join(" && ");
      cep.evalScript("".concat(probe, ' ? "ready" : "missing"'), (status) => {
        var _a2;
        if (status === "ready") void connect();
        else {
          (_a2 = config.onStatus) == null ? void 0 : _a2.call(config, "error");
          console.error("adobepy CEP host runtime failed to initialize", status);
        }
      });
    };
    const evalHostScript = (scriptPath, next) => {
      cep.evalScript("$.evalFile(".concat(JSON.stringify(scriptPath), ")"), (result) => {
        var _a2;
        if (typeof result === "string" && result.trim() === "EvalScript error.") {
          (_a2 = config.onStatus) == null ? void 0 : _a2.call(config, "error");
          console.error("adobepy CEP host script failed to load", scriptPath, result);
          return;
        }
        next();
      });
    };
    const loadDispatcher = () => {
      evalHostScript("".concat(extensionPath, "/host/dispatcher.jsx"), verifyRuntime);
    };
    const loadDomRuntime = () => {
      evalHostScript("".concat(extensionPath, "/dist/dom.jsx"), loadDispatcher);
    };
    evalHostScript("".concat(extensionPath, "/dist/json.jsx"), loadDomRuntime);
  }
  function boundedBootstrapNonce(value) {
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : void 0;
  }
  function hostScriptError(id, error) {
    return { jsonrpc: "2.0", id, error: { code: ERROR_CODES.ERROR_HOST_SCRIPT, message: (error == null ? void 0 : error.message) || String(error) } };
  }
  function isBridgeEnvelope(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function isBrokerError(message) {
    return Boolean(message.error) && (message.type === "error" || message.jsonrpc === "2.0");
  }

  // bridges/cep/illustrator/src/identity.ts
  var bridgeInstanceId;
  var loadedModuleSource = currentModuleSource();
  async function illustratorRuntimeIdentity() {
    var _a;
    const cep = globalThis.__adobe_cep__;
    const pluginRoot = absolutePath(cepSystemPath((_a = cep == null ? void 0 : cep.getSystemPath) == null ? void 0 : _a.call(cep, "extension")));
    const moduleOrigin = moduleOriginFor(pluginRoot);
    const hostVersion = await illustratorHostVersion(cep);
    const instanceId = runtimeInstanceId();
    return {
      host: {
        ...externalHostIdentity(),
        ...hostVersion ? { hostVersion } : {}
      },
      bridge: {
        ...instanceId ? { instanceId } : {},
        ...pluginRoot && moduleOrigin ? {
          installedPluginRoot: pluginRoot,
          moduleOrigin
        } : {}
      }
    };
  }
  function currentModuleSource() {
    const documentValue = globalThis.document;
    const currentScript = documentValue && typeof documentValue === "object" ? documentValue.currentScript : void 0;
    return currentScript && typeof currentScript === "object" ? typeof currentScript.src === "string" ? currentScript.src : void 0 : void 0;
  }
  function moduleOriginFor(pluginRoot) {
    const source = loadedModuleSource;
    if (!source) return void 0;
    const path = cepSystemPath(source);
    if (path) return path;
    if (source.startsWith("plugin:/") && pluginRoot) {
      const relativePath = source.slice("plugin:/".length);
      if (!relativePath || relativePath.split("/").some((part) => part === "." || part === "..")) return void 0;
      return absolutePath("".concat(pluginRoot, "/").concat(relativePath));
    }
    return void 0;
  }
  function externalHostIdentity() {
    const configured = globalThis.__ADOBEPY_HOST_IDENTITY;
    if (!isObject(configured)) return {};
    const pid = configured.pid;
    const processStartIdentity = boundedString(configured.processStartIdentity, 256, /^[A-Za-z0-9:_.-]+$/);
    const executablePath = absolutePath(configured.executablePath);
    const profileId = boundedString(configured.profileId, 256);
    return {
      ...typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && pid <= 4294967295 ? { pid } : {},
      ...processStartIdentity ? { processStartIdentity } : {},
      ...executablePath ? { executablePath } : {},
      ...profileId ? { profileId } : {}
    };
  }
  function illustratorHostVersion(cep) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      if (!cep || typeof cep.evalScript !== "function") {
        finish(void 0);
        return;
      }
      const timer = setTimeout(() => finish(void 0), 1e3);
      try {
        cep.evalScript('typeof app === "object" ? String(app.version) : ""', (value) => {
          clearTimeout(timer);
          if (typeof value === "string" && value.trim() === "EvalScript error.") {
            finish(void 0);
            return;
          }
          finish(boundedString(value, 64));
        });
      } catch (e) {
        clearTimeout(timer);
        finish(void 0);
      }
    });
  }
  function runtimeInstanceId() {
    var _a;
    if (bridgeInstanceId) return bridgeInstanceId;
    const cryptoApi = globalThis.crypto;
    let candidate = (_a = cryptoApi == null ? void 0 : cryptoApi.randomUUID) == null ? void 0 : _a.call(cryptoApi);
    if (!candidate && (cryptoApi == null ? void 0 : cryptoApi.getRandomValues)) {
      const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
      bytes[6] = bytes[6] & 15 | 64;
      bytes[8] = bytes[8] & 63 | 128;
      const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
      candidate = "".concat(hex.slice(0, 8), "-").concat(hex.slice(8, 12), "-").concat(hex.slice(12, 16), "-").concat(hex.slice(16, 20), "-").concat(hex.slice(20));
    }
    if (candidate && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate)) {
      bridgeInstanceId = candidate.toLowerCase();
    }
    return bridgeInstanceId;
  }
  function isObject(value) {
    return typeof value === "object" && value !== null;
  }
  function boundedString(value, limit, pattern) {
    if (typeof value !== "string" || !value || value.trim() !== value || utf8Length(value) > limit || /[\u0000-\u001f\u007f]/.test(value)) {
      return void 0;
    }
    return pattern && !pattern.test(value) ? void 0 : value;
  }
  function utf8Length(value) {
    var _a;
    let length = 0;
    for (const character of value) {
      const point = (_a = character.codePointAt(0)) != null ? _a : 0;
      length += point <= 127 ? 1 : point <= 2047 ? 2 : point <= 65535 ? 3 : 4;
    }
    return length;
  }
  function absolutePath(value) {
    const text = boundedString(value, 32768);
    if (!text) return void 0;
    const normalized = text.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!normalized.startsWith("/") && !/^[A-Za-z]:\//.test(normalized)) return void 0;
    if (normalized.split("/").some((component) => component === "." || component === "..")) return void 0;
    return normalized;
  }

  // bridges/cep/illustrator/src/main.ts
  startCepBridge({
    host: "illustrator",
    brokerUrl: globalThis.__ADOBEPY_BROKER_URL || "ws://127.0.0.1:47391/v1/bridge/illustrator/ws",
    token: globalThis.__ADOBEPY_TOKEN || "",
    target: globalThis.__ADOBEPY_TARGET || "default",
    identityProvider: illustratorRuntimeIdentity,
    capabilities: {
      host: "illustrator",
      bridgeKind: "cep",
      bridgeVersion: "0.1.0",
      namespaces: ["app", "document", "artboard", "layer", "pageItem", "pathItem", "compoundPath", "placedItem", "rasterItem", "textFrame", "story", "swatch", "export", "dom", "raw"],
      features: [
        "extendscript",
        "document",
        "artboards",
        "layers",
        "pageItems",
        "selection",
        "pathItems",
        "compoundPathItems",
        "placedItems",
        "rasterItems",
        "textFrames",
        "stories",
        "swatches",
        "export",
        "officialDom"
      ],
      methods: {
        app: ["getVersion"],
        document: ["getActive"],
        artboard: ["getArtboards", "getActive", "getActiveIndex"],
        layer: ["getLayers", "getByName", "getChildren"],
        pageItem: ["getPageItems", "getSelected", "getByName", "getLayerItems"],
        pathItem: ["getPathItems", "getSelected", "getByName", "getLayerItems", "setEntirePath", "translate", "resize", "rotate"],
        compoundPath: ["getCompoundPathItems", "getSelected", "getByName", "getLayerItems", "getPathItems"],
        placedItem: ["getPlacedItems", "getSelected", "getByName", "getLayerItems"],
        rasterItem: ["getRasterItems", "getSelected", "getByName", "getLayerItems"],
        textFrame: ["getTextFrames", "getSelected", "getByName", "setContents"],
        story: ["getStories", "getByName"],
        swatch: ["getSwatches", "getByName"],
        export: ["save", "saveAs", "exportFile"],
        dom: ["root", "get", "set", "call", "construct", "keys", "snapshot", "release"],
        raw: ["evalExtendScript"]
      }
    }
  });
})();
//# sourceMappingURL=main.js.map
