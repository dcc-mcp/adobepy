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

async function loadBundle(relativeBundlePath, modules, globals = {}, generatedConfig) {
  const bundlePath = path.join(root, relativeBundlePath);
  assert.ok(fs.existsSync(bundlePath), `missing UXP bundle: ${bundlePath}`);
  const sent = [];
  let socketInstance = null;

  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      this.readyState = 0;
      socketInstance = this;
      setImmediate(() => { this.readyState = 1; this.emit("open", {}); });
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
    require(name) {
      if (Object.prototype.hasOwnProperty.call(modules, name)) return modules[name];
      throw new Error(`missing test module: ${name}`);
    },
    ...(generatedConfig === undefined ? { __ADOBEPY_TOKEN: "test-token" } : {}),
    crypto: {
      randomUUID: () => "9d31eb71-26cb-4c87-8b5a-4cadcc8e2f99"
    },
    ...globals
  };
  context.globalThis = context;
  if (generatedConfig !== undefined) {
    vm.runInNewContext(generatedConfig, context, { filename: "adobepy.config.js", timeout: 1_000 });
  }
  vm.runInNewContext(fs.readFileSync(bundlePath, "utf8"), context, { filename: bundlePath });
  await waitForMicrotasks();
  assert.ok(socketInstance, "bundle did not open a WebSocket");
  return { sent, socket: socketInstance };
}

async function rpc(env, host, namespace, method, args = [], options = {}) {
  const id = `${host}_${namespace}_${method}_${env.sent.length}`;
  env.socket.emit("message", {
    data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id, host, namespace, method, args, options } })
  });
  await waitForMicrotasks();
  return env.sent[env.sent.length - 1];
}

function result(message) {
  assert.strictEqual(message.type, "response", JSON.stringify(message));
  return message.response.result;
}

function error(message) {
  assert.strictEqual(message.type, "error");
  return message.error.error;
}

async function testPhotoshopBridge() {
  const events = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "bridges/uxp/photoshop/manifest.json"), "utf8"));
  assert.strictEqual(manifest.host.data.apiVersion, 2);
  assert.strictEqual(manifest.host.data.loadEvent, "startup");
  assert.strictEqual(manifest.requiredPermissions.localFileSystem, "fullAccess");
  let fileAccessFails = false;
  let pickerCalled = false;
  const entryRequests = [];
  const localFileSystem = {
    getPluginFolder: async () => ({ nativePath: "C:/UXP/External/com.adobepy.bridge.photoshop" }),
    createEntryWithUrl: async (url, options) => {
      entryRequests.push({ url, options });
      if (fileAccessFails) throw new Error("full access denied");
      return { url };
    },
    getFileForSaving: async () => {
      pickerCalled = true;
      return { url: "picker://unexpected" };
    },
    getEntryWithUrl: async (url) => ({ url }),
    createSessionToken: async (entry) => `token:${entry.url}`
  };
  class SolidColor {
    constructor() {
      this.typename = "SolidColor";
      this.rgb = { red: 255, green: 255, blue: 255 };
    }
  }
  const componentChannel = { id: 22, name: "Red", kind: "component", visible: true, typename: "Channel" };
  Object.defineProperty(componentChannel, "opacity", {
    get() {
      throw new Error("The operation is not valid for channels of type component.");
    }
  });
  const channels = [
    {
      id: 21,
      name: "Alpha 1",
      kind: "maskedArea",
      opacity: 50,
      visible: true,
      typename: "Channel",
      remove: async () => events.push({ kind: "channel.remove" })
    },
    componentChannel
  ];
  channels.getByName = (name) => channels.find((channel) => channel.name === name);
  channels.add = async () => {
    const channel = { id: 23, name: "Alpha 2", kind: "maskedArea", visible: true, typename: "Channel" };
    channels.push(channel);
    return channel;
  };
  const selection = {
    bounds: { top: 1, left: 2, bottom: 99, right: 100 },
    docId: 9,
    solid: true,
    typename: "Selection",
    selectRectangle: async (bounds, mode, feather, antiAlias) => {
      events.push({ kind: "selection.selectRectangle", bounds, mode, feather, antiAlias });
      selection.bounds = bounds;
      selection.solid = true;
    },
    selectAll: async () => {
      events.push({ kind: "selection.selectAll" });
      selection.bounds = { top: 0, left: 0, bottom: 1080, right: 1920 };
      selection.solid = true;
    },
    deselect: async () => {
      events.push({ kind: "selection.deselect" });
      selection.bounds = null;
      selection.solid = false;
    },
    inverse: async () => events.push({ kind: "selection.inverse" })
  };
  const textItem = {
    contents: "Hello",
    isParagraphText: false,
    isPointText: true,
    orientation: "horizontal",
    textClickPoint: { x: 11, y: 22 },
    typename: "TextItem",
    characterStyle: {
      font: "ArialMT",
      size: 24,
      tracking: 10,
      reset: async () => events.push({ kind: "text.characterStyle.reset" })
    },
    paragraphStyle: {
      justification: "left",
      hyphenation: false
    },
    convertToParagraphText: async () => {
      events.push({ kind: "text.convertToParagraphText" });
      textItem.isParagraphText = true;
      textItem.isPointText = false;
    },
    convertToPointText: async () => {
      events.push({ kind: "text.convertToPointText" });
      textItem.isParagraphText = false;
      textItem.isPointText = true;
    },
    convertToShape: async () => events.push({ kind: "text.convertToShape" }),
    createWorkPath: async () => events.push({ kind: "text.createWorkPath" })
  };
  const textLayer = {
    id: 7,
    name: "Layer 1",
    kind: "text",
    opacity: 80,
    visible: true,
    textItem,
    applyGaussianBlur: async (radius) => {
      events.push({ kind: "filter.applyGaussianBlur", radius });
    },
    applyHighPass: async (radius) => {
      events.push({ kind: "filter.applyHighPass", radius });
    },
    applySharpen: async () => {
      events.push({ kind: "filter.applySharpen" });
    },
    applySmartBlur: async (radius, threshold, quality) => {
      events.push({ kind: "filter.applySmartBlur", radius, threshold, quality });
    }
  };
  textItem.parent = textLayer;
  const document = {
    id: 9,
    title: "demo.psd",
    width: { valueOf: () => 1920 },
    height: { valueOf: () => 1080 },
    resolution: 72,
    saved: true,
    activeLayers: [textLayer],
    layers: [
      textLayer,
      { id: 8, name: "Group", kind: "group", layers: [{ id: 10, name: "Child" }] }
    ],
    selection,
    channels,
    activeChannels: [channels[0]],
    componentChannels: [channels[1]],
    saveAs: {
      psd: async (entry, options, asCopy) => events.push({ kind: "saveAs", url: entry.url, options, asCopy }),
      png: async (entry, options, asCopy) => events.push({ kind: "saveAs", url: entry.url, options, asCopy }),
      jpg: async (entry, options, asCopy) => events.push({ kind: "saveAs", url: entry.url, options, asCopy })
    }
  };
  for (const layer of document.layers) {
    layer.document = document;
    for (const child of layer.layers ?? []) child.document = document;
  }
  const env = await loadBundle("bridges/uxp/photoshop/dist/main.js", {
    photoshop: {
      app: { version: "26.5.1", activeDocument: document, documents: [document], SolidColor },
      constants: {
        SelectionType: { REPLACE: 1, EXTEND: 2, DIMINISH: 3, INTERSECT: 4 }
      },
      action: {
        batchPlay: async (descriptors, options) => {
          events.push({ kind: "batchPlay", descriptors, options });
          if (descriptors.some((descriptor) => descriptor._obj === "newPlacedLayer")) textLayer.kind = "smartObject";
          if (descriptors.some((descriptor) => descriptor._obj === "placedLayerMakeCopy")) document.layers.push({ ...textLayer, id: 17 });
          if (descriptors.some((descriptor) => descriptor._obj === "fail")) {
            return [{ _obj: "error", message: "Forced batchPlay failure", result: -1 }];
          }
          return descriptors;
        }
      },
      core: {
        executeAsModal: async (target, options) => {
          events.push({ kind: "modal", commandName: options.commandName });
          return await target({});
        }
      }
    },
    uxp: {
      host: { name: "Adobe Photoshop", version: "26.5.1" },
      storage: {
        localFileSystem
      }
    }
  }, {
    __ADOBEPY_TARGET: "retouch",
    __ADOBEPY_BOOTSTRAP_NONCE: "e".repeat(64),
    document: {
      currentScript: { src: "file:///C:/UXP/External/com.adobepy.bridge.photoshop/dist/main.js" }
    },
    __ADOBEPY_HOST_IDENTITY: {
      pid: 4200,
      processStartIdentity: "windows-filetime:133700000000000100",
      executablePath: "C:/Adobe/Photoshop.exe",
      profileId: "profile-production"
    }
  });

  assert.strictEqual(env.sent[0].type, "hello");
  assert.strictEqual(env.sent[0].target, "retouch");
  assert.strictEqual(env.sent[0].bootstrapNonce, "e".repeat(64));
  assert.strictEqual(env.sent[0].capabilities.hostVersion, "26.5.1");
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env.sent[0].identity)), {
    host: {
      pid: 4200,
      processStartIdentity: "windows-filetime:133700000000000100",
      executablePath: "C:/Adobe/Photoshop.exe",
      hostVersion: "26.5.1",
      profileId: "profile-production"
    },
    bridge: {
      instanceId: "9d31eb71-26cb-4c87-8b5a-4cadcc8e2f99",
      installedPluginRoot: "C:/UXP/External/com.adobepy.bridge.photoshop",
      moduleOrigin: "C:/UXP/External/com.adobepy.bridge.photoshop/dist/main.js"
    }
  });
  assert.ok(!JSON.stringify(env.sent[0].identity).includes("test-token"));
  assert.ok(!JSON.stringify(env.sent[0]).includes("C:/not-a-bootstrap-nonce"));
  assert.ok(env.sent[0].capabilities.methods.document.includes("getLayers"));
  assert.ok(env.sent[0].capabilities.methods.selection.includes("selectRectangle"));
  assert.ok(env.sent[0].capabilities.methods.channel.includes("getChannels"));
  assert.ok(env.sent[0].capabilities.methods.text.includes("setContents"));
  assert.ok(env.sent[0].capabilities.methods.filter.includes("applyGaussianBlur"));
  assert.ok(env.sent[0].capabilities.methods.smartObject.includes("convertToSmartObject"));
  assert.ok(env.sent[0].capabilities.methods.export.includes("exportWithPreset"));
  assert.ok(env.sent[0].capabilities.methods.raw.includes("getPath"));
  assert.strictEqual(result(await rpc(env, "photoshop", "app", "getVersion")), "26.5.1");
  assert.strictEqual(result(await rpc(env, "photoshop", "app", "getDocuments"))[0].resolution, 72);
  assert.deepStrictEqual(result(await rpc(env, "photoshop", "document", "getActive")).name, "demo.psd");
  assert.strictEqual(result(await rpc(env, "photoshop", "document", "getLayers", [9]))[1].hasChildren, true);
  assert.strictEqual(result(await rpc(env, "photoshop", "document", "getActiveLayers", [9]))[0].opacity, 80);
  assert.strictEqual(result(await rpc(env, "photoshop", "layer", "getActive")).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "layer", "getChildren", [{ layerId: 8, documentId: 9 }]))[0].name, "Child");
  assert.strictEqual(result(await rpc(env, "photoshop", "selection", "get", [9])).bounds.right, 100);
  assert.strictEqual(
    result(await rpc(env, "photoshop", "selection", "selectRectangle", [9, { top: 4, left: 5, bottom: 9, right: 10 }, null, 0, true], { modal: true })).bounds.left,
    5
  );
  assert.strictEqual(events.find((event) => event.kind === "selection.selectRectangle").mode, 1);
  assert.strictEqual(result(await rpc(env, "photoshop", "selection", "selectAll", [9], { modal: true })).bounds.bottom, 1080);
  assert.strictEqual(result(await rpc(env, "photoshop", "channel", "getChannels", [9]))[0].name, "Alpha 1");
  assert.strictEqual(result(await rpc(env, "photoshop", "channel", "getActiveChannels", [9]))[0].opacity, 50);
  assert.strictEqual(result(await rpc(env, "photoshop", "channel", "getComponentChannels", [9]))[0].name, "Red");
  assert.strictEqual(result(await rpc(env, "photoshop", "channel", "getByName", [9, "Alpha 1"])).id, 21);
  assert.strictEqual(result(await rpc(env, "photoshop", "channel", "add", [9, "Mask"], { modal: true })).name, "Mask");
  assert.strictEqual(result(await rpc(env, "photoshop", "channel", "remove", [9, 21], { modal: true })).id, 21);
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "getActive")).contents, "Hello");
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "getByLayerId", [{ layerId: 7, documentId: 9 }])).characterStyle.size, 24);
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "setContents", [{ layerId: 7, documentId: 9 }, "World"], { modal: true })).contents, "World");
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "setCharacterStyle", [{ layerId: 7, documentId: 9 }, { size: 36, tracking: 20 }], { modal: true })).characterStyle.size, 36);
  await rpc(env, "photoshop", "text", "setCharacterStyle", [{ layerId: 7, documentId: 9 }, { color: { rgb: { red: 77, green: 232, blue: 255 } } }], { modal: true });
  assert.ok(textItem.characterStyle.color instanceof SolidColor);
  assert.deepStrictEqual(textItem.characterStyle.color.rgb, { red: 77, green: 232, blue: 255 });
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "setParagraphStyle", [{ layerId: 7, documentId: 9 }, { justification: "center" }], { modal: true })).paragraphStyle.justification, "center");
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "setTextClickPoint", [{ layerId: 7, documentId: 9 }, { x: 4, y: 5 }], { modal: true })).textClickPoint.x, 4);
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "setOrientation", [{ layerId: 7, documentId: 9 }, "vertical"], { modal: true })).orientation, "vertical");
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "resetCharacterStyle", [{ layerId: 7, documentId: 9 }], { modal: true })).typename, "TextItem");
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "convertToParagraphText", [{ layerId: 7, documentId: 9 }], { modal: true })).isParagraphText, true);
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "convertToPointText", [{ layerId: 7, documentId: 9 }], { modal: true })).isPointText, true);
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "convertToShape", [{ layerId: 7, documentId: 9 }], { modal: true })).typename, "TextItem");
  assert.strictEqual(result(await rpc(env, "photoshop", "text", "createWorkPath", [{ layerId: 7, documentId: 9 }], { modal: true })).typename, "TextItem");
  assert.strictEqual(result(await rpc(env, "photoshop", "filter", "applyGaussianBlur", [{ layerId: 7, documentId: 9 }, 2], { modal: true })).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "filter", "apply", [{ layerId: 7, documentId: 9 }, "applyHighPass", 4], { modal: true })).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "filter", "applySharpen", [{ layerId: 7, documentId: 9 }], { modal: true })).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "filter", "applySmartBlur", [{ layerId: 7, documentId: 9 }, 3, 12, "high"], { modal: true })).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "smartObject", "convertToSmartObject", [{ layerId: 7, documentId: 9 }], { modal: true })).isSmartObject, true);
  assert.strictEqual(result(await rpc(env, "photoshop", "smartObject", "newSmartObjectViaCopy", [{ layerId: 7, documentId: 9 }], { modal: true })).id, 17);
  assert.strictEqual(result(await rpc(env, "photoshop", "smartObject", "editContents", [{ layerId: 7, documentId: 9 }], { modal: true })).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "smartObject", "replaceContents", [{ layerId: 7, documentId: 9 }, "C:/replacement.psb"], { modal: true })).id, 7);
  assert.strictEqual(result(await rpc(env, "photoshop", "export", "getPresets"))[0].name, "png");
  const exportResult = result(await rpc(env, "photoshop", "export", "exportWithPreset", [{ id: 9, path: "C:/out.jpg", preset: "jpg_high", options: { quality: 10 } }], { modal: true }));
  assert.strictEqual(exportResult.id, 9);
  assert.strictEqual(exportResult.path, "C:/out.jpg");
  assert.strictEqual(result(await rpc(env, "photoshop", "raw", "getPath", [["app", "activeDocument", "layers", 0, "name"]], {})), "Layer 1");
  assert.deepStrictEqual(result(await rpc(env, "photoshop", "action", "batchPlay", [[{ _obj: "hide" }], { synchronousExecution: true }], { modal: true, commandName: "Hide" })), [{ _obj: "hide" }]);
  assert.deepStrictEqual(
    result(
      await rpc(
        env,
        "photoshop",
        "action",
        "batchPlay",
        [[{ _obj: "placeEvent", null: { _path: "C:/composite.png", _kind: "local" } }], {}],
        { modal: true }
      )
    ),
    [{ _obj: "placeEvent", null: { _path: "token:file:///C:/composite.png", _kind: "local" } }]
  );
  assert.match(error(await rpc(env, "photoshop", "action", "batchPlay", [[{ _obj: "fail" }], {}], { modal: true })).message, /forced batchPlay failure/i);
  const saveResult = result(await rpc(env, "photoshop", "document", "saveAs", [{ id: 9, path: "C:/out.psd", format: "psd" }], { modal: true, commandName: "Save" }));
  assert.strictEqual(saveResult.id, 9);
  assert.strictEqual(saveResult.path, "C:/out.psd");
  const unicodeSaveResult = result(await rpc(env, "photoshop", "document", "saveAs", [{ id: 9, path: "C:/输出/卡牌 模板.psd", format: "psd" }], { modal: true, commandName: "Save Unicode" }));
  assert.strictEqual(unicodeSaveResult.id, 9);
  assert.strictEqual(unicodeSaveResult.path, "C:/输出/卡牌 模板.psd");
  assert.strictEqual(result(await rpc(env, "photoshop", "raw", "evalJs", ["1 + 1"])), 2);
  assert.strictEqual(error(await rpc(env, "photoshop", "bad", "missing")).code, -32601);
  assert.ok(events.some((event) => event.kind === "modal" && event.commandName === "Hide"));
  assert.ok(events.some((event) => event.kind === "saveAs" && event.url === "file:///C:/out.psd"));
  assert.ok(events.some((event) => event.kind === "saveAs" && event.url === "file:///C:/输出/卡牌 模板.psd"));
  assert.ok(events.some((event) => event.kind === "selection.selectRectangle"));
  assert.ok(events.some((event) => event.kind === "channel.remove"));
  assert.ok(events.some((event) => event.kind === "text.convertToShape"));
  assert.ok(events.some((event) => event.kind === "filter.applyGaussianBlur" && event.radius === 2));
  assert.ok(events.some((event) => event.kind === "batchPlay" && event.descriptors.some((descriptor) => descriptor._obj === "newPlacedLayer")));
  assert.ok(events.some((event) => event.kind === "batchPlay" && event.descriptors.some((descriptor) => descriptor._obj === "placedLayerReplaceContents")));
  assert.ok(events.some((event) => event.kind === "saveAs" && event.url === "file:///C:/out.jpg" && event.options.quality === 10));
  assert.ok(entryRequests.length >= 2);
  assert.ok(entryRequests.every((request) => request.options && request.options.overwrite === true));
  assert.ok(entryRequests.every((request) => !("type" in request.options)));

  fileAccessFails = true;
  assert.match(error(await rpc(env, "photoshop", "document", "saveAs", [{ id: 9, path: "C:/blocked.psd", format: "psd" }], { modal: true })).message, /full access/i);
  assert.strictEqual(pickerCalled, false);
}

async function testInDesignBridge() {
  const events = [];
  const document = {
    id: 3,
    name: "layout.indd",
    fullName: { fsName: "C:/layout.indd" },
    width: 800,
    height: 600,
    typename: "Document"
  };
  const spread = {
    id: 41,
    name: "Spread 1",
    label: "Spread 1",
    index: 0,
    parent: document,
    isValid: true,
    typename: "Spread"
  };
  const page1 = {
    id: 31,
    name: "1",
    index: 0,
    documentOffset: 0,
    side: "rightHand",
    bounds: [0, 0, 800, 600],
    parent: spread,
    isValid: true,
    typename: "Page",
    select(existingSelection) {
      events.push({ kind: "page.select", existingSelection });
    }
  };
  const page2 = { ...page1, id: 32, name: "2", index: 1, documentOffset: 1 };
  spread.pages = [page1, page2];
  document.pages = [page1, page2];
  document.pages.itemByName = (name) => document.pages.find((page) => page.name === name);
  document.spreads = [spread];
  document.spreads.itemByName = (name) => document.spreads.find((item) => item.name === name);
  const story = {
    id: 61,
    name: "Story 1",
    index: 0,
    contents: "Hello story",
    paragraphs: [{}, {}],
    isValid: true,
    typename: "Story"
  };
  const textFrame = {
    id: 51,
    name: "Frame 1",
    index: 0,
    contents: "Hello",
    overflows: false,
    geometricBounds: [0, 0, 100, 200],
    parentStory: story,
    parentPage: page1,
    isValid: true,
    typename: "TextFrame"
  };
  story.textContainers = [textFrame];
  document.textFrames = [textFrame];
  document.textFrames.itemByName = (name) => document.textFrames.find((item) => item.name === name);
  document.stories = [story];
  const paragraphStyle = {
    id: 71,
    name: "Body",
    index: 0,
    appliedFont: "Minion Pro",
    fontStyle: "Regular",
    pointSize: 10,
    leading: 12,
    tracking: 0,
    justification: "left",
    isValid: true,
    typename: "ParagraphStyle"
  };
  const characterStyle = {
    id: 81,
    name: "Emphasis",
    index: 0,
    appliedFont: "Minion Pro",
    fontStyle: "Italic",
    pointSize: 10,
    leading: 12,
    tracking: 5,
    isValid: true,
    typename: "CharacterStyle"
  };
  document.paragraphStyles = [paragraphStyle];
  document.paragraphStyles.itemByName = (name) => document.paragraphStyles.find((style) => style.name === name);
  document.characterStyles = [characterStyle];
  document.characterStyles.itemByName = (name) => document.characterStyles.find((style) => style.name === name);
  const swatch = {
    id: 91,
    name: "Brand Blue",
    model: "process",
    space: "RGB",
    colorValue: [10, 20, 200],
    isValid: true,
    typename: "Color"
  };
  document.swatches = [swatch];
  document.swatches.itemByName = (name) => document.swatches.find((item) => item.name === name);
  document.colors = {
    add(properties) {
      const added = { id: 92, typename: "Color", isValid: true, ...properties };
      document.swatches.push(added);
      return added;
    }
  };
  const link = {
    id: 101,
    name: "hero.png",
    filePath: "C:/assets/hero.png",
    status: "normal",
    linkType: "PNG",
    isValid: true,
    typename: "Link",
    update() {
      events.push({ kind: "link.update" });
      this.status = "updated";
    },
    relink(file) {
      events.push({ kind: "link.relink", file });
      this.filePath = file;
    }
  };
  document.links = [link];
  document.links.itemByName = (name) => document.links.find((item) => item.name === name);
  document.exportFile = (format, file, showingOptions, using) => {
    events.push({ kind: "document.exportFile", format, file, showingOptions, using });
    return true;
  };
  document.packageForPrint = (folder, copyingFonts, copyingLinkedGraphics) => {
    events.push({ kind: "document.packageForPrint", folder, copyingFonts, copyingLinkedGraphics });
    return true;
  };
  const env = await loadBundle("bridges/uxp/indesign/dist/main.js", {
    indesign: {
      app: {
        version: "19.5.0",
        activeDocument: document,
        documents: [document],
        activeWindow: { activePage: page1, activeSpread: spread },
        selection: [{ contents: "selected", parentStory: story, index: 3, length: 8, isValid: true, typename: "Text" }],
        doScript: async (target, _language, _args, _undoMode, commandName) => {
          events.push({ kind: "doScript", commandName });
          return await target();
        }
      }
    }
  });
  assert.strictEqual(env.sent[0].capabilities.host, "indesign");
  assert.ok(env.sent[0].capabilities.methods.page.includes("getPages"));
  assert.ok(env.sent[0].capabilities.methods.spread.includes("getSpreads"));
  assert.ok(env.sent[0].capabilities.methods.text.includes("getTextFrames"));
  assert.ok(env.sent[0].capabilities.methods.story.includes("getStories"));
  assert.ok(env.sent[0].capabilities.methods.style.includes("getParagraphStyles"));
  assert.ok(env.sent[0].capabilities.methods.swatch.includes("addColor"));
  assert.ok(env.sent[0].capabilities.methods.link.includes("relink"));
  assert.ok(env.sent[0].capabilities.methods.export.includes("exportFile"));
  assert.ok(env.sent[0].capabilities.methods.package.includes("packageForPrint"));
  assert.ok(env.sent[0].capabilities.methods.dom.includes("construct"));
  assert.strictEqual(result(await rpc(env, "indesign", "app", "getVersion")), "19.5.0");
  assert.strictEqual(result(await rpc(env, "indesign", "document", "getActive")).pageCount, 2);
  assert.strictEqual(result(await rpc(env, "indesign", "page", "getPages", [3]))[1].documentOffset, 1);
  assert.strictEqual(result(await rpc(env, "indesign", "page", "getActive", [3])).bounds[2], 800);
  assert.strictEqual(result(await rpc(env, "indesign", "page", "getByName", [3, "1"])).parentName, "Spread 1");
  assert.strictEqual(result(await rpc(env, "indesign", "page", "select", [3, "1", "replace"])).id, 31);
  assert.strictEqual(result(await rpc(env, "indesign", "spread", "getSpreads", [3]))[0].pageNames[1], "2");
  assert.strictEqual(result(await rpc(env, "indesign", "spread", "getActive", [3])).pageCount, 2);
  assert.strictEqual(result(await rpc(env, "indesign", "spread", "getByName", [3, "Spread 1"])).id, 41);
  assert.strictEqual(result(await rpc(env, "indesign", "text", "getTextFrames", [3]))[0].parentStoryName, "Story 1");
  assert.strictEqual(result(await rpc(env, "indesign", "text", "getTextFrameByName", [3, "Frame 1"])).parentPageName, "1");
  assert.strictEqual(result(await rpc(env, "indesign", "text", "getSelectedText")).contents, "selected");
  assert.strictEqual(result(await rpc(env, "indesign", "text", "setFrameContents", [3, "Frame 1", "World"], { commandName: "Text" })).contents, "World");
  assert.strictEqual(result(await rpc(env, "indesign", "story", "getStories", [3]))[0].paragraphCount, 2);
  assert.strictEqual(result(await rpc(env, "indesign", "story", "getByName", [3, "Story 1"])).textContainerCount, 1);
  assert.strictEqual(result(await rpc(env, "indesign", "story", "getByTextFrameId", [3, 51])).contents, "Hello story");
  assert.strictEqual(result(await rpc(env, "indesign", "story", "setContents", [3, "Story 1", "Updated story"], { commandName: "Story" })).contents, "Updated story");
  assert.strictEqual(result(await rpc(env, "indesign", "style", "getParagraphStyles", [3]))[0].appliedFont, "Minion Pro");
  assert.strictEqual(result(await rpc(env, "indesign", "style", "getCharacterStyles", [3]))[0].fontStyle, "Italic");
  assert.strictEqual(result(await rpc(env, "indesign", "style", "getParagraphStyleByName", [3, "Body"])).justification, "left");
  assert.strictEqual(result(await rpc(env, "indesign", "style", "getCharacterStyleByName", [3, "Emphasis"])).tracking, 5);
  assert.strictEqual(result(await rpc(env, "indesign", "style", "setParagraphStyleProperties", [3, "Body", { pointSize: 12 }], { commandName: "Paragraph" })).pointSize, 12);
  assert.strictEqual(result(await rpc(env, "indesign", "style", "setCharacterStyleProperties", [3, "Emphasis", { tracking: 20 }], { commandName: "Character" })).tracking, 20);
  assert.strictEqual(result(await rpc(env, "indesign", "swatch", "getSwatches", [3]))[0].colorValue[2], 200);
  assert.strictEqual(result(await rpc(env, "indesign", "swatch", "getByName", [3, "Brand Blue"])).space, "RGB");
  assert.strictEqual(result(await rpc(env, "indesign", "swatch", "addColor", [3, { name: "Accent", space: "RGB", colorValue: [255, 200, 0] }], { commandName: "Color" })).name, "Accent");
  assert.strictEqual(result(await rpc(env, "indesign", "link", "getLinks", [3]))[0].filePath, "C:/assets/hero.png");
  assert.strictEqual(result(await rpc(env, "indesign", "link", "getByName", [3, "hero.png"])).linkType, "PNG");
  assert.strictEqual(result(await rpc(env, "indesign", "link", "update", [3, "hero.png"], { commandName: "Update link" })).status, "updated");
  assert.strictEqual(result(await rpc(env, "indesign", "link", "relink", [3, "hero.png", "C:/assets/hero-new.png"], { commandName: "Relink" })).filePath, "file:///C:/assets/hero-new.png");
  assert.strictEqual(
    result(await rpc(env, "indesign", "export", "exportFile", [{ id: 3, format: "PDF_TYPE", path: "C:/out/layout.pdf", options: { preset: "Press", showingOptions: true } }], { commandName: "Export" })).name,
    "layout.indd"
  );
  assert.strictEqual(result(await rpc(env, "indesign", "package", "packageForPrint", [{ id: 3, path: "C:/out/package", options: { copyingFonts: true } }], { commandName: "Package" })).ok, true);
  const packageForPrint = document.packageForPrint;
  delete document.packageForPrint;
  assert.strictEqual(error(await rpc(env, "indesign", "package", "packageForPrint", [{ id: 3, path: "C:/out/missing-package" }])).code, -32004);
  document.packageForPrint = packageForPrint;
  const indesignAppRef = result(await rpc(env, "indesign", "dom", "root", ["app"]));
  assert.match(error(await rpc(env, "indesign", "dom", "get", [indesignAppRef, "constructor"])).message, /not accessible/i);
  const indesignDocumentRef = result(await rpc(env, "indesign", "dom", "get", [indesignAppRef, "activeDocument"]));
  assert.strictEqual(result(await rpc(env, "indesign", "dom", "get", [indesignDocumentRef, "name"])), "layout.indd");
  assert.strictEqual(
    result(await rpc(env, "indesign", "dom", "set", [indesignDocumentRef, "name", "layout-renamed.indd"], { commandName: "Rename document" })),
    "layout-renamed.indd"
  );
  assert.strictEqual(result(await rpc(env, "indesign", "dom", "snapshot", [indesignDocumentRef, ["name", "typename"]])).typename, "Document");
  assert.ok(result(await rpc(env, "indesign", "dom", "keys", [indesignDocumentRef])).includes("name"));
  assert.strictEqual(result(await rpc(env, "indesign", "dom", "release", [indesignDocumentRef])), true);
  assert.match(error(await rpc(env, "indesign", "dom", "get", [indesignDocumentRef, "name"])).message, /stale or unknown/i);
  assert.strictEqual(result(await rpc(env, "indesign", "raw", "evalJs", ["40 + 2"])), 42);
  assert.ok(events.some((event) => event.kind === "page.select" && event.existingSelection === "replace"));
  assert.ok(events.some((event) => event.kind === "doScript" && event.commandName === "Text"));
  assert.ok(events.some((event) => event.kind === "doScript" && event.commandName === "Story"));
  assert.ok(events.some((event) => event.kind === "doScript" && event.commandName === "Rename document"));
  assert.ok(events.some((event) => event.kind === "link.update"));
  assert.ok(events.some((event) => event.kind === "link.relink" && event.file === "file:///C:/assets/hero-new.png"));
  assert.ok(events.some((event) => event.kind === "document.exportFile" && event.format === "PDF_TYPE" && event.using === "Press" && event.showingOptions === true));
  assert.ok(events.some((event) => event.kind === "document.packageForPrint" && event.copyingFonts === true));
}

async function testPremiereAudioSwitches() {
  const writes = [];
  let transactions = 0;
  const makeClip = (id) => ({
    projectItem: { id }, start: { seconds: 0 }, end: { seconds: 1 }, inPoint: { seconds: 0 }, outPoint: { seconds: 1 },
    disabled: false,
    async isDisabled() { return this.disabled; },
    createSetDisabledAction(value) {
      writes.push([id, value]);
      return () => { this.disabled = value; };
    }
  });
  const makeTrack = (id, index, clips) => ({
    id, clips, muted: false, async getIndex() { return index; }, async isMuted() { return this.muted; },
    async setMute(value) { writes.push([id, value]); this.muted = value; return true; }
  });
  const clip = makeClip("audio");
  const audio = makeTrack(2, 0, [clip, makeClip("other")]);
  const other = makeTrack(3, 1, [makeClip("other-track")]);
  const video = makeTrack(2, 0, [makeClip("video")]);
  const sequence = { guid: "seq", audioTracks: [audio, other], videoTracks: [video] };
  const scope = { guid: "project", path: "C:/audio.prproj" };
  const project = {
    ...scope, getSequences: async () => [sequence],
    lockedAccess(fn) { fn(); },
    executeTransaction(fn) {
      transactions++;
      const actions = [];
      fn({ addAction(action) { actions.push(action); return true; } });
      assert.strictEqual(actions.length, 1);
      actions[0]();
      return true;
    }
  };
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: { version: "25.6.3", Project: { getActiveProject: async () => project } }
  });
  const track = result(await rpc(env, "premiere", "sequence", "getAudioTracks", ["seq"]))[0];
  const snapshot = result(await rpc(env, "premiere", "track", "getClips", ["seq", "audio", 2]))[0];
  const videoRef = result(await rpc(env, "premiere", "track", "getClips", ["seq", "video", 2]))[0];
  const mute = (value, ref = track, guard = scope) => rpc(env, "premiere", "track", "setMute", ["seq", ref, value, guard]);
  const enable = (value, ref = snapshot, guard = scope) => rpc(env, "premiere", "clip", "setEnabled", ["seq", ref, value, guard]);
  for (const invalid of ["false", 0, null]) {
    error(await mute(invalid));
    error(await enable(invalid));
  }
  error(await mute(true, { ...track, index: 1 }));
  error(await mute(true, { ...track, mediaType: "video" }));
  error(await enable(false, videoRef));
  error(await enable(false, { ...snapshot, outPoint: { seconds: 2 } }));
  error(await mute(true, track, { guid: "another" }));
  error(await enable(false, snapshot, { path: "C:/another.prproj" }));
  audio.locked = true;
  error(await mute(true));
  error(await enable(false));
  delete audio.locked;
  const { setMute, isMuted } = audio;
  const { createSetDisabledAction, isDisabled } = clip;
  audio.isMuted = () => "false";
  clip.isDisabled = () => 0;
  error(await mute(true));
  error(await enable(false));
  Object.assign(audio, { isMuted, setMute: undefined });
  Object.assign(clip, { isDisabled, createSetDisabledAction: undefined });
  error(await mute(true));
  error(await enable(false));
  audio.setMute = setMute;
  clip.createSetDisabledAction = createSetDisabledAction;
  assert.deepStrictEqual(writes, []);
  assert.strictEqual(transactions, 0);

  for (const value of [true, false]) {
    assert.deepStrictEqual(result(await mute(value)), {
      trackIndex: 0, before: !value, after: value, nativeResult: true, changed: true, readbackConfirmed: true
    });
    assert.strictEqual(audio.muted, value);
    assert.deepStrictEqual(result(await mute(value)), {
      trackIndex: 0, before: value, after: value, nativeResult: null, changed: false, readbackConfirmed: true
    });
    assert.deepStrictEqual(result(await enable(!value)), {
      trackIndex: 0, before: value, after: !value, committed: true, editCommitted: true, changed: true, readbackConfirmed: true
    });
    assert.strictEqual(clip.disabled, value);
    assert.deepStrictEqual(result(await enable(!value)), {
      trackIndex: 0, before: !value, after: !value, committed: false, editCommitted: false, changed: false, readbackConfirmed: true
    });
    assert.deepStrictEqual([other.muted, video.muted, other.clips[0].disabled, video.clips[0].disabled, audio.clips[1].disabled],
      [false, false, false, false, false]);
  }
  assert.deepStrictEqual(writes, [[2, true], ["audio", true], [2, false], ["audio", false]]);
  assert.strictEqual(transactions, 2);

  let calls = 0;
  for (const receipt of [false, undefined, true]) {
    audio.setMute = () => { calls++; return receipt; };
    const rejected = result(await mute(true));
    assert.strictEqual(rejected.readbackConfirmed, false);
    assert.strictEqual(rejected.changed, false);
  }
  audio.setMute = () => { calls++; throw new Error("lost reply"); };
  error(await mute(true));
  assert.strictEqual(calls, 4);
  audio.setMute = value => { audio.muted = value; return false; };
  const refused = result(await mute(true));
  assert.strictEqual(refused.changed, true);
  assert.strictEqual(refused.nativeResult, false);
  assert.strictEqual(refused.readbackConfirmed, false);
  audio.setMute = value => { audio.muted = value; audio.id = 42; return true; };
  const lost = result(await mute(false));
  assert.strictEqual(lost.after, null);
  assert.strictEqual(lost.changed, null);
  assert.strictEqual(lost.readbackConfirmed, false);
  audio.id = 2;
  clip.createSetDisabledAction = () => () => {};
  const unconfirmed = result(await enable(false));
  assert.strictEqual(unconfirmed.readbackConfirmed, false);
  assert.strictEqual(unconfirmed.committed, true);
  assert.strictEqual(unconfirmed.changed, false);
  assert.strictEqual(transactions, 3);
  for (const receipt of [false, undefined, true]) {
    project.executeTransaction = () => { transactions++; return receipt; };
    error(await enable(false));
  }
  project.executeTransaction = () => { transactions++; throw new Error("lost reply"); };
  error(await enable(false));
  assert.strictEqual(transactions, 7);
}

