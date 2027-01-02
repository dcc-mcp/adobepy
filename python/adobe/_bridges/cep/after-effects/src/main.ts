import { startCepBridge } from "../../core/src/rpc";
import { showBridgeStatus } from "../../../shared/status";
import { afterEffectsRuntimeIdentity } from "./identity";

startCepBridge({
  onStatus: showBridgeStatus,
  host: "after-effects",
  brokerUrl: (globalThis as any).__ADOBEPY_BROKER_URL || "ws://127.0.0.1:47391/v1/bridge/after-effects/ws",
  token: (globalThis as any).__ADOBEPY_TOKEN || "",
  target: (globalThis as any).__ADOBEPY_TARGET || "default",
  identityProvider: afterEffectsRuntimeIdentity,
  runtimeChecks: [
    'typeof adobepyDispatch === "function"',
    'adobepyDispatch.__adobepyAeKeyframesA2a === true',
    'typeof adobepyAfterEffectsRemoveKeyframes === "function"',
    'adobepyDispatch.__adobepyAeCompositionA3 === true',
    'adobepyDispatch.__adobepyAeRendererUndoIsolation === true',
    'typeof adobepyAfterEffectsPrecompose === "function"'
  ],
  capabilities: {
    host: "after-effects",
    bridgeKind: "cep",
    bridgeVersion: "0.1.0",
    namespaces: ["app", "project", "comp", "item", "layer", "mask", "effect", "text", "renderQueue", "renderQueueItem", "outputModule", "dom", "raw"],
    features: ["extendscript", "projectInfo", "projectItems", "compositions", "footageItems", "layers", "masks", "effects", "text", "renderQueue", "outputModule", "officialDom"],
    methods: {
      app: ["getVersion", "getFonts", "getEffects", "openProject"],
      project: ["getActive", "getItems", "getCompositions", "getFootageItems", "getFolders", "getActiveItem", "getSelectedItems", "save", "editItems", "importFile", "createComposition", "createFolder"],
      comp: ["duplicate", "updateSettings", "precompose"],
      item: ["getById", "getByName"],
      layer: [
        "getLayers",
        "getSelected",
        "getById",
        "createText",
        "createSolid",
        "createFootage",
        "createNull",
        "createCamera",
        "createLight",
        "createShape",
        "updateLayer",
        "duplicate",
        "remove",
        "listProperties",
        "getProperty",
        "setProperty",
        "getExpression",
        "setExpression",
        "setTransform",
        "getKeyframes",
        "setKeyframes",
        "setKeyframesWithOptions",
        "removeKeyframes",
        "moveToBeginning",
        "moveToEnd",
        "moveBefore",
        "moveAfter",
      ],
      mask: ["getMasks"],
      effect: ["getEffects", "getByName", "addEffect", "removeEffect", "getParameter", "setParameter"],
      text: ["getSourceText", "setSourceText", "setSourceTextStyle"],
      renderQueue: ["get", "getItems", "getItemByIndex", "addComposition", "queueSelectedCompositions", "render", "pauseRendering", "stopRendering", "showWindow", "queueInAME", "setQueueNotify"],
      renderQueueItem: ["applyTemplate", "setSettings", "setRender", "setQueueItemNotify"],
      outputModule: ["getModules", "getByIndex", "applyTemplate", "setSettings", "setOutputPath", "saveAsTemplate"],
      dom: ["root", "get", "set", "call", "construct", "keys", "snapshot", "release"],
      raw: ["evalExtendScript"]
    }
  }
});