async function testPremiereBridge() {
  const events = [];
  const videoClip = {
    id: "clip-v",
    name: "shot.mov",
    projectItem: { id: "item-1", name: "shot.mov", mediaPath: "C:/media/shot.mov" },
    start: 0,
    end: 30,
    duration: 30,
    enabled: true,
    selected: true,
    typename: "TrackItem",
    getSpeed: () => 1.8,
    isSpeedReversed: () => false
  };
  const audioClip = {
    id: "clip-a",
    name: "dialog.wav",
    projectItem: { id: "item-2", name: "dialog.wav", mediaPath: "C:/media/dialog.wav" },
    start: 0,
    end: 30,
    duration: 30,
    enabled: true,
    selected: false,
    typename: "TrackItem",
    getSpeed: () => 0.5,
    isSpeedReversed: () => true
  };
  const mediaItem = {
    id: "media-1",
    name: "shot.mov",
    mediaPath: "C:/media/shot.mov",
    treePath: "/Dailies/shot.mov",
    type: 1,
    typename: "ClipProjectItem",
    canProxy: () => true,
    hasProxy: () => false,
    offline: false,
    canChange: true,
    mediaFile: "C:/media/shot.mov",
    isOffline() { return this.offline; },
    getMediaFilePath() { return this.mediaFile; },
    canChangeMediaPath() { return this.canChange; },
    changeMediaFilePath(path, override) {
      events.push({ kind: "item.changeMediaFilePath", path, override });
      this.mediaFile = path;
      this.offline = false;
      return true;
    },
    marksSet: true,
    inMark: undefined,
    outMark: undefined,
    audioInMark: undefined,
    audioOutMark: undefined,
    throwInMark: false,
    throwOutMark: false,
    throwAudioOutMark: false,
    rejectRestoreAddAction: false,
    failRestore: false,
    failOverwriteOnce: false,
    statefulMarks: false,
    currentIn: { seconds: 0 },
    currentOut: { seconds: 4 },
    overwriteSnapshots: [],
    editSnapshots: [],
    pauseNextOutPointRead: undefined,
    getInPoint(mediaType) {
      if (this.throwInMark) throw new Error("Simulated inPoint read failure");
      if (this.statefulMarks) return this.currentIn;
      if (mediaType === "AUDIO" && this.audioInMark !== undefined) return this.audioInMark;
      if (this.inMark !== undefined) return this.inMark;
      return this.marksSet ? { seconds: 0, mark: "previous-in", mediaType } : { seconds: -400000 };
    },
    getOutPoint(mediaType) {
      if (this.throwOutMark) throw new Error("Simulated outPoint read failure");
      if (this.throwAudioOutMark && mediaType === "AUDIO") throw new Error("Simulated audio outPoint read failure");
      if (this.pauseNextOutPointRead) {
        const waitPromise = this.pauseNextOutPointRead;
        this.pauseNextOutPointRead = undefined;
        const readValue = () => {
          if (this.statefulMarks) return this.currentOut;
          if (mediaType === "AUDIO" && this.audioOutMark !== undefined) return this.audioOutMark;
          if (this.outMark !== undefined) return this.outMark;
          return this.marksSet ? { seconds: 60, mark: "previous-out", mediaType } : { seconds: -400000 };
        };
        return waitPromise.then(readValue);
      }
      if (this.statefulMarks) return this.currentOut;
      if (mediaType === "AUDIO" && this.audioOutMark !== undefined) return this.audioOutMark;
      if (this.outMark !== undefined) return this.outMark;
      return this.marksSet ? { seconds: 60, mark: "previous-out", mediaType } : { seconds: -400000 };
    },
    getMedia: async () => ({ start: Promise.resolve({ seconds: 0, add: (d) => ({ seconds: d.seconds, mark: "media-end" }) }), duration: Promise.resolve({ seconds: 4 }) }),
    createSetInOutPointsAction(inPoint, outPoint) {
      if ((this.failRestore || (this.id === "media-1" && mediaItem.failRestore)) && inPoint && inPoint.mark === "previous-in") {
        throw new Error("Simulated restore failure");
      }
      return { kind: "item.inOut", inPoint, outPoint };
    },
    createSetInPointAction: (inPoint) => ({ kind: "item.setIn", inPoint }),
    createSetOutPointAction: (outPoint) => ({ kind: "item.setOut", outPoint }),
    createClearInOutPointsAction: () => ({ kind: "item.clearInOut" }),
    createSetScaleToFrameSizeAction: () => ({ kind: "item.scaleToFrameSize" })
  };
  const binItem = {
    id: "bin-1",
    name: "Dailies",
    treePath: "/Dailies",
    type: 2,
    typename: "FolderItem",
    children: [mediaItem],
    createBin(name) {
      const bin = { id: `bin-${this.children.length + 1}`, name, treePath: `/Dailies/${name}`, type: 2, typename: "FolderItem", children: [] };
      this.children.push(bin);
      events.push({ kind: "bin.create", parent: this.id, name });
      return bin;
    }
  };
  mediaItem.parent = binItem;
  const rootItem = {
    id: "root",
    name: "Project Root",
    treePath: "/",
    type: 2,
    typename: "FolderItem",
    children: [binItem],
    createBin(name) {
      const bin = { id: `root-bin-${this.children.length + 1}`, name, treePath: `/${name}`, type: 2, typename: "FolderItem", children: [] };
      this.children.push(bin);
      events.push({ kind: "bin.create", parent: this.id, name });
      return bin;
    }
  };
  binItem.parent = rootItem;
  const markers = [{ id: "marker-1", name: "Beat", comments: "cut here", start: 12, duration: 1, markerType: "comment", typename: "Marker" }];
  markers.createMarker = (start) => {
    const marker = { id: "marker-2", start, typename: "Marker" };
    events.push({ kind: "marker.create", start });
    markers.push(marker);
    return marker;
  };
  const sequence = {
    id: "seq-1",
    sequenceId: "sequence-1",
    name: "Main edit",
    duration: 120,
    timebase: 25,
    typename: "Sequence",
    videoTracks: [{ id: "v1", name: "V1", index: 0, locked: false, muted: false, targeted: true, clips: [videoClip], typename: "VideoTrack" }],
    audioTracks: [{ id: "a1", name: "A1", index: 0, locked: false, muted: true, targeted: false, clips: [audioClip], typename: "AudioTrack" }],
    markers
  };
  const project = {
    guid: "project-1",
    name: "cut.prproj",
    path: "C:/cut.prproj",
    itemCount: 3,
    sequences: [sequence],
    activeSequence: sequence,
    save() {
      events.push({ kind: "project.save" });
    },
    saveAs(path) {
      events.push({ kind: "project.saveAs", path });
      this.path = path;
    },
    createSequence(name, ...rest) {
      // Premiere rejects an explicit undefined preset argument ("Illegal Parameter type").
      if (rest.length && rest[0] === undefined) throw new Error("Illegal Parameter type");
      const created = { ...sequence, id: `seq-${this.sequences.length + 1}`, sequenceId: `sequence-${this.sequences.length + 1}`, name };
      this.sequences.push(created);
      events.push({ kind: "project.createSequence", name });
      return created;
    },
    executeTransaction(callback, commandName) {
      const actions = [];
      callback({
        addAction(action) {
          if (
            mediaItem.rejectRestoreAddAction &&
            action &&
            (action.kind === "item.clearInOut" ||
              action.kind === "item.setIn" ||
              action.kind === "item.setOut" ||
              (action.kind === "item.inOut" && action.inPoint && action.inPoint.mark === "previous-in"))
          ) {
            return false;
          }
          actions.push(action);
          return true;
        }
      });
      events.push({ kind: "project.transaction", commandName, actions });
      if (mediaItem.statefulMarks) {
        for (const action of actions) {
          if (action.kind === "item.inOut") {
            mediaItem.currentIn = action.inPoint;
            mediaItem.currentOut = action.outPoint;
          } else if (action.kind === "item.clearInOut") {
            mediaItem.currentIn = { seconds: -400000 };
            mediaItem.currentOut = { seconds: -400000 };
          } else if (action.kind === "item.setIn") {
            mediaItem.currentIn = action.inPoint;
          } else if (action.kind === "item.setOut") {
            mediaItem.currentOut = action.outPoint;
          } else if ((action.kind === "sequence.overwrite" || action.kind === "sequence.insert") && action.usedMarks && action.item === "media-1") {
            const snap = {
              kind: action.kind,
              time: action.time,
              inPoint: action.usedMarks.inPoint,
              outPoint: action.usedMarks.outPoint
            };
            mediaItem.editSnapshots.push(snap);
            if (action.kind === "sequence.overwrite") mediaItem.overwriteSnapshots.push(snap);
          }
        }
      }
    },
    getRootItem() {
      return rootItem;
    },
    importFiles(filePaths, suppressUI, targetBin, asNumberedStills) {
      events.push({ kind: "project.importFiles", filePaths, suppressUI, targetBin: targetBin.id, asNumberedStills });
      for (const filePath of filePaths) {
        const name = filePath.split(/[\\/]/).pop();
        const item = { id: `media-${targetBin.children.length + 1}`, name, mediaPath: filePath, treePath: `${targetBin.treePath}/${name}`, type: 1, typename: "ClipProjectItem", parent: targetBin };
        targetBin.children.push(item);
      }
      return true;
    }
  };
  const encoderPresets = [{ name: "H.264 Match Source", path: "C:/presets/h264.epr", format: "H.264", extension: "mp4", typename: "EncoderPreset" }];
  const encoderManager = {
    isAMEInstalled: true,
    typename: "EncoderManager",
    getPresets() {
      return encoderPresets;
    },
    encodeFile(sourcePath, outputPath, presetPath, inPoint, outPoint, workArea, removeUponCompletion, startQueueImmediately) {
      events.push({ kind: "encoder.encodeFile", sourcePath, outputPath, presetPath, inPoint, outPoint, workArea, removeUponCompletion, startQueueImmediately });
      return { jobId: "job-file", status: "queued" };
    },
    encodeProjectItem(projectItem, outputPath, presetPath, workArea, removeUponCompletion, startQueueImmediately) {
      events.push({ kind: "encoder.encodeProjectItem", projectItem: projectItem.id, outputPath, presetPath, workArea, removeUponCompletion, startQueueImmediately });
      return { jobId: "job-item", status: "queued" };
    },
    exportSequence(sequenceToExport, exportType, outputPath, presetPath, exportFull) {
      // Adobe's public sequence export returns a Boolean, not an AME job ID.
      assert.strictEqual(arguments.length, 5);
      assert.ok([0, 1, 2].includes(exportType), "must pass the host enum value, not a free-form string");
      events.push({ kind: "encoder.exportSequence", sequence: sequenceToExport.id, exportType, outputPath, presetPath, exportFull });
      if (outputPath.endsWith("unknown.mp4")) return undefined;
      return !outputPath.endsWith("declined.mp4");
    }
  };
  const exporter = {
    exportSequenceFrame(sequenceToExport, time, filename, filepath, width, height) {
      events.push({ kind: "export.frame", sequence: sequenceToExport.id, time, filename, filepath, width, height });
      return { jobId: "job-frame", status: "exported" };
    }
  };
  const tickTimeMock = {
    TIME_INVALID: { seconds: -1 },
    createWithSeconds(seconds) {
      return { seconds };
    },
    createWithTicks(ticks) {
      return { ticks };
    }
  };
  let activeProject = project;
  let delayedProject;
  let now = 0;
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: {
      version: "25.6.0",
      AAFExportOptions: class AAFExportOptions {
        constructor() {
          this.embedAudio = false;
        }
        setEmbedAudio(value) {
          this.embedAudio = value;
          return this;
        }
      },
      EncoderManager: {
        getManager() {
          return encoderManager;
        },
        getExportFileExtension(sequenceToExport, presetPath) {
          events.push({ kind: "encoder.extension", sequence: sequenceToExport.id, presetPath });
          return "mp4";
        }
      },
      Exporter: exporter,
      ClipProjectItem: { cast: (item) => item.typename === "ClipProjectItem" ? item : undefined },
      Constants: {
        MediaType: { VIDEO: "VIDEO", AUDIO: "AUDIO" },
        ExportType: { QUEUE_TO_AME: 0, QUEUE_TO_APP: 1, IMMEDIATELY: 2 }
      },
      TickTime: tickTimeMock,
      SequenceEditor: {
        getEditor(sequenceToEdit) {
          return {
            createInsertProjectItemAction(item, time, videoTrack, audioTrack, limitShift) {
              const usedMarks = mediaItem.statefulMarks && item.id === "media-1"
                ? { inPoint: mediaItem.currentIn, outPoint: mediaItem.currentOut }
                : undefined;
              return { kind: "sequence.insert", sequence: sequenceToEdit.id, item: item.id, time, videoTrack, audioTrack, limitShift, usedMarks };
            },
            createOverwriteProjectItemAction(item, time, videoTrack, audioTrack) {
              const usedMarks = mediaItem.statefulMarks && item.id === "media-1"
                ? { inPoint: mediaItem.currentIn, outPoint: mediaItem.currentOut }
                : undefined;
              return { kind: "sequence.overwrite", sequence: sequenceToEdit.id, item: item.id, time, videoTrack, audioTrack, usedMarks };
            },
            createOverwriteItemAction(item, time, videoTrack, audioTrack) {
              if (item.failOverwriteOnce || (item.id === "media-1" && mediaItem.failOverwriteOnce)) {
                  if (item.failOverwriteOnce) item.failOverwriteOnce = false;
                  else mediaItem.failOverwriteOnce = false;
                  throw new Error("Simulated one-shot overwrite failure");
              }
              if (item.failOverwrite || (item.id === "media-1" && mediaItem.failOverwrite)) throw new Error("Simulated overwrite failure");
              const usedMarks = mediaItem.statefulMarks && item.id === "media-1"
                ? { inPoint: mediaItem.currentIn, outPoint: mediaItem.currentOut }
                : undefined;
              return { kind: "sequence.overwrite", sequence: sequenceToEdit.id, item: item.id, time, videoTrack, audioTrack, usedMarks };
            }
          };
        }
      },
      ProjectUtils: {
        getSelection(activeProject) {
          assert.strictEqual(activeProject, project);
          return [mediaItem];
        }
      },
      OpenProjectOptions: class {
        constructor() { this.settings = {}; }
        setShowLocateFileDialog(value) { this.settings.locate = value; }
        setShowWarningDialog(value) { this.settings.warning = value; }
        setShowConvertProjectDialog(value) { this.settings.convert = value; }
        setAddToMRUList(value) { this.settings.mru = value; }
      },
      Project: {
        getActiveProject() {
          const current = delayedProject || activeProject;
          delayedProject = undefined;
          return current;
        },
        open(path, options) {
          events.push({ kind: "project.open", path, settings: options && options.settings });
          return project;
        }
      }
    }
  }, { Date: { now: () => now } });
  assert.strictEqual(env.sent[0].capabilities.host, "premiere");
  assert.ok(env.sent[0].capabilities.features.includes("sourceRangeEdit"));
  assert.ok(env.sent[0].capabilities.features.includes("scaleToFrameSizeEdit"));
  assert.ok(env.sent[0].capabilities.features.includes("crossTrackMove"));
  assert.ok(env.sent[0].capabilities.methods.project.includes("getActiveSequence"));
  assert.ok(env.sent[0].capabilities.methods.project.includes("importFiles"));
  assert.ok(env.sent[0].capabilities.methods.project.includes("createSequence"));
  assert.ok(env.sent[0].capabilities.methods.sequence.includes("insertProjectItem"));
  assert.ok(env.sent[0].capabilities.methods.sequence.includes("overwriteProjectItem"));
  assert.ok(env.sent[0].capabilities.methods.sequence.includes("insertProjectItemWithOptions"));
  assert.ok(env.sent[0].capabilities.methods.sequence.includes("overwriteProjectItemWithOptions"));
  assert.ok(env.sent[0].capabilities.methods.sequence.includes("getVideoTracks"));
  assert.ok(env.sent[0].capabilities.methods.track.includes("getClips"));
  assert.ok(env.sent[0].capabilities.methods.clip.includes("getSelected"));
  assert.ok(env.sent[0].capabilities.methods.projectItem.includes("getChildren"));
  assert.ok(env.sent[0].capabilities.methods.bin.includes("create"));
  assert.ok(env.sent[0].capabilities.methods.marker.includes("create"));
  assert.ok(env.sent[0].capabilities.methods.encoder.includes("exportSequence"));
  assert.ok(env.sent[0].capabilities.methods.export.includes("exportFrame"));
  assert.ok(env.sent[0].capabilities.methods.dom.includes("snapshot"));
  assert.strictEqual(result(await rpc(env, "premiere", "app", "getVersion")), "25.6.0");
  assert.deepStrictEqual(result(await rpc(env, "premiere", "project", "getActive")), {
    id: "project-1",
    guid: "project-1",
    name: "cut.prproj",
    path: "C:/cut.prproj",
    itemCount: 3
  });
  assert.strictEqual(result(await rpc(env, "premiere", "project", "getSequences"))[0].sequenceId, "sequence-1");
  assert.strictEqual(result(await rpc(env, "premiere", "project", "getActiveSequence")).name, "Main edit");
  assert.strictEqual(result(await rpc(env, "premiere", "project", "saveAs", ["C:/edits/intro.prproj"])).path, "C:/edits/intro.prproj");
  assert.strictEqual(result(await rpc(env, "premiere", "project", "createSequence", [{ name: "DCC Intro" }])).name, "DCC Intro");
  result(await rpc(env, "premiere", "project", "open", [{ path: "C:/edits/other.prproj" }]));
  assert.deepStrictEqual(events.pop(), { kind: "project.open", path: "C:/edits/other.prproj", settings: { locate: false, warning: false, convert: false, mru: true } });
  result(await rpc(env, "premiere", "project", "open", [{ path: "C:/edits/other.prproj", showLocateFileDialog: true, addToMRUList: false }]));
  assert.deepStrictEqual(events.pop().settings, { locate: true, warning: false, convert: false, mru: false });
  mediaItem.offline = true;
  const relinked = result(await rpc(env, "premiere", "projectItem", "changeMediaPath", ["media-1", { path: "C:/moved/shot.mov" }]));
  assert.deepStrictEqual([relinked.offlineBefore, relinked.offlineAfter, relinked.mediaPath], [true, false, "C:/moved/shot.mov"]);
  assert.deepStrictEqual(events.pop(), { kind: "item.changeMediaFilePath", path: "C:/moved/shot.mov", override: false });
  mediaItem.canChange = false;
  assert.strictEqual(error(await rpc(env, "premiere", "projectItem", "changeMediaPath", ["media-1", { path: "C:/moved/shot.mov" }])).code, -32004);
  mediaItem.canChange = true;
  mediaItem.mediaFile = "C:/media/shot.mov";
  assert.strictEqual(result(await rpc(env, "premiere", "sequence", "getVideoTracks", ["seq-1"]))[0].isTargeted, true);
  assert.strictEqual(result(await rpc(env, "premiere", "sequence", "getAudioTracks", ["seq-1"]))[0].isMuted, true);
  const videoClips = result(await rpc(env, "premiere", "track", "getClips", ["seq-1", "video", "v1"]));
  assert.strictEqual(videoClips[0].mediaPath, "C:/media/shot.mov");
  assert.strictEqual(videoClips[0].speed, 1.8);
  assert.strictEqual(videoClips[0].speedReversed, false);
  const audioClips = result(await rpc(env, "premiere", "track", "getClips", ["seq-1", "audio", "a1"]));
  assert.strictEqual(audioClips[0].speed, 0.5);
  assert.strictEqual(audioClips[0].speedReversed, true);
  assert.strictEqual(result(await rpc(env, "premiere", "clip", "getSelected", ["seq-1"]))[0].isSelected, true);
  assert.strictEqual(result(await rpc(env, "premiere", "marker", "getMarkers", ["seq-1"]))[0].comments, "cut here");
  const created = result(await rpc(env, "premiere", "marker", "create", ["seq-1", { name: "Review", start: 42, comments: "check" }]));
  assert.strictEqual(created.name, "Review");
  assert.strictEqual(created.start, 42);
  assert.ok(events.some((event) => event.kind === "marker.create" && event.start === 42));
  delete markers.createMarker;
  assert.strictEqual(error(await rpc(env, "premiere", "marker", "create", ["seq-1", { name: "Missing" }])).code, -32004);
  assert.strictEqual(result(await rpc(env, "premiere", "project", "getRootItem")).childCount, 1);
  assert.strictEqual(result(await rpc(env, "premiere", "projectItem", "getChildren", ["root"]))[0].name, "Dailies");
  assert.strictEqual(result(await rpc(env, "premiere", "projectItem", "getChildren", ["bin-1"]))[0].mediaPath, "C:/media/shot.mov");
  assert.strictEqual(result(await rpc(env, "premiere", "projectItem", "findByMediaPath", ["root", "shot", false]))[0].name, "shot.mov");
  assert.strictEqual(result(await rpc(env, "premiere", "projectItem", "getSelected"))[0].id, "media-1");
  assert.strictEqual(result(await rpc(env, "premiere", "bin", "create", [{ parentId: "root", name: "B-Roll" }])).name, "B-Roll");
  assert.ok(events.some((event) => event.kind === "bin.create" && event.parent === "root"));
  const imported = result(await rpc(env, "premiere", "project", "importFiles", [{ filePaths: ["C:/media/new.mov"], targetBin: "bin-1", suppressUI: true, asNumberedStills: false }]));
  assert.strictEqual(imported[0].mediaPath, "C:/media/new.mov");
  assert.ok(events.some((event) => event.kind === "project.importFiles" && event.targetBin === "bin-1"));
  assert.strictEqual(error(await rpc(env, "premiere", "project", "importFiles", [{ filePaths: [] }])).code, -32004);
  const inserted = result(await rpc(env, "premiere", "sequence", "insertProjectItem", ["seq-1", { projectItem: "media-1", time: 2.5, videoTrack: 1, audioTrack: 0, limitShift: true }]));
  assert.strictEqual(inserted.mode, "insert");
  const overwritten = result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: "254016000000", videoTrack: 0, audioTrack: 0 }]));
  assert.strictEqual(overwritten.mode, "overwrite");
  assert.ok(events.some((event) => event.kind === "project.transaction" && event.actions[0].kind === "sequence.insert" && event.actions[0].time.seconds === 2.5));
  assert.ok(events.some((event) => event.kind === "project.transaction" && event.actions[0].kind === "sequence.overwrite" && event.actions[0].time.ticks === "254016000000"));
  // Source range: marks are committed first (Premiere builds the edit from marks at creation time), then edit + restore.
  const ranged = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 10, videoTrack: 1, sourceIn: 2, sourceOut: { ticks: "1016064000000" }, scaleToFrameSize: true }]));
  assert.strictEqual(ranged.mode, "overwrite");
  assert.strictEqual(ranged.scaleToFrameSize, true);
  assert.strictEqual(ranged.transactionsCommitted, 2);
  assert.strictEqual(ranged.marksRestored, true);
  const [rangePrep, rangedTx] = events.filter((event) => event.kind === "project.transaction").slice(-2);
  assert.deepStrictEqual(rangePrep.actions.map((action) => action.kind), ["item.scaleToFrameSize", "item.inOut"]);
  assert.deepStrictEqual(rangedTx.actions.map((action) => action.kind), ["sequence.overwrite", "item.inOut"]);
  assert.strictEqual(rangePrep.actions[1].inPoint.seconds, 2);
  assert.strictEqual(rangePrep.actions[1].outPoint.ticks, "1016064000000");
  assert.strictEqual(rangedTx.actions[0].time.seconds, 10);
  assert.strictEqual(rangedTx.actions[1].inPoint.mark, "previous-in");
  assert.strictEqual(rangedTx.actions[1].outPoint.mark, "previous-out");
  // Open range runs to the media end (not the item's own out mark) and restores marks.
  const insertedRange = result(await rpc(env, "premiere", "sequence", "insertProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, source_in: 1 }]));
  assert.strictEqual(insertedRange.mode, "insert");
  const [insertPrep, insertTx] = events.filter((event) => event.kind === "project.transaction").slice(-2);
  assert.deepStrictEqual(insertPrep.actions.map((action) => action.kind), ["item.inOut"]);
  assert.deepStrictEqual(insertTx.actions.map((action) => action.kind), ["sequence.insert", "item.inOut"]);
  assert.strictEqual(insertPrep.actions[0].outPoint.mark, "media-end");
  // Item without marks: open side comes from media, marks are cleared afterwards.
  mediaItem.marksSet = false;
  result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1 }]));
  const [unmarkedPrep, unmarkedTx] = events.filter((event) => event.kind === "project.transaction").slice(-2);
  assert.deepStrictEqual(unmarkedPrep.actions.map((action) => action.kind), ["item.inOut"]);
  assert.deepStrictEqual(unmarkedTx.actions.map((action) => action.kind), ["sequence.overwrite", "item.clearInOut"]);
  assert.strictEqual(unmarkedPrep.actions[0].outPoint.mark, "media-end");
  mediaItem.marksSet = true;
  // Invalid ranges are rejected before any transaction runs.
  const txCountBeforeInvalid = events.filter((event) => event.kind === "project.transaction").length;
  assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 5, sourceOut: 2 }])).code, -32004);
  assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 3, sourceOut: 3 }])).code, -32004);
  assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txCountBeforeInvalid);
  // If the edit fails after marks were committed, the previous marks are restored in a fallback transaction.
  mediaItem.failOverwrite = true;
  const txCountBeforeFail = events.filter((event) => event.kind === "project.transaction").length;
  assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 3 }])).code, -32004);
  mediaItem.failOverwrite = false;
  const failTxs = events.filter((event) => event.kind === "project.transaction").slice(txCountBeforeFail);
  assert.deepStrictEqual(failTxs.map((tx) => tx.actions.map((a) => a.kind)), [["item.inOut"], ["item.inOut"]]);
  assert.strictEqual(failTxs[1].actions[0].inPoint.mark, "previous-in");
  assert.strictEqual(failTxs[1].actions[0].outPoint.mark, "previous-out");
  // Single-ended mark with TickTime.TIME_INVALID: restored atomically via createSetInOutPointsAction (Premiere 25.6.3 bug workaround).
  const txCountBeforeSingle = events.filter((event) => event.kind === "project.transaction").length;
  mediaItem.inMark = { seconds: 1.5, mark: "single-in" };
  mediaItem.outMark = { seconds: -400000 };
  try {
    const singleRes = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(singleRes.transactionsCommitted, 2);
    assert.strictEqual(singleRes.marksRestored, true);
    const singleTxs = events.filter((event) => event.kind === "project.transaction").slice(txCountBeforeSingle);
    assert.deepStrictEqual(singleTxs.map((tx) => tx.actions.map((a) => a.kind)), [["item.inOut"], ["sequence.overwrite", "item.inOut"]]);
    assert.strictEqual(singleTxs[1].actions[1].inPoint.mark, "single-in");
    assert.strictEqual(singleTxs[1].actions[1].outPoint, tickTimeMock.TIME_INVALID);
  } finally {
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
  }
  const txCountBeforeSingleOut = events.filter((event) => event.kind === "project.transaction").length;
  mediaItem.inMark = { seconds: -400000 };
  mediaItem.outMark = { seconds: 3.5, mark: "single-out" };
  try {
    const singleOutRes = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(singleOutRes.transactionsCommitted, 2);
    assert.strictEqual(singleOutRes.marksRestored, true);
    const singleOutTxs = events.filter((event) => event.kind === "project.transaction").slice(txCountBeforeSingleOut);
    assert.deepStrictEqual(singleOutTxs.map((tx) => tx.actions.map((a) => a.kind)), [["item.inOut"], ["sequence.overwrite", "item.inOut"]]);
    assert.strictEqual(singleOutTxs[1].actions[1].inPoint, tickTimeMock.TIME_INVALID);
    assert.strictEqual(singleOutTxs[1].actions[1].outPoint.mark, "single-out");
  } finally {
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
  }
  // Fallback when TickTime.TIME_INVALID is absent: uses clearInOut + single-point setter, or rejects before tx when missing.
  const savedTimeInvalid = tickTimeMock.TIME_INVALID;
  const savedSetInPoint = mediaItem.createSetInPointAction;
  tickTimeMock.TIME_INVALID = undefined;
  try {
    const txCountBeforeFallback = events.filter((event) => event.kind === "project.transaction").length;
    mediaItem.inMark = { seconds: 1.5, mark: "single-in" };
    mediaItem.outMark = { seconds: -400000 };
    const fallbackRes = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(fallbackRes.transactionsCommitted, 2);
    const fallbackTxs = events.filter((event) => event.kind === "project.transaction").slice(txCountBeforeFallback);
    assert.deepStrictEqual(fallbackTxs.map((tx) => tx.actions.map((a) => a.kind)), [["item.inOut"], ["sequence.overwrite", "item.clearInOut", "item.setIn"]]);
    assert.strictEqual(fallbackTxs[1].actions[2].inPoint.mark, "single-in");

    const txCountBeforeNoSetter = events.filter((event) => event.kind === "project.transaction").length;
    delete mediaItem.createSetInPointAction;
    const noSetterErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(noSetterErr.code, -32004);
    assert.match(noSetterErr.message, /createSetInPointAction/);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txCountBeforeNoSetter);
  } finally {
    tickTimeMock.TIME_INVALID = savedTimeInvalid;
    mediaItem.createSetInPointAction = savedSetInPoint;
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
  }
  // Mark getter failure: rejected before any transaction runs instead of clearing marks.
  const txCountBeforeReadFail = events.filter((event) => event.kind === "project.transaction").length;
  mediaItem.throwOutMark = true;
  try {
    const readErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(readErr.code, -32004);
    assert.match(readErr.message, /outPoint/);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txCountBeforeReadFail);
  } finally {
    mediaItem.throwOutMark = false;
  }
  // Mixed seconds/ticks invalid range and uncomparable range bounds are rejected before any transaction runs.
  const txCountBeforeMixed = events.filter((event) => event.kind === "project.transaction").length;
  assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 3, sourceOut: { ticks: "254016000000" } }])).code, -32004);
  const savedGetMedia = mediaItem.getMedia;
  mediaItem.getMedia = async () => ({ start: Promise.resolve({ label: "bad", add: () => ({ label: "bad-end" }) }), duration: Promise.resolve({ seconds: 4 }) });
  try {
    const uncomparableErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1 }]));
    assert.strictEqual(uncomparableErr.code, -32004);
    assert.match(uncomparableErr.message, /compare/i);
  } finally {
    mediaItem.getMedia = savedGetMedia;
  }
  assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txCountBeforeMixed);
  // addAction returning false on restore must fail loudly.
  mediaItem.rejectRestoreAddAction = true;
  try {
    const addFalseErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 3 }]));
    assert.strictEqual(addFalseErr.code, -32004);
    assert.match(addFalseErr.message, /addAction/);
  } finally {
    mediaItem.rejectRestoreAddAction = false;
  }
  // Edit failure + restore failure surfaces both errors and instructs inspecting the project.
  mediaItem.failOverwrite = true;
  mediaItem.failRestore = true;
  try {
    const bothErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 3 }]));
    assert.strictEqual(bothErr.code, -32004);
    assert.match(bothErr.message, /Simulated overwrite failure/);
    assert.match(bothErr.message, /Simulated restore failure/);
    assert.match(bothErr.message, /inspect the project/i);
  } finally {
    mediaItem.failOverwrite = false;
    mediaItem.failRestore = false;
  }
  // scaleToFrameSize-only edit failure notes that tx 1 already committed.
  mediaItem.failOverwrite = true;
  try {
    const scaleFailErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, scaleToFrameSize: true }]));
    assert.strictEqual(scaleFailErr.code, -32004);
    assert.match(scaleFailErr.message, /scaleToFrameSize was already committed/);
  } finally {
    mediaItem.failOverwrite = false;
  }
  // Concurrent edits targeting the same item must be serialized so temporary marks never interleave.
  const dispatchConcurrent = async (requests) => {
    const startIdx = env.sent.length;
    const ids = requests.map((req, idx) => `concurrent_${startIdx}_${idx}_${req.method}`);
    for (let i = 0; i < requests.length; i += 1) {
      env.socket.emit("message", {
        data: JSON.stringify({
          type: "request",
          request: {
            jsonrpc: "2.0",
            id: ids[i],
            host: "premiere",
            namespace: "sequence",
            method: requests[i].method,
            args: requests[i].args,
            options: requests[i].options || {}
          }
        })
      });
    }
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const replies = env.sent.slice(startIdx).filter((entry) => {
        const msgId = entry.type === "response" ? entry.response.id : entry.error && entry.error.id;
        return ids.includes(msgId);
      });
      if (replies.length === ids.length) {
        return ids.map((id) => replies.find((entry) => (entry.type === "response" ? entry.response.id : entry.error.id) === id));
      }
      await waitForMicrotasks();
    }
    throw new Error(`Timed out waiting for concurrent responses: ${JSON.stringify(ids)}`);
  };
  project.lockedAccess = async (run) => {
    await Promise.resolve();
    run();
    await Promise.resolve();
  };
  mediaItem.statefulMarks = true;
  mediaItem.currentIn = { seconds: 0 };
  mediaItem.currentOut = { seconds: 4 };
  mediaItem.overwriteSnapshots = [];
  try {
    // A slow first project lookup must not let a later plain edit jump the queue.
    delayedProject = new Promise((resolve) => setImmediate(() => resolve(project)));
    const [resA, resB, resPlain] = await dispatchConcurrent([
      { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 10, sourceIn: 1, sourceOut: 2 }] },
      { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 20, sourceIn: 2, sourceOut: 3 }] },
      { method: "overwriteProjectItem", args: ["seq-1", { projectItem: "media-1", time: 30 }] }
    ]);
    assert.strictEqual(result(resA).edited, true);
    assert.strictEqual(result(resB).edited, true);
    assert.strictEqual(result(resPlain).edited, true);
    assert.deepStrictEqual(
      mediaItem.overwriteSnapshots
        .map((snap) => [snap.time.seconds, snap.inPoint.seconds, snap.outPoint.seconds]),
      [
        [10, 1, 2],
        [20, 2, 3],
        [30, 0, 4]
      ]
    );
    assert.deepStrictEqual([mediaItem.currentIn.seconds, mediaItem.currentOut.seconds], [0, 4]);
    // A failed request whose compensation succeeds must release the lock so queued B still uses original 0..4s.
    const dispatchPausedWithQueue = async (firstReq, queuedReqs, beforeRelease) => {
      let releaseFirst;
      const pausePromise = new Promise((resolve) => {
        releaseFirst = resolve;
      });
      mediaItem.pauseNextOutPointRead = pausePromise;
      const startIdx = env.sent.length;
      const allReqs = [firstReq, ...queuedReqs];
      const ids = allReqs.map((req, idx) => `paused_${startIdx}_${idx}_${req.method}`);
      env.socket.emit("message", {
        data: JSON.stringify({
          type: "request",
          request: {
            jsonrpc: "2.0",
            id: ids[0],
            host: "premiere",
            namespace: "sequence",
            method: allReqs[0].method,
            args: allReqs[0].args,
            options: allReqs[0].options || {}
          }
        })
      });
      await waitForMicrotasks();
      for (let i = 1; i < allReqs.length; i += 1) {
        env.socket.emit("message", {
          data: JSON.stringify({
            type: "request",
            request: {
              jsonrpc: "2.0",
              id: ids[i],
              host: "premiere",
              namespace: allReqs[i].namespace || "sequence",
              method: allReqs[i].method,
              args: allReqs[i].args,
              options: allReqs[i].options || {}
            }
          })
        });
      }
      await waitForMicrotasks();
      if (beforeRelease) beforeRelease();
      releaseFirst();
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const replies = env.sent.slice(startIdx).filter((entry) => {
          const msgId = entry.type === "response" ? entry.response.id : entry.error && entry.error.id;
          return ids.includes(msgId);
        });
        if (replies.length === ids.length) {
          return ids.map((id) => replies.find((entry) => (entry.type === "response" ? entry.response.id : entry.error.id) === id));
        }
        await waitForMicrotasks();
      }
      throw new Error(`Timed out waiting for paused concurrent responses: ${JSON.stringify(ids)}`);
    };
    const blocker = { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 11, sourceIn: 1, sourceOut: 2 }] };
    const save = { namespace: "project", method: "save", args: [] };
    const saveAs = { namespace: "project", method: "saveAs", args: ["C:/edits/wrong.prproj"] };
    const savesBefore = events.filter((e) => e.kind.startsWith("project.save")).length;
    // A project copy can share the GUID. Do not send either save to the newly active copy.
    const [first, staleSave, staleSaveAs] = await dispatchPausedWithQueue(blocker, [save, saveAs], () => {
      activeProject = { ...project, path: "C:/copy.prproj" };
    });
    activeProject = project;
    assert.strictEqual(result(first).edited, true);
    assert.strictEqual(error(staleSave).code, -32013);
    assert.strictEqual(error(staleSaveAs).code, -32013);

    // Advance only the mock clock while the first edit holds the lock.
    mediaItem.overwriteSnapshots = [];
    const timed = (req) => ({ ...req, options: { timeoutMs: 10 } });
    const plain = { method: "overwriteProjectItem", args: ["seq-1", { projectItem: "media-1", time: 22 }] };
    const [held, expiredPlain, expiredRange, expiredSave, next] = await dispatchPausedWithQueue(
      blocker, [timed(plain), timed(blocker), timed(saveAs), plain], () => { now += 11; }
    );
    assert.strictEqual(result(held).edited, true);
    for (const reply of [expiredPlain, expiredRange, expiredSave]) assert.strictEqual(error(reply).code, -32007);
    assert.strictEqual(result(next).edited, true);
    assert.deepStrictEqual(mediaItem.overwriteSnapshots.map((snap) => snap.time.seconds), [11, 22]);
    assert.strictEqual(events.filter((e) => e.kind.startsWith("project.save")).length, savesBefore);

    // The host may defer lockedAccess after the request has reached the front of the queue.
    const lockedAccess = project.lockedAccess;
    project.lockedAccess = (run) => { now += 11; run(); };
    try {
      const late = await rpc(env, "premiere", "sequence", plain.method, plain.args, { timeoutMs: 10 });
      assert.strictEqual(error(late).code, -32007);
      assert.deepStrictEqual(mediaItem.overwriteSnapshots.map((snap) => snap.time.seconds), [11, 22]);
    } finally {
      project.lockedAccess = lockedAccess;
    }

    // Case 1 (control): A fails edit, compensation succeeds -> queued plain B uses 0..4s, final marks 0..4s.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.overwriteSnapshots = [];
    mediaItem.editSnapshots = [];
    mediaItem.failOverwriteOnce = true;
    mediaItem.failRestore = false;
    const [ctrlA, ctrlB] = await dispatchPausedWithQueue(
      { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 10, sourceIn: 1, sourceOut: 2 }] },
      [{ method: "overwriteProjectItem", args: ["seq-1", { projectItem: "media-1", time: 20 }] }]
    );
    assert.strictEqual(error(ctrlA).code, -32004);
    assert.strictEqual(result(ctrlB).edited, true);
    assert.deepStrictEqual(
      mediaItem.editSnapshots.map((snap) => [snap.kind, snap.time.seconds, snap.inPoint.seconds, snap.outPoint.seconds]),
      [["sequence.overwrite", 20, 0, 4]]
    );
    assert.deepStrictEqual([mediaItem.currentIn.seconds, mediaItem.currentOut.seconds], [0, 4]);

    // Case 2 (blocking #1): A fails edit AND compensation -> queued plain B is rejected with zero transactions.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.overwriteSnapshots = [];
    mediaItem.editSnapshots = [];
    mediaItem.failOverwriteOnce = true;
    mediaItem.failRestore = true;
    const txBeforeCase2 = events.filter((event) => event.kind === "project.transaction").length;
    const [failPlainA, failPlainB] = await dispatchPausedWithQueue(
      { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 10, sourceIn: 1, sourceOut: 2 }] },
      [{ method: "overwriteProjectItem", args: ["seq-1", { projectItem: "media-1", time: 20 }] }]
    );
    assert.strictEqual(error(failPlainA).code, -32004);
    assert.strictEqual(error(failPlainB).code, -32004);
    assert.match(error(failPlainB).message, /inspect and restore/i);
    assert.strictEqual(mediaItem.editSnapshots.length, 0);
    assert.deepStrictEqual([mediaItem.currentIn.seconds, mediaItem.currentOut.seconds], [1, 2]);
    // Only A's tx1 committed (tx2 & restore both failed).
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeCase2 + 1);

    // Case 5 (verify clearing only after live marks match original 0..4s):
    // While still 1..2s, fresh request C is still rejected with zero transactions.
    const txBeforeCase5Blocked = events.filter((event) => event.kind === "project.transaction").length;
    const stillTaintedC = error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 30 }]));
    assert.strictEqual(stillTaintedC.code, -32004);
    assert.match(stillTaintedC.message, /do not match/i);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeCase5Blocked);
    // Case 6 (other items remain usable while media-1 is tainted).
    const otherItem = {
      id: "media-other",
      name: "other.mov",
      mediaPath: "C:/media/other.mov",
      treePath: "/Dailies/other.mov",
      type: 1,
      typename: "ClipProjectItem",
      parent: binItem,
      getInPoint: () => ({ seconds: 0 }),
      getOutPoint: () => ({ seconds: 5 }),
      createSetInOutPointsAction: (inPoint, outPoint) => ({ kind: "item.inOut", item: "media-other", inPoint, outPoint }),
      createClearInOutPointsAction: () => ({ kind: "item.clearInOut", item: "media-other" }),
      createSetScaleToFrameSizeAction: () => ({ kind: "item.scaleToFrameSize", item: "media-other" })
    };
    binItem.children.push(otherItem);
    try {
      const otherPlain = result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-other", time: 5 }]));
      const otherRanged = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-other", time: 6, sourceIn: 1, sourceOut: 2 }]));
      assert.strictEqual(otherPlain.edited, true);
      assert.strictEqual(otherRanged.edited, true);
    } finally {
      const otherIdx = binItem.children.indexOf(otherItem);
      if (otherIdx >= 0) binItem.children.splice(otherIdx, 1);
    }
    // Restore media-1 marks to 0..4s; fresh request D verifies recovery, clears taint, and succeeds.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.failRestore = false;
    mediaItem.editSnapshots = [];
    const recoveredD = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 35, sourceIn: 2, sourceOut: 3 }]));
    assert.strictEqual(recoveredD.edited, true);
    assert.strictEqual(recoveredD.marksRestored, true);
    assert.deepStrictEqual(
      mediaItem.editSnapshots.map((snap) => [snap.kind, snap.time.seconds, snap.inPoint.seconds, snap.outPoint.seconds]),
      [["sequence.overwrite", 35, 2, 3]]
    );
    assert.deepStrictEqual([mediaItem.currentIn.seconds, mediaItem.currentOut.seconds], [0, 4]);

    // Case 3 (blocking #2): A fails edit AND compensation -> queued ranged B (2..3s) is rejected with zero transactions.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.overwriteSnapshots = [];
    mediaItem.editSnapshots = [];
    mediaItem.failOverwriteOnce = true;
    mediaItem.failRestore = true;
    const txBeforeCase3 = events.filter((event) => event.kind === "project.transaction").length;
    const [failRangedA, failRangedB] = await dispatchPausedWithQueue(
      { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 10, sourceIn: 1, sourceOut: 2 }] },
      [{ method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 20, sourceIn: 2, sourceOut: 3 }] }]
    );
    assert.strictEqual(error(failRangedA).code, -32004);
    assert.strictEqual(error(failRangedB).code, -32004);
    assert.match(error(failRangedB).message, /inspect and restore/i);
    assert.strictEqual(mediaItem.editSnapshots.length, 0);
    assert.deepStrictEqual([mediaItem.currentIn.seconds, mediaItem.currentOut.seconds], [1, 2]);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeCase3 + 1);
    // Clear taint via matching restore before Case 4.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.failRestore = false;
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 36 }])).edited, true);

    // Case 4 (blocking #3): rejectRestoreAddAction=true -> queued plain overwrite B AND insert B2 are rejected with zero transactions.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.overwriteSnapshots = [];
    mediaItem.editSnapshots = [];
    mediaItem.failOverwriteOnce = false;
    mediaItem.failRestore = false;
    mediaItem.rejectRestoreAddAction = true;
    const txBeforeCase4 = events.filter((event) => event.kind === "project.transaction").length;
    const [rejA, rejOverwriteB, rejInsertB2] = await dispatchPausedWithQueue(
      { method: "overwriteProjectItemWithOptions", args: ["seq-1", { projectItem: "media-1", time: 10, sourceIn: 1, sourceOut: 2 }] },
      [
        { method: "overwriteProjectItem", args: ["seq-1", { projectItem: "media-1", time: 20 }] },
        { method: "insertProjectItem", args: ["seq-1", { projectItem: "media-1", time: 21 }] }
      ]
    );
    mediaItem.rejectRestoreAddAction = false;
    assert.strictEqual(error(rejA).code, -32004);
    assert.strictEqual(error(rejOverwriteB).code, -32004);
    assert.strictEqual(error(rejInsertB2).code, -32004);
    assert.strictEqual(mediaItem.editSnapshots.length, 0);
    assert.deepStrictEqual([mediaItem.currentIn.seconds, mediaItem.currentOut.seconds], [1, 2]);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeCase4 + 1);
    // Cleanly restore marks & clear taint for subsequent tests.
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 37 }])).edited, true);
  } finally {
    delete project.lockedAccess;
    mediaItem.statefulMarks = false;
    mediaItem.failOverwriteOnce = false;
    mediaItem.failRestore = false;
    mediaItem.rejectRestoreAddAction = false;
    mediaItem.pauseNextOutPointRead = undefined;
    mediaItem.overwriteSnapshots = [];
    mediaItem.editSnapshots = [];
  }
  // Post-commit readback failures must still report edited: true with readbackWarnings.
  const savedGetMediaFilePath = mediaItem.getMediaFilePath;
  const savedTimebaseDescriptor = Object.getOwnPropertyDescriptor(sequence, "timebase");
  mediaItem.getMediaFilePath = () => {
    throw new Error("Simulated item readback failure");
  };
  try {
    const plainReadback = result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0 }]));
    assert.strictEqual(plainReadback.edited, true);
    assert.strictEqual(plainReadback.projectItem, null);
    assert.strictEqual(plainReadback.sequence.id, "seq-1");
    assert.ok(plainReadback.readbackWarnings.some((msg) => /projectItem readback failed/.test(msg)));
    Object.defineProperty(sequence, "timebase", {
      get() {
        throw new Error("Simulated sequence readback failure");
      },
      configurable: true
    });
    const rangedReadback = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 2 }]));
    assert.strictEqual(rangedReadback.edited, true);
    assert.strictEqual(rangedReadback.sequence, null);
    assert.strictEqual(rangedReadback.projectItem, null);
    assert.strictEqual(rangedReadback.transactionsCommitted, 2);
    assert.strictEqual(rangedReadback.marksRestored, true);
    assert.ok(rangedReadback.readbackWarnings.some((msg) => /sequence readback failed/.test(msg)));
    assert.ok(rangedReadback.readbackWarnings.some((msg) => /projectItem readback failed/.test(msg)));
  } finally {
    mediaItem.getMediaFilePath = savedGetMediaFilePath;
    if (savedTimebaseDescriptor) Object.defineProperty(sequence, "timebase", savedTimebaseDescriptor);
  }
  // Pure audio clip (VIDEO chain is null and VIDEO marks are unset): edits and restores AUDIO marks cleanly.
  mediaItem.getComponentChain = (mediaType) => (mediaType === "AUDIO" ? {} : null);
  mediaItem.inMark = { seconds: -400000 };
  mediaItem.outMark = { seconds: -400000 };
  mediaItem.audioInMark = { seconds: 1, mark: "audio-in" };
  mediaItem.audioOutMark = { seconds: 3, mark: "audio-out" };
  const txCountBeforeAudioOnlyOk = events.filter((event) => event.kind === "project.transaction").length;
  try {
    const audioOnlyOk = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(audioOnlyOk.edited, true);
    assert.strictEqual(audioOnlyOk.marksRestored, true);
    const audioTxs = events.filter((event) => event.kind === "project.transaction").slice(txCountBeforeAudioOnlyOk);
    assert.deepStrictEqual(audioTxs.map((tx) => tx.actions.map((a) => a.kind)), [["item.inOut"], ["sequence.overwrite", "item.inOut"]]);
    assert.strictEqual(audioTxs[1].actions[1].inPoint.mark, "audio-in");
    assert.strictEqual(audioTxs[1].actions[1].outPoint.mark, "audio-out");
  } finally {
    delete mediaItem.getComponentChain;
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
    mediaItem.audioInMark = undefined;
    mediaItem.audioOutMark = undefined;
  }
  // Absent VIDEO stream unexpectedly returning a set mark must still fail closed (zero transactions).
  const txCountBeforeAv = events.filter((event) => event.kind === "project.transaction").length;
  mediaItem.getComponentChain = (mediaType) => (mediaType === "AUDIO" ? {} : null);
  mediaItem.inMark = { seconds: 0.5 };
  mediaItem.outMark = { seconds: -400000 };
  mediaItem.audioInMark = { seconds: 1 };
  mediaItem.audioOutMark = { seconds: 3 };
  try {
    const unexpectedErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(unexpectedErr.code, -32004);
    assert.match(unexpectedErr.message, /video and audio marks differ/i);
  } finally {
    delete mediaItem.getComponentChain;
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
    mediaItem.audioInMark = undefined;
    mediaItem.audioOutMark = undefined;
  }
  // Audio-only marks without absent-stream confirmation, mismatched video/audio marks, and audio read errors are rejected before any transaction.
  mediaItem.inMark = { seconds: -400000 };
  mediaItem.outMark = { seconds: -400000 };
  mediaItem.audioInMark = { seconds: 1 };
  mediaItem.audioOutMark = { seconds: 3 };
  try {
    const audioOnlyErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(audioOnlyErr.code, -32004);
    assert.match(audioOnlyErr.message, /video and audio marks differ/i);
  } finally {
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
    mediaItem.audioInMark = undefined;
    mediaItem.audioOutMark = undefined;
  }
  mediaItem.getComponentChain = () => ({});
  mediaItem.inMark = { seconds: 0 };
  mediaItem.outMark = { seconds: 4 };
  mediaItem.audioInMark = { seconds: 1 };
  mediaItem.audioOutMark = { seconds: 5 };
  try {
    const mismatchErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(mismatchErr.code, -32004);
    assert.match(mismatchErr.message, /video and audio marks differ/i);
  } finally {
    delete mediaItem.getComponentChain;
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
    mediaItem.audioInMark = undefined;
    mediaItem.audioOutMark = undefined;
  }
  mediaItem.throwAudioOutMark = true;
  try {
    const audioReadErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
    assert.strictEqual(audioReadErr.code, -32004);
    assert.match(audioReadErr.message, /audio outPoint/i);
  } finally {
    mediaItem.throwAudioOutMark = false;
  }
  assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txCountBeforeAv);
  // Empty, non-object, NaN, invalid ticks, and sign-contradictory mark values are rejected with zero transactions.
  const txCountBeforeBadMarks = events.filter((event) => event.kind === "project.transaction").length;
  for (const badMark of [null, undefined, {}, { seconds: Number.NaN }, { ticks: "bad" }, { seconds: 1, ticks: "-1" }]) {
    const savedGetIn = mediaItem.getInPoint;
    mediaItem.getInPoint = () => badMark;
    try {
      const badMarkErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 0, sourceOut: 2 }]));
      assert.strictEqual(badMarkErr.code, -32004, `expected -32004 for mark ${String(badMark)}`);
    } finally {
      mediaItem.getInPoint = savedGetIn;
    }
  }
  assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txCountBeforeBadMarks);
  // Cross-project taint isolation, canonical ID scoping (no treePath collision, no stale WeakMap alias),
  // and single-read TIME_INVALID capture before tx 1.
  const savedProjectGuid = project.guid;
  const savedProjectPath = project.path;
  const savedRootChildren = rootItem.children.slice();
  const savedBinChildren = binItem.children.slice();
  const origMedia = mediaItem;
  const makeWrappedItem = (overrides) => ({
    ...origMedia,
    getInPoint(mediaType) {
      return this.currentIn;
    },
    getOutPoint(mediaType) {
      return this.currentOut;
    },
    ...overrides
  });
  try {
    // 1) Taint Project A's media-1 (expected 0..4s, leftover 1..2s).
    project.guid = "project-A";
    project.path = "C:/A/cut.prproj";
    mediaItem.statefulMarks = true;
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.failOverwriteOnce = true;
    mediaItem.failRestore = true;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 2 }])).code, -32004);
    mediaItem.failOverwriteOnce = false;
    mediaItem.failRestore = false;

    // Switch to Project B with same item ID "media-1" and marks 0..6s -> must NOT be blocked.
    const projBItem = makeWrappedItem({ id: "media-1", name: "b.mov", treePath: "/Dailies/b.mov", currentIn: { seconds: 0 }, currentOut: { seconds: 6 } });
    project.guid = "project-B";
    project.path = "C:/B/other.prproj";
    binItem.children = [projBItem];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 0 }])).edited, true);

    // 2) Project B item with marks matching A's expected (0..4s) must NOT clear Project A's taint.
    projBItem.currentIn = { seconds: 0 };
    projBItem.currentOut = { seconds: 4 };
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 1 }])).edited, true);

    // Switch back to Project A with a fresh wrapper object for media-1 (still 1..2s) -> must still be rejected with 0 tx.
    const projAFreshWrapper = makeWrappedItem({ id: "media-1", currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.guid = "project-A";
    project.path = "C:/A/cut.prproj";
    binItem.children = [projAFreshWrapper];
    const txBeforeAStillTainted = events.filter((event) => event.kind === "project.transaction").length;
    const aStillBlocked = error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 2 }]));
    assert.strictEqual(aStillBlocked.code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeAStillTainted);

    // 3) Same project, different ID sharing same treePath -> must NOT be falsely blocked.
    const sameTreeItem = makeWrappedItem({ id: "media-same-tree", treePath: origMedia.treePath, currentIn: { seconds: 0 }, currentOut: { seconds: 5 } });
    binItem.children = [projAFreshWrapper, sameTreeItem];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-same-tree", time: 3 }])).edited, true);

    // 4) Clear Project A taint via fresh wrapper restored to 0..4s, then legitimately edit via original wrapper obj at 1..3s.
    projAFreshWrapper.currentIn = { seconds: 0 };
    projAFreshWrapper.currentOut = { seconds: 4 };
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 4 }])).edited, true);
    mediaItem.currentIn = { seconds: 1 };
    mediaItem.currentOut = { seconds: 3 };
    binItem.children = [mediaItem];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 5 }])).edited, true);

    // 5) Same-GUID project copy isolation, Windows path normalization, saveAs propagation, and pathless transitions.
    const sharedGuid = "11111111-2222-3333-4444-555555555555";
    const sharedGuid2 = "66666666-7777-8888-9999-000000000000";
    const origProjObj = { guid: sharedGuid, path: "C:/Projects/original.prproj" };
    const copyProjObj = { guid: sharedGuid, path: "C:/Projects/copy.prproj" };
    const altCaseOrigProjObj = { guid: sharedGuid, path: "\\\\?\\C:\\Projects\\ORIGINAL.PRPROJ" };
    const pathlessProjObj = { guid: sharedGuid, path: "" };
    const pathlessProjObj2 = { guid: sharedGuid2, path: "" };
    const newlySavedProjObj = { guid: sharedGuid2, path: "C:/Projects/newly_saved.prproj" };
    const makeCopyItem = (ownerProj, overrides) => makeWrappedItem({
      id: "media-1",
      getProject: () => ownerProj,
      ...overrides
    });

    // Taint original project item (expected 0..4s, leftover 1..2s).
    const origSeedItem = makeCopyItem(origProjObj, {
      getInPoint: () => mediaItem.currentIn,
      getOutPoint: () => mediaItem.currentOut
    });
    project.guid = sharedGuid;
    project.path = origProjObj.path;
    binItem.children = [origSeedItem];
    mediaItem.statefulMarks = true;
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.failOverwriteOnce = true;
    mediaItem.failRestore = true;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 6, sourceIn: 1, sourceOut: 2 }])).code, -32004);
    mediaItem.failOverwriteOnce = false;
    mediaItem.failRestore = false;

    // 5a) Copy with same GUID & item ID at a different path and marks 0..6s -> must NOT be blocked.
    const copyItem06 = makeCopyItem(copyProjObj, { currentIn: { seconds: 0 }, currentOut: { seconds: 6 } });
    project.path = copyProjObj.path;
    binItem.children = [copyItem06];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 7 }])).edited, true);

    // 5b) Copy with marks matching original expected (0..4s) must NOT unlock original project.
    const copyItem04 = makeCopyItem(copyProjObj, { currentIn: { seconds: 0 }, currentOut: { seconds: 4 } });
    binItem.children = [copyItem04];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 8 }])).edited, true);
    const origFreshLeftover = makeCopyItem(origProjObj, { currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.path = origProjObj.path;
    binItem.children = [origFreshLeftover];
    const txBeforeOrigStillBlocked = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 9 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeOrigStillBlocked);

    // 5c) Same GUID and same Windows path with different case / slashes / \\?\ prefix -> must stay blocked with 0 tx.
    const altCaseItem = makeCopyItem(altCaseOrigProjObj, { currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.path = altCaseOrigProjObj.path;
    binItem.children = [altCaseItem];
    const txBeforeAltCase = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 10 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeAltCase);

    // 5d) Pathed taint viewed through ambiguous pathless identity (same GUID, empty path) -> blocked at 1..2s,
    //     and verifying 0..4s must NOT clear the original pathed taint.
    const pathlessView12 = makeCopyItem(pathlessProjObj, { currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.path = "";
    binItem.children = [pathlessView12];
    const txBeforePathless12 = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 11 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforePathless12);
    const pathlessView04 = makeCopyItem(pathlessProjObj, { currentIn: { seconds: 0 }, currentOut: { seconds: 4 } });
    binItem.children = [pathlessView04];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 12 }])).edited, true);
    project.path = origProjObj.path;
    binItem.children = [origFreshLeftover];
    const txBeforeOrigAfterPathless04 = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 13 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeOrigAfterPathless04);

    // 5e) saveAs propagates taint to the new destination path until marks are actually restored.
    project.guid = sharedGuid;
    project.path = origProjObj.path;
    assert.strictEqual(result(await rpc(env, "premiere", "project", "saveAs", ["C:/Projects/saved_as.prproj"])).path, "C:/Projects/saved_as.prproj");
    const savedAsProjObj = { guid: sharedGuid, path: "C:/Projects/saved_as.prproj" };
    const savedAsLeftover = makeCopyItem(savedAsProjObj, { currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    binItem.children = [savedAsLeftover];
    const txBeforeSavedAsBlocked = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 14 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeSavedAsBlocked);
    savedAsLeftover.currentIn = { seconds: 0 };
    savedAsLeftover.currentOut = { seconds: 4 };
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 15 }])).edited, true);

    // 5f) Pathless taint checked after an external save assigns a path: blocked at 1..2s, allowed at 0..4s,
    //     while returning to the unverified pathless state at 1..2s remains blocked.
    const pathlessSeed = makeCopyItem(pathlessProjObj2, {
      getInPoint: () => mediaItem.currentIn,
      getOutPoint: () => mediaItem.currentOut
    });
    project.guid = sharedGuid2;
    project.path = "";
    binItem.children = [pathlessSeed];
    mediaItem.statefulMarks = true;
    mediaItem.currentIn = { seconds: 0, mark: "previous-in" };
    mediaItem.currentOut = { seconds: 4, mark: "previous-out" };
    mediaItem.failOverwriteOnce = true;
    mediaItem.failRestore = true;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 16, sourceIn: 1, sourceOut: 2 }])).code, -32004);
    mediaItem.failOverwriteOnce = false;
    mediaItem.failRestore = false;

    // 5g) A pathless save must not re-propagate an existing pathed taint as a nested `path:` suffix.
    const collisionLegacyProj = { guid: sharedGuid2, path: "/projects/legacy.prproj" };
    const collisionLegacyItem = makeCopyItem(collisionLegacyProj, {
      id: "media-collision",
      currentIn: { seconds: 0, mark: "previous-in" },
      currentOut: { seconds: 4, mark: "previous-out" }
    });
    project.path = collisionLegacyProj.path;
    binItem.children = [collisionLegacyItem];
    mediaItem.statefulMarks = true;
    mediaItem.currentIn = { seconds: 0, mark: "collision-in" };
    mediaItem.currentOut = { seconds: 4, mark: "collision-out" };
    collisionLegacyItem.failOverwriteOnce = true;
    collisionLegacyItem.failRestore = true;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-collision", time: 16, sourceIn: 1, sourceOut: 2 }])).code, -32004);
    collisionLegacyItem.failOverwriteOnce = false;
    collisionLegacyItem.failRestore = false;
    project.path = "";
    assert.strictEqual(result(await rpc(env, "premiere", "project", "saveAs", [newlySavedProjObj.path])).path, newlySavedProjObj.path);
    const collisionPathlessItem = makeCopyItem(pathlessProjObj2, { id: "media-collision", currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.path = "";
    binItem.children = [collisionPathlessItem];
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-collision", time: 16 }])).code, -32004);
    project.path = collisionLegacyProj.path;
    collisionLegacyItem.currentIn = { seconds: 0 };
    collisionLegacyItem.currentOut = { seconds: 4 };
    binItem.children = [collisionLegacyItem];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-collision", time: 17 }])).edited, true);
    project.path = "";
    binItem.children = [collisionPathlessItem];
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-collision", time: 18 }])).edited, true);

    const newlySavedItem = makeCopyItem(newlySavedProjObj, { currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.path = newlySavedProjObj.path;
    binItem.children = [newlySavedItem];
    const txBeforeNewlySaved12 = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 17 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeNewlySaved12);

    newlySavedItem.currentIn = { seconds: 0 };
    newlySavedItem.currentOut = { seconds: 4 };
    assert.strictEqual(result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 18 }])).edited, true);

    const pathlessStillLeftover = makeCopyItem(pathlessProjObj2, { currentIn: { seconds: 1 }, currentOut: { seconds: 2 } });
    project.path = "";
    binItem.children = [pathlessStillLeftover];
    const txBeforePathlessReturn = events.filter((event) => event.kind === "project.transaction").length;
    assert.strictEqual(error(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq-1", { projectItem: "media-1", time: 19 }])).code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforePathlessReturn);
  } finally {
    project.guid = savedProjectGuid;
    project.path = savedProjectPath;
    rootItem.children = savedRootChildren;
    binItem.children = savedBinChildren;
    mediaItem.statefulMarks = false;
    mediaItem.failOverwriteOnce = false;
    mediaItem.failRestore = false;
    mediaItem.currentIn = { seconds: 0 };
    mediaItem.currentOut = { seconds: 4 };
  }
  // 5 & 6) TickTime.TIME_INVALID getter throwing: 1st read fails -> 0 tx; 2nd read fails -> still succeeds (cached before tx 1).
  const savedTiDesc = Object.getOwnPropertyDescriptor(tickTimeMock, "TIME_INVALID");
  const savedTiVal = tickTimeMock.TIME_INVALID;
  mediaItem.inMark = { seconds: 0, mark: "single-in-ti" };
  mediaItem.outMark = { seconds: -400000 };
  try {
    let reads1 = 0;
    Object.defineProperty(tickTimeMock, "TIME_INVALID", {
      configurable: true,
      get() {
        reads1 += 1;
        throw new Error("Simulated TIME_INVALID read failure");
      }
    });
    const txBeforeTiFail = events.filter((event) => event.kind === "project.transaction").length;
    const tiErr = error(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 2 }]));
    assert.strictEqual(tiErr.code, -32004);
    assert.strictEqual(events.filter((event) => event.kind === "project.transaction").length, txBeforeTiFail);

    let reads2 = 0;
    Object.defineProperty(tickTimeMock, "TIME_INVALID", {
      configurable: true,
      get() {
        reads2 += 1;
        if (reads2 > 1) throw new Error("Simulated second TIME_INVALID read failure");
        return savedTiVal;
      }
    });
    const tiOk = result(await rpc(env, "premiere", "sequence", "overwriteProjectItemWithOptions", ["seq-1", { projectItem: "media-1", time: 0, sourceIn: 1, sourceOut: 2 }]));
    assert.strictEqual(tiOk.edited, true);
    assert.strictEqual(tiOk.marksRestored, true);
    assert.strictEqual(reads2, 1);
  } finally {
    if (savedTiDesc) Object.defineProperty(tickTimeMock, "TIME_INVALID", savedTiDesc);
    else tickTimeMock.TIME_INVALID = savedTiVal;
    mediaItem.inMark = undefined;
    mediaItem.outMark = undefined;
  }
  assert.strictEqual(result(await rpc(env, "premiere", "encoder", "getManager")).isAMEInstalled, true);
  assert.strictEqual(result(await rpc(env, "premiere", "encoder", "getPresets"))[0].path, "C:/presets/h264.epr");
  assert.strictEqual(result(await rpc(env, "premiere", "encoder", "getExportFileExtension", [{ sequence: "seq-1", presetPath: "C:/presets/h264.epr" }])), "mp4");
  const fileJob = result(
    await rpc(env, "premiere", "encoder", "encodeFile", [
      {
        sourcePath: "C:/media/source.mov",
        outputPath: "C:/out/source.mp4",
        presetPath: "C:/presets/h264.epr",
        workArea: 0,
        removeUponCompletion: false,
        startQueueImmediately: true
      }
    ])
  );
  assert.strictEqual(fileJob.jobId, "job-file");
  assert.strictEqual(fileJob.outputPath, "C:/out/source.mp4");
  assert.strictEqual(fileJob.removeUponCompletion, false);
  const itemJob = result(await rpc(env, "premiere", "encoder", "encodeProjectItem", [{ projectItemId: "media-1", outputPath: "C:/out/shot.mp4", presetPath: "C:/presets/h264.epr" }]));
  assert.strictEqual(itemJob.sourceName, "shot.mov");
  const sequenceJob = result(await rpc(env, "premiere", "encoder", "exportSequence", [{ sequence: "seq-1", outputPath: "C:/out/main.mp4", presetPath: "C:/presets/h264.epr", exportType: "QUEUE_TO_AME" }]));
  assert.strictEqual(sequenceJob.exportType, "0");
  assert.strictEqual(sequenceJob.status, "queued");
  assert.strictEqual(sequenceJob.started, true);
  assert.strictEqual(sequenceJob.jobId, undefined);
  assert.strictEqual(sequenceJob.removeUponCompletion, undefined);
  const directJob = result(await rpc(env, "premiere", "encoder", "exportSequence", [{ sequence:"seq-1", outputPath:"C:/out/direct.mp4", presetPath:"C:/presets/h264.epr", exportType:"IMMEDIATELY" }]));
  assert.strictEqual(directJob.exportType, "2");
  assert.strictEqual(directJob.status, "accepted");
  assert.strictEqual(directJob.started, true);
  const rejectedJob = result(await rpc(env, "premiere", "encoder", "exportSequence", [{ sequence:"seq-1", outputPath:"C:/out/declined.mp4", presetPath:"C:/presets/h264.epr", exportType:"IMMEDIATELY", startQueueImmediately:false, removeUponCompletion:false }]));
  assert.strictEqual(rejectedJob.status, "failed");
  assert.strictEqual(rejectedJob.started, false);
  assert.strictEqual(rejectedJob.removeUponCompletion, undefined);
  const unknownDirectJob = result(await rpc(env, "premiere", "encoder", "exportSequence", [{ sequence:"seq-1", outputPath:"C:/out/unknown.mp4", presetPath:"C:/presets/h264.epr", exportType:"IMMEDIATELY" }]));
  assert.strictEqual(unknownDirectJob.status, "unknown");
  assert.strictEqual(unknownDirectJob.started, undefined);
  const unknownQueueJob = result(await rpc(env, "premiere", "encoder", "exportSequence", [{ sequence:"seq-1", outputPath:"C:/out/unknown.mp4", presetPath:"C:/presets/h264.epr", exportType:"QUEUE_TO_AME" }]));
  assert.strictEqual(unknownQueueJob.status, "unknown");
  assert.strictEqual(unknownQueueJob.started, undefined);
  const rejectedQueueJob = result(await rpc(env, "premiere", "encoder", "exportSequence", [{ sequence:"seq-1", outputPath:"C:/out/declined.mp4", presetPath:"C:/presets/h264.epr", exportType:"QUEUE_TO_AME" }]));
  assert.strictEqual(rejectedQueueJob.status, "failed");
  assert.strictEqual(rejectedQueueJob.started, false);
  const frameJob = result(await rpc(env, "premiere", "export", "exportFrame", [{ sequence: "seq-1", outputPath: "C:/out/frame.png", time: 42, width: 1920, height: 1080 }]));
  assert.strictEqual(frameJob.status, "exported");
  assert.strictEqual(error(await rpc(env, "premiere", "encoder", "encodeFile", [{ sourcePath: "C:/media/source.mov" }])).code, -32004);
  const premiereModuleRef = result(await rpc(env, "premiere", "dom", "root", ["module"]));
  const projectApiRef = result(await rpc(env, "premiere", "dom", "get", [premiereModuleRef, "Project"]));
  const premiereProjectRef = result(await rpc(env, "premiere", "dom", "call", [projectApiRef, "getActiveProject", []]));
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "get", [premiereProjectRef, "name"])), "cut.prproj");
  const projectUtilsRef = result(await rpc(env, "premiere", "dom", "get", [premiereModuleRef, "ProjectUtils"]));
  const selectedRefs = result(await rpc(env, "premiere", "dom", "call", [projectUtilsRef, "getSelection", [premiereProjectRef]]));
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "get", [selectedRefs[0], "name"])), "shot.mov");
  const aafOptionsRef = result(await rpc(env, "premiere", "dom", "construct", [premiereModuleRef, "AAFExportOptions", []]));
  const returnedOptionsRef = result(await rpc(env, "premiere", "dom", "call", [aafOptionsRef, "setEmbedAudio", [true]], { modal: true }));
  assert.deepStrictEqual(returnedOptionsRef, aafOptionsRef);
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "get", [returnedOptionsRef, "embedAudio"])), true);
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "snapshot", [premiereProjectRef, ["name", "path"]])).path, "C:/edits/intro.prproj");
  assert.ok(result(await rpc(env, "premiere", "dom", "keys", [premiereProjectRef])).includes("save"));
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "release", [premiereProjectRef])), true);
  assert.strictEqual(result(await rpc(env, "premiere", "raw", "evalJs", ["6 * 7"])), 42);
  assert.ok(events.some((event) => event.kind === "encoder.extension" && event.presetPath === "C:/presets/h264.epr"));
  assert.ok(events.some((event) => event.kind === "encoder.encodeFile" && event.workArea === 0 && event.removeUponCompletion === false));
  assert.ok(events.some((event) => event.kind === "encoder.encodeProjectItem" && event.projectItem === "media-1"));
  assert.ok(events.some((event) => event.kind === "encoder.exportSequence" && event.exportType === 0));
  assert.ok(events.some((event) => event.kind === "export.frame" && event.filename === "frame.png" && event.filepath === "C:\\out"));

  const unavailableEnv = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: { version: "25.6.0" }
  });
  assert.strictEqual(error(await rpc(unavailableEnv, "premiere", "encoder", "encodeFile", [{ sourcePath: "C:/media/source.mov", outputPath: "C:/out/source.mp4" }])).code, -32004);
}

// Mirror the asynchronous UXP 25.6 read API instead of legacy DOM properties.
async function testPremiereClipEdits() {
  const events = [];
  const TPS = 254016000000;
  const toTicks = (time) => {
    if (typeof time === "number") return BigInt(Math.round(time * TPS));
    if (typeof time === "string") return BigInt(time);
    if (time && typeof time.ticks === "string") return BigInt(time.ticks);
    if (time && typeof time.seconds === "number") return BigInt(Math.round(time.seconds * TPS));
    throw new Error("unsupported test time");
  };
  const addTime = (baseTime, delta) => {
    const total = toTicks(baseTime) + toTicks(delta);
    return { seconds: Number(total) / TPS, ticks: total.toString() };
  };
  const clock = (seconds) => ({ seconds, ticks: String(Math.round(seconds * TPS)) });
  const mediaV = { id: "media-v", name: "shot.mov", mediaPath: "C:/media/shot.mov" };
  const mediaV2 = { id: "media-v2", name: "b-roll.mov", mediaPath: "C:/media/broll.mov" };
  const mediaA = { id: "media-a", name: "dialog.wav", mediaPath: "C:/media/dialog.wav" };
  const mediaOther = { id: "media-other", name: "other.mov", mediaPath: "C:/media/other.mov" };
  function makeClip({ id, name, projectItem, start, end, inPoint, outPoint, duration }) {
    const state = { start, end, inPoint, outPoint, duration };
    const clip = {
      name,
      typename: "TrackItem",
      getProjectItem: () => projectItem,
      getStartTime: () => state.start,
      getEndTime: () => state.end,
      getInPoint: () => state.inPoint,
      getOutPoint: () => state.outPoint,
      getDuration: () => state.duration,
      getName: () => name,
      getSpeed: () => clip._speed,
      isSpeedReversed: () => clip._speedReversed,
      isEnabled: () => true,
      isSelected: () => false,
      createSetInPointAction(time) { return { kind: "clip.inPoint", clip, time }; },
      createSetOutPointAction(time) { return { kind: "clip.outPoint", clip, time }; },
      createSetStartAction(time) { return { kind: "clip.start", clip, time }; },
      createSetEndAction(time) { return { kind: "clip.end", clip, time }; },
      createMoveAction(time) { return { kind: "clip.move", clip, time }; },
      _state: state
    };
    clip._speed = 1;
    clip._speedReversed = false;
    if (id !== undefined) clip.id = id;
    return clip;
  }
  const clipNative = makeClip({ id: "clip-native-v", name: "shot.mov", projectItem: mediaV, start: 0, end: 10, inPoint: 0, outPoint: 10, duration: 10 });
  const clipDerived = makeClip({ name: "b-roll.mov", projectItem: mediaV2, start: clock(20), end: clock(30), inPoint: clock(2), outPoint: clock(12), duration: clock(10) });
  const audioClip = makeClip({ id: "clip-audio", name: "dialog.wav", projectItem: mediaA, start: 0, end: 10, inPoint: 0, outPoint: 10, duration: 10 });
  const otherClip = makeClip({ id: "clip-other", name: "other.mov", projectItem: mediaOther, start: 0, end: 5, inPoint: 0, outPoint: 5, duration: 5 });
  function makeTrack(id, name, index, clips) {
    const track = { id, name, index, clips };
    track.getTrackItems = (type, includeEmpty) => {
      assert.strictEqual(type, 1);
      assert.strictEqual(includeEmpty, false);
      return track.clips;
    };
    return track;
  }
  const videoTrack0 = makeTrack("v1", "V1", 0, [clipNative, clipDerived]);
  const videoTrack1 = makeTrack("v2", "V2", 1, []);
  const audioTrack0 = makeTrack("a1", "A1", 0, [audioClip]);
  const otherVideoTrack = makeTrack("other-v1", "V1", 0, [otherClip]);
  const sequenceA = { id: "seq-a", guid: "guid-seq-a", sequenceId: "sequence-a", name: "Main", timebase: 25, videoTracks: [videoTrack0, videoTrack1], audioTracks: [audioTrack0] };
  const sequenceB = { id: "seq-b", guid: "guid-seq-b", sequenceId: "sequence-b", name: "Other", timebase: 25, videoTracks: [otherVideoTrack], audioTracks: [] };
  let rejectAddItem = false;
  let failCreateEmptySelection = false;
  let rejectAddAction = false;
  let cloneActionAvailable = true;
  let removeActionAvailable = true;
  let rebuildMoveWithSnap = false;
  let dropTargetAfterEdit = false;
  let cloneReadbackCase = "normal";
  let cloneSnapTicks = 1333584000n;
  let transactionAttempts = 0;
  function applyAction(action) {
    if (action.kind === "clip.move") {
      if (rebuildMoveWithSnap) {
        const track = [sequenceA, sequenceB].flatMap((seq) => [...seq.videoTracks, ...seq.audioTracks]).find((item) => item.clips.includes(action.clip));
        const oldState = action.clip._state;
        const actualStart = toTicks(oldState.start) + toTicks(action.time) + 1333584000n;
        const durationTicks = toTicks(oldState.duration);
        const rebuilt = track.clips.map((item) => {
          if (item === action.clip) {
            const next = makeClip({
              name: item.name,
              projectItem: item.getProjectItem(),
              start: { seconds: Number(actualStart) / TPS, ticks: actualStart.toString() },
              end: { seconds: Number(actualStart + durationTicks) / TPS, ticks: (actualStart + durationTicks).toString() },
              inPoint: oldState.inPoint,
              outPoint: oldState.outPoint,
              duration: oldState.duration
            });
            next._speed = item._speed;
            next._speedReversed = item._speedReversed;
            return next;
          }
          const copy = makeClip({
            name: item.name,
            projectItem: item.getProjectItem(),
            start: item._state.start,
            end: item._state.end,
            inPoint: item._state.inPoint,
            outPoint: item._state.outPoint,
            duration: item._state.duration
          });
          copy._speed = item._speed;
          copy._speedReversed = item._speedReversed;
          return copy;
        });
        rebuilt.sort((a, b) => {
          const left = toTicks(a._state.start);
          const right = toTicks(b._state.start);
          return left < right ? -1 : left > right ? 1 : 0;
        });
        track.clips = rebuilt;
      } else {
        action.clip._state.start = addTime(action.clip._state.start, action.time);
      }
    } else if (action.kind === "clip.inPoint") {
      action.clip._state.inPoint = action.time;
    } else if (action.kind === "clip.outPoint") {
      action.clip._state.outPoint = action.time;
    } else if (action.kind === "clip.start") {
      action.clip._state.start = action.time;
    } else if (action.kind === "clip.end") {
      action.clip._state.end = action.time;
    } else if (action.kind === "clip.remove") {
      for (const seq of [sequenceA, sequenceB]) {
        for (const track of [...seq.videoTracks, ...seq.audioTracks]) {
          track.clips = track.clips.filter((clip) => !action.items.includes(clip));
        }
      }
    } else if (action.kind === "clip.clone") {
      const sourceSeq = [sequenceA, sequenceB].find((seq) => [...seq.videoTracks, ...seq.audioTracks].some((track) => track.clips.includes(action.clip)));
      let mediaType = "video";
      let sourceTrackIndex = 0;
      for (const kind of ["video", "audio"]) {
        const tracks = kind === "video" ? sourceSeq.videoTracks : sourceSeq.audioTracks;
        const found = tracks.findIndex((track) => track.clips.includes(action.clip));
        if (found >= 0) { mediaType = kind; sourceTrackIndex = found; }
      }
      const targetSeq = action.sequence === "seq-a" ? sequenceA : sequenceB;
      const targetTracks = mediaType === "video" ? targetSeq.videoTracks : targetSeq.audioTracks;
      const targetTrackIndex = sourceTrackIndex + (mediaType === "video" ? action.videoTrackOffset : action.audioTrackOffset);
      while (targetTracks.length <= targetTrackIndex) {
        const index = targetTracks.length;
        targetTracks.push(makeTrack(`${mediaType === "video" ? "v" : "a"}-auto-${index}`, `${mediaType === "video" ? "V" : "A"}${index + 1}`, index, []));
      }
      const sourceState = action.clip._state;
      const requestedStartTicks = toTicks(sourceState.start) + toTicks(action.timeOffset);
      const actualStartTicks = requestedStartTicks + cloneSnapTicks;
      const durationTicks = toTicks(sourceState.duration);
      if (cloneReadbackCase === "missing") return;
      if (cloneReadbackCase === "decoy") {
        clipDerived._state.start = clock(25);
        clipDerived._state.end = clock(35);
        return;
      }
      if (action.isInsert) {
        for (const existing of targetTracks[targetTrackIndex].clips) {
          if (toTicks(existing._state.start) >= actualStartTicks) {
            existing._state.start = addTime(existing._state.start, { ticks: durationTicks.toString() });
            existing._state.end = addTime(existing._state.end, { ticks: durationTicks.toString() });
          }
        }
      }
      const copyStarts = cloneReadbackCase === "multiple" ? [actualStartTicks, actualStartTicks + 1000000n] : [actualStartTicks];
      for (const startTicks of copyStarts) {
        const copy = makeClip({
          name: action.clip.name,
          projectItem: action.clip.getProjectItem(),
          start: { seconds: Number(startTicks) / TPS, ticks: startTicks.toString() },
          end: { seconds: Number(startTicks + durationTicks) / TPS, ticks: (startTicks + durationTicks).toString() },
          inPoint: sourceState.inPoint,
          outPoint: sourceState.outPoint,
          duration: sourceState.duration
        });
        copy._speed = action.clip._speed;
        copy._speedReversed = action.clip._speedReversed;
        targetTracks[targetTrackIndex].clips.push(copy);
      }
      targetTracks[targetTrackIndex].clips.sort((a, b) => {
        const left = toTicks(a._state.start);
        const right = toTicks(b._state.start);
        return left < right ? -1 : left > right ? 1 : 0;
      });
    }
    if (dropTargetAfterEdit && action.clip) {
      for (const seq of [sequenceA, sequenceB]) {
        for (const track of [...seq.videoTracks, ...seq.audioTracks]) {
          track.clips = track.clips.filter((clip) => clip !== action.clip);
        }
      }
    }
  }
  let saveGate;
  let saveStarted = false;
  const project = {
    guid: "project-1",
    name: "cut.prproj",
    path: "C:/cut.prproj",
    itemCount: 4,
    sequences: [sequenceA, sequenceB],
    activeSequence: sequenceA,
    save() {
      saveStarted = true;
      const gate = saveGate;
      saveGate = undefined;
      return gate;
    },
    executeTransaction(callback, commandName) {
      transactionAttempts += 1;
      const actions = [];
      callback({ addAction(action) { if (rejectAddAction) return false; actions.push(action); return true; } });
      events.push({ kind: "project.transaction", commandName, actions });
      for (const action of actions) applyAction(action);
    }
  };
  let activeProject = project;
  function makeEditor(seq) {
    const editor = {};
    if (cloneActionAvailable) {
      editor.createCloneTrackItemAction = (clip, timeOffset, videoTrackOffset, audioTrackOffset, alignToVideo, isInsert) => ({
        kind: "clip.clone", sequence: seq.id, clip, timeOffset, videoTrackOffset, audioTrackOffset, alignToVideo, isInsert
      });
    }
    if (removeActionAvailable) {
      editor.createRemoveItemsAction = (selection, ripple, mediaType, shiftOverlapping) => ({
        kind: "clip.remove", sequence: seq.id, items: selection.items.slice(), ripple, mediaType, shiftOverlapping
      });
    }
    return editor;
  }
  const modules = {
    premierepro: {
      version: "25.6.0",
      Project: class { static getActiveProject() { return activeProject; } },
      SequenceEditor: { getEditor: (seq) => makeEditor(seq) },
      Constants: { TrackItemType: { CLIP: 1 }, MediaType: { VIDEO: "VIDEO", AUDIO: "AUDIO" } },
      TrackItemSelection: {
        createEmptySelection(callback) {
          if (failCreateEmptySelection) return false;
          const selection = {
            items: [],
            addItem(item) { if (rejectAddItem) return false; this.items.push(item); return true; }
          };
          callback(selection);
          return true;
        }
      },
      TickTime: {
        TIME_INVALID: { seconds: -1 },
        createWithSeconds(seconds) { return { seconds }; },
        createWithTicks(ticks) { return { ticks }; }
      }
    }
  };
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", modules);
  const capabilities = env.sent[0].capabilities;
  for (const method of ["setRange", "move", "clone", "remove", "edit"]) {
    assert.ok(capabilities.methods.clip.includes(method), `missing clip.${method} capability`);
  }
  const txs = () => events.filter((event) => event.kind === "project.transaction");
  const lastTx = () => txs()[txs().length - 1];
  const expectsError = (message, code, pattern) => {
    const failure = error(message);
    assert.strictEqual(failure.code, code, JSON.stringify(failure));
    if (pattern) assert.match(failure.message, pattern);
    return failure;
  };
  const resetAll = () => {
    Object.assign(clipNative._state, { start: 0, end: 10, inPoint: 0, outPoint: 10, duration: 10 });
    Object.assign(clipDerived._state, { start: clock(20), end: clock(30), inPoint: clock(2), outPoint: clock(12), duration: clock(10) });
    Object.assign(audioClip._state, { start: 0, end: 10, inPoint: 0, outPoint: 10, duration: 10 });
    Object.assign(otherClip._state, { start: 0, end: 5, inPoint: 0, outPoint: 5, duration: 5 });
    sequenceA.videoTracks = [videoTrack0, videoTrack1];
    sequenceA.audioTracks = [audioTrack0];
    sequenceB.videoTracks = [otherVideoTrack];
    sequenceB.audioTracks = [];
    videoTrack0.clips = [clipNative, clipDerived];
    videoTrack1.clips = [];
    audioTrack0.clips = [audioClip];
    otherVideoTrack.clips = [otherClip];
    for (const item of [clipNative, clipDerived, audioClip, otherClip]) {
      item._speed = 1;
      item._speedReversed = false;
    }
    saveGate = undefined;
    saveStarted = false;
    rejectAddItem = false;
    failCreateEmptySelection = false;
    rejectAddAction = false;
    cloneActionAvailable = true;
    removeActionAvailable = true;
    rebuildMoveWithSnap = false;
    dropTargetAfterEdit = false;
    cloneReadbackCase = "normal";
    cloneSnapTicks = 1333584000n;
  };
  resetAll();
  const listed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  assert.strictEqual(listed.length, 2);
  assert.strictEqual(listed[0].id, "clip-native-v");
  assert.strictEqual(listed[0].idSource, "native");
  assert.strictEqual(listed[0].sequenceId, "seq-a");
  assert.strictEqual(listed[1].id, "seq-a/video/0/1");
  assert.strictEqual(listed[1].idSource, "derived");
  assert.strictEqual(listed[1].sequenceId, "seq-a");
  const snapNative = listed[0];
  const snapDerived = listed[1];
  const expectNoWrite = (before, attemptBefore) => {
    assert.strictEqual(txs().length, before, "no transaction may be committed");
    assert.strictEqual(transactionAttempts, attemptBefore, "no transaction may be started");
  };

  const audioListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "audio", "a1"]));
  const snapAudio = audioListed[0];

  // P1-A3-1: bare derived ids and positional locators carry no verifiable identity.
  resetAll();
  let attemptBefore = transactionAttempts;
  let beforeTx = txs().length;
  const bareDerived = "seq-a/video/0/1";
  for (const [method, args] of [
    ["setRange", ["seq-a", bareDerived, { start: 21 }]],
    ["move", ["seq-a", bareDerived, { offset: 1 }]],
    ["clone", ["seq-a", bareDerived, { timeOffset: 1 }]],
    ["remove", ["seq-a", bareDerived, {}]]
  ]) {
    expectsError(await rpc(env, "premiere", "clip", method, args), -32010, /no verifiable identity/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  for (const [method, args] of [
    ["setRange", ["seq-a", { mediaType: "video", track: 0, index: 1 }, { start: 21 }]],
    ["move", ["seq-a", { mediaType: "video", track: 0, index: 1 }, { offset: 1 }]],
    ["clone", ["seq-a", { mediaType: "video", track: 0, index: 1 }, { timeOffset: 1 }]],
    ["remove", ["seq-a", { mediaType: "video", track: 0, index: 1 }, {}]]
  ]) {
    expectsError(await rpc(env, "premiere", "clip", method, args), -32010, /no verifiable identity/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  for (const ref of [
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", duration: clock(10) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", inPoint: clock(2), outPoint: clock(12) },
    { id: "seq-a/video/0/1", idSource: "derived", start: clock(20) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2" },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), inPoint: clock(2), outPoint: clock(12) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30), inPoint: clock(2) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30), outPoint: clock(12) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30), inPoint: clock(2), outPoint: { ticks: "" } },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: {}, inPoint: clock(2), outPoint: clock(12) }
  ]) {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", ref, {}]), -32010, /no verifiable identity/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  assert.deepStrictEqual(videoTrack0.clips, [clipNative, clipDerived]);

  // P1-A3-R1: same media, same timeline start, different media in/out range: old full snapshot and partial fingerprints fail.
  resetAll();
  const replacement = makeClip({ name: "b-roll.mov", projectItem: mediaV2, start: clock(20), end: clock(30), inPoint: clock(8), outPoint: clock(25), duration: clock(17) });
  videoTrack0.clips = [clipNative, replacement];
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  const oldFullSnapshot = { ...snapDerived };
  for (const [method, payload] of [["setRange", { start: 21 }], ["move", { offset: 1 }], ["clone", { timeOffset: 1 }], ["remove", {}]]) {
    expectsError(await rpc(env, "premiere", "clip", method, ["seq-a", oldFullSnapshot, payload]), -32011, /inPoint changed/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  for (const ref of [
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30), inPoint: clock(8) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), inPoint: clock(8), outPoint: clock(25) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", inPoint: clock(8), outPoint: clock(25) },
    { id: "seq-a/video/0/1", idSource: "derived", projectItemId: "media-v2", start: clock(20), end: clock(30), outPoint: clock(25) }
  ]) {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", ref, {}]), -32010, /no verifiable identity/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  assert.deepStrictEqual(videoTrack0.clips, [clipNative, replacement]);
  assert.strictEqual(replacement._state.inPoint.seconds, 8);
  resetAll();

  // setRange: pure media-time or pure sequence-time edits; every identity field a snapshot carries is verified.
  resetAll();
  beforeTx = txs().length;
  let res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { inPoint: 1.5, outPoint: 9.5 }], { commandName: "Trim" }));
  assert.strictEqual(res.id, "clip-native-v");
  assert.strictEqual(lastTx().commandName, "Trim");
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.inPoint", "clip.outPoint"]);
  assert.strictEqual(lastTx().actions[0].time.seconds, 1.5);
  assert.strictEqual(lastTx().actions[1].time.seconds, 9.5);
  assert.strictEqual(txs().length, beforeTx + 1);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", snapDerived, { start: 21, end: 29 }]));
  assert.strictEqual(res.id, "seq-a/video/0/1");
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.start", "clip.end"]);
  assert.strictEqual(lastTx().commandName, "Set clip range");
  resetAll();
  result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 1 }]));
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.start"]);
  assert.strictEqual(lastTx().actions[0].time.seconds, 1);
  resetAll();
  result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", snapNative, { start: { ticks: "254016000000" } }]));
  assert.strictEqual(lastTx().actions[0].time.ticks, "254016000000");
  resetAll();
  result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { mediaType: "video", track: 0, index: 1, projectItemId: "media-v2", start: clock(20), end: clock(30), inPoint: clock(2), outPoint: clock(12) }, { out_point: 11 }]));
  assert.strictEqual(lastTx().actions[0].time.seconds, 11);
  assert.strictEqual(lastTx().actions[0].clip, clipDerived);
  resetAll();
  result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { id: "seq-a/video/0/1", projectItemId: "media-v2", start: clock(20), end: clock(30), inPoint: clock(2), outPoint: clock(12) }, { in_point: 3, out_point: 11 }]));
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.inPoint", "clip.outPoint"]);
  resetAll();

  // P2-A3-3: mixing media time with sequence time is rejected for forward, reverse and speed-changed clips.
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  for (const payload of [
    { inPoint: 1.5, end: 20 },
    { start: 8, outPoint: 3 },
    { inPoint: 5, end: 10 },
    { outPoint: 3, start: 8 },
    { inPoint: 1, start: 1 },
    { outPoint: 5, end: 5 }
  ]) {
    expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", payload]), -32004, /do not mix/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  for (const [speed, reversed] of [[1, false], [2, false], [-1, true], [-2, true]]) {
    clipNative._speed = speed;
    clipNative._speedReversed = reversed;
    expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 8, outPoint: 3 }]), -32004, /do not mix/);
    expectNoWrite(beforeTx, attemptBefore);
    expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { inPoint: 5, end: 10 }]), -32004, /do not mix/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  clipNative._speed = -1;
  clipNative._speedReversed = true;
  result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 1, end: 5 }]));
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.start", "clip.end"]);
  resetAll();

  // setRange input and boundary validation: every rejection happens before a transaction starts.
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", {}]), -32004, /at least one/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: -1 }]), -32004, /negative/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 10 }]), -32004, /current end/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { inPoint: 10 }]), -32004, /current outPoint/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { outPoint: 0 }]), -32004, /current inPoint/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 6, end: 6 }]), -32004, /less than/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { inPoint: 6, outPoint: 6 }]), -32004, /less than/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { inPoint: { ticks: "bad" } }]), -32004);
  expectNoWrite(beforeTx, attemptBefore);
  const savedCreateStart = clipNative.createSetStartAction;
  delete clipNative.createSetStartAction;
  try {
    expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 1 }]), -32004, /createSetStartAction/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    clipNative.createSetStartAction = savedCreateStart;
  }

  // Conflicting aliases are rejected instead of silently taking the first value.
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, sequenceId: "seq-a", parentSequenceId: "seq-b" }, { start: 1 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { in_point: 1, inPoint: 2 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { outPoint: 5, out_point: 6 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 1, time_offset: 2 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { timeOffset: 1, time_offset: 2 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { videoTrackOffset: 1, video_track_offset: 2 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);

  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, project_item_id: "media-other" }, { start: 1 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, parent_sequence_id: "seq-b" }, { start: 21 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  const { sequenceId: _ignoredNativeSequence, ...nativeWithoutSequenceId } = snapNative;
  const { sequenceId: _ignoredDerivedSequence, ...derivedWithoutSequenceId } = snapDerived;
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...nativeWithoutSequenceId, parentSequenceId: "seq-a" }, { start: 1 }]));
  assert.strictEqual(res.id, "clip-native-v");
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...derivedWithoutSequenceId, parent_sequence_id: "seq-a" }, { start: 21 }]));
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, project_item_id: "media-v", parent_sequence_id: "seq-a" }, { start: 1 }]));
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...nativeWithoutSequenceId, parentSequenceId: "seq-b" }, { start: 1 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...derivedWithoutSequenceId, parent_sequence_id: "seq-b" }, { start: 21 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);

  // Case-insensitive scalar aliases are accepted only for idSource and mediaType; true conflicts and non-strings stay rejected.
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, idSource: "NATIVE", id_source: "native" }, { start: 1 }]));
  assert.strictEqual(res.id, "clip-native-v");
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, idSource: "DERIVED", id_source: "derived" }, { start: 21 }]));
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, mediaType: "VIDEO", media_type: "video" }, { start: 21 }]));
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapAudio, mediaType: "Audio", media_type: "audio" }, { start: 1 }]));
  assert.strictEqual(res.readbackConfirmed, true);
  resetAll();
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, idSource: "native", id_source: "derived" }, { start: 1 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, mediaType: "video", media_type: "audio" }, { start: 21 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, idSource: true, id_source: true }, { start: 1 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, mediaType: 1, media_type: 1 }, { start: 21 }]), -32004, /conflicting/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, idSource: true }, { start: 1 }]), -32004);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, mediaType: 42 }, { start: 21 }]), -32004, /media type/);
  expectNoWrite(beforeTx, attemptBefore);

  // Identity validation: wrong parent sequence, stale references, wrong media id, missing native id and ambiguity.
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, id: "seq-b/video/0/0", idSource: "derived" }, { start: 1 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, sequenceId: "seq-b" }, { start: 1 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, sequenceId: "seq-b" }, { start: 1 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, projectItemId: "media-wrong" }, { start: 1 }]), -32013, /projectItemId/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, start: 5 }, { start: 1 }]), -32011, /start changed/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, name: "other.mov" }, { start: 1 }]), -32013, /name/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, mediaPath: "C:/media/wrong.mov" }, { start: 1 }]), -32013, /mediaPath/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { mediaType: "video", track: 0, index: 9, projectItemId: "media-v", start: 0, end: 10, inPoint: 0, outPoint: 10 }, { start: 1 }]), -32011, /stale/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { mediaType: "video", track: 9, index: 0, projectItemId: "media-v", start: 0, end: 10, inPoint: 0, outPoint: 10 }, { start: 1 }]), -32011, /stale/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-other", { start: 1 }]), -32013, /not found/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapDerived, mediaType: "video", track: 0, index: 0 }, { start: 1 }]), -32013, /index/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { ...snapNative, id: "seq-a/video/0/0", idSource: "derived", mediaType: "audio", track: 0, index: 0 }, { start: 1 }]), -32013, /media type/);
  expectNoWrite(beforeTx, attemptBefore);
  clipDerived.id = "clip-native-v";
  try {
    expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 1 }]), -32012, /more than one/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    delete clipDerived.id;
  }
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { mediaType: "video", projectItemId: "media-v", start: 0, end: 10, inPoint: 0, outPoint: 10 }, { start: 1 }]), -32004);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { mediaType: "film", track: 0, index: 0 }, { start: 1 }]), -32004, /media type/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", { idSource: "derived", id: "clip-native-v" }, { start: 1 }]), -32004, /derived/);
  expectNoWrite(beforeTx, attemptBefore);

  // P1-A3-1 acceptance: an old derived id/snapshot must not retarget after insert, remove or reorder.
  resetAll();
  const inserted = makeClip({ name: "inserted.mov", projectItem: mediaV, start: clock(0.5), end: clock(1), inPoint: clock(0), outPoint: clock(0.5), duration: clock(0.5) });
  videoTrack0.clips = [inserted, clipNative, clipDerived];
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  for (const [method, payload] of [["setRange", { start: 21 }], ["move", { offset: 1 }], ["clone", { timeOffset: 1 }], ["remove", {}]]) {
    expectsError(await rpc(env, "premiere", "clip", method, ["seq-a", snapDerived, payload]), -32013, /projectItemId/);
    expectNoWrite(beforeTx, attemptBefore);
    expectsError(await rpc(env, "premiere", "clip", method, ["seq-a", bareDerived, payload]), -32010, /no verifiable identity/);
    expectNoWrite(beforeTx, attemptBefore);
  }
  assert.deepStrictEqual(videoTrack0.clips, [inserted, clipNative, clipDerived]);
  assert.strictEqual(clipNative._state.start, 0);
  assert.strictEqual(clipDerived._state.start.seconds, 20);
  resetAll();
  videoTrack0.clips = [clipDerived];
  expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", snapDerived, { start: 21 }]), -32011, /stale/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", bareDerived, {}]), -32010, /no verifiable identity/);
  expectNoWrite(beforeTx, attemptBefore);
  assert.deepStrictEqual(videoTrack0.clips, [clipDerived]);
  resetAll();
  videoTrack0.clips = [clipDerived, clipNative];
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", snapDerived, {}]), -32013, /projectItemId/);
  expectNoWrite(beforeTx, attemptBefore);
  assert.deepStrictEqual(videoTrack0.clips, [clipDerived, clipNative]);
  resetAll();

  // move: offset, absolute start with tick arithmetic, native/derived/fingerprint references.
  resetAll();
  beforeTx = txs().length;
  res = result(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 1.5 }]));
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.move"]);
  assert.strictEqual(lastTx().actions[0].time.seconds, 1.5);
  assert.strictEqual(lastTx().commandName, "Move clip");
  assert.strictEqual(res.id, "clip-native-v");
  assert.strictEqual(txs().length, beforeTx + 1);
  resetAll();
  clipNative._state.start = clock(1);
  result(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { start: { ticks: "762048000000" } }]));
  assert.strictEqual(lastTx().actions[0].time.ticks, "508032000000");
  resetAll();
  result(await rpc(env, "premiere", "clip", "move", ["seq-a", snapDerived, { time_offset: { ticks: "127008000000" } }]));
  assert.strictEqual(lastTx().actions[0].time.ticks, "127008000000");
  assert.strictEqual(lastTx().actions[0].clip, clipDerived);
  resetAll();
  result(await rpc(env, "premiere", "clip", "move", ["seq-a", { mediaType: "audio", track: 0, index: 0, projectItemId: "media-a", start: 0, end: 10, inPoint: 0, outPoint: 10 }, { offset: 2 }]));
  assert.strictEqual(lastTx().actions[0].clip, audioClip);
  resetAll();

  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", {}]), -32004, /exactly one/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 1, start: 1 }]), -32004, /exactly one/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: -1 }]), -32004, /before time zero/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: "abc" }]), -32004);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", { ...snapNative, projectItemId: "media-wrong" }, { offset: 1 }]), -32013, /projectItemId/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", { ...snapNative, start: 5 }, { offset: 1 }]), -32011, /start changed/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", { ...snapDerived, id: "seq-b/video/0/0", idSource: "derived" }, { offset: 1 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  const savedMove = clipNative.createMoveAction;
  delete clipNative.createMoveAction;
  try {
    expectsError(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 1 }]), -32004, /createMoveAction/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    clipNative.createMoveAction = savedMove;
  }

  // P2-A3-4: clone re-enumerates the target track and returns the frame-snapped new copy; the returned copy is usable.
  resetAll();
  beforeTx = txs().length;
  const cloned = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { timeOffset: 20, videoTrackOffset: 2, alignToVideo: true, insert: true }]));
  assert.strictEqual(cloned.cloned, true);
  assert.strictEqual(cloned.trackIndex, 2);
  assert.strictEqual(cloned.sequence.id, "seq-a");
  assert.strictEqual(cloned.source.id, "clip-native-v");
  assert.strictEqual(cloned.timeOffset, 20);
  assert.ok(cloned.copy, "clone must return the real new copy snapshot");
  assert.strictEqual(cloned.copy.id, "seq-a/video/2/0");
  assert.strictEqual(toTicks(cloned.copy.start), toTicks(20) + 1333584000n);
  assert.strictEqual(toTicks(cloned.start), toTicks(cloned.copy.start));
  assert.strictEqual(toTicks(cloned.requestedStart), toTicks(20));
  assert.strictEqual(cloned.readbackWarnings, undefined);
  assert.strictEqual(cloned.editCommitted, true);
  assert.strictEqual(cloned.readbackConfirmed, true);
  assert.strictEqual(lastTx().actions[0].kind, "clip.clone");
  assert.strictEqual(lastTx().actions[0].sequence, "seq-a");
  assert.strictEqual(lastTx().actions[0].clip, clipNative);
  assert.strictEqual(lastTx().actions[0].timeOffset.seconds, 20);
  assert.strictEqual(lastTx().actions[0].videoTrackOffset, 2);
  assert.strictEqual(lastTx().actions[0].alignToVideo, true);
  assert.strictEqual(lastTx().actions[0].isInsert, true);
  assert.strictEqual(txs().length, beforeTx + 1);
  beforeTx = txs().length;
  const retargeted = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", cloned.copy, { end: 21 }]));
  assert.strictEqual(retargeted.id, "seq-a/video/2/0");
  assert.deepStrictEqual(lastTx().actions.map((action) => action.kind), ["clip.end"]);
  assert.strictEqual(txs().length, beforeTx + 1);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", { ...snapDerived }, { timeOffset: 1, targetSequence: "seq-b" }]));
  assert.strictEqual(res.sequence.id, "seq-b");
  assert.strictEqual(res.trackIndex, 0);
  assert.strictEqual(res.copy.id, "seq-b/video/0/1");
  assert.strictEqual(toTicks(res.copy.start), toTicks(21) + 1333584000n);
  assert.strictEqual(lastTx().actions[0].sequence, "seq-b");
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-audio", { targetSequence: "seq-b", audioTrackOffset: 1 }]));
  assert.strictEqual(res.mediaType, "audio");
  assert.strictEqual(res.trackIndex, 1);
  assert.strictEqual(res.copy.id, "seq-b/audio/1/0");
  assert.strictEqual(lastTx().actions[0].audioTrackOffset, 1);
  resetAll();
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { targetSequence: "missing" }]), -32004, /sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { videoTrackOffset: -1 }]), -32004, /below the first track/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { timeOffset: -100 }]), -32004, /before time zero/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { videoTrackOffset: 1.5 }]), -32004, /integer/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { alignToVideo: "maybe" }]), -32004, /boolean/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", { ...snapNative, projectItemId: "media-wrong" }, { timeOffset: 1 }]), -32013, /projectItemId/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", { ...snapDerived, id: "seq-b/video/0/0", idSource: "derived" }, { timeOffset: 1 }]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  cloneActionAvailable = false;
  try {
    expectsError(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { timeOffset: 1 }]), -32004, /createCloneTrackItemAction/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    cloneActionAvailable = true;
  }

  // remove: one clip per call, native/snapshot/locator-with-fingerprint references, ripple, and no partial selection.
  resetAll();
  beforeTx = txs().length;
  res = result(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", { ripple: true }]));
  assert.strictEqual(res.removed.length, 1);
  assert.strictEqual(res.removed[0].id, "clip-native-v");
  assert.strictEqual(res.ripple, true);
  assert.strictEqual(lastTx().actions[0].kind, "clip.remove");
  assert.strictEqual(lastTx().actions[0].mediaType, "VIDEO");
  assert.strictEqual(lastTx().actions[0].ripple, true);
  assert.strictEqual(lastTx().actions[0].sequence, "seq-a");
  assert.strictEqual(lastTx().actions[0].items.length, 1);
  assert.strictEqual(lastTx().actions[0].items[0], clipNative);
  assert.strictEqual(txs().length, beforeTx + 1);
  assert.deepStrictEqual(videoTrack0.clips, [clipDerived]);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "remove", ["seq-a", snapDerived, {}]));
  assert.strictEqual(res.removed[0].id, "seq-a/video/0/1");
  assert.strictEqual(lastTx().actions[0].ripple, false);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "remove", ["seq-a", { mediaType: "audio", track: 0, index: 0, projectItemId: "media-a", start: 0, end: 10, inPoint: 0, outPoint: 10 }, {}]));
  assert.strictEqual(res.removed[0].id, "clip-audio");
  assert.strictEqual(lastTx().actions[0].mediaType, "AUDIO");
  assert.strictEqual(lastTx().actions[0].items[0], audioClip);
  resetAll();
  res = result(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]));
  assert.strictEqual(res.removed.length, 1);
  resetAll();
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", ["clip-native-v", "clip-audio"], {}]), -32004, /one clip per call/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", [], {}]), -32004, /one clip per call/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", { ripple: "maybe" }]), -32004, /boolean/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", { ...snapNative, projectItemId: "media-wrong" }, {}]), -32013, /projectItemId/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", { ...snapNative, start: 5 }, {}]), -32011, /start changed/);
  expectNoWrite(beforeTx, attemptBefore);
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", { ...snapDerived, id: "seq-b/video/0/0", idSource: "derived" }, {}]), -32013, /parent sequence/);
  expectNoWrite(beforeTx, attemptBefore);
  rejectAddItem = true;
  try {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32004, /addItem/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    rejectAddItem = false;
  }
  failCreateEmptySelection = true;
  try {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32004, /createEmptySelection/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    failCreateEmptySelection = false;
  }
  removeActionAvailable = false;
  try {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32004, /createRemoveItemsAction/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    removeActionAvailable = true;
  }
  assert.ok(snapAudio.id === "clip-audio");

  // P1-A3-R2: native-ID setRange readback re-enumerates by unique native id, not the initial index.
  resetAll();
  const originalGetTrackItems = videoTrack0.getTrackItems;
  let trackItemsCalls = 0;
  videoTrack0.getTrackItems = (type, includeEmpty) => {
    trackItemsCalls += 1;
    if (trackItemsCalls === 2) videoTrack0.clips = [clipDerived, clipNative];
    return originalGetTrackItems.call(videoTrack0, type, includeEmpty);
  };
  try {
    beforeTx = txs().length;
    const reordered = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 1 }]));
    assert.strictEqual(reordered.id, "clip-native-v");
    assert.strictEqual(reordered.projectItemId, "media-v");
    assert.strictEqual(reordered.name, "shot.mov");
    assert.strictEqual(reordered.editCommitted, true);
    assert.strictEqual(reordered.readbackConfirmed, true);
    assert.strictEqual(txs().length, beforeTx + 1);
    assert.strictEqual(clipDerived._state.start.seconds, 20);
  } finally {
    videoTrack0.getTrackItems = originalGetTrackItems;
    resetAll();
  }

  // P1-A3-R2: host rebuilds handles and snaps a derived-source move; the stale old handle must not redirect readback.
  resetAll();
  const moveDerivedMV = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: 10, inPoint: 0, outPoint: 10, duration: 10 });
  videoTrack0.clips = [moveDerivedMV, clipDerived];
  const moveListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const moveSnapshot = moveListed[0];
  assert.strictEqual(moveSnapshot.id, "seq-a/video/0/0");
  assert.strictEqual(moveSnapshot.projectItemId, "media-v");
  rebuildMoveWithSnap = true;
  beforeTx = txs().length;
  const movedRebuilt = result(await rpc(env, "premiere", "clip", "move", ["seq-a", moveSnapshot, { offset: 20 }]));
  assert.strictEqual(movedRebuilt.projectItemId, "media-v");
  assert.strictEqual(movedRebuilt.name, "shot.mov");
  assert.strictEqual(movedRebuilt.id, "seq-a/video/0/1");
  assert.strictEqual(toTicks(movedRebuilt.start), toTicks(20) + 1333584000n);
  assert.strictEqual(movedRebuilt.editCommitted, true);
  assert.strictEqual(movedRebuilt.readbackConfirmed, true);
  assert.strictEqual(moveDerivedMV._state.start, 0);
  assert.strictEqual(txs().length, beforeTx + 1);
  const afterMovedEdit = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", movedRebuilt, { start: 21 }]));
  assert.strictEqual(afterMovedEdit.id, movedRebuilt.id);
  assert.strictEqual(afterMovedEdit.editCommitted, true);
  assert.strictEqual(afterMovedEdit.readbackConfirmed, true);
  resetAll();

  // P1-A3-R2: committed edit whose post-edit readback cannot be confirmed must not expose a usable snapshot.
  resetAll();
  dropTargetAfterEdit = true;
  beforeTx = txs().length;
  const unconfirmedRange = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { start: 1 }]));
  assert.strictEqual(unconfirmedRange.editCommitted, true);
  assert.strictEqual(unconfirmedRange.readbackConfirmed, false);
  assert.ok(Array.isArray(unconfirmedRange.readbackWarnings) && unconfirmedRange.readbackWarnings.length > 0);
  assert.strictEqual(unconfirmedRange.id, undefined);
  assert.strictEqual(unconfirmedRange.name, undefined);
  assert.strictEqual(txs().length, beforeTx + 1);
  resetAll();
  dropTargetAfterEdit = true;
  beforeTx = txs().length;
  const unconfirmedMove = result(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 1 }]));
  assert.strictEqual(unconfirmedMove.editCommitted, true);
  assert.strictEqual(unconfirmedMove.readbackConfirmed, false);
  assert.ok(Array.isArray(unconfirmedMove.readbackWarnings) && unconfirmedMove.readbackWarnings.length > 0);
  assert.strictEqual(unconfirmedMove.id, undefined);
  assert.strictEqual(txs().length, beforeTx + 1);
  resetAll();

  // P2-A3-R3: synch-known material identity loss inside lockedAccess is rejected with zero transactions.
  resetAll();
  for (const replacement of [() => null, () => ({ name: "shot.mov" })]) {
    const originalGetProjectItem = clipNative.getProjectItem;
    project.lockedAccess = (run) => {
      clipNative.getProjectItem = replacement;
      try {
        return run();
      } finally {
        clipNative.getProjectItem = originalGetProjectItem;
      }
    };
    attemptBefore = transactionAttempts;
    beforeTx = txs().length;
    try {
      expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32011, /projectItem/);
      expectNoWrite(beforeTx, attemptBefore);
    } finally {
      delete project.lockedAccess;
      clipNative.getProjectItem = originalGetProjectItem;
    }
  }
  assert.deepStrictEqual(videoTrack0.clips, [clipNative, clipDerived]);
  resetAll();

  // P2-A3-R3: lockedAccess returning false (or true) without running the callback must fail with no commit.
  resetAll();
  project.lockedAccess = () => false;
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  try {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32004, /returned false without running/);
    expectNoWrite(beforeTx, attemptBefore);
    assert.deepStrictEqual(videoTrack0.clips, [clipNative, clipDerived]);
  } finally {
    delete project.lockedAccess;
  }
  project.lockedAccess = () => true;
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  try {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32004, /did not run the edit callback/);
    expectNoWrite(beforeTx, attemptBefore);
    assert.deepStrictEqual(videoTrack0.clips, [clipNative, clipDerived]);
  } finally {
    delete project.lockedAccess;
    resetAll();
  }

  // P2-A3-R4: final recheck moved the native source from V1 to V2; clone must use V2 and return its real copy.
  resetAll();
  const originalRouteTrackItems = videoTrack0.getTrackItems;
  let routeCalls = 0;
  videoTrack0.getTrackItems = (type, includeEmpty) => {
    routeCalls += 1;
    if (routeCalls === 2) {
      videoTrack0.clips = videoTrack0.clips.filter((item) => item !== clipNative);
      videoTrack1.clips.push(clipNative);
      return videoTrack0.clips;
    }
    return originalRouteTrackItems.call(videoTrack0, type, includeEmpty);
  };
  try {
    const routedClone = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { timeOffset: 5 }]));
    assert.strictEqual(routedClone.trackIndex, 1);
    assert.strictEqual(routedClone.mediaType, "video");
    assert.strictEqual(routedClone.readbackConfirmed, true);
    assert.strictEqual(routedClone.editCommitted, true);
    assert.ok(routedClone.copy);
    assert.strictEqual(routedClone.copy.id, "seq-a/video/1/1");
    assert.strictEqual(routedClone.copy.projectItemId, "media-v");
    const routedEdit = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", routedClone.copy, { start: 6 }]));
    assert.strictEqual(routedEdit.id, "seq-a/video/1/1");
    assert.strictEqual(routedEdit.readbackConfirmed, true);
  } finally {
    videoTrack0.getTrackItems = originalRouteTrackItems;
    resetAll();
  }

  // P2-A3-R4: zero/multiple/unrelated candidates give copy=null and readbackConfirmed=false, never a wrong copy.
  for (const mode of ["decoy", "missing", "multiple"]) {
    resetAll();
    cloneReadbackCase = mode;
    beforeTx = txs().length;
    const cloneOutcome = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-v", { timeOffset: 5 }]));
    assert.strictEqual(cloneOutcome.cloned, true);
    assert.strictEqual(cloneOutcome.editCommitted, true);
    assert.strictEqual(cloneOutcome.copy, null);
    assert.strictEqual(cloneOutcome.start, null);
    assert.strictEqual(cloneOutcome.readbackConfirmed, false);
    assert.ok(Array.isArray(cloneOutcome.readbackWarnings) && cloneOutcome.readbackWarnings.length > 0);
    if (mode === "multiple") assert.match(cloneOutcome.readbackWarnings.join(" "), /found 2 clips on the target track matching/);
    else assert.match(cloneOutcome.readbackWarnings.join(" "), /no clip on the target track matching/);
    assert.strictEqual(txs().length, beforeTx + 1);
  }
  resetAll();

  // P2-A3-R4 counterexample A: insert clone collides with a same-material, same-range old clip one frame later.
  resetAll();
  cloneSnapTicks = 0n;
  const frameTicks = 10160640000n;
  const oneFrameSource = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const oldFrameTarget = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(5.04), inPoint: clock(0), outPoint: clock(0.04), duration: clock(0.04) });
  videoTrack0.clips = [oneFrameSource];
  videoTrack1.clips = [oldFrameTarget];
  const insertListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const insertSource = insertListed[0];
  assert.strictEqual(insertSource.idSource, "derived");
  const insertedOutcome = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", insertSource, { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
  assert.strictEqual(insertedOutcome.editCommitted, true);
  assert.strictEqual(insertedOutcome.copy, null, "adjacent same-range old clip must not be confirmed as the copy");
  assert.strictEqual(insertedOutcome.start, null);
  assert.strictEqual(insertedOutcome.readbackConfirmed, false);
  assert.match(insertedOutcome.readbackWarnings.join(" "), /found 2 clips on the target track matching/);
  assert.strictEqual(videoTrack1.clips.length, 2);
  assert.strictEqual(toTicks(videoTrack1.clips[0]._state.start), toTicks(5));
  assert.strictEqual(toTicks(videoTrack1.clips[1]._state.start), toTicks(5) + frameTicks);
  assert.notStrictEqual(videoTrack1.clips[0]._state.inPoint, undefined);
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", insertedOutcome.copy, {}]), -32004, /to remove/);
  expectNoWrite(beforeTx, attemptBefore);
  assert.strictEqual(videoTrack1.clips.length, 2);
  resetAll();

  // P2-A3-R4 counterexample B: first readback misses the new copy; a shifted old clip with a different media range is rejected.
  resetAll();
  cloneSnapTicks = 0n;
  const oneFrameSourceB = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const oldWideTarget = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(6), inPoint: clock(8), outPoint: clock(9), duration: clock(1) });
  videoTrack0.clips = [oneFrameSourceB];
  videoTrack1.clips = [oldWideTarget];
  const omittedSourceList = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const omittedSource = omittedSourceList[0];
  const originalTargetGetTrackItems = videoTrack1.getTrackItems;
  const txBeforeOmit = txs().length;
  let omittedFirstReadback = false;
  videoTrack1.getTrackItems = (type, includeEmpty) => {
    const clips = originalTargetGetTrackItems.call(videoTrack1, type, includeEmpty);
    if (txs().length > txBeforeOmit && !omittedFirstReadback) {
      omittedFirstReadback = true;
      return clips.slice(1);
    }
    return clips;
  };
  try {
    const omittedOutcome = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", omittedSource, { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
    assert.strictEqual(omittedFirstReadback, true);
    assert.strictEqual(omittedOutcome.editCommitted, true);
    assert.strictEqual(omittedOutcome.copy, null, "a shifted old clip with a different media range must not become copy");
    assert.strictEqual(omittedOutcome.start, null);
    assert.strictEqual(omittedOutcome.readbackConfirmed, false);
    assert.match(omittedOutcome.readbackWarnings.join(" "), /no clip on the target track matching/);
    assert.strictEqual(videoTrack1.clips.length, 2);
    assert.strictEqual(toTicks(videoTrack1.clips[0]._state.start), toTicks(5));
    assert.strictEqual(toTicks(videoTrack1.clips[0]._state.outPoint), toTicks(0.04));
    assert.strictEqual(toTicks(videoTrack1.clips[1]._state.start), toTicks(5) + frameTicks);
    assert.strictEqual(toTicks(videoTrack1.clips[1]._state.inPoint), toTicks(8));
    attemptBefore = transactionAttempts;
    beforeTx = txs().length;
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", omittedOutcome.copy, {}]), -32004, /to remove/);
    expectNoWrite(beforeTx, attemptBefore);
    assert.strictEqual(videoTrack1.clips.length, 2);
  } finally {
    videoTrack1.getTrackItems = originalTargetGetTrackItems;
    resetAll();
  }

  // P2-A3-R4 followup: an unchanged old derived source must not be confirmed when the first readback omits the new copy.
  resetAll();
  cloneSnapTicks = 0n;
  const unchangedSource = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  videoTrack0.clips = [unchangedSource];
  const unchangedListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const unchangedSnapshot = unchangedListed[0];
  assert.strictEqual(unchangedSnapshot.idSource, "derived");
  assert.strictEqual(unchangedSnapshot.projectItemId, "media-v");
  const originalUnchangedGetTrackItems = videoTrack0.getTrackItems;
  const txBeforeUnchangedOmit = txs().length;
  let unchangedOmitted = false;
  videoTrack0.getTrackItems = (type, includeEmpty) => {
    const clips = originalUnchangedGetTrackItems.call(videoTrack0, type, includeEmpty);
    if (txs().length > txBeforeUnchangedOmit && !unchangedOmitted) {
      unchangedOmitted = true;
      return clips.filter((clip) => toTicks(clip._state.start) === 0n);
    }
    return clips;
  };
  try {
    const unchangedOutcome = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", unchangedSnapshot, { timeOffset: 0.04 }]));
    assert.strictEqual(unchangedOmitted, true);
    assert.strictEqual(unchangedOutcome.editCommitted, true);
    assert.strictEqual(unchangedOutcome.copy, null);
    assert.strictEqual(unchangedOutcome.start, null);
    assert.strictEqual(unchangedOutcome.readbackConfirmed, false);
    assert.match(unchangedOutcome.readbackWarnings.join(" "), /unchanged pre-existing derived clip/);
    assert.strictEqual(videoTrack0.clips.length, 2);
    assert.strictEqual(toTicks(videoTrack0.clips[0]._state.start), 0n);
    assert.strictEqual(toTicks(videoTrack0.clips[1]._state.start), toTicks(0.04));
    assert.strictEqual(toTicks(videoTrack0.clips[1]._state.end), toTicks(0.08));
    assert.strictEqual(toTicks(videoTrack0.clips[1]._state.outPoint), toTicks(0.04));
    attemptBefore = transactionAttempts;
    beforeTx = txs().length;
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", unchangedOutcome.copy, {}]), -32004, /to remove/);
    expectNoWrite(beforeTx, attemptBefore);
    assert.strictEqual(videoTrack0.clips.length, 2);
  } finally {
    videoTrack0.getTrackItems = originalUnchangedGetTrackItems;
    resetAll();
  }

  // P2-A3-R4 insert-shift followup: first readback omits the new copy and returns only the old clip shifted by insert.
  resetAll();
  cloneSnapTicks = 0n;
  const insertOmitSource = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const insertOmitOld = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(5.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  videoTrack0.clips = [insertOmitSource];
  videoTrack1.clips = [insertOmitOld];
  const insertOmitListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const insertOmitSnapshot = insertOmitListed[0];
  assert.strictEqual(insertOmitSnapshot.idSource, "derived");
  const originalInsertOmitGetTrackItems = videoTrack1.getTrackItems;
  const txBeforeInsertOmit = txs().length;
  let insertOmitFirstReadback = false;
  videoTrack1.getTrackItems = (type, includeEmpty) => {
    const clips = originalInsertOmitGetTrackItems.call(videoTrack1, type, includeEmpty);
    if (txs().length > txBeforeInsertOmit && !insertOmitFirstReadback) {
      insertOmitFirstReadback = true;
      return clips.slice(1);
    }
    return clips;
  };
  try {
    const insertOmitOutcome = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", insertOmitSnapshot, { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
    assert.strictEqual(insertOmitFirstReadback, true);
    assert.strictEqual(insertOmitOutcome.editCommitted, true);
    assert.strictEqual(insertOmitOutcome.copy, null);
    assert.strictEqual(insertOmitOutcome.start, null);
    assert.strictEqual(insertOmitOutcome.readbackConfirmed, false);
    assert.match(insertOmitOutcome.readbackWarnings.join(" "), /shifted forward by the insert/);
    assert.strictEqual(videoTrack1.clips.length, 2);
    assert.strictEqual(toTicks(videoTrack1.clips[0]._state.start), toTicks(5));
    assert.strictEqual(toTicks(videoTrack1.clips[1]._state.start), toTicks(5) + 10160640000n);
    attemptBefore = transactionAttempts;
    beforeTx = txs().length;
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", insertOmitOutcome.copy, {}]), -32004, /to remove/);
    expectNoWrite(beforeTx, attemptBefore);
    assert.strictEqual(videoTrack1.clips.length, 2);
  } finally {
    videoTrack1.getTrackItems = originalInsertOmitGetTrackItems;
    resetAll();
  }

  // P2 followup (a): source/candidate duration missing; source end-start still detects the insert-shifted old derived clip.
  resetAll();
  cloneSnapTicks = 0n;
  const missingDurSourceA = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const missingDurOldA = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(5.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  videoTrack0.clips = [missingDurSourceA];
  videoTrack1.clips = [missingDurOldA];
  const missingDurListedA = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const missingDurRefA = { ...missingDurListedA[0] };
  delete missingDurRefA.duration;
  const origSrcDurA = missingDurSourceA.getDuration;
  const origOldDurA = missingDurOldA.getDuration;
  missingDurSourceA.getDuration = () => undefined;
  missingDurOldA.getDuration = () => undefined;
  const origTrackA = videoTrack1.getTrackItems;
  const txBeforeA = txs().length;
  let omittedA = false;
  videoTrack1.getTrackItems = (type, includeEmpty) => {
    const clips = origTrackA.call(videoTrack1, type, includeEmpty);
    if (txs().length > txBeforeA && !omittedA) { omittedA = true; return clips.slice(1); }
    return clips;
  };
  try {
    const outcomeA = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", missingDurRefA, { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
    assert.strictEqual(omittedA, true);
    assert.strictEqual(outcomeA.editCommitted, true);
    assert.strictEqual(outcomeA.copy, null);
    assert.strictEqual(outcomeA.start, null);
    assert.strictEqual(outcomeA.readbackConfirmed, false);
    assert.match(outcomeA.readbackWarnings.join(" "), /shifted forward by the insert/);
    assert.strictEqual(videoTrack1.clips.length, 2);
  } finally {
    videoTrack1.getTrackItems = origTrackA;
    missingDurSourceA.getDuration = origSrcDurA;
    missingDurOldA.getDuration = origOldDurA;
    resetAll();
  }

  // P2 followup (b): duration/end unavailable so inserted duration cannot be derived; suspicious shifted prior still refused.
  resetAll();
  cloneSnapTicks = 0n;
  const missingDurSourceB = makeClip({ id: "clip-native-oneframe", name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const missingDurOldB = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(5.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  videoTrack0.clips = [missingDurSourceB];
  videoTrack1.clips = [missingDurOldB];
  const origSrcDurB = missingDurSourceB.getDuration;
  const origSrcEndB = missingDurSourceB.getEndTime;
  const origOldDurB = missingDurOldB.getDuration;
  const origOldEndB = missingDurOldB.getEndTime;
  missingDurSourceB.getDuration = () => undefined;
  missingDurSourceB.getEndTime = () => undefined;
  missingDurOldB.getDuration = () => undefined;
  missingDurOldB.getEndTime = () => undefined;
  const origTrackB = videoTrack1.getTrackItems;
  const txBeforeB = txs().length;
  let omittedB = false;
  videoTrack1.getTrackItems = (type, includeEmpty) => {
    const clips = origTrackB.call(videoTrack1, type, includeEmpty);
    if (txs().length > txBeforeB && !omittedB) { omittedB = true; return clips.slice(1); }
    return clips;
  };
  try {
    const outcomeB = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-oneframe", { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
    assert.strictEqual(omittedB, true);
    assert.strictEqual(outcomeB.editCommitted, true);
    assert.strictEqual(outcomeB.copy, null);
    assert.strictEqual(outcomeB.start, null);
    assert.strictEqual(outcomeB.readbackConfirmed, false);
    assert.match(outcomeB.readbackWarnings.join(" "), /shifted forward by the insert/);
    assert.match(outcomeB.readbackWarnings.join(" "), /inserted duration is unavailable/);
    assert.strictEqual(videoTrack1.clips.length, 2);
  } finally {
    videoTrack1.getTrackItems = origTrackB;
    missingDurSourceB.getDuration = origSrcDurB;
    missingDurSourceB.getEndTime = origSrcEndB;
    missingDurOldB.getDuration = origOldDurB;
    missingDurOldB.getEndTime = origOldEndB;
    resetAll();
  }

  // P2 followup (c): omitting the new copy and only reporting the shifted old clip with a changed duration must stay unconfirmed.
  resetAll();
  cloneSnapTicks = 0n;
  const diffDurSourceC = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const diffDurOldC = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(5.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  videoTrack0.clips = [diffDurSourceC];
  videoTrack1.clips = [diffDurOldC];
  const diffDurListedC = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const diffDurSnapshotC = diffDurListedC[0];
  const origTrackC = videoTrack1.getTrackItems;
  const txBeforeC = txs().length;
  let omittedC = false;
  videoTrack1.getTrackItems = (type, includeEmpty) => {
    const clips = origTrackC.call(videoTrack1, type, includeEmpty);
    if (txs().length > txBeforeC && !omittedC) {
      omittedC = true;
      clips[1]._state.duration = clock(0.02);
      return clips.slice(1);
    }
    return clips;
  };
  try {
    const outcomeC = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", diffDurSnapshotC, { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
    assert.strictEqual(omittedC, true);
    assert.strictEqual(outcomeC.editCommitted, true);
    assert.strictEqual(outcomeC.copy, null);
    assert.strictEqual(outcomeC.start, null);
    assert.strictEqual(outcomeC.readbackConfirmed, false);
    assert.match(outcomeC.readbackWarnings.join(" "), /shifted forward by the insert/);
    attemptBefore = transactionAttempts;
    beforeTx = txs().length;
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", outcomeC.copy, {}]), -32004, /to remove/);
    expectNoWrite(beforeTx, attemptBefore);
    assert.strictEqual(videoTrack1.clips.length, 2);
  } finally {
    videoTrack1.getTrackItems = origTrackC;
    resetAll();
  }
  diffDurOldC._state.duration = clock(0.04);

  // P2 followup (d): missing/unequal prior or candidate inPoint/outPoint must never confirm the shifted old clip.
  for (const variant of ["prior-missing-inPoint", "prior-different-outPoint", "candidate-missing-outPoint", "candidate-different-outPoint"]) {
    resetAll();
    cloneSnapTicks = 0n;
    const rangeSourceD = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
    const rangeOldD = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(5.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
    videoTrack0.clips = [rangeSourceD];
    videoTrack1.clips = [rangeOldD];
    const rangeListedD = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
    const rangeSnapshotD = rangeListedD[0];
    const origInD = rangeOldD.getInPoint;
    const origOutD = rangeOldD.getOutPoint;
    if (variant === "prior-missing-inPoint") rangeOldD.getInPoint = () => undefined;
    if (variant === "prior-different-outPoint") rangeOldD.getOutPoint = () => clock(0.02);
    const origTrackD = videoTrack1.getTrackItems;
    const txBeforeD = txs().length;
    let omittedD = false;
    videoTrack1.getTrackItems = (type, includeEmpty) => {
      const clips = origTrackD.call(videoTrack1, type, includeEmpty);
      if (txs().length > txBeforeD && !omittedD) {
        omittedD = true;
        if (variant === "prior-missing-inPoint" || variant === "prior-different-outPoint") {
          rangeOldD.getInPoint = origInD;
          rangeOldD.getOutPoint = origOutD;
        }
        if (variant === "candidate-missing-outPoint") rangeOldD.getOutPoint = () => undefined;
        if (variant === "candidate-different-outPoint") rangeOldD.getOutPoint = () => clock(0.03);
        return clips.slice(1);
      }
      return clips;
    };
    try {
      const outcomeD = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", rangeSnapshotD, { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
      assert.strictEqual(omittedD, true);
      assert.strictEqual(outcomeD.editCommitted, true);
      assert.strictEqual(outcomeD.copy, null);
      assert.strictEqual(outcomeD.start, null);
      assert.strictEqual(outcomeD.readbackConfirmed, false);
      if (variant === "candidate-missing-outPoint") {
        assert.match(outcomeD.readbackWarnings.join(" "), /no clip on the target track matching/);
        assert.ok(!outcomeD.readbackWarnings.join(" ").includes("shifted"));
      } else {
        assert.match(outcomeD.readbackWarnings.join(" "), /shifted forward by the insert/);
      }
      attemptBefore = transactionAttempts;
      beforeTx = txs().length;
      expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", outcomeD.copy, {}]), -32004, /to remove/);
      expectNoWrite(beforeTx, attemptBefore);
      assert.strictEqual(videoTrack1.clips.length, 2);
    } finally {
      videoTrack1.getTrackItems = origTrackD;
      rangeOldD.getInPoint = origInD;
      rangeOldD.getOutPoint = origOutD;
      resetAll();
    }
  }

  // Positive control: full readback after insert with a same-material different-range prior at the insertion point confirms the real new copy.
  resetAll();
  cloneSnapTicks = 0n;
  const posControlSource = makeClip({ name: "shot.mov", projectItem: mediaV, start: 0, end: clock(0.04), inPoint: 0, outPoint: clock(0.04), duration: clock(0.04) });
  const posControlPrior = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(6), inPoint: clock(8), outPoint: clock(9), duration: clock(1) });
  videoTrack0.clips = [posControlSource];
  videoTrack1.clips = [posControlPrior];
  const posControlListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
  const posControlOutcome = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", posControlListed[0], { insert: true, videoTrackOffset: 1, timeOffset: 5 }]));
  assert.strictEqual(posControlOutcome.editCommitted, true);
  assert.strictEqual(posControlOutcome.readbackConfirmed, true);
  assert.ok(posControlOutcome.copy);
  assert.strictEqual(toTicks(posControlOutcome.start), toTicks(5));
  assert.ok(!(posControlOutcome.readbackWarnings || []).join(" ").includes("shifted"));
  resetAll();

  // Minor: derived readback confirmation requires projectItemId and comparable start/end/inPoint/outPoint (duration remains optional).
  // 1) move / setRange / clone with derived candidate missing end -> committed but unconfirmed.
  {
    resetAll();
    const origDerivedEnd = clipDerived.getEndTime;
    const origTrack0Items = videoTrack0.getTrackItems;
    const txBeforeMove = txs().length;
    let hidEndMove = false;
    videoTrack0.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack0Items.call(videoTrack0, type, includeEmpty);
      if (txs().length > txBeforeMove && !hidEndMove) {
        hidEndMove = true;
        clipDerived.getEndTime = () => undefined;
      }
      return clips;
    };
    try {
      const moveNoEnd = result(await rpc(env, "premiere", "clip", "move", ["seq-a", snapDerived, { offset: 2 }]));
      assert.strictEqual(hidEndMove, true);
      assert.strictEqual(moveNoEnd.editCommitted, true);
      assert.strictEqual(moveNoEnd.readbackConfirmed, false);
      assert.match(moveNoEnd.readbackWarnings.join(" "), /complete writable fingerprint/);
    } finally {
      videoTrack0.getTrackItems = origTrack0Items;
      clipDerived.getEndTime = origDerivedEnd;
      resetAll();
    }

    const origDerivedEndSet = clipDerived.getEndTime;
    const origTrack0ItemsSet = videoTrack0.getTrackItems;
    const txBeforeSet = txs().length;
    let hidEndSet = false;
    videoTrack0.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack0ItemsSet.call(videoTrack0, type, includeEmpty);
      if (txs().length > txBeforeSet && !hidEndSet) {
        hidEndSet = true;
        clipDerived.getEndTime = () => undefined;
      }
      return clips;
    };
    try {
      const setNoEnd = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", snapDerived, { inPoint: 1 }]));
      assert.strictEqual(hidEndSet, true);
      assert.strictEqual(setNoEnd.editCommitted, true);
      assert.strictEqual(setNoEnd.readbackConfirmed, false);
      assert.match(setNoEnd.readbackWarnings.join(" "), /complete writable fingerprint/);
    } finally {
      videoTrack0.getTrackItems = origTrack0ItemsSet;
      clipDerived.getEndTime = origDerivedEndSet;
      resetAll();
    }

    cloneSnapTicks = 0n;
    videoTrack1.clips = [];
    const origTrack1Items = videoTrack1.getTrackItems;
    const txBeforeCloneNoEnd = txs().length;
    let hidEndClone = false;
    let restoredEndClone = null;
    let patchedCloneClip = null;
    videoTrack1.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack1Items.call(videoTrack1, type, includeEmpty);
      if (txs().length > txBeforeCloneNoEnd && !hidEndClone && clips.length > 0) {
        hidEndClone = true;
        patchedCloneClip = clips[0];
        restoredEndClone = patchedCloneClip.getEndTime;
        patchedCloneClip.getEndTime = () => undefined;
      }
      return clips;
    };
    try {
      const cloneNoEnd = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", snapDerived, { videoTrackOffset: 1, timeOffset: 5 }]));
      assert.strictEqual(hidEndClone, true);
      assert.strictEqual(cloneNoEnd.editCommitted, true);
      assert.strictEqual(cloneNoEnd.copy, null);
      assert.strictEqual(cloneNoEnd.start, null);
      assert.strictEqual(cloneNoEnd.readbackConfirmed, false);
      assert.match(cloneNoEnd.readbackWarnings.join(" "), /complete writable fingerprint/);
    } finally {
      videoTrack1.getTrackItems = origTrack1Items;
      if (patchedCloneClip && restoredEndClone) patchedCloneClip.getEndTime = restoredEndClone;
      resetAll();
    }

    // 2) clone with derived candidate missing projectItemId (native source without projectItemId) -> unconfirmed.
    cloneSnapTicks = 0n;
    const noItemSource = makeClip({ id: "clip-native-no-item", name: "noitem.mov", projectItem: undefined, start: 0, end: clock(5), inPoint: 0, outPoint: clock(5), duration: clock(5) });
    videoTrack0.clips = [noItemSource];
    videoTrack1.clips = [];
    const cloneNoItem = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", "clip-native-no-item", { videoTrackOffset: 1, timeOffset: 5 }]));
    assert.strictEqual(cloneNoItem.editCommitted, true);
    assert.strictEqual(cloneNoItem.copy, null);
    assert.strictEqual(cloneNoItem.start, null);
    assert.strictEqual(cloneNoItem.readbackConfirmed, false);
    assert.match(cloneNoItem.readbackWarnings.join(" "), /complete writable fingerprint/);
    resetAll();

    // 3) unique native ID candidate missing end still confirms for move / setRange (and clone when source+copy keep native IDs).
    const origNativeEnd = clipNative.getEndTime;
    const origTrack0Native = videoTrack0.getTrackItems;
    const txBeforeNative = txs().length;
    let hidNativeEnd = false;
    videoTrack0.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack0Native.call(videoTrack0, type, includeEmpty);
      if (txs().length > txBeforeNative && !hidNativeEnd) {
        hidNativeEnd = true;
        clipNative.getEndTime = () => undefined;
      }
      return clips;
    };
    try {
      const nativeMove = result(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 2 }]));
      assert.strictEqual(nativeMove.editCommitted, true);
      assert.strictEqual(nativeMove.readbackConfirmed, true);
      assert.strictEqual(nativeMove.id, "clip-native-v");
    } finally {
      videoTrack0.getTrackItems = origTrack0Native;
      clipNative.getEndTime = origNativeEnd;
      resetAll();
    }

    const origNativeEndSet = clipNative.getEndTime;
    const origTrack0NativeSet = videoTrack0.getTrackItems;
    const txBeforeNativeSet = txs().length;
    let hidNativeEndSet = false;
    videoTrack0.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack0NativeSet.call(videoTrack0, type, includeEmpty);
      if (txs().length > txBeforeNativeSet && !hidNativeEndSet) {
        hidNativeEndSet = true;
        clipNative.getEndTime = () => undefined;
      }
      return clips;
    };
    try {
      const nativeSet = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", "clip-native-v", { inPoint: 1 }]));
      assert.strictEqual(nativeSet.editCommitted, true);
      assert.strictEqual(nativeSet.readbackConfirmed, true);
      assert.strictEqual(nativeSet.id, "clip-native-v");
    } finally {
      videoTrack0.getTrackItems = origTrack0NativeSet;
      clipNative.getEndTime = origNativeEndSet;
      resetAll();
    }

    // 4) derived candidate missing duration (but projectItemId + start/end/inPoint/outPoint complete) still confirms.
    const origDerivedDur = clipDerived.getDuration;
    clipDerived.getDuration = () => undefined;
    try {
      const noDurListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
      const snapDerivedNoDur = noDurListed.find((item) => item.idSource === "derived");
      assert.ok(snapDerivedNoDur);
      assert.strictEqual(snapDerivedNoDur.duration, undefined);
      const moveNoDur = result(await rpc(env, "premiere", "clip", "move", ["seq-a", snapDerivedNoDur, { offset: 2 }]));
      assert.strictEqual(moveNoDur.editCommitted, true);
      assert.strictEqual(moveNoDur.readbackConfirmed, true);
    } finally {
      clipDerived.getDuration = origDerivedDur;
      resetAll();
    }

    const origDerivedDurSet = clipDerived.getDuration;
    const origTrack0DurSet = videoTrack0.getTrackItems;
    const txBeforeSetDur = txs().length;
    let hidDurSet = false;
    videoTrack0.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack0DurSet.call(videoTrack0, type, includeEmpty);
      if (txs().length > txBeforeSetDur && !hidDurSet) {
        hidDurSet = true;
        clipDerived.getDuration = () => undefined;
      }
      return clips;
    };
    try {
      const setNoDur = result(await rpc(env, "premiere", "clip", "setRange", ["seq-a", snapDerived, { inPoint: 1 }]));
      assert.strictEqual(hidDurSet, true);
      assert.strictEqual(setNoDur.editCommitted, true);
      assert.strictEqual(setNoDur.readbackConfirmed, true);
    } finally {
      videoTrack0.getTrackItems = origTrack0DurSet;
      clipDerived.getDuration = origDerivedDurSet;
      resetAll();
    }

    cloneSnapTicks = 0n;
    videoTrack1.clips = [];
    const origDerivedDurClone = clipDerived.getDuration;
    clipDerived.getDuration = () => undefined;
    const origTrack1Dur = videoTrack1.getTrackItems;
    const txBeforeCloneNoDur = txs().length;
    let hidDurClone = false;
    let restoredDurClone = null;
    let patchedDurClip = null;
    videoTrack1.getTrackItems = (type, includeEmpty) => {
      const clips = origTrack1Dur.call(videoTrack1, type, includeEmpty);
      if (txs().length > txBeforeCloneNoDur && !hidDurClone && clips.length > 0) {
        hidDurClone = true;
        patchedDurClip = clips[0];
        restoredDurClone = patchedDurClip.getDuration;
        patchedDurClip.getDuration = () => undefined;
      }
      return clips;
    };
    try {
      const noDurCloneListed = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", "v1"]));
      const snapDerivedCloneNoDur = noDurCloneListed.find((item) => item.idSource === "derived");
      assert.ok(snapDerivedCloneNoDur);
      assert.strictEqual(snapDerivedCloneNoDur.duration, undefined);
      const cloneNoDur = result(await rpc(env, "premiere", "clip", "clone", ["seq-a", snapDerivedCloneNoDur, { videoTrackOffset: 1, timeOffset: 5 }]));
      assert.strictEqual(hidDurClone, true);
      assert.strictEqual(cloneNoDur.editCommitted, true);
      assert.strictEqual(cloneNoDur.readbackConfirmed, true);
      assert.ok(cloneNoDur.copy);
    } finally {
      videoTrack1.getTrackItems = origTrack1Dur;
      clipDerived.getDuration = origDerivedDurClone;
      if (patchedDurClip && restoredDurClone) patchedDurClip.getDuration = restoredDurClone;
      resetAll();
    }
  }

  // Non-blocking: after a move, a unique native ID wins over an equal start/projectItem candidate.
  resetAll();
  const duplicate = makeClip({ name: "shot.mov", projectItem: mediaV, start: clock(5), end: clock(15), inPoint: clock(0), outPoint: clock(10), duration: clock(10) });
  videoTrack0.clips = [duplicate, clipNative, clipDerived];
  res = result(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 5 }]));
  assert.strictEqual(res.id, "clip-native-v");
  resetAll();

  // P1-A3-2: the host lockedAccess callback is synchronous on Premiere 25.6.3. Exercise its synchronous guard.
  resetAll();
  let lockedAccessCalls = 0;
  project.lockedAccess = (run) => {
    lockedAccessCalls += 1;
    assert.strictEqual(typeof run, "function");
    assert.strictEqual(run(), undefined, "the lockedAccess callback must not return a Promise");
    return true;
  };
  try {
    beforeTx = txs().length;
    const lockedMove = result(await rpc(env, "premiere", "clip", "move", ["seq-a", "clip-native-v", { offset: 1 }]));
    assert.strictEqual(lockedMove.id, "clip-native-v");
    assert.strictEqual(lockedAccessCalls, 1);
    assert.strictEqual(txs().length, beforeTx + 1);
  } finally {
    delete project.lockedAccess;
    resetAll();
  }
  resetAll();
  project.lockedAccess = (run) => {
    clipNative._state.start = 2;
    assert.strictEqual(run(), undefined);
    return true;
  };
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  try {
    expectsError(await rpc(env, "premiere", "clip", "setRange", ["seq-a", snapNative, { start: 1 }]), -32011, /start changed/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    delete project.lockedAccess;
    resetAll();
  }
  resetAll();
  project.lockedAccess = (run) => {
    const savedGuid = sequenceA.guid;
    sequenceA.guid = "guid-seq-changed";
    try {
      return run();
    } finally {
      sequenceA.guid = savedGuid;
    }
  };
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  try {
    expectsError(await rpc(env, "premiere", "clip", "remove", ["seq-a", "clip-native-v", {}]), -32013, /parent sequence identity changed/);
    expectNoWrite(beforeTx, attemptBefore);
  } finally {
    delete project.lockedAccess;
    resetAll();
  }

  // P1-A3-2: waiting on the JS project-edit queue while save is pending. Revalidation must refuse changed state.
  const dispatchRequests = async (requests) => {
    const startIdx = env.sent.length;
    const ids = requests.map((req, idx) => `clips_${startIdx}_${idx}_${req.method}`);
    for (let i = 0; i < requests.length; i += 1) {
      env.socket.emit("message", {
        data: JSON.stringify({
          type: "request",
          request: { jsonrpc: "2.0", id: ids[i], host: "premiere", namespace: requests[i].namespace || "clip", method: requests[i].method, args: requests[i].args, options: requests[i].options || {} }
        })
      });
    }
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const replies = env.sent.slice(startIdx).filter((entry) => {
        const msgId = entry.type === "response" ? entry.response.id : entry.error && entry.error.id;
        return ids.includes(msgId);
      });
      if (replies.length === ids.length) {
        return ids.map((id) => replies.find((entry) => (entry.type === "response" ? entry.response.id : entry.error.id) === id));
      }
      await waitForMicrotasks();
    }
    throw new Error(`Timed out waiting for queued responses: ${JSON.stringify(ids)}`);
  };
  const until = async (predicate) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (predicate()) return;
      await waitForMicrotasks();
    }
    throw new Error("timed out waiting for test condition");
  };
  resetAll();
  let releaseSave;
  saveGate = new Promise((resolve) => { releaseSave = resolve; });
  saveStarted = false;
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  let pendingQueue = dispatchRequests([
    { namespace: "project", method: "save", args: [] },
    { method: "setRange", args: ["seq-a", snapNative, { start: 1 }] }
  ]);
  await until(() => saveStarted);
  clipNative._state.start = 5;
  releaseSave();
  let [saveReply, clipReply] = await pendingQueue;
  result(saveReply);
  expectsError(clipReply, -32011, /start changed/);
  assert.strictEqual(txs().length, beforeTx);
  assert.strictEqual(transactionAttempts, attemptBefore);
  resetAll();
  releaseSave = undefined;
  saveGate = new Promise((resolve) => { releaseSave = resolve; });
  saveStarted = false;
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  pendingQueue = dispatchRequests([
    { namespace: "project", method: "save", args: [] },
    { method: "move", args: ["seq-a", "clip-native-v", { offset: 1 }] }
  ]);
  await until(() => saveStarted);
  activeProject = { ...project, path: "C:/copy.prproj" };
  releaseSave();
  [saveReply, clipReply] = await pendingQueue;
  result(saveReply);
  expectsError(clipReply, -32013, /project changed/);
  assert.strictEqual(txs().length, beforeTx);
  assert.strictEqual(transactionAttempts, attemptBefore);
  activeProject = project;
  resetAll();
  releaseSave = undefined;
  saveGate = new Promise((resolve) => { releaseSave = resolve; });
  saveStarted = false;
  attemptBefore = transactionAttempts;
  beforeTx = txs().length;
  pendingQueue = dispatchRequests([
    { namespace: "project", method: "save", args: [] },
    { method: "remove", args: ["seq-a", snapDerived, {}] }
  ]);
  await until(() => saveStarted);
  videoTrack0.clips = [clipNative];
  releaseSave();
  [saveReply, clipReply] = await pendingQueue;
  result(saveReply);
  expectsError(clipReply, -32011, /stale/);
  assert.strictEqual(txs().length, beforeTx);
  assert.strictEqual(transactionAttempts, attemptBefore);
  assert.deepStrictEqual(videoTrack0.clips, [clipNative]);
  resetAll();
}

async function testPremiereNativeReadQueries() {
  const itemIds = new WeakMap();
  const projectItems = new WeakMap();
  const guidValues = new WeakMap();
  const folders = new WeakMap();
  const mediaPaths = new WeakMap();
  let reverseCasts = 0;
  class Guid {
    constructor(value) { guidValues.set(this, value); }
    toString() { return guidValues.get(this); }
  }
  class ProjectItem {
    constructor(id, name) { itemIds.set(this, id); this.name = name; }
    static cast(item) {
      if (item instanceof ProjectItem) return item;
      const base = projectItems.get(item);
      if (base) reverseCasts += 1;
      return base || null;
    }
    getId() { return itemIds.get(this); }
  }
  class AsyncProjectItem extends ProjectItem {
    async getId() { return super.getId(); }
  }
  class FolderItem {
    constructor(name, children) {
      this.name = name;
      folders.set(this, { getItems: async () => children });
    }
    static cast(item) { return item instanceof FolderItem ? item : folders.get(item); }
    async getItems() { return folders.get(this).getItems(); }
  }
  class ClipProjectItem {
    static cast(item) { return mediaPaths.has(item) ? { getMediaFilePath: async () => mediaPaths.get(item) } : null; }
  }
  function folder(id, name, children) {
    const item = new ProjectItem(id, name);
    folders.set(item, { getItems: async () => children });
    return item;
  }
  function media(id, filePath) {
    const Item = id === "media-b" ? AsyncProjectItem : ProjectItem;
    const item = new Item(id, "shared.mov");
    mediaPaths.set(item, filePath);
    return item;
  }
  const mediaA = media("media-a", "C:/fixture/a/shared.mov");
  const mediaB = media("media-b", "C:/fixture/b/shared.mov");
  const nested = folder("nested", "Nested", [mediaB]);
  const actualBin = folder("bin-actual", "Actual", [nested]);
  const nameCollision = folder("bin-decoy", "bin-actual", [mediaA]);
  const emptyBin = folder("empty-bin", "shared.mov", []);
  const rootItem = new FolderItem("Root", [nameCollision, actualBin, emptyBin]);
  projectItems.set(rootItem, new ProjectItem("root-native", "Root"));
  assert.strictEqual(typeof rootItem.getId, "undefined", "the native root is a FolderItem, not a ProjectItem");
  const tickTime = (seconds, ticks) => ({ seconds, ticks });
  const calls = [];
  const videoClip = {
    name: "Native video clip",
    async getProjectItem() { return mediaB; },
    async getStartTime() { return tickTime(1, "254016000000"); },
    async getEndTime() { return tickTime(3, "762048000000"); },
    async getInPoint() { return tickTime(0.5, "127008000000"); },
    async getOutPoint() { return tickTime(2.5, "635040000000"); },
    async getDuration() { return tickTime(2, "508032000000"); }
  };
  const audioClip = {
    ...videoClip,
    name: "Native audio clip",
    async getProjectItem() { return mediaA; },
    async getStartTime() { return tickTime(40000, "10160640000000001"); }
  };
  let videoItems = [videoClip];
  function track(id, name, index, items) {
    return {
      id, name,
      async getIndex() { return index; },
      async isMuted() { return id === 3; },
      async getTrackItems(type, includeEmpty) {
        calls.push({ kind: "getTrackItems", id, type, includeEmpty });
        assert.strictEqual(type, 1);
        assert.strictEqual(includeEmpty, false);
        return items();
      }
    };
  }
  const videoTracks = [track(1, "Native ID wins", 0, () => videoItems), track(9, "Index one", 1, () => [])];
  const audioTracks = [track(3, "A1", 0, () => [audioClip])];
  let videoTrackCount = videoTracks.length;
  const sequence = {
    guid: new Guid("sequence-native"), name: "Native sequence",
    async getEndTime() { return tickTime(120, "30481920000000"); },
    async getTimebase() { return "10160640000"; },
    async getVideoTrackCount() { return videoTrackCount; },
    async getAudioTrackCount() { return audioTracks.length; },
    async getVideoTrack(index) { return videoTracks[index]; },
    async getAudioTrack(index) { return audioTracks[index]; }
  };
  const nestedSequence = { ...sequence, guid: new Guid("nested-sequence-native"), name: "Nested sequence" };
  const project = {
    guid: new Guid("project-native"), name: "native.prproj", path: "C:/fixture/native.prproj",
    async getSequences() { return [sequence, nestedSequence]; },
    async getActiveSequence() { return sequence; },
    async getRootItem() { return rootItem; }
  };
  let activeProjectCalls = 0;
  class Project {
    static async getActiveProject() { activeProjectCalls += 1; return project; }
  }
  const modules = {
    premierepro: { version: "25.6.0", Project, ProjectItem, FolderItem, ClipProjectItem, Constants: { TrackItemType: { CLIP: 1 } } }
  };
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", modules);
  assert.strictEqual(env.socket.url, "ws://localhost:47391/v1/bridge/premiere/ws");
  const active = result(await rpc(env, "premiere", "project", "getActive"));
  assert.strictEqual(active.id, "project-native");
  assert.strictEqual(active.guid, "project-native");
  assert.ok(activeProjectCalls > 0, "the static class getter must be invoked");
  const sequences = result(await rpc(env, "premiere", "project", "getSequences"));
  assert.deepStrictEqual(sequences.map((value) => value.id), ["sequence-native", "nested-sequence-native"]);
  assert.strictEqual(sequences[0].duration.ticks, "30481920000000");
  assert.strictEqual(sequences[0].timebase, "10160640000");
  assert.strictEqual(result(await rpc(env, "premiere", "project", "getActiveSequence")).id, "sequence-native");
  sequence.getEndTime = async () => ({ seconds: 4, ticksPerSecond: 254016000000 });
  assert.deepStrictEqual(
    result(await rpc(env, "premiere", "project", "getActiveSequence")).duration,
    { seconds: 4, ticksPerSecond: "254016000000" },
    "ticksPerSecond must remain a rate instead of being reported as absolute ticks"
  );
  assert.strictEqual(result(await rpc(env, "premiere", "sequence", "getVideoTracks", ["nested-sequence-native"])).length, 2);
  const serializedAudioTracks = result(await rpc(env, "premiere", "sequence", "getAudioTracks", ["sequence-native"]));
  assert.strictEqual(serializedAudioTracks.length, 1);
  assert.strictEqual(serializedAudioTracks[0].isMuted, true);
  const video = result(await rpc(env, "premiere", "track", "getClips", ["sequence-native", "video", 1]));
  assert.strictEqual(video.length, 1, "native track ID must take precedence over another track's index");
  assert.strictEqual(video[0].projectItemId, "media-b");
  assert.strictEqual(video[0].mediaPath, "C:/fixture/b/shared.mov");
  assert.deepStrictEqual(video[0].start, { seconds: 1, ticks: "254016000000" });
  assert.deepStrictEqual(video[0].end, { seconds: 3, ticks: "762048000000" });
  assert.deepStrictEqual(video[0].inPoint, { seconds: 0.5, ticks: "127008000000" });
  assert.deepStrictEqual(video[0].outPoint, { seconds: 2.5, ticks: "635040000000" });
  assert.deepStrictEqual(video[0].duration, { seconds: 2, ticks: "508032000000" });
  assert.ok(typeof video[0].id === "string" && video[0].id.length > 0);
  assert.strictEqual(video[0].idSource, "derived");
  assert.deepStrictEqual(result(await rpc(env, "premiere", "track", "getClips", ["sequence-native", "video", 9])), []);
  const audio = result(await rpc(env, "premiere", "track", "getClips", ["sequence-native", "audio", 3]));
  assert.strictEqual(audio[0].start.ticks, "10160640000000001", "ticks must never round through a JS number");
  assert.notStrictEqual(audio[0].id, video[0].id);
  assert.ok(calls.some((call) => call.id === 1 && call.type === 1 && call.includeEmpty === false));
  const serializedRoot = result(await rpc(env, "premiere", "project", "getRootItem"));
  assert.strictEqual(serializedRoot.id, "root-native");
  assert.strictEqual(serializedRoot.childCount, 3);
  assert.ok(reverseCasts > 0, "FolderItem IDs must be read through ProjectItem.cast");
  const children = result(await rpc(env, "premiere", "projectItem", "getChildren", ["bin-actual"]));
  assert.deepStrictEqual(children.map((item) => item.id), ["nested"], "native item ID must beat a colliding name");
  assert.deepStrictEqual(result(await rpc(env, "premiere", "projectItem", "getChildren", ["empty-bin"])), []);
  const nestedChildren = result(await rpc(env, "premiere", "projectItem", "getChildren", ["nested"]));
  assert.strictEqual(nestedChildren[0].id, "media-b");
  assert.strictEqual(nestedChildren[0].mediaPath, "C:/fixture/b/shared.mov");
  const matches = result(await rpc(env, "premiere", "projectItem", "findByMediaPath", ["root-native", "shared.mov", false]));
  assert.deepStrictEqual(matches.map((item) => item.id).sort(), ["media-a", "media-b"]);
  assert.strictEqual(error(await rpc(env, "premiere", "projectItem", "findByMediaPath", ["root-native", "shared.mov", true])).code, -32004,
    "a fallback without a native subclip filter must reject ignoreSubclips=true");

  videoTrackCount = 10001;
  const tooManyTracks = error(await rpc(env, "premiere", "sequence", "getVideoTracks", ["sequence-native"]));
  assert.strictEqual(tooManyTracks.code, -32004);
  assert.match(tooManyTracks.message, /limit/i);
  videoTrackCount = videoTracks.length;
  videoItems = Array(10001).fill(videoClip);
  const tooManyClips = error(await rpc(env, "premiere", "track", "getClips", ["sequence-native", "video", 1]));
  assert.strictEqual(tooManyClips.code, -32004);
  assert.match(tooManyClips.message, /limit/i);
  videoItems = [videoClip];
  const getTrackItems = videoTracks[0].getTrackItems;
  delete videoTracks[0].getTrackItems;
  assert.strictEqual(error(await rpc(env, "premiere", "track", "getClips", ["sequence-native", "video", 1])).code, -32004);
  videoTracks[0].getTrackItems = async () => { throw new Error("native clip read failed"); };
  const failedRead = error(await rpc(env, "premiere", "track", "getClips", ["sequence-native", "video", 1]));
  assert.strictEqual(failedRead.code, -32004);
  assert.match(failedRead.message, /native clip read failed/);
  videoTracks[0].getTrackItems = getTrackItems;
  folders.set(emptyBin, {});
  assert.strictEqual(error(await rpc(env, "premiere", "projectItem", "getChildren", ["empty-bin"])).code, -32004);
  folders.set(emptyBin, { getItems: async () => [] });
  folders.set(rootItem, { getItems: async () => Array(10001).fill(mediaA) });
  const tooManyItems = error(await rpc(env, "premiere", "projectItem", "getChildren", ["root-native"]));
  assert.strictEqual(tooManyItems.code, -32004);
  assert.match(tooManyItems.message, /limit/i);
  folders.set(rootItem, { getItems: async () => [nameCollision, actualBin, emptyBin] });

  const overridden = await loadBundle("bridges/uxp/premiere/dist/main.js", modules, {
    __ADOBEPY_BROKER_URL: "wss://fixture.invalid/v1/bridge/premiere/ws"
  });
  assert.strictEqual(overridden.socket.url, "wss://fixture.invalid/v1/bridge/premiere/ws");
}

// Native Premiere 25.6 collections are objects rather than arrays: the value can
// be a Promise, its count can be asynchronous, and item access can be asynchronous.
// Fixtures that only return arrays would make the "Premiere collection read" path
// self-fulfilling and would not catch the reported regression.
async function testPremiereAsyncNativeCollections() {
  const guidValues = new WeakMap();
  class Guid {
    constructor(value) { guidValues.set(this, value); }
    toString() { return guidValues.get(this); }
  }
  class ProjectItem {
    constructor(id, name) { this.id = id; this.name = name; this.typename = "Clip"; }
    getId() { return this.id; }
    static cast(item) { return item instanceof ProjectItem ? item : undefined; }
  }
  class FolderItem {
    static cast(item) { return item instanceof FolderItem ? item : undefined; }
  }
  class ClipProjectItem {
    static cast() { return undefined; }
  }

  // Four native shapes: async count method with async at(), async count method
  // with async getAt(), a Promise-valued count property, and a Promise-valued
  // collection object. None is an array or a plain Promise<Array>.
  function nativeCollection(items, shape) {
    if (shape === "promise-value") {
      return Promise.resolve({
        async getNumItems() { return items.length; },
        async at(index) { return items[index]; }
      });
    }
    if (shape === "promise-count") {
      return {
        get numItems() { return Promise.resolve(items.length); },
        async item(index) { return items[index]; }
      };
    }
    if (shape === "count-method") {
      return {
        async getItemCount() { return items.length; },
        async getAt(index) { return items[index]; }
      };
    }
    return {
      async getNumItems() { return items.length; },
      async at(index) { return items[index]; }
    };
  }

  for (const shape of ["async-count", "count-method", "promise-count", "promise-value"]) {
    const clip = { id: "clip-native", name: "Native clip" };
    const track = { id: "track-native", name: "V1", clips: nativeCollection([clip], shape) };
    const sequence = {
      guid: new Guid("sequence-async"), name: "Async sequence",
      videoTracks: nativeCollection([track], shape),
      audioTracks: nativeCollection([], shape)
    };
    const children = [new ProjectItem("child-a", "A"), new ProjectItem("child-b", "B")];
    const rootItem = { name: "Root", getItems: async () => nativeCollection(children, shape) };
    const project = {
      guid: new Guid("project-async"), name: "async.prproj",
      sequences: nativeCollection([sequence], shape),
      getActiveSequence: async () => sequence,
      getRootItem: async () => rootItem
    };
    class Project {
      static async getActiveProject() { return project; }
    }
    const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
      premierepro: { version: "25.6.0", Project, ProjectItem, FolderItem, ClipProjectItem }
    });
    const sequences = result(await rpc(env, "premiere", "project", "getSequences"));
    assert.deepStrictEqual(sequences.map((value) => value.id), ["sequence-async"], `shape ${shape}: project sequences`);
    const tracks = result(await rpc(env, "premiere", "sequence", "getVideoTracks", ["sequence-async"]));
    assert.strictEqual(tracks.length, 1, `shape ${shape}: video tracks`);
    assert.strictEqual(tracks[0].id, "track-native");
    const clips = result(await rpc(env, "premiere", "track", "getClips", ["sequence-async", "video"]));
    assert.strictEqual(clips.length, 1, `shape ${shape}: track clips`);
    assert.strictEqual(clips[0].id, "clip-native");
    const childItems = result(await rpc(env, "premiere", "projectItem", "getChildren"));
    assert.deepStrictEqual(childItems.map((value) => value.id).sort(), ["child-a", "child-b"], `shape ${shape}: project item children`);
  }
}

// serializeId() must isolate broken native IDs and never let an unserializable
// value become the literal string "undefined" during sequence matching.
async function testPremiereIdSerializationBoundaries() {
  const throwingToString = { toString() { throw new Error("native toString failed"); } };
  const asyncToString = { toString() { return Promise.resolve("async-id"); } };
  const throwingGetter = {};
  Object.defineProperty(throwingGetter, "toString", { get() { throw new Error("native getter failed"); } });
  const plainObject = {};
  for (const badId of [throwingToString, asyncToString, throwingGetter, plainObject]) {
    const project = { guid: badId, name: "boundary.prproj" };
    class Project { static async getActiveProject() { return project; } }
    const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
      premierepro: { version: "25.6.0", Project }
    });
    const active = result(await rpc(env, "premiere", "project", "getActive"));
    assert.strictEqual(active.id, undefined, "a broken native ID must be isolated from the RPC boundary");
    assert.strictEqual(active.guid, undefined);
    assert.strictEqual(active.name, "boundary.prproj");
  }

  const badGuid = { toString() { return "[object Object]"; } };
  const sequence = { guid: badGuid, name: "Real sequence", videoTracks: [], audioTracks: [] };
  const project = { getActiveSequence: async () => sequence, sequences: [sequence] };
  class Project { static async getActiveProject() { return project; } }
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: { version: "25.6.0", Project }
  });
  const rejected = error(await rpc(env, "premiere", "sequence", "getVideoTracks", ["undefined"]));
  assert.strictEqual(rejected.code, -32004, "the string 'undefined' must not match an unserializable ID");

  const active = { guid: "active-guid", name: "seq-2", videoTracks: [{ id: "active-track", clips: [] }], audioTracks: [] };
  const selected = { guid: "seq-2", name: "Selected sequence", videoTracks: [{ id: "selected-track", clips: [] }], audioTracks: [] };
  const collisionProject = {
    getActiveSequence: async () => active,
    getSequences: async () => [active, selected]
  };
  class CollisionProject { static async getActiveProject() { return collisionProject; } }
  const collisionEnv = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: { version: "25.6.0", Project: CollisionProject }
  });
  const selectedTracks = result(await rpc(collisionEnv, "premiere", "sequence", "getVideoTracks", ["seq-2"]));
  assert.strictEqual(selectedTracks[0].id, "selected-track", "an identity match must win over an active sequence name match");

  let sequenceEnumerationCount = 0;
  const activeIdentityProject = {
    getActiveSequence: async () => active,
    getSequences: async () => {
      sequenceEnumerationCount += 1;
      throw new Error("active identity should bypass sequence enumeration");
    }
  };
  class ActiveIdentityProject { static async getActiveProject() { return activeIdentityProject; } }
  const activeIdentityEnv = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: { version: "25.6.0", Project: ActiveIdentityProject }
  });
  const activeTracks = result(await rpc(activeIdentityEnv, "premiere", "sequence", "getVideoTracks", ["active-guid"]));
  assert.strictEqual(activeTracks[0].id, "active-track", "an active identity match should use the direct fast path");
  assert.strictEqual(sequenceEnumerationCount, 0);
}

// End-to-end regression through the real RPC/DOM dispatch. A function receiver
// reached via dom.root/dom.get must not expose Function.prototype members, while
// ordinary own properties and host DOM prototype methods remain reachable.
async function testDomDispatchMemberBoundary() {
  function HostConstructor() {
    this.tag = "instance";
  }
  HostConstructor.nativeStatic = 7;
  HostConstructor.prototype.hostMethod = function (suffix) {
    return `host:${suffix}:${this.tag}`;
  };

  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: { version: "25.6.0", HostConstructor }
  });
  assert.strictEqual(env.sent[0].capabilities.host, "premiere");
  assert.ok(env.sent[0].capabilities.features.includes("sourceRangeEdit"));
  assert.ok(env.sent[0].capabilities.features.includes("scaleToFrameSizeEdit"));
  assert.ok(env.sent[0].capabilities.features.includes("crossTrackMove"));

  const moduleRef = result(await rpc(env, "premiere", "dom", "root", ["module"]));
  assert.ok(moduleRef && typeof moduleRef.$adobepyRef === "string");
  const fnRef = result(await rpc(env, "premiere", "dom", "get", [moduleRef, "HostConstructor"]));
  assert.ok(fnRef && typeof fnRef.$adobepyRef === "string");

  // Own properties of a function receiver are legitimate host capabilities.
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "get", [fnRef, "nativeStatic"])), 7);
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "get", [fnRef, "name"])), "HostConstructor");
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "set", [fnRef, "dynamicOwn", 42])), 42);

  // Prototype-chain escape hatches are denied at every dispatch read path.
  for (const blocked of ["__proto__", "constructor", "prototype"]) {
    assert.match(
      error(await rpc(env, "premiere", "dom", "get", [fnRef, blocked])).message,
      /not accessible/i,
      `dom.get must reject ${blocked}`
    );
  }
  for (const member of ["call", "apply", "bind"]) {
    assert.strictEqual(
      result(await rpc(env, "premiere", "dom", "get", [fnRef, member])),
      null,
      `dom.get must not expose Function.prototype.${member}`
    );
    assert.match(
      error(await rpc(env, "premiere", "dom", "call", [fnRef, member, []])).message,
      /not callable/i,
      `dom.call must reject Function.prototype.${member}`
    );
    assert.match(
      error(await rpc(env, "premiere", "dom", "construct", [fnRef, member, []])).message,
      /not a constructor/i,
      `dom.construct must reject Function.prototype.${member}`
    );
  }
  assert.deepStrictEqual(
    result(await rpc(env, "premiere", "dom", "snapshot", [fnRef, ["nativeStatic", "call", "apply", "bind"]])),
    { nativeStatic: 7, call: null, apply: null, bind: null }
  );
  const fnKeys = result(await rpc(env, "premiere", "dom", "keys", [fnRef]));
  assert.ok(fnKeys.includes("nativeStatic"));
  for (const member of ["call", "apply", "bind"]) {
    assert.ok(!fnKeys.includes(member), `dom.keys must not enumerate Function.prototype.${member}`);
  }

  // Object receivers still reach their host DOM prototype methods.
  const instanceRef = result(await rpc(env, "premiere", "dom", "construct", [moduleRef, "HostConstructor", []]));
  assert.strictEqual(result(await rpc(env, "premiere", "dom", "get", [instanceRef, "tag"])), "instance");
  assert.strictEqual(
    result(await rpc(env, "premiere", "dom", "call", [instanceRef, "hostMethod", ["ok"]])),
    "host:ok:instance"
  );
}

// Own-property boundary for the shared runtime member reader. Function receivers
// must never expose the Function/Object prototype chain escapes.
function testRuntimeMemberBoundary() {
  const source = fs.readFileSync(path.join(root, "bridges/uxp/core/src/runtime.ts"), "utf8");
  const { code } = require("esbuild").transformSync(source, { loader: "ts", format: "cjs", target: "es2020" });
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require, console, globalThis: {} }, { filename: "runtime.ts" });
  const { property, readMember, BLOCKED_MEMBERS } = module.exports;
  assert.strictEqual(typeof readMember, "function", "a bounded readMember helper must be exported");
  for (const blocked of ["__proto__", "constructor", "prototype"]) {
    assert.ok(BLOCKED_MEMBERS.has(blocked), `${blocked} must be in the denylist`);
    assert.strictEqual(property({}, blocked), undefined, `${blocked} must not be readable on objects`);
  }
  assert.strictEqual(property({ own: 1 }, "own"), 1);
  const inherited = Object.create({ sharedMethod: 5 });
  assert.strictEqual(property(inherited, "sharedMethod"), 5, "object receivers still reach prototype methods");
  function hostConstructor() {}
  hostConstructor.nativeStatic = 7;
  assert.strictEqual(property(hostConstructor, "nativeStatic"), 7);
  for (const blocked of ["constructor", "__proto__", "prototype", "call", "apply", "bind"]) {
    assert.strictEqual(property(hostConstructor, blocked), undefined,
      `function receiver must not expose ${blocked} from the prototype chain`);
  }
  assert.strictEqual(property(null, "x"), undefined);
  assert.strictEqual(property("scalar", "length"), undefined);
}

function testManifestPermissions() {
  for (const host of ["photoshop", "indesign", "premiere"]) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "bridges", "uxp", host, "manifest.json"), "utf8"));
    const domains = manifest.requiredPermissions?.network?.domains;
    assert.ok(
      domains === "all" || domains.includes("ws://127.0.0.1:47391"),
      `${host} manifest must allow broker WebSocket`
    );
    if (host === "photoshop" || host === "premiere") assert.strictEqual(manifest.requiredPermissions.localFileSystem, "fullAccess");
    if (host === "premiere") {
      assert.strictEqual(manifest.host.app, "premierepro");
      assert.strictEqual(manifest.host.data.apiVersion, 2);
      assert.strictEqual(manifest.host.data.loadEvent, "startup");
      assert.ok(manifest.entrypoints.some((entry) => entry.hostUIContext?.hideFromMenu === true),
        "Premiere must load its bridge entrypoint without exposing a menu item");
    }
    assert.ok(manifest.entrypoints.some((entry) => entry.type === "panel"), `${host} must declare an invokable panel`);
  }
}

// The Rust cross-layer regression supplies the production-generated config on
// stdin. Only UXP APIs are mocked here: do not inject __ADOBEPY_HOST_IDENTITY or
// fill identity fields from the bootstrap request.
async function emitPhotoshopGeneratedConfigHello() {
  const generatedConfig = fs.readFileSync(0, "utf8");
  assert.ok(generatedConfig.length > 0 && generatedConfig.length <= 64 * 1024);
  const env = await loadBundle("bridges/uxp/photoshop/dist/main.js", {
    photoshop: { app: { version: "26.5.1" } },
    uxp: {
      host: { name: "Adobe Photoshop", version: "26.5.1" },
      storage: {
        localFileSystem: {
          getPluginFolder: async () => ({ nativePath: "C:/UXP/External/com.adobepy.bridge.photoshop" })
        }
      }
    }
  }, {
    document: {
      currentScript: { src: "file:///C:/UXP/External/com.adobepy.bridge.photoshop/dist/main.js" }
    }
  }, generatedConfig);
  assert.strictEqual(env.sent.length, 1);
  assert.strictEqual(env.sent[0].type, "hello");
  process.stdout.write(JSON.stringify({ url: env.socket.url, hello: env.sent[0] }));
}

async function main() {
  if (process.argv[2] === "--review-regressions") {
    await testNativeReviewRegressions();
    return;
  }
  if (process.argv[2] === "--photoshop-generated-config-hello") {
    await emitPhotoshopGeneratedConfigHello();
    return;
  }
  testManifestPermissions();
  await testNativeReviewRegressions();
  await testPhotoshopBridge();
  await testInDesignBridge();
  await testPremiereBridge();
  await testPremiereAudioSwitches();
  await require("./test-premiere-effects.js")();
  await testPremiereClipEdits();
  await require("./test-premiere-transitions").testVideoTransitions({ loadBundle, rpc, result, error });
  await testPremiereSequenceOps();
  await testPremiereMediaItems();
  await testPremiereBatchClipEdits();
  await testPremiereExportFrameFixes();
  await testPremiereNativeReadQueries();
  await testPremiereAsyncNativeCollections();
  await testPremiereIdSerializationBoundaries();
  await testDomDispatchMemberBoundary();
  testRuntimeMemberBoundary();
  console.log("UXP bridge protocol test passed");
}

async function testPremiereSequenceOps() {
  const writes = [];
  const item = { getId: async () => "nested-item", name: "Cut", isSequence: true, children: [] };
  const parent = { id: "parent-item", name: "Cut", isSequence: async () => true, children: [] };
  const root = { id: "root", children: [item, parent] };
  const target = { guid: { toString: () => "seq-b" }, name: "Cut", getProjectItem: async () => item };
  const other = { guid: "seq-a", name: "Cut", getProjectItem: async () => parent, videoTracks: [], audioTracks: [] };
  const scope = { guid: "project", path: "C:/edits/demo.prproj" };
  let sequences = [other, target];
  let active = other;
  const project = {
    ...scope, getSequences: async () => sequences, getRootItem: async () => root,
    getActiveSequence: async () => active,
    openSequence(seq) { writes.push(["open", seq]); return true; },
    setActiveSequence(seq) { writes.push(["activate", seq]); active = seq; return true; },
    deleteSequence(seq) { writes.push(["delete", seq]); sequences = sequences.filter(s => s !== seq); return true; }
  };
  let current = project;
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: {
      Project: { getActiveProject: async () => current },
      Constants: { TrackItemType: { CLIP: 1 } }
    }
  });
  const methods = env.sent[0].capabilities.methods;
  assert.ok(methods.sequence.includes("open") && methods.project.includes("deleteSequence"));
  const open = id => rpc(env, "premiere", "sequence", "open", [id]);
  const remove = (id = "seq-b", guard = scope) => rpc(env, "premiere", "project", "deleteSequence", [id, guard]);
  for (const bad of [null, "", "Cut", "missing", {}, true]) {
    error(await open(bad));
    error(await remove(bad));
  }
  sequences.push({ guid: "seq-b" });
  assert.strictEqual(error(await remove()).code, -32012);
  sequences.pop();
  for (const guard of [{}, { ...scope, guid: "other" }, { ...scope, path: "C:/copy.prproj" }]) {
    assert.strictEqual(error(await remove("seq-b", guard)).code, -32013);
  }
  const nested = { getProjectItem: async () => ({ getId: () => "nested-item" }) };
  for (const key of ["videoTracks", "audioTracks"]) {
    other[key] = [{ getTrackItems: (kind, empty) => {
      assert.strictEqual(kind, 1);
      assert.strictEqual(empty, false);
      return [nested];
    } }];
    assert.match(error(await remove()).message, /referenced/);
    other[key] = [];
  }
  other.audioTracks = [{ clips: [nested] }];
  sequences = [target]; // Both lists omit the parent that is still visible in the tree.
  for (active of [other, target]) {
    assert.match(error(await remove()).message, /complete Premiere sequence list/i);
  }
  active = other;
  sequences = [other, target];
  parent.getSequence = () => target;
  assert.strictEqual(error(await remove()).code, -32013);
  parent.getSequence = () => other;
  other.getProjectItem = () => item;
  assert.strictEqual(error(await remove()).code, -32013);
  other.getProjectItem = () => parent;

  const indexed = { numItems: 1, 0: nested, at: async i => i === 0 ? nested : undefined };
  other.audioTracks = [{ clips: { ...indexed, length: 1 } }];
  assert.match(error(await remove()).message, /referenced/);
  for (const extra of [{ length: 1 }, { getNumItems: async () => 1 }]) {
    other.audioTracks = [{ clips: { ...indexed, numItems: 0, ...extra } }];
    assert.match(error(await remove()).message, /count mismatch/);
  }
  other.audioTracks = [{ clips: { numItems: 0, getNumItems: async () => 10001 } }];
  assert.match(error(await remove()).message, /10000/);
  other.audioTracks = [{ clips: { numItems: 0, getNumItems: async () => undefined } }];
  error(await remove());
  const array = [nested];
  array[Symbol.iterator] = function* () {};
  other.audioTracks = [{ clips: array }];
  assert.match(error(await remove()).message, /referenced/);
  other.audioTracks = [{ clips: indexed }];
  assert.match(error(await remove()).message, /referenced/);
  indexed[Symbol.iterator] = function* () { yield nested; };
  assert.match(error(await remove()).message, /referenced/);
  indexed[Symbol.iterator] = function* () {};
  assert.match(error(await remove()).message, /count mismatch/);
  indexed.numItems = async () => undefined;
  error(await remove());
  indexed.numItems = async () => 10001;
  assert.match(error(await remove()).message, /10000/);
  const short = { numItems: 2, *[Symbol.iterator]() { yield item; } };
  root.children = short;
  assert.match(error(await remove()).message, /count mismatch/);
  root.children = [item, parent];
  other.audioTracks = { numTracks: 1, *[Symbol.iterator]() {} };
  assert.match(error(await remove()).message, /count mismatch/);
  assert.deepStrictEqual(writes, []);
  assert.deepStrictEqual(sequences, [other, target]);
  assert.deepStrictEqual(root.children, [item, parent]);
  other.audioTracks = [{ clips: [{}] }];
  error(await remove());
  other.audioTracks = [{ clips: new Array(10001).fill(nested) }];
  assert.match(error(await remove()).message, /10000/);
  other.audioTracks = [{ getTrackItems: () => { current = { ...project, path: "C:/copy.prproj" }; return []; } }];
  assert.strictEqual(error(await remove()).code, -32013);
  current = project;
  other.audioTracks = [];
  root.children = [{ ...item, getId: () => "wrong" }];
  error(await remove());
  root.children = [item, { ...item }];
  assert.strictEqual(error(await remove()).code, -32012);
  root.children = [...new Array(10000).fill({}), item];
  assert.match(error(await remove()).message, /10000/);
  root.children = [item, parent];
  other.audioTracks = [
    { clips: { numItems: async () => 0, *[Symbol.iterator]() {} } },
    { clips: { numItems: 0, length: 0 } },
    { clips: { numItems: 1, length: 1, at: async () => ({ projectItem: parent }) } }
  ];
  assert.deepStrictEqual(writes, []);

  assert.strictEqual(result(await open("seq-b")).guid, "seq-b");
  assert.deepStrictEqual(writes, [["open", target], ["activate", target]]);
  project.setActiveSequence = () => true;
  assert.match(error(await open("seq-a")).message, /did not activate/);
  const realDelete = project.deleteSequence;
  project.deleteSequence = () => false;
  error(await remove());
  project.deleteSequence = () => true;
  const uncertain = result(await remove());
  assert.strictEqual(uncertain.deleted, false);
  assert.strictEqual(uncertain.readbackConfirmed, false);
  assert.ok(uncertain.hostAccepted && uncertain.readbackWarnings.length);
  project.deleteSequence = realDelete;
  const confirmed = result(await remove());
  assert.ok(confirmed.deleted && confirmed.readbackConfirmed);
  assert.strictEqual(confirmed.sequence.id, "seq-b");
  assert.deepStrictEqual(sequences, [other]);
  assert.deepStrictEqual(writes.filter(([op]) => op === "delete"), [["delete", target]]);
}

async function testPremiereMediaItems() {
  let transactions = 0;
  let added = 0;
  let apply = true;
  const bin = id => ({
    id, children: [],
    createMoveItemAction(item, target) {
      return () => {
        this.children.splice(this.children.indexOf(item), 1);
        target.children.push(item);
        item.parent = target;
      };
    },
    createRemoveItemAction(item) {
      return () => this.children.splice(this.children.indexOf(item), 1);
    }
  });
  const root = bin("root");
  const src = bin("src");
  const dst = bin("dst");
  root.children = [src, dst];
  const item = {
    name: "Take", getId: async () => "item", parent: src, getParentBin() { return this.parent; },
    isSequence: () => false, isMergedClip: () => false, isMulticamClip: () => false,
    getMediaFilePath: () => "C:/assets/take.mov"
  };
  const other = { ...item, getId: () => "other" };
  src.children = [item, other];
  const parent = { ...item, parent: root, getId: () => "parent-item", isSequence: () => true };
  const seq = { guid: "seq", getProjectItem: () => parent, audioTracks: [], videoTracks: [] };
  root.children.push(parent);
  const scope = { guid: "project", path: "C:/demo.prproj" };
  let onLock;
  const project = {
    ...scope, getRootItem: () => root, getSequences: async () => [seq],
    lockedAccess(run) { onLock?.(); run(); return true; },
    executeTransaction(run) {
      transactions++;
      const actions = [];
      run({ addAction: action => { added++; actions.push(action); } });
      assert.strictEqual(actions.length, 1);
      if (apply) actions[0]();
      return true;
    }
  };
  let active = project;
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: {
      Project: { getActiveProject: () => active },
      FolderItem: { cast: value => value.children ? value : null },
      ClipProjectItem: { cast: value => value.children ? null : value }
    }
  });
  const methods = env.sent[0].capabilities.methods.projectItem;
  assert.ok(methods.includes("move") && methods.includes("remove"));
  const move = (target, id = "item") => rpc(env, "premiere", "projectItem", "move", [id, target, scope]);
  const remove = (id = "item", guard = scope) => rpc(env, "premiere", "projectItem", "remove", [id, guard]);

  // A skipped sibling can hide the selected ID and make a different clip appear unique.
  const side = bin("side");
  root.children.push(side);
  const duplicate = { ...item, parent: side, getMediaFilePath: () => "C:/assets/another.mov" };
  const conflict = { numItems: 0, length: 1, 0: duplicate };
  for (const children of [conflict, { length: 1, 0: duplicate, *[Symbol.iterator]() {} }]) {
    side.children = children;
    assert.match(error(await move("dst")).message, /count mismatch/);
  }
  side.children = [duplicate];
  side.children[Symbol.iterator] = function* () {};
  assert.strictEqual(error(await move("dst")).code, -32012);
  assert.deepStrictEqual([transactions, added], [0, 0]);
  assert.strictEqual(item.parent, src);
  side.children = { numItems: 0, length: 0 };
  for (const bad of ["root", "src", "Take", "C:/assets/take.mov", null, ["item"], false]) {
    error(await remove(bad));
    error(await move("dst", bad));
  }
  for (const bad of ["src", "other", "missing", null]) error(await move(bad));
  for (const flag of ["isSequence", "isMulticamClip", "isMergedClip", "getMediaFilePath"]) {
    const original = item[flag];
    item[flag] = () => flag === "getMediaFilePath" ? "" : true;
    error(await remove());
    error(await move("dst"));
    item[flag] = original;
  }
  const path = item.getMediaFilePath;
  for (const invalid of [false, 123, "   "]) {
    item.getMediaFilePath = () => invalid;
    error(await remove());
    error(await move("dst"));
  }
  item.getMediaFilePath = path;
  assert.strictEqual(error(await remove("item", { ...scope, path: "C:/copy.prproj" })).code, -32013);
  onLock = () => { active = { ...project, guid: "switched" }; };
  assert.strictEqual(error(await move("dst")).code, -32013);
  onLock = null;
  active = project;
  const ref = { projectItem: { id: "item" } };
  seq.audioTracks = [{ clips: [ref] }];
  project.getSequences = async () => [];
  assert.match(error(await remove()).message, /complete Premiere sequence list/i);
  project.getSequences = async () => [seq];
  assert.match(error(await remove()).message, /referenced/);
  const indexed = { numItems: 1, 0: ref, at: async i => i === 0 ? ref : undefined };
  seq.audioTracks = [{ clips: { ...indexed, length: 1 } }];
  assert.match(error(await remove()).message, /referenced/);
  for (const extra of [{ length: 1 }, { getNumItems: async () => 1 }]) {
    seq.audioTracks = [{ clips: { ...indexed, numItems: 0, ...extra } }];
    assert.match(error(await remove()).message, /count mismatch/);
  }
  seq.audioTracks = [{ clips: indexed }];
  assert.match(error(await remove()).message, /referenced/);
  indexed[Symbol.iterator] = function* () { yield ref; };
  assert.match(error(await remove()).message, /referenced/);
  indexed[Symbol.iterator] = function* () {};
  assert.match(error(await remove()).message, /count mismatch/);
  indexed.numItems = async () => { throw new Error("unreadable count"); };
  error(await remove());
  assert.deepStrictEqual([transactions, added], [0, 0]);
  assert.strictEqual(item.parent, src);
  assert.deepStrictEqual(src.children, [item, other]);
  assert.deepStrictEqual(dst.children, []);
  seq.audioTracks = [{ clips: [{}] }];
  error(await remove());
  seq.audioTracks = [];
  seq.videoTracks = [{ clips: new Array(10001).fill(ref) }];
  assert.match(error(await remove()).message, /10000/);
  seq.videoTracks = [{ clips: [ref] }];
  assert.match(error(await remove()).message, /referenced/);
  assert.strictEqual(transactions, 0);

  apply = false;
  assert.strictEqual(result(await move("dst")).readbackConfirmed, false);
  apply = true;
  const moved = result(await move("dst"));
  assert.ok(moved.moved && moved.readbackConfirmed);
  assert.strictEqual(moved.targetBinId, "dst");
  assert.deepStrictEqual(src.children, [other]);
  assert.deepStrictEqual(dst.children, [item]);
  assert.ok(result(await move("root")).moved);
  assert.strictEqual(item.parent, root);
  seq.videoTracks = [{ clips: { numItems: 0, length: 0 } }];
  apply = false;
  const uncertain = result(await remove());
  assert.ok(uncertain.editCommitted && !uncertain.removed && !uncertain.readbackConfirmed);
  apply = true;
  const removed = result(await remove());
  assert.ok(removed.removed && removed.readbackConfirmed);
  assert.deepStrictEqual(root.children, [src, dst, parent, side]);
  assert.deepStrictEqual(src.children, [other]);
  assert.deepStrictEqual([transactions, added], [5, 5]);

  // Only the post-commit tree is incomplete. The move must not be retried.
  side.getItems = () => other.parent === dst ? conflict : side.children;
  const unconfirmed = result(await move("dst", "other"));
  assert.deepStrictEqual([transactions, added], [6, 6]);
  assert.strictEqual(other.parent, dst);
  assert.strictEqual(unconfirmed.editCommitted, true);
  assert.strictEqual(unconfirmed.moved, false);
  assert.strictEqual(unconfirmed.readbackConfirmed, false);
  assert.match(unconfirmed.readbackWarnings[0], /count mismatch/);
}

async function testPremiereBatchClipEdits() {
  const TPS = 254016000000;
  const clock = (seconds) => ({ seconds, ticks: String(Math.round(seconds * TPS)) });
  const events = [];
  const mediaV = { id: "media-v", name: "shot.mov", mediaPath: "C:/media/shot.mov" };
  const mediaV2 = { id: "media-v2", name: "broll.mov", mediaPath: "C:/media/broll.mov" };
  const mediaA = { id: "media-a", name: "dialog.wav", mediaPath: "C:/media/dialog.wav" };
  function makeClip({ id, name, projectItem, start, end, inPoint, outPoint, duration }) {
    const state = { start, end, inPoint, outPoint, duration };
    const clip = {
      name,
      typename: "TrackItem",
      getProjectItem: () => projectItem,
      getStartTime: () => state.start,
      getEndTime: () => state.end,
      getInPoint: () => state.inPoint,
      getOutPoint: () => state.outPoint,
      getDuration: () => state.duration,
      getName: () => name,
      getSpeed: () => 1,
      isSpeedReversed: () => false,
      isEnabled: () => true,
      isSelected: () => false,
      createSetInPointAction(time) { return failCreateAt === nextCreateIndex++ ? (throwOrNullCreate === "throw" ? (() => { throw new Error("create boom"); })() : null) : { kind: "clip.inPoint", clip, time }; },
      createSetOutPointAction(time) { return failCreateAt === nextCreateIndex++ ? (throwOrNullCreate === "throw" ? (() => { throw new Error("create boom"); })() : null) : { kind: "clip.outPoint", clip, time }; },
      createSetStartAction(time) { return failCreateAt === nextCreateIndex++ ? (throwOrNullCreate === "throw" ? (() => { throw new Error("create boom"); })() : null) : { kind: "clip.start", clip, time }; },
      createSetEndAction(time) { return failCreateAt === nextCreateIndex++ ? (throwOrNullCreate === "throw" ? (() => { throw new Error("create boom"); })() : null) : { kind: "clip.end", clip, time }; },
      createMoveAction(time) { return failCreateAt === nextCreateIndex++ ? (throwOrNullCreate === "throw" ? (() => { throw new Error("create boom"); })() : null) : { kind: "clip.move", clip, time }; },
      _state: state
    };
    if (id !== undefined) clip.id = id;
    return clip;
  }
  let applyNativeMoves = false;
  let omitRemoval = false;
  let failCreateAt = -1;
  let throwOrNullCreate = "null";
  let nextCreateIndex = 0;
  let rejectAddActionAt = -1;
  let txReturnValue = undefined;
  let lockReturnValue = undefined;
  let mutateBeforeWrite = null;
  let throwSerializeSequenceOnce = false;
  let activeProjectRef;
  let projectSequencesList;
  let usePromiseHostGetters = false;
  let onReadClipStartHook = null;

  const clipNative = makeClip({ id: "clip-native-v", name: "shot.mov", projectItem: mediaV, start: clock(0), end: clock(10), inPoint: clock(0), outPoint: clock(10), duration: clock(10) });
  const clipDerived = makeClip({ name: "broll.mov", projectItem: mediaV2, start: clock(20), end: clock(30), inPoint: clock(2), outPoint: clock(12), duration: clock(10) });
  const clipCloneSrc = makeClip({ id: "clip-clone-src", name: "shot.mov", projectItem: mediaV, start: clock(30), end: clock(40), inPoint: clock(0), outPoint: clock(10), duration: clock(10) });
  const clipMoveOffset = makeClip({ name: "broll.mov", projectItem: mediaV2, start: clock(40), end: clock(50), inPoint: clock(2), outPoint: clock(12), duration: clock(10) });
  const clipTrimSeq = makeClip({ name: "broll.mov", projectItem: mediaV2, start: clock(50), end: clock(60), inPoint: clock(2), outPoint: clock(12), duration: clock(10) });
  const clipRemoveV = makeClip({ id: "clip-remove-v", name: "shot.mov", projectItem: mediaV, start: clock(60), end: clock(70), inPoint: clock(0), outPoint: clock(10), duration: clock(10) });
  const audioClip = makeClip({ id: "clip-audio", name: "dialog.wav", projectItem: mediaA, start: clock(0), end: clock(10), inPoint: clock(0), outPoint: clock(10), duration: clock(10) });
  const origDerivedGetStart = clipDerived.getStartTime;
  clipDerived.getStartTime = () => {
    if (onReadClipStartHook) onReadClipStartHook();
    return origDerivedGetStart();
  };
  function makeTrack(id, name, index, clips) {
    return {
      id,
      name,
      index,
      clips,
      getTrackItems: () => clips
    };
  }
  const sequenceA = {
    id: "seq-a",
    guid: "guid-seq-a",
    name: "Main",
    timebase: 25,
    videoTracks: [
      makeTrack("v1", "V1", 0, [clipNative, clipDerived, clipCloneSrc, clipMoveOffset, clipTrimSeq, clipRemoveV]),
      makeTrack("v2", "V2", 1, [])
    ],
    audioTracks: [makeTrack("a1", "A1", 0, [audioClip])]
  };
  const sequenceB = {
    id: "seq-b",
    guid: "guid-seq-b",
    name: "Alt",
    timebase: 25,
    videoTracks: [makeTrack("vb1", "V1", 0, [])],
    audioTracks: []
  };
  projectSequencesList = [sequenceA, sequenceB];
  sequenceA.getTimebase = () => {
    if (throwSerializeSequenceOnce) {
      throwSerializeSequenceOnce = false;
      throw new Error("sequence readback boom");
    }
    return sequenceA.timebase;
  };
  const project = {
    guid: "proj-guid-1",
    name: "Demo",
    path: "\\\\?\\C:\\Work\\Demo.prproj",
    getSequences: () => (usePromiseHostGetters ? Promise.resolve(projectSequencesList) : projectSequencesList),
    getActiveSequence: () => sequenceA,
    getRootItem: () => ({ id: "root", name: "Root", getItems: () => [] }),
    lockedAccess(callback) {
      if (mutateBeforeWrite) mutateBeforeWrite();
      callback();
      return lockReturnValue;
    },
    executeTransaction(callback, commandName) {
      const actions = [];
      callback({
        addAction(action) {
          if (rejectAddActionAt === actions.length) return false;
          actions.push(action);
          return true;
        }
      });
      if (applyNativeMoves) for (const action of actions) {
        const tracks = action.mediaType === "AUDIO" ? sequenceA.audioTracks :
          action.audioTrackOffset !== 0 && action.audioTrackOffset !== undefined ? sequenceA.audioTracks : sequenceA.videoTracks;
        if (action.kind === "clip.clone") {
          const index = tracks.findIndex(track => track.clips.some(c => c.id === action.clipId));
          const source = tracks[index].clips.find(c => c.id === action.clipId);
          assert.strictEqual(action.timeOffset.ticks, "0");
          assert.strictEqual(action.insert, false);
          tracks[index + (action.audioTrackOffset || action.videoTrackOffset)].clips.push({ ...source, id: source.id + "-copy" });
        } else if (action.kind === "clip.remove" && !omitRemoval) {
          for (const track of tracks) for (let i = track.clips.length - 1; i >= 0; i--) {
            if (action.items.includes(track.clips[i].id)) track.clips.splice(i, 1);
          }
        }
      }
      events.push({ kind: "project.transaction", commandName, actions });
      return txReturnValue;
    }
  };
  const otherProject = {
    guid: "proj-guid-other",
    name: "Other",
    path: "C:/Other/Other.prproj",
    getSequences: () => [],
    getActiveSequence: () => null
  };
  activeProjectRef = project;
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: {
      version: "25.6.3",
      Project: { getActiveProject: () => (usePromiseHostGetters ? Promise.resolve(activeProjectRef) : activeProjectRef) },
      Constants: { MediaType: { VIDEO: "VIDEO", AUDIO: "AUDIO" }, TrackItemType: { CLIP: 1 } },
      TrackItemSelection: {
        createEmptySelection(callback) {
          const items = [];
          callback({ addItem(item) { items.push(item); return true; }, items });
          events.push({ kind: "selection", items });
          return true;
        }
      },
      SequenceEditor: {
        getEditor(seq) {
          return {
            createCloneTrackItemAction(clip, timeOffset, videoTrackOffset, audioTrackOffset, alignToVideo, insert) {
              if (failCreateAt === nextCreateIndex++) {
                if (throwOrNullCreate === "throw") throw new Error("clone create boom");
                return null;
              }
              return { kind: "clip.clone", seq: seq.id, clipId: clip.id ?? null, timeOffset, videoTrackOffset, audioTrackOffset, alignToVideo, insert };
            },
            createRemoveItemsAction(selection, ripple, mediaType, alignToVideo) {
              if (failCreateAt === nextCreateIndex++) {
                if (throwOrNullCreate === "throw") throw new Error("remove create boom");
                return null;
              }
              return { kind: "clip.remove", seq: seq.id, items: selection.items.map((item) => item.id ?? item.name), ripple, mediaType, alignToVideo };
            }
          };
        }
      },
      TickTime: {
        createWithSeconds: (seconds) => ({ seconds, ticks: String(Math.round(seconds * TPS)) }),
        createWithTicks: (ticks) => ({ seconds: Number(BigInt(ticks)) / TPS, ticks: String(ticks) })
      }
    }
  });
  const txCount = () => events.filter((event) => event.kind === "project.transaction").length;
  const resetHooks = () => {
    failCreateAt = -1;
    throwOrNullCreate = "null";
    nextCreateIndex = 0;
    rejectAddActionAt = -1;
    txReturnValue = undefined;
    lockReturnValue = undefined;
    mutateBeforeWrite = null;
    throwSerializeSequenceOnce = false;
    usePromiseHostGetters = false;
    onReadClipStartHook = null;
    activeProjectRef = project;
    projectSequencesList = [sequenceA, sequenceB];
    clipNative._state.start = clock(0);
    clipNative._state.end = clock(10);
    clipNative._state.inPoint = clock(0);
    clipNative._state.outPoint = clock(10);
    clipNative._state.duration = clock(10);
  };
  const caps = result(await rpc(env, "premiere", "app", "getVersion", []));
  assert.strictEqual(caps, "25.6.3");
  const videoSnaps = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", 0]));
  const nativeSnap = videoSnaps[0];
  const derivedSnap = videoSnaps[1];
  const cloneSrcSnap = videoSnaps[2];
  const moveOffsetSnap = videoSnaps[3];
  const trimSeqSnap = videoSnaps[4];
  const removeVSnap = videoSnaps[5];
  const audioSnap = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "audio", 0]))[0];
  const nativeAsDerivedLocator = {
    id: "seq-a/video/0/0",
    idSource: "derived",
    projectItemId: nativeSnap.projectItemId,
    sequenceId: "seq-a",
    mediaType: "video",
    track: 0,
    index: 0,
    start: nativeSnap.start,
    end: nativeSnap.end,
    inPoint: nativeSnap.inPoint,
    outPoint: nativeSnap.outPoint,
    duration: nativeSnap.duration
  };
  assert.strictEqual(nativeSnap.idSource, "native");
  assert.strictEqual(derivedSnap.idSource, "derived");

  // Positive single-transaction batch using distinct clips for clone, cross-type remove, move (offset + start), and trim (media + sequence).
  const before = txCount();
  const batchRes = result(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
    { op: "clone", clip: cloneSrcSnap, targetSequence: "seq-b", timeOffset: 1, videoTrackOffset: 0 },
    { op: "remove", clips: [removeVSnap, audioSnap], ripple: true },
    { op: "move", clip: moveOffsetSnap, offset: 2 },
    { op: "move", clip: derivedSnap, start: 25 },
    { op: "trim", clip: nativeSnap, inPoint: 1, outPoint: 8 },
    { op: "trim", clip: trimSeqSnap, start: 52, end: 58 }
  ], {
    expectedProjectGuid: "proj-guid-1",
    expectedProjectPath: "c:/work/demo.prproj"
  }], { commandName: "A4 batch" }));
  assert.strictEqual(batchRes.committed, true);
  assert.strictEqual(batchRes.editCommitted, true);
  assert.strictEqual(batchRes.operations, 6);
  assert.strictEqual(batchRes.actionCount, 9);
  assert.strictEqual(batchRes.readbackWarnings, undefined);
  assert.strictEqual(txCount(), before + 1, "entire batch must run in one executeTransaction");
  const last = events.filter((event) => event.kind === "project.transaction").slice(-1)[0];
  assert.strictEqual(last.commandName, "A4 batch");
  assert.deepStrictEqual(
    last.actions.map((action) => action.kind),
    ["clip.clone", "clip.remove", "clip.remove", "clip.move", "clip.move", "clip.inPoint", "clip.outPoint", "clip.start", "clip.end"]
  );
  assert.strictEqual(last.actions[0].seq, "seq-b");
  assert.deepStrictEqual(last.actions[1].mediaType, "VIDEO");
  assert.deepStrictEqual(last.actions[2].mediaType, "AUDIO");

  // Multiple clone-only operations may reuse the same unmodified source clip in one transaction.
  const beforeMultiClone = txCount();
  const multiCloneRes = result(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
    { op: "clone", clip: cloneSrcSnap, targetSequence: "seq-b", timeOffset: 1 },
    { op: "clone", clip: cloneSrcSnap, targetSequence: "seq-b", timeOffset: 3 }
  ], {}]));
  assert.strictEqual(multiCloneRes.committed, true);
  assert.strictEqual(multiCloneRes.operations, 2);
  assert.strictEqual(txCount(), beforeMultiClone + 1);

  // Identity, project guard, alias conflict, cross-operation same-clip conflicts, and validation failures must start zero transactions.
  const rejected = [
    [[{ op: "move", clip: derivedSnap.id, offset: 1 }], {}],
    [[{ op: "move", clip: { mediaType: "video", track: 0, index: 1 }, offset: 1 }], {}],
    [[{ op: "move", clip: { ...nativeSnap, sequenceId: "seq-other" }, offset: 1 }], {}],
    [[{ op: "move", clip: { ...nativeSnap, projectItemId: "wrong-item" }, offset: 1 }], {}],
    [[{ op: "move", clip: { ...nativeSnap, start: clock(99) }, offset: 1 }], {}],
    [[{ op: "move", clip: nativeSnap, offset: 1 }], { expectedProjectGuid: "other-guid" }],
    [[{ op: "move", clip: nativeSnap, offset: 1 }], { expectedProjectPath: "C:/other/demo.prproj" }],
    [[{ op: "move", clip: nativeSnap, offset: 1 }], { expectedProjectGuid: "proj-guid-1", expected_project_guid: "proj-guid-2" }],
    [[{ op: "move", clip: nativeSnap, offset: 1 }], { expectedProjectPath: "C:/work/demo.prproj", expected_project_path: "C:/other.prproj" }],
    [[], {}],
    [Array.from({ length: 501 }, () => ({ op: "move", clip: nativeSnap, offset: 1 })), {}],
    [["not-an-object"], {}],
    [[{ op: "split", clip: nativeSnap }], {}],
    [[{ op: "trim", clip: nativeSnap, inPoint: 1, start: 2 }], {}],
    [[{ op: "trim", clip: nativeSnap }], {}],
    [[{ op: "trim", clip: nativeSnap, inPoint: 5, outPoint: 5 }], {}],
    [[{ op: "trim", clip: nativeSnap, inPoint: 12 }], {}],
    [[{ op: "move", clip: nativeSnap }], {}],
    [[{ op: "move", clip: nativeSnap, offset: 1, start: 2 }], {}],
    [[{ op: "move", clip: nativeSnap, offset: -1 }], {}],
    [[{ op: "clone", clip: nativeSnap, videoTrackOffset: -1 }], {}],
    [[{ op: "clone", clip: nativeSnap, timeOffset: -1 }], {}],
    [[{ op: "remove", clips: [] }], {}],
    [[{ op: "remove", clips: [nativeSnap, nativeSnap] }], {}],
    // P1-A4-R2: cross-operation duplicate/conflicting edits on the same physical clip (including distinct locators).
    [[{ op: "remove", clips: [nativeSnap] }, { op: "remove", clips: [nativeAsDerivedLocator] }], {}],
    [[{ op: "remove", clips: [nativeSnap] }, { op: "move", clip: nativeSnap, offset: 2 }], {}],
    [[{ op: "move", clip: nativeSnap, offset: 2 }, { op: "remove", clips: [nativeSnap] }], {}],
    [[{ op: "move", clip: nativeSnap, start: 5 }, { op: "move", clip: nativeSnap, start: 7 }], {}],
    [[{ op: "trim", clip: nativeSnap, inPoint: 9 }, { op: "trim", clip: nativeSnap, outPoint: 5 }], {}],
    [[{ op: "clone", clip: nativeSnap, timeOffset: 1 }, { op: "move", clip: nativeSnap, offset: 2 }], {}],
    [[{ op: "remove", clips: [nativeSnap] }, { op: "clone", clip: nativeSnap, timeOffset: 1 }], {}],
    [[{ op: "move", clip: { ...nativeSnap, mediaType: "video", media_type: "audio" }, offset: 1 }], {}]
  ];
  for (const [ops, opts] of rejected) {
    const count = txCount();
    const res = await rpc(env, "premiere", "clip", "edit", ["seq-a", ops, opts]);
    assert.ok(error(res), `expected rejection for ${JSON.stringify(ops)} ${JSON.stringify(opts)}`);
    assert.strictEqual(txCount(), count, `rejected batch started a transaction: ${JSON.stringify(ops)}`);
  }

  // P1-A4-R1: Promise-based final async confirmation catches project switches and removed sequences before executeTransaction.
  resetHooks();
  usePromiseHostGetters = true;
  let switchedOnce = false;
  onReadClipStartHook = () => {
    if (!switchedOnce) {
      switchedOnce = true;
      activeProjectRef = otherProject;
    }
  };
  const countBeforeAsyncSwitch = txCount();
  assert.strictEqual(
    error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
      { op: "move", clip: nativeSnap, offset: 1 },
      { op: "move", clip: derivedSnap, offset: 1 }
    ]])).code,
    -32013
  );
  assert.strictEqual(txCount(), countBeforeAsyncSwitch);

  resetHooks();
  usePromiseHostGetters = true;
  let removedTargetOnce = false;
  onReadClipStartHook = () => {
    if (!removedTargetOnce) {
      removedTargetOnce = true;
      projectSequencesList = [sequenceA];
    }
  };
  const countBeforeAsyncTargetDrop = txCount();
  assert.strictEqual(
    error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
      { op: "clone", clip: cloneSrcSnap, targetSequence: "seq-b", timeOffset: 1 },
      { op: "move", clip: derivedSnap, offset: 1 }
    ]])).code,
    -32013
  );
  assert.strictEqual(txCount(), countBeforeAsyncTargetDrop);

  resetHooks();
  usePromiseHostGetters = true;
  let removedParentOnce = false;
  onReadClipStartHook = () => {
    if (!removedParentOnce) {
      removedParentOnce = true;
      projectSequencesList = [sequenceB];
    }
  };
  const countBeforeAsyncParentDrop = txCount();
  assert.strictEqual(
    error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
      { op: "move", clip: nativeSnap, offset: 1 },
      { op: "move", clip: derivedSnap, offset: 1 }
    ]])).code,
    -32013
  );
  assert.strictEqual(txCount(), countBeforeAsyncParentDrop);

  // Transaction failure modes: addAction === false (first & later), create returns null / throws, tx false, lock false.
  resetHooks();
  rejectAddActionAt = 0;
  assert.match(error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [{ op: "move", clip: nativeSnap, offset: 1 }]])).message, /addAction failed/i);

  resetHooks();
  rejectAddActionAt = 1;
  assert.match(
    error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
      { op: "move", clip: nativeSnap, offset: 1 },
      { op: "trim", clip: derivedSnap, inPoint: 3 }
    ]])).message,
    /addAction failed/i
  );

  resetHooks();
  failCreateAt = 1;
  throwOrNullCreate = "null";
  assert.match(
    error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
      { op: "move", clip: nativeSnap, offset: 1 },
      { op: "trim", clip: derivedSnap, inPoint: 3 }
    ]])).message,
    /action creation failed/i
  );

  resetHooks();
  failCreateAt = 1;
  throwOrNullCreate = "throw";
  assert.match(
    error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [
      { op: "move", clip: nativeSnap, offset: 1 },
      { op: "trim", clip: derivedSnap, inPoint: 3 }
    ]])).message,
    /create boom/i
  );

  resetHooks();
  txReturnValue = false;
  assert.match(error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [{ op: "move", clip: nativeSnap, offset: 1 }]])).message, /transaction failed/i);

  resetHooks();
  lockReturnValue = false;
  assert.match(error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [{ op: "move", clip: nativeSnap, offset: 1 }]])).message, /lockedAccess returned false/i);

  // Under-lock mutation / project switch aborts BEFORE executeTransaction runs.
  resetHooks();
  const countBeforeClipChange = txCount();
  mutateBeforeWrite = () => { clipNative._state.start = clock(3); };
  assert.strictEqual(error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [{ op: "move", clip: nativeSnap, offset: 1 }]])).code, -32011);
  assert.strictEqual(txCount(), countBeforeClipChange);

  resetHooks();
  const countBeforeProjectSwitch = txCount();
  mutateBeforeWrite = () => { activeProjectRef = otherProject; };
  assert.strictEqual(error(await rpc(env, "premiere", "clip", "edit", ["seq-a", [{ op: "move", clip: nativeSnap, offset: 1 }]])).code, -32013);
  assert.strictEqual(txCount(), countBeforeProjectSwitch);

  // Post-commit readback failure stays committed with readbackWarnings.
  resetHooks();
  throwSerializeSequenceOnce = true;
  const warned = result(await rpc(env, "premiere", "clip", "edit", ["seq-a", [{ op: "move", clip: nativeSnap, offset: 1 }]]));
  assert.strictEqual(warned.committed, true);
  assert.strictEqual(warned.editCommitted, true);
  assert.strictEqual(warned.sequence, null);
  assert.ok(Array.isArray(warned.readbackWarnings) && warned.readbackWarnings.some((item) => /sequence readback failed/i.test(item)));
  resetHooks();
  sequenceA.audioTracks.push(makeTrack("a2", "A2", 1, []));
  const mv = { op: "moveToTrack", clip: nativeSnap, toTrack: 1 };
  const ma = { op: "moveToTrack", clip: audioSnap, to_track: 1 };
  const countBeforeMoves = txCount();
  const callMoves = (ops, options = {}) => rpc(env, "premiere", "clip", "edit", ["seq-a", ops, options]);
  for (const ops of [
    [{ ...mv, toTrack: 0 }], [{ ...mv, toTrack: 2 }], [{ ...mv, overwrite: true }],
    [mv, mv], [mv, { op: "remove", clips: [audioSnap] }], [{ ...mv, to_track: 0 }]
  ]) assert.ok(error(await callMoves(ops)).message);
  assert.match(error(await callMoves([mv], { expectedProjectGuid: "wrong" })).message, /GUID/i);
  sequenceA.videoTracks[1].clips.push({ ...clipNative, id: "occupied-other" });
  assert.match(error(await callMoves([mv])).message, /occupied/i);
  sequenceA.videoTracks[1].clips.pop();
  mutateBeforeWrite = () => { sequenceA.videoTracks[1].clips.push(clipDerived); };
  assert.match(error(await callMoves([mv])).message, /destination changed/i);
  sequenceA.videoTracks[1].clips.pop();
  mutateBeforeWrite = null;
  assert.strictEqual(txCount(), countBeforeMoves);
  applyNativeMoves = true;
  const moved = result(await callMoves([mv, ma]));
  assert.strictEqual(moved.committed, true);
  assert.strictEqual(moved.actionCount, 4);
  assert.strictEqual(moved.readbackConfirmed, true);
  assert.strictEqual(txCount(), countBeforeMoves + 1);
  const moveTx = events.filter(e => e.kind === "project.transaction").slice(-1)[0];
  assert.deepStrictEqual(moveTx.actions.map(a => a.kind), ["clip.clone", "clip.clone", "clip.remove", "clip.remove"]);
  assert.strictEqual(sequenceA.videoTracks[0].clips.includes(clipNative), false);
  assert.strictEqual(sequenceA.videoTracks[1].clips[0].id, "clip-native-v-copy");
  assert.strictEqual(sequenceA.audioTracks[0].clips.length, 0);
  assert.strictEqual(sequenceA.audioTracks[1].clips[0].id, "clip-audio-copy");
  // A successful native transaction is not evidence of readback if a source remains.
  const movedSnap = result(await rpc(env, "premiere", "track", "getClips", ["seq-a", "video", 1]))[0];
  omitRemoval = true;
  const incomplete = result(await callMoves([{ op: "moveToTrack", clip: movedSnap, toTrack: 0 }]));
  assert.strictEqual(incomplete.committed, true);
  assert.strictEqual(incomplete.readbackConfirmed, false);
  assert.ok(incomplete.readbackWarnings.length);
  assert.strictEqual(txCount(), countBeforeMoves + 2);

}

async function testPremiereExportFrameFixes() {
  const files = new Map();
  const calls = [];
  const renames = [];
  let hostMode = "doubled";
  let hostReturn = true;
  let delayedWrite = false;
  let failRename = false;
  let beforeRename = null;
  let customWrite = null;
  let rpcCounter = 0;
  let seqSize = { width: 1280, height: 720 };

  function normUrl(url) {
    return String(url).replace(/^file:[/\\]+/i, "").replace(/\//g, "\\").replace(/\\+/g, "\\").replace(/\\$/, "").toLowerCase();
  }
  function keyFor(dir, name) {
    const sep = String(dir).includes("\\") || /^[A-Za-z]:/.test(dir) ? "\\" : "/";
    const base = String(dir).endsWith(sep) ? dir : `${dir}${sep}`;
    return normUrl(`file:///${base}${name}`);
  }
  function rawDirOf(url) {
    const stripped = String(url).replace(/^file:\/+/i, "");
    return stripped.replace(/[\\/]+$/, "");
  }
  function makeEntry(fullUrl) {
    const key = normUrl(fullUrl);
    return {
      key,
      getMetadata: async () => {
        const rec = files.get(key);
        if (!rec) throw new Error("missing");
        return { size: rec.data.length, dateModified: new Date(rec.mtime) };
      },
      delete: async () => {
        files.delete(key);
      },
      renameEntry: async (sourceEntry, newName, options) => {
        if (beforeRename) {
          beforeRename({ dirKey: rawDirOf(fullUrl), newName, options, keyFor, files });
        }
        if (failRename) {
          throw new Error("Simulated locked source file");
        }
        const dirKey = rawDirOf(fullUrl);
        const dstKey = keyFor(dirKey, newName);
        if (files.has(dstKey) && !(options && options.overwrite)) {
          throw new Error("destination exists");
        }
        const rec = files.get(sourceEntry.key);
        if (!rec) throw new Error("source missing");
        files.set(dstKey, rec);
        files.delete(sourceEntry.key);
        renames.push({ from: sourceEntry.key, to: dstKey, newName, options: options ?? null });
      }
    };
  }
  const localFileSystem = {
    getEntryWithUrl: async (url) => {
      const key = normUrl(url);
      if (files.has(key)) return makeEntry(url);
      // Treat directories as resolvable entries for renameEntry.
      if (!/\.[a-z0-9]+$/i.test(url)) return makeEntry(url);
      throw new Error(`Not found: ${url}`);
    }
  };
  const sequence = {
    id: "seq-1",
    name: "Main",
    getFrameSize: async () => seqSize
  };
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", {
    premierepro: {
      Project: {
        getActiveProject: async () => ({
          id: "p1",
          getSequences: async () => [sequence],
          getActiveSequence: async () => sequence
        })
      },
      Exporter: {
        exportSequenceFrame: async (_seq, _time, filename, filepath, width, height) => {
          calls.push({ filename, filepath, width, height });
          if (!hostReturn) return false;
          if (customWrite) {
            customWrite({ filename, filepath, width, height, keyFor, files });
            return true;
          }
          const dot = filename.lastIndexOf(".");
          const ext = dot > 0 ? filename.slice(dot) : "";
          const write = () => {
            if (hostMode === "doubled") {
              files.set(keyFor(filepath, `${filename}${ext}`), { data: "FRAME_BYTES", mtime: Date.now() });
            } else if (hostMode === "direct") {
              files.set(keyFor(filepath, filename), { data: "DIRECT_BYTES", mtime: Date.now() });
            }
          };
          if (delayedWrite) {
            setTimeout(write, 20);
          } else {
            write();
          }
          return true;
        }
      },
      TickTime: { createWithSeconds: (seconds) => ({ seconds }) }
    },
    uxp: { host: { version: "25.6.3" }, storage: { localFileSystem } }
  });

  async function rpcWait(targetEnv, host, namespace, method, args = [], options = {}, timeoutMs = 2000) {
    const id = `${host}_${namespace}_${method}_${++rpcCounter}`;
    targetEnv.socket.emit("message", {
      data: JSON.stringify({ type: "request", request: { jsonrpc: "2.0", id, host, namespace, method, args, options } })
    });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const hit = targetEnv.sent.find((msg) =>
        (msg.type === "response" && msg.response?.id === id) || (msg.type === "error" && (msg.error?.id === id || msg.id === id))
      );
      if (hit) return hit;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for RPC ${id}`);
  }

  function assertTempCall(call, expectedDir, expectedExt, expectedW, expectedH) {
    assert.strictEqual(call.filepath, expectedDir);
    assert.strictEqual(call.width, expectedW);
    assert.strictEqual(call.height, expectedH);
    assert.ok(call.filename.startsWith("adobepy_frame_"), `expected temp name, got ${call.filename}`);
    assert.ok(call.filename.endsWith(expectedExt), `expected ${expectedExt}, got ${call.filename}`);
  }

  // 1. Default sequence dimensions + Windows forward-slash input + doubled .png.png rename (with async write delay)
  delayedWrite = true;
  const r1 = result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:/out/frame.png", time: 1.5 }
  ]));
  delayedWrite = false;
  assert.strictEqual(r1.status, "exported");
  assert.strictEqual(r1.outputPath, "C:/out/frame.png");
  assertTempCall(calls.pop(), "C:\\out", ".png", 1280, 720);
  assert.ok(files.has(keyFor("C:\\out", "frame.png")));
  assert.ok(!files.has(keyFor("C:\\out", "frame.png.png")));

  // 2. Partial dimension (only width given) fills missing height from getFrameSize() + Chinese/space path
  result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "E:/测试 导出/单帧 测试.png", time: 0, width: 640 }
  ]));
  assertTempCall(calls.pop(), "E:\\测试 导出", ".png", 640, 720);
  assert.ok(files.has(keyFor("E:\\测试 导出", "单帧 测试.png")));
  assert.ok(!files.has(keyFor("E:\\测试 导出", "单帧 测试.png.png")));

  // 3. Uppercase .PNG / .jpeg / .tiff normalized for Premiere temp export and renamed back to requested filename
  for (const [reqName, expExt] of [
    ["upper.PNG", ".png"],
    ["photo.jpeg", ".jpg"],
    ["still.tiff", ".tif"],
    ["thumb.jpg", ".jpg"],
    ["plate.tif", ".tif"]
  ]) {
    result(await rpcWait(env, "premiere", "export", "exportFrame", [
      { sequence: "seq-1", outputPath: `D:\\renders\\${reqName}`, time: 0, width: 320, height: 180 }
    ]));
    assertTempCall(calls.pop(), "D:\\renders", expExt, 320, 180);
    assert.ok(files.has(keyFor("D:\\renders", reqName)), `expected ${reqName} after rename`);
  }

  // 4. POSIX path keeps forward slashes; UNC path keeps backslashes
  result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "/Users/editor/out/shot.png", time: 0 }
  ]));
  assertTempCall(calls.pop(), "/Users/editor/out", ".png", 1280, 720);
  result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "//server/share/dir/unc.png", time: 0 }
  ]));
  assertTempCall(calls.pop(), "\\\\server\\share\\dir", ".png", 1280, 720);

  // 5. Pre-existing unrelated double-extension file is preserved
  const preExistingDoubledKey = keyFor("C:\\keep", "frame.png.png");
  const preExistingTargetKey = keyFor("C:\\keep", "frame.png");
  files.set(preExistingDoubledKey, { data: "KEEP_ME_UNTOUCHED", mtime: 1000 });
  files.set(preExistingTargetKey, { data: "OLD_TARGET", mtime: 1000 });
  result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\keep\\frame.png", time: 0 }
  ]));
  assertTempCall(calls.pop(), "C:\\keep", ".png", 1280, 720);
  assert.strictEqual(files.get(preExistingDoubledKey)?.data, "KEEP_ME_UNTOUCHED");
  assert.strictEqual(files.get(preExistingTargetKey)?.data, "FRAME_BYTES");

  // 6. Direct write with pre-existing unrelated double-extension file leaves it untouched
  hostMode = "direct";
  const directKeepKey = keyFor("C:\\direct", "ok.png.png");
  files.set(directKeepKey, { data: "UNRELATED", mtime: 1000 });
  result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\direct\\ok.png", time: 0 }
  ]));
  assert.strictEqual(files.get(directKeepKey)?.data, "UNRELATED");
  assert.strictEqual(files.get(keyFor("C:\\direct", "ok.png"))?.data, "DIRECT_BYTES");

  // 7. Host returning false performs no rename and leaves no temp file
  hostMode = "doubled";
  hostReturn = false;
  const falseBeforeRenames = renames.length;
  const failed = result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\fail\\no.png", time: 0 }
  ]));
  assert.strictEqual(failed.status, "failed");
  assert.strictEqual(renames.length, falseBeforeRenames);
  hostReturn = true;

  // 8. Reject leading/trailing whitespace in filename without mutating an existing target
  const wsTargetKey = keyFor("C:\\ws", "frame.png");
  files.set(wsTargetKey, { data: "OLD_FRAME", mtime: 1000 });
  const wsCallsBefore = calls.length;
  assert.strictEqual(error(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\ws\\ frame.png", time: 0 }
  ])).code, -32004);
  assert.strictEqual(error(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\ws\\frame.png ", time: 0 }
  ])).code, -32004);
  assert.strictEqual(calls.length, wsCallsBefore);
  assert.strictEqual(files.get(wsTargetKey)?.data, "OLD_FRAME");

  // 9. Rename failure must NOT delete the existing target file, and cleans up temp file
  const lockTargetKey = keyFor("C:\\lock", "frame.png");
  files.set(lockTargetKey, { data: "OLD_KEEP", mtime: 1000 });
  failRename = true;
  const lockErr = error(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\lock\\frame.png", time: 0 }
  ]));
  failRename = false;
  assert.strictEqual(lockErr.code, -32004);
  assert.strictEqual(files.get(lockTargetKey)?.data, "OLD_KEEP");
  assert.ok(![...files.keys()].some((k) => k.includes("c:\\lock\\adobepy_frame_")), "temp file should be cleaned up");

  // 10. Concurrent frame.jpg and frame.jpeg in the same directory keep independent outputs
  customWrite = ({ filename, filepath, width, keyFor: kf, files: f }) => {
    const payload = width === 640 ? "JPG_640" : "JPEG_320";
    setTimeout(() => f.set(kf(filepath, `${filename}.jpg`), { data: payload, mtime: Date.now() }), 25);
  };
  const [cJpg, cJpeg] = await Promise.all([
    rpcWait(env, "premiere", "export", "exportFrame", [
      { sequence: "seq-1", outputPath: "C:\\conc\\frame.jpg", time: 0, width: 640, height: 360 }
    ]),
    rpcWait(env, "premiere", "export", "exportFrame", [
      { sequence: "seq-1", outputPath: "C:\\conc\\frame.jpeg", time: 0, width: 320, height: 180 }
    ])
  ]);
  customWrite = null;
  assert.strictEqual(result(cJpg).status, "exported");
  assert.strictEqual(result(cJpeg).status, "exported");
  assert.strictEqual(files.get(keyFor("C:\\conc", "frame.jpg"))?.data, "JPG_640");
  assert.strictEqual(files.get(keyFor("C:\\conc", "frame.jpeg"))?.data, "JPEG_320");
  assert.ok(![...files.keys()].some((k) => k.includes("c:\\conc\\adobepy_frame_")));

  // 11. Target created/changed during wait refuses to overwrite and cleans up temp file
  const raceTargetKey = keyFor("C:\\race", "frame.png");
  customWrite = ({ filename, filepath, keyFor: kf, files: f }) => {
    setTimeout(() => {
      f.set(raceTargetKey, { data: "EXTERNAL_NEW", mtime: Date.now() + 10 });
      f.set(kf(filepath, `${filename}.png`), { data: "TEMP_EXPORT", mtime: Date.now() });
    }, 20);
  };
  const raceErr = error(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\race\\frame.png", time: 0 }
  ]));
  customWrite = null;
  assert.strictEqual(raceErr.code, -32004);
  assert.strictEqual(files.get(raceTargetKey)?.data, "EXTERNAL_NEW");
  assert.ok(![...files.keys()].some((k) => k.includes("c:\\race\\adobepy_frame_")));

  // 12. Direct chunked write waits until stable (does not return on first partial chunk)
  customWrite = ({ filename, filepath, keyFor: kf, files: f }) => {
    const outKey = kf(filepath, filename);
    setTimeout(() => f.set(outKey, { data: "PART1", mtime: 100 }), 10);
    setTimeout(() => f.set(outKey, { data: "PART1_COMPLETE", mtime: 200 }), 80);
  };
  const chunkRes = result(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\chunk\\frame.png", time: 0 }
  ]));
  customWrite = null;
  assert.strictEqual(chunkRes.status, "exported");
  assert.strictEqual(files.get(keyFor("C:\\chunk", "frame.png"))?.data, "PART1_COMPLETE");

  // 13. No output written within timeout must fail explicitly (not report exported)
  customWrite = () => {};
  const timeoutErr = error(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\timeout\\never.png", time: 0 }
  ], {}, 7000));
  customWrite = null;
  assert.strictEqual(timeoutErr.code, -32004);
  assert.ok(/timed out/i.test(timeoutErr.message), timeoutErr.message);

  // 14. TOCTOU: target created right before renameEntry must NOT be overwritten when targetBefore was absent
  const toctouTargetKey = keyFor("C:\\toctou", "frame.png");
  let toctouOptions = null;
  beforeRename = ({ dirKey, newName, options, keyFor: kf, files: f }) => {
    toctouOptions = options;
    f.set(kf(dirKey, newName), { data: "EXTERNAL_TOCTOU", mtime: 5000 });
  };
  const toctouErr = error(await rpcWait(env, "premiere", "export", "exportFrame", [
    { sequence: "seq-1", outputPath: "C:\\toctou\\frame.png", time: 0 }
  ]));
  beforeRename = null;
  assert.strictEqual(toctouOptions?.overwrite, false);
  assert.strictEqual(toctouErr.code, -32004);
  assert.strictEqual(files.get(toctouTargetKey)?.data, "EXTERNAL_TOCTOU");
  assert.ok(![...files.keys()].some((k) => k.includes("c:\\toctou\\adobepy_frame_")));

  // 15. Two concurrent exports to the SAME absent frame.jpg: exactly one succeeds and is not overwritten
  customWrite = ({ filename, filepath, width, keyFor: kf, files: f }) => {
    const payload = width === 640 ? "FIRST_640" : "SECOND_320";
    setTimeout(() => f.set(kf(filepath, `${filename}.jpg`), { data: payload, mtime: Date.now() }), width === 640 ? 15 : 30);
  };
  const [sameA, sameB] = await Promise.all([
    rpcWait(env, "premiere", "export", "exportFrame", [
      { sequence: "seq-1", outputPath: "C:\\same\\frame.jpg", time: 0, width: 640, height: 360 }
    ]),
    rpcWait(env, "premiere", "export", "exportFrame", [
      { sequence: "seq-1", outputPath: "C:\\same\\frame.jpg", time: 0, width: 320, height: 180 }
    ])
  ]);
  customWrite = null;
  const sameResponses = [sameA, sameB];
  const okCount = sameResponses.filter((m) => m.type === "response").length;
  const errCount = sameResponses.filter((m) => m.type === "error").length;
  assert.strictEqual(okCount, 1, `expected 1 success, got ${okCount}`);
  assert.strictEqual(errCount, 1, `expected 1 error, got ${errCount}`);
  assert.strictEqual(files.get(keyFor("C:\\same", "frame.jpg"))?.data, "FIRST_640");
  assert.ok(![...files.keys()].some((k) => k.includes("c:\\same\\adobepy_frame_")));
}

async function testNativeReviewRegressions() {
  class TickTime {
    constructor(seconds, ticks) { this.seconds = seconds; this.ticks = ticks; }
    static createWithSeconds(seconds) { return new TickTime(seconds); }
    static createWithTicks(ticks) { return new TickTime(undefined, ticks); }
    subtract(other) { return TickTime.createWithSeconds(this.seconds - other.seconds); }
  }
  TickTime.TIME_INVALID = new TickTime(-1);
  const media = { id: "media", name: "shot.mov" };
  const parent = { id: "parent", name: "Dailies" };
  const rootItem = { id: "root", name: "Root" };
  const clip = { getMediaFilePath: () => "C:/a/shot.mov" };
  const folderChildren = new Map([[rootItem, [parent]], [parent, [media]]]);
  const clips = new Map([[media, clip]]);
  let mutationsSucceed = true;
  let projectLocked = false;
  const markerList = [];
  const nativeMarker = (name, markerType, start, duration, comments) => ({
    getName: () => name, getType: () => markerType, getStart: () => start,
    getDuration: () => duration, getComments: () => comments
  });
  const markers = {
    getMarkers: () => markerList,
    createAddMarkerAction(name, type, start, duration, comments) {
      assert.ok(projectLocked, "marker action requires locked project access");
      assert.ok(start instanceof TickTime && duration instanceof TickTime);
      return () => markerList.push(nativeMarker(name, type, start, duration, comments));
    }
  };
  const folders = new Map(Array.from(folderChildren, ([item, children]) => [item, {
    getItems: () => children,
    createBinAction: (name) => {
      assert.ok(projectLocked, "bin action requires locked project access");
      return () => {
        const created = { id: `new-${children.length}`, name };
        children.push(created);
        folders.set(created, { getItems: () => [] });
      };
    }
  }]));
  const sequence = { id: "seq", name: "Sequence" };
  const project = {
    getRootItem: () => rootItem, getActiveSequence: () => sequence,
    getSequences: () => [sequence], save: () => mutationsSucceed, saveAs: () => mutationsSucceed,
    lockedAccess(callback) {
      projectLocked = true;
      try { callback(); } finally { projectLocked = false; }
    },
    executeTransaction(callback) {
      if (!mutationsSucceed) return false;
      const actions = [];
      callback({ addAction: (action) => actions.push(action) });
      actions.forEach((action) => action());
      return true;
    },
    importFiles(paths) {
      if (!mutationsSucceed) return false;
      for (const path of paths) {
        const item = { id: `import-${path}`, name: path.split("/").pop() };
        folderChildren.get(parent).push(item);
        clips.set(item, { getMediaFilePath: () => path });
      }
      return true;
    }
  };
  const encoded = [];
  const modules = {
    premierepro: {
      version: "25.6.0", Project: { getActiveProject: () => project }, TickTime,
      FolderItem: { cast: (item) => folders.get(item) },
      ClipProjectItem: { cast: (item) => clips.get(item) },
      Markers: { getMarkers: (owner) => { assert.strictEqual(owner, sequence); return markers; } },
      Marker: { MARKER_TYPE_COMMENT: "Comment" },
      SequenceEditor: { getEditor: () => ({
        createInsertProjectItemAction: (item, time) => { assert.ok(projectLocked, "insert action requires locked project access"); assert.ok(time instanceof TickTime); return () => {}; },
        createOverwriteItemAction: () => { assert.ok(projectLocked, "overwrite action requires locked project access"); return () => {}; }
      }) },
      EncoderManager: { getManager: () => ({
        encodeFile: (...args) => { encoded.push(args); assert.ok(args[3] instanceof TickTime && args[4] instanceof TickTime); return true; },
        encodeProjectItem: (item) => { assert.strictEqual(item, clip); return true; }
      }) },
      Exporter: { exportSequenceFrame: (seq, time) => { assert.ok(time instanceof TickTime); return true; } }
    },
    uxp: { host: { version: "25.6.0" } }
  };
  const env = await loadBundle("bridges/uxp/premiere/dist/main.js", modules);
  const failures = [];
  async function check(name, callback) {
    try { await callback(); } catch (err) { failures.push(`${name}: ${err.message}`); }
  }
  for (const [namespace, method, args] of [
    ["project", "save", []], ["project", "saveAs", ["C:/out.prproj"]],
    ["project", "importFiles", [{ filePaths: ["C:/a/shot.mov"] }]],
    ["sequence", "insertProjectItem", ["seq", { projectItem: "media", time: 1 }]],
    ["sequence", "overwriteProjectItem", ["seq", { projectItem: "media", time: 1 }]],
    ["bin", "create", [{ parentId: "parent", name: "Rejected" }]],
    ["marker", "create", ["seq", { name: "Rejected" }]]
  ]) {
    await check(`${namespace}.${method} false result`, async () => {
      mutationsSucceed = false;
      assert.strictEqual(error(await rpc(env, "premiere", namespace, method, args)).code, -32004);
      mutationsSucceed = true;
    });
    mutationsSucceed = true;
  }
  await check("native time factories", async () => {
    result(await rpc(env, "premiere", "sequence", "insertProjectItem", ["seq", { projectItem: "media", time: { ticks: "254016000000" } }]));
    result(await rpc(env, "premiere", "sequence", "overwriteProjectItem", ["seq", { projectItem: "media", time: 1 }]));
    result(await rpc(env, "premiere", "export", "exportFrame", [{ sequence: "seq", outputPath: "C:/out.png", time: 1 }]));
    result(await rpc(env, "premiere", "encoder", "encodeFile", [{ sourcePath: "C:/in.mov", outputPath: "C:/out.mov" }]));
    assert.strictEqual(encoded[0][4], TickTime.TIME_INVALID);
  });
  await check("FolderItem and new direct child", async () => {
    const created = result(await rpc(env, "premiere", "bin", "create", [{ parentId: "parent", name: "Dailies" }]));
    assert.strictEqual(created.name, "Dailies");
    assert.notStrictEqual(created.id, parent.id);
  });
  await check("exact imported path", async () => {
    const imported = result(await rpc(env, "premiere", "project", "importFiles", [{ filePaths: ["C:/b/shot.mov"], targetBin: "parent" }]));
    assert.strictEqual(imported[0].mediaPath, "C:/b/shot.mov");
    const importFiles = project.importFiles;
    project.importFiles = () => true;
    const unknown = { id: "unknown-path", name: "unknown.mov", typename: "ClipProjectItem" };
    folderChildren.get(parent).push(unknown);
    clips.set(unknown, { getMediaFilePath: () => undefined });
    assert.deepStrictEqual(result(await rpc(env, "premiere", "project", "importFiles", [{ filePaths: ["C:/b/unknown.mov"], targetBin: "parent" }])), []);
    project.importFiles = importFiles;
  });
  await check("ClipProjectItem encoder cast", async () => {
    result(await rpc(env, "premiere", "encoder", "encodeProjectItem", [{ projectItemId: "media", outputPath: "C:/out.mov" }]));
    assert.strictEqual(error(await rpc(env, "premiere", "encoder", "encodeProjectItem", [{ projectItemId: "parent", outputPath: "C:/out.mov" }])).code, -32004);
  });
  await check("native marker transaction and reads", async () => {
    const created = result(await rpc(env, "premiere", "marker", "create", ["seq", { name: "Review", start: 2, duration: 1, comments: "check" }]));
    assert.strictEqual(created.name, "Review");
    const listed = result(await rpc(env, "premiere", "marker", "getMarkers", ["seq"]));
    assert.strictEqual(listed[0].comments, "check");
    assert.strictEqual(listed[0].start, 2);
    const second = result(await rpc(env, "premiere", "marker", "create", ["seq", { name: "Until", start: 2, end: 5 }]));
    assert.strictEqual(second.duration, 3);
  });
  const activeLayer = { id: 1, name: "User layer" };
  const requestedLayer = { id: 7, name: "Requested" };
  const ownerSelectedLayer = { id: 8, name: "Another selected layer" };
  const group = { id: 90, name: "Owner group", layers: [requestedLayer] };
  const owner = { id: 9, layers: [group, ownerSelectedLayer], activeLayers: [ownerSelectedLayer] };
  group.document = owner;
  const app = { activeDocument: { id: 2, layers: [activeLayer], activeLayers: [activeLayer] }, documents: [owner] };
  const collidingLayer = { id: 7, name: "Same ID in another document", document: app.activeDocument };
  app.activeDocument.layers.push(collidingLayer);
  requestedLayer.document = owner;
  const layerCalls = [];
  requestedLayer.textItem = { parent: requestedLayer, contents: "Owner" };
  requestedLayer.applyGaussianBlur = async () => { layerCalls.push(9); };
  requestedLayer.layers = [{ id: 77, name: "Nested", document: owner }];
  collidingLayer.textItem = { parent: collidingLayer, contents: "User" };
  collidingLayer.applyGaussianBlur = async () => { layerCalls.push(2); };
  app.documents.unshift(app.activeDocument);
  let pickerCalls = 0;
  const commands = [];
  let nextCopyIds = [27];
  const ps = await loadBundle("bridges/uxp/photoshop/dist/main.js", {
    photoshop: { app, action: { batchPlay: async (descriptors) => {
      commands.push(...descriptors);
      if (descriptors.some((descriptor) => descriptor._obj === "placedLayerMakeCopy")) {
        group.layers.push(...nextCopyIds.map((id) => ({ id, name: "Copy", kind: "smartObject", document: owner })));
      }
      if (descriptors.some((descriptor) => descriptor._obj === "newPlacedLayer")) {
        group.layers.splice(group.layers.indexOf(requestedLayer), 1, { id: 37, name: "Converted", kind: "smartObject", document: owner });
      }
      return [];
    } } },
    uxp: { storage: { localFileSystem: {
      getEntryWithUrl: async (url) => { if (url.endsWith("/replacement.psb")) return { isFile: true, url }; throw new Error("requested path missing"); },
      getFileForOpening: async () => { pickerCalls++; return {}; }, createSessionToken: () => "replacement-token"
    } } }
  });
  await check("smart object owning document", async () => {
    const snapshot = result(await rpc(ps, "photoshop", "document", "getLayers", [9]));
    assert.strictEqual(snapshot[0].documentId, 9);
    const returned = result(await rpc(ps, "photoshop", "smartObject", "editContents", [{ layerId: 7, documentId: 9 }]));
    assert.strictEqual(returned.id, 7);
    assert.strictEqual(returned.documentId, 9);
    for (const command of commands) assert.ok(command._target.some((target) => target._ref === "document" && target._id === owner.id));
  });
  await check("all layer handlers bind the owning document", async () => {
    const target = { layerId: 7, documentId: 9 };
    assert.strictEqual(result(await rpc(ps, "photoshop", "layer", "getChildren", [target]))[0].documentId, 9);
    assert.strictEqual(result(await rpc(ps, "photoshop", "filter", "applyGaussianBlur", [target, 2])).documentId, 9);
    assert.deepStrictEqual(layerCalls, [9]);
    assert.strictEqual(result(await rpc(ps, "photoshop", "text", "getByLayerId", [target])).documentId, 9);
    assert.strictEqual(result(await rpc(ps, "photoshop", "text", "setContents", [target, "Changed"])).documentId, 9);
    assert.strictEqual(collidingLayer.textItem.contents, "User");
    for (const [namespace, method] of [["layer", "getChildren"], ["text", "getByLayerId"], ["text", "setContents"], ["filter", "applyGaussianBlur"], ["smartObject", "editContents"]]) {
      for (const argument of [7, 1, undefined, { layerId: 7 }, { documentId: 9 }, { layerId: 7, documentId: 999 }]) {
        assert.strictEqual(error(await rpc(ps, "photoshop", namespace, method, [argument])).code, -32004);
      }
    }
    assert.deepStrictEqual(layerCalls, [9]);
  });
  await check("legacy layer IDs refuse to mutate", async () => {
    commands.length = 0;
    assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "editContents", [7])).code, -32004);
    assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "editContents", [1])).code, -32004);
    assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "editContents", [])).code, -32004);
    assert.strictEqual(commands.length, 0);
    assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "editContents", [{ layerId: 7, documentId: 999 }])).code, -32004);
    assert.strictEqual(commands.length, 0);
    assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "editContents", [{ layerId: 1, documentId: 9 }])).code, -32004);
    assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "editContents", [{ layerId: 7 }])).code, -32004);
    assert.strictEqual(commands.length, 0);
    assert.strictEqual(result(await rpc(ps, "photoshop", "smartObject", "editContents", [{ layerId: 7, documentId: 2 }])).documentId, 2);
    assert.ok(commands.every((command) => command._target.some((target) => target._ref === "document" && target._id === 2)));
  });
  await check("explicit path must never invoke picker", async () => {
    assert.match(error(await rpc(ps, "photoshop", "smartObject", "replaceContents", [{ layerId: 7, documentId: 9 }, "C:/missing.psb"])).message, /requested path missing/);
    assert.strictEqual(pickerCalls, 0);
  });
  await check("smart object copy returns its newly created nested layer", async () => {
    commands.length = 0;
    const copied = result(await rpc(ps, "photoshop", "smartObject", "newSmartObjectViaCopy", [{ layerId: 7, documentId: 9 }]));
    assert.strictEqual(copied.id, 27);
    assert.strictEqual(copied.documentId, 9);
    assert.ok(group.layers.includes(requestedLayer));
    assert.strictEqual(owner.activeLayers[0].id, 8);
    commands.length = 0;
    const replaced = result(await rpc(ps, "photoshop", "smartObject", "replaceContents", [{ layerId: copied.id, documentId: copied.documentId }, "C:/replacement.psb"]));
    assert.strictEqual(replaced.id, 27);
    assert.ok(commands.every((command) => command._target.some((target) => target._ref === "layer" && target._id === 27)));
    assert.ok(commands.every((command) => command._target.some((target) => target._ref === "document" && target._id === 9)));
  });
  await check("missing or ambiguous copy identity never returns the source", async () => {
    for (const ids of [[], [28, 29]]) {
      nextCopyIds = ids;
      assert.strictEqual(error(await rpc(ps, "photoshop", "smartObject", "newSmartObjectViaCopy", [{ layerId: 7, documentId: 9 }])).code, -32004);
    }
  });
  await check("conversion returns its replacement layer", async () => {
    const converted = result(await rpc(ps, "photoshop", "smartObject", "convertToSmartObject", [{ layerId: 7, documentId: 9 }]));
    assert.strictEqual(converted.id, 37);
    assert.strictEqual(converted.documentId, 9);
  });
  assert.deepStrictEqual(failures, [], failures.join("\n"));
  console.log("Native contract review regressions passed");
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
