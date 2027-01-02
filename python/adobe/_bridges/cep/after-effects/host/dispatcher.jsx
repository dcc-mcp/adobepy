function adobepyDispatch(payload) {
  var request = JSON.parse(payload);
  try {
    if (request.namespace === "app" && request.method === "getVersion") {
      return adobepyResult(request.id, String(app.version || ""));
    }
    if (request.namespace === "app" && request.method === "getFonts") {
      return adobepyResult(request.id, adobepyAfterEffectsFonts());
    }
    if (request.namespace === "app" && request.method === "getEffects") {
      return adobepyResult(request.id, adobepyAfterEffectsAvailableEffects((request.args || [])[0]));
    }
    if (request.namespace === "app" && request.method === "openProject") {
      var projectPath = String((request.args || [])[0] || "");
      if (!projectPath) throw new Error("After Effects project path required");
      return adobepyResult(request.id, adobepyAfterEffectsProject(app.open(new File(projectPath))));
    }
    if (request.namespace === "project" && request.method === "getActive") {
      return adobepyResult(request.id, adobepyAfterEffectsProject(app.project));
    }
    if (request.namespace === "project" && request.method === "getItems") {
      return adobepyResult(request.id, adobepyAfterEffectsItems(app.project));
    }
    if (request.namespace === "project" && request.method === "getCompositions") {
      return adobepyResult(request.id, adobepyAfterEffectsItemsByType(app.project, "composition"));
    }
    if (request.namespace === "project" && request.method === "getFootageItems") {
      return adobepyResult(request.id, adobepyAfterEffectsItemsByType(app.project, "footage"));
    }
    if (request.namespace === "project" && request.method === "getFolders") {
      return adobepyResult(request.id, adobepyAfterEffectsItemsByType(app.project, "folder"));
    }
    if (request.namespace === "project" && request.method === "getActiveItem") {
      return adobepyResult(request.id, adobepyAfterEffectsItem(app.project && app.project.activeItem, app.project));
    }
    if (request.namespace === "project" && request.method === "getSelectedItems") {
      return adobepyResult(request.id, adobepyAfterEffectsSelectedItems(app.project));
    }
    if (request.namespace === "project" && request.method === "save") {
      var savePath = String((request.args || [])[0] || "");
      if (!app.project) throw new Error("After Effects project unavailable");
      return adobepyResult(request.id, adobepyAfterEffectsSaveProject(app.project, savePath));
    }
    if (request.namespace === "project" && request.method === "editItems") {
      return adobepyResult(request.id, adobepyAfterEffectsEditItems((request.args || [])[0]));
    }
    if (request.namespace === "project" && request.method === "importFile") {
      return adobepyResult(request.id, adobepyAfterEffectsImportFile(app.project, (request.args || [])[0] || {}));
    }
    if (request.namespace === "project" && request.method === "createComposition") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateComposition(app.project, (request.args || [])[0] || {}));
    }
    if (request.namespace === "project" && request.method === "createFolder") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateFolder((request.args || [])[0]));
    }
    if (request.namespace === "comp" && request.method === "duplicate") {
      return adobepyResult(request.id, adobepyAfterEffectsDuplicateComp((request.args || [])[0], (request.args || [])[1]));
    }
    if (request.namespace === "comp" && request.method === "updateSettings") {
      return adobepyResult(request.id, adobepyAfterEffectsUpdateCompSettings((request.args || [])[0], (request.args || [])[1], (request.args || [])[2]));
    }
    if (request.namespace === "comp" && request.method === "precompose") {
      return adobepyResult(request.id, adobepyAfterEffectsPrecompose((request.args || [])[0], (request.args || [])[1], (request.args || [])[2], (request.args || [])[3]));
    }
    if (request.namespace === "item" && request.method === "getById") {
      return adobepyResult(request.id, adobepyAfterEffectsItem(adobepyAfterEffectsFindItemById(app.project, (request.args || [])[0]), app.project));
    }
    if (request.namespace === "item" && request.method === "getByName") {
      return adobepyResult(request.id, adobepyAfterEffectsItemsByName(app.project, String((request.args || [])[0] || "")));
    }
    if (request.namespace === "layer" && request.method === "getLayers") {
      return adobepyResult(request.id, adobepyAfterEffectsLayers(adobepyAfterEffectsRequireComp(app.project, (request.args || [])[0])));
    }
    if (request.namespace === "layer" && request.method === "getSelected") {
      return adobepyResult(request.id, adobepyAfterEffectsSelectedLayers(adobepyAfterEffectsRequireComp(app.project, (request.args || [])[0])));
    }
    if (request.namespace === "layer" && request.method === "getById") {
      var layerArgs = request.args || [];
      var layerComp = adobepyAfterEffectsRequireComp(app.project, layerArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsLayer(adobepyAfterEffectsFindLayer(layerComp, layerArgs[1]), layerComp));
    }
    if (request.namespace === "layer" && request.method === "createText") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateTextLayer(app.project, (request.args || [])[0], (request.args || [])[1] || {}));
    }
    if (request.namespace === "layer" && request.method === "createSolid") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateSolidLayer(app.project, (request.args || [])[0], (request.args || [])[1] || {}));
    }
    if (request.namespace === "layer" && request.method === "createFootage") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateFootageLayer(app.project, (request.args || [])[0], (request.args || [])[1] || {}));
    }
    if (request.namespace === "layer" && request.method === "createNull") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateNullLayer(app.project, (request.args || [])[0], adobepyAfterEffectsLayerOptionsArg(request)));
    }
    if (request.namespace === "layer" && request.method === "createCamera") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateCameraLayer(app.project, (request.args || [])[0], adobepyAfterEffectsLayerOptionsArg(request)));
    }
    if (request.namespace === "layer" && request.method === "createLight") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateLightLayer(app.project, (request.args || [])[0], adobepyAfterEffectsLayerOptionsArg(request)));
    }
    if (request.namespace === "layer" && request.method === "createShape") {
      return adobepyResult(request.id, adobepyAfterEffectsCreateShapeLayer(app.project, (request.args || [])[0], adobepyAfterEffectsLayerOptionsArg(request)));
    }
    if (request.namespace === "layer" && request.method === "updateLayer") {
      return adobepyResult(request.id, adobepyAfterEffectsUpdateLayer(app.project, (request.args || [])[0], (request.args || [])[1], (request.args || [])[2]));
    }
    if (request.namespace === "layer" && request.method === "duplicate") {
      return adobepyResult(request.id, adobepyAfterEffectsDuplicateLayer(app.project, (request.args || [])[0], (request.args || [])[1]));
    }
    if (request.namespace === "layer" && request.method === "remove") {
      return adobepyResult(request.id, adobepyAfterEffectsRemoveLayer(app.project, (request.args || [])[0], (request.args || [])[1]));
    }
    if (request.namespace === "layer" && request.method === "listProperties") {
      return adobepyResult(request.id, adobepyAfterEffectsListProperties(app.project, request.args || []));
    }
    if (request.namespace === "layer" &&
        (request.method === "getProperty" || request.method === "setProperty" ||
         request.method === "getExpression" || request.method === "setExpression")) {
      return adobepyResult(request.id, adobepyAfterEffectsPropertyRequest(app.project, request.method, request.args || []));
    }
    if (request.namespace === "layer" && request.method === "setTransform") {
      return adobepyResult(request.id, adobepyAfterEffectsSetTransform(app.project, (request.args || [])[0], (request.args || [])[1], (request.args || [])[2] || {}));
    }
    if (request.namespace === "layer" && request.method === "getKeyframes") {
      var getKfArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsGetKeyframes(app.project, getKfArgs[0], getKfArgs[1], getKfArgs[2]));
    }
    if (request.namespace === "layer" && (request.method === "setKeyframes" || request.method === "setKeyframesWithOptions")) {
      return adobepyResult(request.id, adobepyAfterEffectsSetKeyframes(app.project, (request.args || [])[0], (request.args || [])[1], (request.args || [])[2], request.method));
    }
    if (request.namespace === "layer" && request.method === "removeKeyframes") {
      return adobepyResult(request.id, adobepyAfterEffectsRemoveKeyframes(app.project, (request.args || [])[0], (request.args || [])[1], (request.args || [])[2]));
    }
    if (request.namespace === "layer" && request.method === "moveToBeginning") {
      return adobepyResult(request.id, adobepyAfterEffectsMoveLayer(app.project, (request.args || [])[0], (request.args || [])[1], "moveToBeginning"));
    }
    if (request.namespace === "layer" && request.method === "moveToEnd") {
      return adobepyResult(request.id, adobepyAfterEffectsMoveLayer(app.project, (request.args || [])[0], (request.args || [])[1], "moveToEnd"));
    }
    if (request.namespace === "layer" && request.method === "moveBefore") {
      return adobepyResult(request.id, adobepyAfterEffectsMoveLayer(app.project, (request.args || [])[0], (request.args || [])[1], "moveBefore", (request.args || [])[2]));
    }
    if (request.namespace === "layer" && request.method === "moveAfter") {
      return adobepyResult(request.id, adobepyAfterEffectsMoveLayer(app.project, (request.args || [])[0], (request.args || [])[1], "moveAfter", (request.args || [])[2]));
    }
    if (request.namespace === "mask" && request.method === "getMasks") {
      var maskArgs = request.args || [];
      var maskComp = adobepyAfterEffectsRequireComp(app.project, maskArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsMasks(adobepyAfterEffectsRequireLayer(maskComp, maskArgs[1])));
    }
    if (request.namespace === "effect" && request.method === "getEffects") {
      var effectArgs = request.args || [];
      var effectComp = adobepyAfterEffectsRequireComp(app.project, effectArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsEffects(adobepyAfterEffectsRequireLayer(effectComp, effectArgs[1])));
    }
    if (request.namespace === "effect" && request.method === "getByName") {
      var effectByNameArgs = request.args || [];
      var effectByNameComp = adobepyAfterEffectsRequireComp(app.project, effectByNameArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsEffectByName(adobepyAfterEffectsRequireLayer(effectByNameComp, effectByNameArgs[1]), String(effectByNameArgs[2] || "")));
    }
    if (request.namespace === "effect" &&
        (request.method === "addEffect" || request.method === "removeEffect" ||
         request.method === "getParameter" || request.method === "setParameter")) {
      return adobepyResult(request.id, adobepyAfterEffectsEffectRequest(app.project, request.method, request.args || []));
    }
    if (request.namespace === "text" && request.method === "getSourceText") {
      var textArgs = request.args || [];
      var textComp = adobepyAfterEffectsRequireComp(app.project, textArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsSourceText(adobepyAfterEffectsRequireLayer(textComp, textArgs[1])));
    }
    if (request.namespace === "text" && (request.method === "setSourceText" || request.method === "setSourceTextStyle")) {
      var setTextArgs = request.args || [];
      var textPayload = setTextArgs[2] || {};
      var styleOnly = !Object.prototype.hasOwnProperty.call(textPayload, "text");
      // A separate wire name lets the Python facade fail safely against older bridges
      // whose setSourceText implementation interprets a missing text field as empty text.
      if (request.method === "setSourceTextStyle" && !styleOnly) throw new Error("After Effects style-only edits must omit text");
      if (styleOnly) {
        var styleCompId = setTextArgs[0];
        var styleComp = (typeof styleCompId === "number" || typeof styleCompId === "string") && String(styleCompId) !== ""
          ? adobepyAfterEffectsFindItemById(app.project, styleCompId) : null;
        if (!styleComp || adobepyAfterEffectsItemType(styleComp) !== "composition") throw new Error("After Effects stable composition id required");
        return adobepyResult(request.id, adobepyAfterEffectsSetSourceTextStyle(adobepyAfterEffectsRequireLayerById(styleComp, setTextArgs[1]), textPayload));
      }
      var setTextComp = adobepyAfterEffectsRequireComp(app.project, setTextArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsSetSourceText(adobepyAfterEffectsRequireLayer(setTextComp, setTextArgs[1]), textPayload));
    }
    if (request.namespace === "renderQueue" && request.method === "get") {
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(adobepyAfterEffectsRequireRenderQueue(app.project)));
    }
    if (request.namespace === "renderQueue" && request.method === "getItems") {
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueueItems(adobepyAfterEffectsRequireRenderQueue(app.project)));
    }
    if (request.namespace === "renderQueue" && request.method === "getItemByIndex") {
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueueItem(adobepyAfterEffectsFindRenderQueueItem(adobepyAfterEffectsRequireRenderQueue(app.project), (request.args || [])[0]), (request.args || [])[0]));
    }
    if (request.namespace === "renderQueue" && request.method === "addComposition") {
      return adobepyResult(request.id, adobepyAfterEffectsAddCompositionToRenderQueue(app.project, (request.args || [])[0] || {}));
    }
    if (request.namespace === "renderQueue" && request.method === "queueSelectedCompositions") {
      return adobepyResult(request.id, adobepyAfterEffectsQueueSelectedCompositions(app.project, (request.args || [])[0] || {}));
    }
    if (request.namespace === "renderQueue" && request.method === "render") {
      var renderQueue = adobepyAfterEffectsRequireRenderQueue(app.project);
      if (typeof renderQueue.render !== "function") throw new Error("After Effects RenderQueue.render unavailable");
      renderQueue.render();
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(renderQueue));
    }
    if (request.namespace === "renderQueue" && request.method === "pauseRendering") {
      var pauseQueue = adobepyAfterEffectsRequireRenderQueue(app.project);
      if (typeof pauseQueue.pauseRendering !== "function") throw new Error("After Effects RenderQueue.pauseRendering unavailable");
      pauseQueue.pauseRendering(Boolean((request.args || [])[0]));
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(pauseQueue));
    }
    if (request.namespace === "renderQueue" && request.method === "stopRendering") {
      var stopQueue = adobepyAfterEffectsRequireRenderQueue(app.project);
      if (typeof stopQueue.stopRendering !== "function") throw new Error("After Effects RenderQueue.stopRendering unavailable");
      stopQueue.stopRendering();
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(stopQueue));
    }
    if (request.namespace === "renderQueue" && request.method === "showWindow") {
      var showQueue = adobepyAfterEffectsRequireRenderQueue(app.project);
      if (typeof showQueue.showWindow !== "function") throw new Error("After Effects RenderQueue.showWindow unavailable");
      showQueue.showWindow(Boolean((request.args || [])[0]));
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(showQueue));
    }
    if (request.namespace === "renderQueue" && request.method === "queueInAME") {
      var ameQueue = adobepyAfterEffectsRequireRenderQueue(app.project);
      if (typeof ameQueue.queueInAME !== "function") throw new Error("After Effects RenderQueue.queueInAME unavailable");
      ameQueue.queueInAME(Boolean((request.args || [])[0]));
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(ameQueue));
    }
    if (request.namespace === "renderQueue" && request.method === "setQueueNotify") {
      var notifyQueue = adobepyAfterEffectsRequireRenderQueue(app.project);
      notifyQueue.queueNotify = Boolean((request.args || [])[0]);
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueue(notifyQueue));
    }
    if (request.namespace === "renderQueueItem" && request.method === "applyTemplate") {
      var applyRqArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsApplyRenderQueueItemTemplate(adobepyAfterEffectsRequireRenderQueue(app.project), applyRqArgs[0], String(applyRqArgs[1] || "")));
    }
    if (request.namespace === "renderQueueItem" && request.method === "setSettings") {
      var rqSettingsArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsSetRenderQueueItemSettings(adobepyAfterEffectsRequireRenderQueue(app.project), rqSettingsArgs[0], rqSettingsArgs[1] || {}));
    }
    if (request.namespace === "renderQueueItem" && request.method === "setRender") {
      var rqRenderArgs = request.args || [];
      var rqRenderItem = adobepyAfterEffectsRequireRenderQueueItem(adobepyAfterEffectsRequireRenderQueue(app.project), rqRenderArgs[0]);
      rqRenderItem.render = Boolean(rqRenderArgs[1]);
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueueItem(rqRenderItem, rqRenderArgs[0]));
    }
    if (request.namespace === "renderQueueItem" && request.method === "setQueueItemNotify") {
      var rqNotifyArgs = request.args || [];
      var rqNotifyItem = adobepyAfterEffectsRequireRenderQueueItem(adobepyAfterEffectsRequireRenderQueue(app.project), rqNotifyArgs[0]);
      rqNotifyItem.queueItemNotify = Boolean(rqNotifyArgs[1]);
      return adobepyResult(request.id, adobepyAfterEffectsRenderQueueItem(rqNotifyItem, rqNotifyArgs[0]));
    }
    if (request.namespace === "outputModule" && request.method === "getModules") {
      var outputModulesArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsOutputModules(adobepyAfterEffectsRequireRenderQueueItem(adobepyAfterEffectsRequireRenderQueue(app.project), outputModulesArgs[0])));
    }
    if (request.namespace === "outputModule" && request.method === "getByIndex") {
      var outputByIndexArgs = request.args || [];
      var outputByIndexItem = adobepyAfterEffectsRequireRenderQueueItem(adobepyAfterEffectsRequireRenderQueue(app.project), outputByIndexArgs[0]);
      return adobepyResult(request.id, adobepyAfterEffectsOutputModule(adobepyAfterEffectsFindOutputModule(outputByIndexItem, outputByIndexArgs[1]), outputByIndexItem, outputByIndexArgs[0], outputByIndexArgs[1]));
    }
    if (request.namespace === "outputModule" && request.method === "applyTemplate") {
      var outputTemplateArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsApplyOutputModuleTemplate(adobepyAfterEffectsRequireRenderQueue(app.project), outputTemplateArgs[0], outputTemplateArgs[1], String(outputTemplateArgs[2] || "")));
    }
    if (request.namespace === "outputModule" && request.method === "setSettings") {
      var outputSettingsArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsSetOutputModuleSettings(adobepyAfterEffectsRequireRenderQueue(app.project), outputSettingsArgs[0], outputSettingsArgs[1], outputSettingsArgs[2] || {}));
    }
    if (request.namespace === "outputModule" && request.method === "setOutputPath") {
      var outputPathArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsSetOutputModulePath(adobepyAfterEffectsRequireRenderQueue(app.project), outputPathArgs[0], outputPathArgs[1], String(outputPathArgs[2] || "")));
    }
    if (request.namespace === "outputModule" && request.method === "saveAsTemplate") {
      var outputSaveArgs = request.args || [];
      return adobepyResult(request.id, adobepyAfterEffectsSaveOutputModuleTemplate(adobepyAfterEffectsRequireRenderQueue(app.project), outputSaveArgs[0], outputSaveArgs[1], String(outputSaveArgs[2] || "")));
    }
    if (request.namespace === "dom") {
      if (!adobepyDomHasMethod(request.method)) {
        return adobepyError(request.id, -32601, "unsupported method dom." + request.method);
      }
      return adobepyResult(request.id, adobepyDomDispatch(request, adobepyAfterEffectsDomRoots()));
    }
    if (request.namespace === "raw" && request.method === "evalExtendScript") {
      var rawArgs = request.args || [];
      return adobepyResult(request.id, adobepyEvalExtendScript(rawArgs[0], rawArgs.slice(1)));
    }
    return adobepyError(request.id, -32601, "unsupported method " + request.namespace + "." + request.method);
  } catch (error) {
    return adobepyError(
      request.id,
      -32004,
      error && error.message ? error.message : String(error),
      adobepyErrorData(error)
    );
  }
}
adobepyDispatch.__adobepyAeKeyframesA2a = true;
adobepyDispatch.__adobepyAeCompositionA3 = true;
adobepyDispatch.__adobepyAeRendererUndoIsolation = true;

var ADOBEPY_MAX_ERROR_SOURCE_LENGTH = 256;

function adobepyErrorData(error) {
  if (!error || typeof error !== "object") return undefined;
  var data = {};
  var hasField = false;
  if (typeof error.line !== "undefined" && error.line !== null) {
    data.line = error.line;
    hasField = true;
  }
  if (typeof error.fileName === "string" && error.fileName.length > 0) {
    data.fileName = adobepyBasename(error.fileName);
    hasField = true;
  }
  if (typeof error.source === "string" && error.source.length > 0 && error.source.length <= ADOBEPY_MAX_ERROR_SOURCE_LENGTH) {
    data.source = error.source;
    hasField = true;
  }
  return hasField ? data : undefined;
}

function adobepyEvalExtendScript(source, args) {
  return (function () {
    return eval(source);
  }).apply(null, args || []);
}

function adobepyAfterEffectsDomRoots() {
  return { app: app, project: app.project, global: adobepyDomGlobalObject };
}

function adobepyAfterEffectsProject(project) {
  if (!project) return null;
  var file = project.file || null;
  return {
    name: file ? String(file.name || "") : "Untitled Project",
    path: file ? String(file.fsName || file.fullName || "") : null,
    itemCount: Number(project.numItems || 0),
    dirty: adobepyAfterEffectsDirty(project)
  };
}

function adobepyAfterEffectsDirty(project) {
  var dirty = adobepySafeValue(project, "dirty");
  return typeof dirty === "boolean" ? dirty : null;
}

function adobepyAfterEffectsSameFile(a, b) {
  var aPath = adobepySafeValue(a, "fsName");
  var bPath = adobepySafeValue(b, "fsName");
  return typeof aPath === "string" && aPath !== "" && aPath === bPath;
}

function adobepyAfterEffectsSaveProject(project, path) {
  var target = path ? new File(path) : project.file;
  var saved = path ? project.save(target) : project.save();
  var active = app.project;
  var snapshot = adobepyAfterEffectsProject(active);
  if (!snapshot) throw new Error("After Effects project unavailable after save; inspect before retrying");
  var file = active.file;
  snapshot.saveVerified = saved !== false && (!target || adobepyAfterEffectsSameFile(target, file)) &&
    snapshot.dirty === false && adobepySafeValue(file, "exists") === true &&
    typeof adobepySafeValue(file, "length") === "number" && file.length > 0;
  return snapshot;
}

function adobepyAfterEffectsRequireEditProject(expectedPath) {
  var project = app.project;
  if (typeof expectedPath !== "string" || !expectedPath || !project ||
      !adobepyAfterEffectsSameFile(project.file, new File(expectedPath))) {
    throw new Error("After Effects saved project path mismatch; nothing changed");
  }
  return project;
}

function adobepyAfterEffectsRequireEditId(id, label) {
  if ((typeof id !== "number" && typeof id !== "string") || !/^[1-9][0-9]*$/.test(String(id)) ||
      !isFinite(Number(id)) || Number(id) > 9007199254740991) {
    throw new Error("After Effects stable " + label + " id required");
  }
  return id;
}

function adobepyAfterEffectsRequireEditItem(project, id) {
  adobepyAfterEffectsRequireEditId(id, "item");
  var item = adobepyAfterEffectsFindItemById(project, id);
  if (!item) throw new Error("After Effects item unavailable for stable id: " + id);
  return item;
}

function adobepyAfterEffectsSameItem(a, b) {
  if (!a || !b) return false;
  var aId = adobepySafeValue(a, "id");
  var bId = adobepySafeValue(b, "id");
  return a === b || (aId !== null && typeof aId !== "undefined" &&
    bId !== null && typeof bId !== "undefined" && String(aId) === String(bId));
}

function adobepyAfterEffectsEditFields(edit, allowed) {
  if (!edit || typeof edit !== "object" || edit instanceof Array) throw new Error("After Effects edit object required");
  for (var key in edit) {
    if (Object.prototype.hasOwnProperty.call(edit, key) && (key.indexOf("|") >= 0 || allowed.indexOf("|" + key + "|") < 0)) {
      throw new Error("Unsupported After Effects project edit field: " + key);
    }
  }
}

function adobepyAfterEffectsEditBoolean(edit, key, fallback) {
  if (!Object.prototype.hasOwnProperty.call(edit, key)) return fallback;
  if (typeof edit[key] !== "boolean") throw new Error("After Effects " + key + " must be boolean");
  return edit[key];
}

function adobepyAfterEffectsRequireUnused(project, item) {
  var kind = adobepyAfterEffectsItemType(item);
  if (kind === "folder") {
    if (adobepySafeValue(item, "numItems") !== 0) throw new Error("Refusing to remove nonempty After Effects folder");
    return;
  }
  var usedIn = adobepySafeValue(item, "usedIn");
  if ((kind !== "footage" && kind !== "composition") || !usedIn || usedIn.length !== 0) {
    throw new Error("Refusing to remove After Effects item in use or with unknown usage");
  }
  if (kind === "composition") {
    var queue = adobepyAfterEffectsRequireRenderQueue(project);
    var count = adobepySafeValue(queue, "numItems");
    if (typeof count !== "number" || count < 0) throw new Error("After Effects render queue usage unavailable");
    for (var i = 1; i <= count; i += 1) {
      var queuedComp = adobepySafeValue(queue.item(i), "comp");
      if (!queuedComp || adobepyAfterEffectsSameItem(queuedComp, item)) {
        throw new Error("Refusing to remove After Effects queued composition or unknown queue usage");
      }
    }
  }
}

// One typed dispatcher, used for preflight and again immediately before each native edit.
// A single script invocation matters: AE automatically closes an undo group at script end.
function adobepyAfterEffectsProjectEdit(project, edit, apply) {
  var kind = edit && edit.operation;
  var item, target, layer, file, result, sequence, alphabetical, method, parent, limit;
  if (kind === "replaceSource") {
    adobepyAfterEffectsEditFields(edit, "|operation|compositionId|layerId|sourceItemId|fixExpressions|");
    item = adobepyAfterEffectsRequireEditItem(project, edit.compositionId);
    if (adobepyAfterEffectsItemType(item) !== "composition") throw new Error("After Effects composition id required");
    adobepyAfterEffectsRequireEditId(edit.layerId, "layer");
    layer = adobepyAfterEffectsRequireLayerById(item, edit.layerId);
    target = adobepyAfterEffectsRequireEditItem(project, edit.sourceItemId);
    var fix = adobepyAfterEffectsEditBoolean(edit, "fixExpressions", false);
    var sourceKind = adobepyAfterEffectsItemType(target);
    if ((sourceKind !== "footage" && sourceKind !== "composition") || adobepyAfterEffectsSameItem(item, target) ||
        typeof layer.replaceSource !== "function" || !adobepySafeValue(layer, "source") ||
        adobepySafeValue(layer, "locked") !== false || adobepySafeValue(layer, "nullLayer") === true) {
      throw new Error("After Effects unlocked AV layer and imported footage or composition source required");
    }
    if (!apply) return;
    layer.replaceSource(target, fix);
    layer = adobepyAfterEffectsRequireLayerById(item, edit.layerId);
    if (!adobepyAfterEffectsSameItem(adobepySafeValue(layer, "source"), target)) {
      throw new Error("After Effects replaceSource readback not confirmed");
    }
    return adobepyAfterEffectsLayer(layer, item);
  }
  if (kind === "rename") adobepyAfterEffectsEditFields(edit, "|operation|itemId|name|");
  else if (kind === "move") adobepyAfterEffectsEditFields(edit, "|operation|itemId|parentFolderId|");
  else if (kind === "remove") adobepyAfterEffectsEditFields(edit, "|operation|itemId|");
  else if (kind === "replaceFootage") adobepyAfterEffectsEditFields(edit, "|operation|itemId|path|sequence|forceAlphabetical|");
  else throw new Error("Unsupported After Effects project edit operation");
  item = adobepyAfterEffectsRequireEditItem(project, edit.itemId);
  if (kind === "rename") {
    if (typeof edit.name !== "string" || !/\S/.test(edit.name) || edit.name.length > 512) {
      throw new Error("After Effects item name required");
    }
    if (!apply) return;
    item.name = edit.name;
    if (item.name !== edit.name) throw new Error("After Effects rename readback not confirmed");
  } else if (kind === "move") {
    target = edit.parentFolderId === null ? project.rootFolder : adobepyAfterEffectsRequireEditItem(project, edit.parentFolderId);
    if (!target || adobepyAfterEffectsItemType(target) !== "folder") throw new Error("After Effects destination folder required");
    // Walking the destination's ancestry rejects moving a folder into itself/its descendants.
    if (adobepyAfterEffectsItemType(item) === "folder") {
      parent = target;
      limit = project.numItems + 1;
      while (parent && !adobepyAfterEffectsSameItem(parent, project.rootFolder) && limit > 0) {
        if (adobepyAfterEffectsSameItem(parent, item)) throw new Error("After Effects folder move would create a cycle");
        parent = adobepySafeValue(parent, "parentFolder");
        limit -= 1;
      }
      if (!adobepyAfterEffectsSameItem(parent, project.rootFolder)) throw new Error("After Effects folder ancestry unavailable");
    }
    if (!apply) return;
    item.parentFolder = target;
    if (!adobepyAfterEffectsSameItem(item.parentFolder, target)) throw new Error("After Effects folder move readback not confirmed");
  } else if (kind === "remove") {
    adobepyAfterEffectsRequireUnused(project, item);
    if (typeof item.remove !== "function") throw new Error("After Effects Item.remove unavailable");
    if (!apply) return;
    var count = project.numItems;
    item.remove();
    if (adobepyAfterEffectsFindItemById(project, edit.itemId) || project.numItems !== count - 1) {
      throw new Error("After Effects item removal readback not confirmed");
    }
    return {id: edit.itemId, removed: true};
  } else {
    sequence = adobepyAfterEffectsEditBoolean(edit, "sequence", false);
    alphabetical = adobepyAfterEffectsEditBoolean(edit, "forceAlphabetical", false);
    if (alphabetical && !sequence) throw new Error("After Effects forceAlphabetical requires sequence");
    var oldFile = adobepySafeValue(item, "file");
    var oldPath = adobepySafeValue(oldFile, "fsName");
    if (!oldPath && adobepySafeValue(item, "footageMissing") === true) {
      oldPath = adobepySafeValue(adobepySafeValue(item, "mainSource"), "missingFootagePath");
    }
    if (adobepyAfterEffectsItemType(item) !== "footage" || typeof oldPath !== "string" || !oldPath ||
        typeof edit.path !== "string" || !/\S/.test(edit.path)) throw new Error("After Effects file-backed footage and replacement path required");
    file = new File(edit.path);
    if (file.exists !== true) throw new Error("After Effects replacement file unavailable");
    if (/\.(psd|psb|ai)$/i.test(oldPath) || /\.(psd|psb|ai)$/i.test(String(file.fsName))) {
      throw new Error("For layered PSD/PSB/AI sources, import layers separately and use replaceSource by stable source id");
    }
    method = sequence ? "replaceWithSequence" : "replace";
    if (typeof item[method] !== "function") throw new Error("After Effects " + method + " unavailable");
    if (!apply) return;
    if (sequence) item.replaceWithSequence(file, alphabetical);
    else item.replace(file);
    result = adobepyAfterEffectsRequireEditItem(project, edit.itemId);
    if (!adobepyAfterEffectsSameFile(adobepySafeValue(result, "file"), file) ||
        adobepySafeValue(result, "footageMissing") !== false ||
        (sequence && adobepySafeValue(adobepySafeValue(result, "mainSource"), "isStill") !== false)) {
      throw new Error("After Effects footage replacement readback not confirmed");
    }
  }
  return adobepyAfterEffectsItem(adobepyAfterEffectsRequireEditItem(project, edit.itemId), project);
}

function adobepyAfterEffectsEditItems(options) {
  adobepyAfterEffectsEditFields(options, "|expectedProjectPath|undoName|edits|");
  var project = adobepyAfterEffectsRequireEditProject(options.expectedProjectPath);
  var edits = options.edits;
  if (!(edits instanceof Array) || edits.length < 1 || edits.length > 100 ||
      typeof options.undoName !== "string" || !/\S/.test(options.undoName) || options.undoName.length > 128) {
    throw new Error("After Effects 1-100 project edits and undo name required");
  }
  if (typeof app.beginUndoGroup !== "function" || typeof app.endUndoGroup !== "function") {
    throw new Error("After Effects undo groups unavailable");
  }
  var removed = {};
  for (var i = 0; i < edits.length; i += 1) {
    var edit = edits[i];
    adobepyAfterEffectsProjectEdit(project, edit, false);
    // Preflight sees the original project. Layer IDs are separate from project item IDs.
    var itemIds = [edit.itemId, edit.parentFolderId, edit.compositionId, edit.sourceItemId];
    for (var k = 0; k < itemIds.length; k += 1) {
      var id = itemIds[k];
      if (id !== null && typeof id !== "undefined" && Object.prototype.hasOwnProperty.call(removed, String(id))) {
        throw new Error("After Effects project item removed earlier in this batch: " + id);
      }
    }
    if (edit.operation === "remove") removed[String(edit.itemId)] = true;
  }
  var results = [], failure = null, closeFailure = null;
  app.beginUndoGroup(options.undoName);
  try {
    for (var j = 0; j < edits.length; j += 1) {
      project = adobepyAfterEffectsRequireEditProject(options.expectedProjectPath);
      results.push(adobepyAfterEffectsProjectEdit(project, edits[j], true));
    }
  } catch (error) {
    failure = String(error && error.message ? error.message : error);
  } finally {
    try { app.endUndoGroup(); } catch (closeError) {
      closeFailure = String(closeError && closeError.message ? closeError.message : closeError);
    }
  }
  if (results.length !== edits.length || closeFailure !== null) {
    throw new Error("After Effects project edits incomplete (" + results.length +
      " confirmed of " + edits.length + "); edits may remain; inspect before undoing or retrying" +
      (failure !== null ? "; " + failure : "") +
      (closeFailure !== null ? "; endUndoGroup failed: " + closeFailure : ""));
  }
  return {results: results, undoGroupClosed: true, project: adobepyAfterEffectsProject(project)};
}

function adobepyAfterEffectsImportFile(project, options) {
  if (!project) throw new Error("After Effects project unavailable");
  var path = String(options.path || "");
  if (!path) throw new Error("After Effects import path required");
  var importOptions = new ImportOptions(new File(path));
  if (typeof options.sequence !== "undefined") importOptions.sequence = Boolean(options.sequence);
  if (typeof options.forceAlphabetical !== "undefined") importOptions.forceAlphabetical = Boolean(options.forceAlphabetical);
  return adobepyAfterEffectsItem(project.importFile(importOptions), project);
}

function adobepyAfterEffectsCreateComposition(project, options) {
  if (!project || !project.items) throw new Error("After Effects project unavailable");
  var name = String(options.name || "Composition");
  var comp = project.items.addComp(
    name,
    Number(options.width || 1920),
    Number(options.height || 1080),
    Number(options.pixelAspect || 1),
    Number(options.duration || 10),
    Number(options.frameRate || 30)
  );
  return adobepyAfterEffectsItem(comp, project);
}


function adobepyAfterEffectsA3Options(options, allowed) {
  adobepyAfterEffectsEditFields(options, allowed);
  var project = adobepyAfterEffectsRequireEditProject(options.expectedProjectPath);
  if (typeof options.undoName !== "string" || !/\S/.test(options.undoName) || options.undoName.length > 128) {
    throw new Error("After Effects undoName required");
  }
  if (typeof app.beginUndoGroup !== "function" || typeof app.endUndoGroup !== "function") {
    throw new Error("After Effects undo groups unavailable");
  }
  return project;
}

function adobepyAfterEffectsA3Name(name) {
  if (typeof name !== "string" || !/\S/.test(name) || name.length > 512) {
    throw new Error("After Effects non-empty name (at most 512 characters) required");
  }
  return name;
}

function adobepyAfterEffectsA3Comp(project, id) {
  var comp = adobepyAfterEffectsRequireEditItem(project, id);
  if (adobepyAfterEffectsItemType(comp) !== "composition") throw new Error("After Effects composition id required");
  return comp;
}

// Each operation is a single script and undo group, never a rollback promise.
function adobepyAfterEffectsA3Undo(options, write) {
  var result, failure = null, closeFailure = null;
  app.beginUndoGroup(options.undoName);
  try {
    result = write();
    adobepyAfterEffectsRequireEditProject(options.expectedProjectPath);
  } catch (error) {
    failure = String(error && error.message ? error.message : error);
  } finally {
    try { app.endUndoGroup(); } catch (closeError) {
      closeFailure = String(closeError && closeError.message ? closeError.message : closeError);
    }
  }
  if (failure !== null || closeFailure !== null || !result) {
    throw new Error("After Effects edit outcome unconfirmed; edits may remain; inspect before undoing or retrying" +
      (failure !== null ? "; " + failure : "") +
      (closeFailure !== null ? "; endUndoGroup failed: " + closeFailure : ""));
  }
  result.undoGroupClosed = true;
  return result;
}

function adobepyAfterEffectsA3Count(object, key) {
  var count = adobepySafeValue(object, key);
  if (typeof count !== "number" || !isFinite(count) || count < 0 || Math.floor(count) !== count) {
    throw new Error("After Effects " + key + " unavailable");
  }
  return count;
}

function adobepyAfterEffectsA3ItemIds(project) {
  var ids = {}, count = adobepyAfterEffectsA3Count(project, "numItems");
  for (var i = 1; i <= count; i += 1) {
    var id = String(adobepyAfterEffectsRequireEditId(adobepySafeValue(project.item(i), "id"), "item"));
    if (Object.prototype.hasOwnProperty.call(ids, id)) throw new Error("Duplicate After Effects item ID");
    ids[id] = true;
  }
  return ids;
}

function adobepyAfterEffectsA3NewItem(project, returned, prior, kind) {
  var id = adobepyAfterEffectsRequireEditId(adobepySafeValue(returned, "id"), "new item");
  if (Object.prototype.hasOwnProperty.call(prior, String(id))) throw new Error("After Effects new item ID is not new");
  var now = adobepyAfterEffectsA3ItemIds(project);
  for (var key in prior) {
    if (Object.prototype.hasOwnProperty.call(prior, key) && !Object.prototype.hasOwnProperty.call(now, key)) {
      throw new Error("After Effects existing item disappeared during native edit");
    }
  }
  var item = adobepyAfterEffectsRequireEditItem(project, id);
  if (adobepyAfterEffectsItemType(item) !== kind) throw new Error("After Effects new " + kind + " readback not confirmed");
  return item;
}

function adobepyAfterEffectsCreateFolder(options) {
  var project = adobepyAfterEffectsA3Options(options, "|expectedProjectPath|undoName|name|parentFolderId|");
  var name = adobepyAfterEffectsA3Name(options.name);
  var isRoot = options.parentFolderId === null || typeof options.parentFolderId === "undefined";
  var parent = isRoot ? project.rootFolder : adobepyAfterEffectsRequireEditItem(project, options.parentFolderId);
  if (!parent || adobepyAfterEffectsItemType(parent) !== "folder") throw new Error("After Effects parent folder required");
  var parentId = adobepySafeValue(parent, "id");
  if (!(isRoot && parentId === 0)) adobepyAfterEffectsRequireEditId(parentId, "parent folder");
  var items = isRoot ? project.items : parent.items;
  if (!items || typeof items.addFolder !== "function") throw new Error("After Effects addFolder unavailable");
  var prior = adobepyAfterEffectsA3ItemIds(project);
  return adobepyAfterEffectsA3Undo(options, function () {
    var created = adobepyAfterEffectsA3NewItem(project, items.addFolder(name), prior, "folder");
    if (adobepySafeValue(created, "name") !== name ||
        String(adobepySafeValue(adobepySafeValue(created, "parentFolder"), "id")) !== String(parentId)) {
      throw new Error("After Effects folder name or parent readback not confirmed");
    }
    return adobepyAfterEffectsItem(created, project);
  });
}

function adobepyAfterEffectsA3LayerSnapshot(comp) {
  var layers = [], seen = {}, count = adobepyAfterEffectsA3Count(comp, "numLayers");
  for (var i = 1; i <= count; i += 1) {
    var layer = comp.layer(i), id = adobepyAfterEffectsRequireEditId(adobepySafeValue(layer, "id"), "layer");
    if (Object.prototype.hasOwnProperty.call(seen, String(id))) throw new Error("Duplicate After Effects layer ID");
    seen[String(id)] = true;
    var kind = adobepyAfterEffectsLayerClassName(layer);
    var noSource = kind === "CameraLayer" || kind === "LightLayer" || kind === "TextLayer" || kind === "ShapeLayer";
    var source = undefined;
    try { source = layer.source; } catch (error) {
      if (!noSource) throw new Error("After Effects layer source unavailable for stable id: " + id);
    }
    if (noSource) {
      // These native layer classes do not have a source AVItem. In particular,
      // CameraLayer/LightLayer need not expose the AVLayer.source property.
      // Their class and name are the limited identity evidence used here.
      var name = adobepySafeValue(layer, "name");
      if ((source !== null && typeof source !== "undefined") || typeof name !== "string") {
        throw new Error("After Effects source-less layer identity unavailable for stable id: " + id);
      }
      layers.push({id: id, index: i, sourceId: null, sourceLessKind: kind, name: name});
    } else {
      // Unknown is not source-less. An AV layer with a missing or throwing
      // source getter cannot support a verified copy or precomposition.
      if (typeof source === "undefined" || source === null) {
        throw new Error("After Effects layer source unavailable for stable id: " + id);
      }
      layers.push({id: id, index: i, sourceId: adobepyAfterEffectsRequireEditId(adobepySafeValue(source, "id"), "source")});
    }
  }
  return layers;
}

// The native operation may assign a new layer ID; match the observable source
// identity (or a known source-less class and name), never the old layer ID.
function adobepyAfterEffectsA3SameLayerSource(a, b) {
  return a.sourceId === b.sourceId && (a.sourceId !== null ||
    (a.sourceLessKind === b.sourceLessKind && a.name === b.name));
}

function adobepyAfterEffectsDuplicateComp(compId, options) {
  var project = adobepyAfterEffectsA3Options(options, "|expectedProjectPath|undoName|newName|");
  var comp = adobepyAfterEffectsA3Comp(project, compId);
  var name = Object.prototype.hasOwnProperty.call(options, "newName") ? adobepyAfterEffectsA3Name(options.newName) : undefined;
  if (typeof comp.duplicate !== "function") throw new Error("After Effects composition duplicate unavailable");
  var prior = adobepyAfterEffectsA3ItemIds(project), original = adobepyAfterEffectsA3LayerSnapshot(comp);
  return adobepyAfterEffectsA3Undo(options, function () {
    var duplicate = adobepyAfterEffectsA3NewItem(project, comp.duplicate(), prior, "composition");
    if (typeof name !== "undefined") duplicate.name = name;
    duplicate = adobepyAfterEffectsA3Comp(project, duplicate.id);
    var copied = adobepyAfterEffectsA3LayerSnapshot(duplicate), current = adobepyAfterEffectsA3LayerSnapshot(comp);
    if (copied.length !== original.length || current.length !== original.length ||
        (typeof name !== "undefined" && duplicate.name !== name)) throw new Error("After Effects duplicate readback not confirmed");
    for (var i = 0; i < original.length; i += 1) {
      if (String(current[i].id) !== String(original[i].id) ||
          !adobepyAfterEffectsA3SameLayerSource(current[i], original[i]) ||
          !adobepyAfterEffectsA3SameLayerSource(copied[i], original[i])) throw new Error("After Effects duplicate source/layer readback not confirmed");
    }
    return adobepyAfterEffectsItem(duplicate, project);
  });
}

function adobepyAfterEffectsA3Number(value, label, minimum, maximum, integer) {
  if (typeof value !== "number" || !isFinite(value) || value < minimum || value > maximum ||
      (integer && Math.floor(value) !== value)) throw new Error("Invalid After Effects setting " + label);
  return value;
}

function adobepyAfterEffectsA3Renderer(comp, requested) {
  var available = adobepyAfterEffectsA3RenderersOrNull(adobepySafeValue(comp, "renderers"));
  if (!adobepyAfterEffectsIsArray(available)) throw new Error("After Effects renderers unavailable");
  var known = {};
  for (var i = 0; i < available.length; i += 1) {
    if (typeof available[i] !== "string") throw new Error("After Effects renderer list unavailable");
    known[available[i]] = true;
  }
  // AE briefly used a different match-name family for the same renderers.
  // "ADBE Advanced 3d" is ambiguous unless the family is independently known.
  var modern = known["ADBE Classic 3d"] === true || known["ADBE Cinema 4d"] === true;
  var legacy = known["ADBE Calder"] === true || known["ADBE Ernst"] === true;
  if (modern && legacy) throw new Error("Ambiguous After Effects renderer match-name family");
  var match = null;
  if (requested === "classic3d") match = modern ? "ADBE Classic 3d" : legacy ? "ADBE Advanced 3d" : null;
  if (requested === "advanced3d") match = modern ? "ADBE Advanced 3d" : legacy ? "ADBE Calder" : null;
  if (requested === "cinema4d") match = modern ? "ADBE Cinema 4d" : legacy ? "ADBE Ernst" : null;
  if (!match || known[match] !== true) throw new Error("Unsupported or ambiguous After Effects renderer: " + requested);
  return match;
}

function adobepyAfterEffectsA3RenderersOrNull(available) {
  if (!adobepyAfterEffectsIsArray(available)) return null;
  var result = [];
  for (var i = 0; i < available.length; i += 1) {
    if (typeof available[i] !== "string") return null;
    result.push(available[i]);
  }
  return result;
}

function adobepyAfterEffectsA3ColorOrNull(color) {
  if (!adobepyAfterEffectsIsArray(color) || color.length !== 3) return null;
  for (var i = 0; i < 3; i += 1) {
    if (typeof color[i] !== "number" || !isFinite(color[i]) || color[i] < 0 || color[i] > 1) return null;
  }
  return [color[0], color[1], color[2]];
}

function adobepyAfterEffectsA3Equal(actual, wanted) {
  if (typeof wanted === "number") {
    return typeof actual === "number" && isFinite(actual) && Math.abs(actual - wanted) <= 0.000001;
  }
  if (adobepyAfterEffectsIsArray(wanted)) {
    if (!adobepyAfterEffectsIsArray(actual) || actual.length !== wanted.length) return false;
    for (var i = 0; i < wanted.length; i += 1) {
      if (!adobepyAfterEffectsA3Equal(actual[i], wanted[i])) return false;
    }
    return true;
  }
  return actual === wanted;
}

// Exact equality decides whether a requested setting may be a write in a
// renderer-changing transaction. Readback tolerance is not a no-write proof.
function adobepyAfterEffectsA3SameSetting(actual, wanted) {
  if (adobepyAfterEffectsIsArray(wanted)) {
    if (!adobepyAfterEffectsIsArray(actual) || actual.length !== wanted.length) return false;
    for (var i = 0; i < wanted.length; i += 1) {
      if (!adobepyAfterEffectsA3SameSetting(actual[i], wanted[i])) return false;
    }
    return true;
  }
  return actual === wanted;
}

function adobepyAfterEffectsUpdateCompSettings(compId, settings, options) {
  var project = adobepyAfterEffectsA3Options(options, "|expectedProjectPath|undoName|");
  var comp = adobepyAfterEffectsA3Comp(project, compId);
  adobepyAfterEffectsEditFields(settings, "|name|width|height|duration|frameRate|pixelAspect|bgColor|workAreaStart|workAreaDuration|displayStartTime|motionBlur|shutterAngle|renderer|");
  var plan = {}, currentSettings = {}, size = 0, oldTiming = {}, timing = false;
  var numeric = {width:[1,30000,true],height:[1,30000,true],duration:[0,10800,false],
    frameRate:[1,99,false],pixelAspect:[0.01,100,false],workAreaStart:[0,10800,false],
    workAreaDuration:[0,10800,false],shutterAngle:[0,720,true]};
  for (var key in settings) {
    if (!Object.prototype.hasOwnProperty.call(settings, key)) continue;
    var value = settings[key];
    var current = adobepySafeValue(comp, key);
    if (typeof current === "undefined" || current === null) throw new Error("After Effects setting unavailable: " + key);
    currentSettings[key] = current;
    if (Object.prototype.hasOwnProperty.call(numeric, key)) {
      value = adobepyAfterEffectsA3Number(value, key, numeric[key][0], numeric[key][1], numeric[key][2]);
    } else if (key === "name") value = adobepyAfterEffectsA3Name(value);
    else if (key === "motionBlur") value = adobepyAfterEffectsEditBoolean(settings, key, false);
    else if (key === "bgColor") {
      if (!adobepyAfterEffectsIsArray(value) || value.length !== 3) throw new Error("Invalid After Effects setting bgColor");
      for (var c = 0; c < 3; c += 1) adobepyAfterEffectsA3Number(value[c], key, 0, 1, false);
    } else if (key === "displayStartTime") {
      var version = /^(\d+)\.(\d+)/.exec(String(app.version || ""));
      var min = version && (Number(version[1]) > 17 || (Number(version[1]) === 17 && Number(version[2]) >= 1)) ? -10800 : 0;
      value = adobepyAfterEffectsA3Number(value, key, min, 86339, false);
    } else if (key === "renderer") value = adobepyAfterEffectsA3Renderer(comp, value);
    if (key === "duration" || key === "frameRate" || key === "workAreaStart" || key === "workAreaDuration") timing = true;
    plan[key] = value;
    size += 1;
  }
  if (!size) throw new Error("After Effects settings must not be empty");

  // Validate the final combination using the current omitted values, before the
  // undo group. Resize the work area in a valid order before shortening a comp.
  if (timing) {
    var timeKeys = ["duration","workAreaStart","workAreaDuration"];
    for (var t = 0; t < timeKeys.length; t += 1) {
      var timeKey = timeKeys[t];
      oldTiming[timeKey] = adobepyAfterEffectsA3Number(adobepySafeValue(comp, timeKey), timeKey, 0, 10800, false);
      currentSettings[timeKey] = oldTiming[timeKey];
      if (!Object.prototype.hasOwnProperty.call(plan, timeKey)) plan[timeKey] = oldTiming[timeKey];
    }
    if (plan.workAreaStart + plan.workAreaDuration > plan.duration + 0.000001) {
      throw new Error("Invalid After Effects workAreaStart/workAreaDuration for final duration");
    }
    if (oldTiming.workAreaStart + oldTiming.workAreaDuration > oldTiming.duration + 0.000001) {
      throw new Error("Current After Effects work area unavailable or inconsistent");
    }
  }
  // AE 25.6.4 can fail its native Undo when a renderer change shares an
  // Undo group with other composition mutations. The native single-renderer
  // and separate ordinary-setting groups are safe in the witnessed case.
  // Preflight the entire final plan, including coupled timing defaults.
  var rendererChanges = Object.prototype.hasOwnProperty.call(plan, "renderer") &&
    !adobepyAfterEffectsA3SameSetting(currentSettings.renderer, plan.renderer);
  if (rendererChanges) {
    for (var setting in plan) {
      if (Object.prototype.hasOwnProperty.call(plan, setting) && setting !== "renderer" &&
          !adobepyAfterEffectsA3SameSetting(currentSettings[setting], plan[setting])) {
        throw new Error("Invalid After Effects setting combination: changing renderer requires a separate updateSettings call from other setting changes");
      }
    }
  }
  return adobepyAfterEffectsA3Undo(options, function () {
    if (rendererChanges) {
      // Never write non-renderer fields in this group, even if the renderer
      // setter has a native side effect. The planned fields must still read back.
      comp.renderer = plan.renderer;
    } else {
      // A same-valued renderer request must never invoke its setter in an
      // ordinary-settings group, even if a native setter has a side effect.
      var ordinary = ["name","width","height","pixelAspect","bgColor","motionBlur","shutterAngle","frameRate","displayStartTime"];
      for (var j = 0; j < ordinary.length; j += 1) {
        var field = ordinary[j];
        if (Object.prototype.hasOwnProperty.call(plan, field) && !adobepyAfterEffectsA3Equal(comp[field], plan[field])) comp[field] = plan[field];
      }
      if (timing) {
        if (plan.duration > comp.duration) comp.duration = plan.duration;
        // Move start earlier first; when moving it later, shorten the duration
        // first if necessary. Both orders keep the intermediate range valid.
        if (plan.workAreaStart > comp.workAreaStart && comp.workAreaDuration > plan.workAreaDuration) comp.workAreaDuration = plan.workAreaDuration;
        if (!adobepyAfterEffectsA3Equal(comp.workAreaStart, plan.workAreaStart)) comp.workAreaStart = plan.workAreaStart;
        if (!adobepyAfterEffectsA3Equal(comp.workAreaDuration, plan.workAreaDuration)) comp.workAreaDuration = plan.workAreaDuration;
        if (!adobepyAfterEffectsA3Equal(comp.duration, plan.duration)) comp.duration = plan.duration;
      }
    }
    var updated = adobepyAfterEffectsA3Comp(project, compId);
    for (var k in plan) {
      if (Object.prototype.hasOwnProperty.call(plan, k) && !adobepyAfterEffectsA3Equal(adobepySafeValue(updated, k), plan[k])) {
        throw new Error("After Effects setting readback not confirmed: " + k);
      }
    }
    return adobepyAfterEffectsItem(updated, project);
  });
}

function adobepyAfterEffectsPrecompose(compId, layerIds, name, options) {
  var project = adobepyAfterEffectsA3Options(options, "|expectedProjectPath|undoName|moveAllAttributes|");
  var comp = adobepyAfterEffectsA3Comp(project, compId);
  adobepyAfterEffectsA3Name(name);
  if (!adobepyAfterEffectsEditBoolean(options, "moveAllAttributes", true)) throw new Error("After Effects moveAllAttributes must be true");
  if (!adobepyAfterEffectsIsArray(layerIds) || !layerIds.length) throw new Error("After Effects nonempty layerIds required");
  if (!comp.layers || typeof comp.layers.precompose !== "function") throw new Error("After Effects precompose unavailable");
  var wanted = {}, indices = [], original = adobepyAfterEffectsA3LayerSnapshot(comp), selected = [], remaining = [];
  for (var i = 0; i < layerIds.length; i += 1) {
    var id = String(adobepyAfterEffectsRequireEditId(layerIds[i], "layer"));
    if (Object.prototype.hasOwnProperty.call(wanted, id)) throw new Error("Duplicate After Effects layer ID in precompose");
    wanted[id] = true;
  }
  // Resolve position from the parent comp now, never from a cached proxy index.
  for (var j = 0; j < original.length; j += 1) {
    var row = original[j];
    if (Object.prototype.hasOwnProperty.call(wanted, String(row.id))) {
      if (adobepySafeValue(comp.layer(row.index), "locked") !== false) throw new Error("After Effects locked or unknown-lock layer");
      indices.push(row.index);
      selected.push(row);
    } else remaining.push(row);
  }
  if (indices.length !== layerIds.length) throw new Error("After Effects layer not found by stable ID in parent composition");
  var prior = adobepyAfterEffectsA3ItemIds(project);
  return adobepyAfterEffectsA3Undo(options, function () {
    var nested = adobepyAfterEffectsA3NewItem(project, comp.layers.precompose(indices, name, true), prior, "composition");
    if (nested.name !== name || adobepyAfterEffectsA3Count(nested, "numLayers") !== indices.length) {
      throw new Error("After Effects precomposition readback not confirmed");
    }
    // Verify the selected layers moved into the child in the original stack
    // order. Count and a valid parent replacement alone do not prove this.
    var moved = adobepyAfterEffectsA3LayerSnapshot(nested);
    if (moved.length !== selected.length) throw new Error("After Effects precomposition child layer count readback not confirmed");
    for (var m = 0; m < selected.length; m += 1) {
      if (!adobepyAfterEffectsA3SameLayerSource(moved[m], selected[m])) {
        throw new Error("After Effects precomposition child layer source readback not confirmed");
      }
    }
    var parent = adobepyAfterEffectsA3Comp(project, compId), current = adobepyAfterEffectsA3LayerSnapshot(parent);
    if (current.length !== remaining.length + 1) throw new Error("After Effects parent layer count readback not confirmed");
    var replacement = null, rest = 0;
    for (var k = 0; k < current.length; k += 1) {
      var after = current[k];
      if (String(after.sourceId) === String(nested.id)) {
        if (replacement) throw new Error("After Effects replacement layer ambiguous");
        replacement = parent.layer(after.index);
      } else {
        if (rest >= remaining.length || String(after.id) !== String(remaining[rest].id) ||
            !adobepyAfterEffectsA3SameLayerSource(after, remaining[rest])) throw new Error("After Effects unselected layers changed");
        rest += 1;
      }
    }
    if (!replacement || rest !== remaining.length) throw new Error("After Effects replacement layer readback not confirmed");
    var parentLayer = adobepyAfterEffectsLayer(replacement, parent);
    if (!parentLayer || String(parentLayer.sourceId) !== String(nested.id)) {
      throw new Error("After Effects replacement layer source readback not confirmed");
    }
    return {composition: adobepyAfterEffectsItem(nested, project),
      parentCompositionId: parent.id, parentLayer: parentLayer};
  });
}

function adobepyAfterEffectsCreateTextLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var layer = comp.layers.addText(String(options.text || ""));
  if (options.name) layer.name = String(options.name);
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsCreateSolidLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var color = options.color || [0, 0, 0];
  var layer = comp.layers.addSolid(
    color,
    String(options.name || "Solid"),
    Number(options.width || comp.width),
    Number(options.height || comp.height),
    Number(options.pixelAspect || 1),
    Number(options.duration || comp.duration)
  );
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsCreateFootageLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var item = adobepyAfterEffectsFindItemById(project, options.item);
  if (!item) throw new Error("After Effects footage item unavailable");
  var layer = typeof options.duration === "number" ? comp.layers.add(item, options.duration) : comp.layers.add(item);
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsLayerOptionsArg(request) {
  var args = (request && request.args) || [];
  var options = args[1];
  return typeof options === "undefined" || options === null ? {} : options;
}

function adobepyAfterEffectsLayerOptions(options, label) {
  if (!options || typeof options !== "object" || adobepyAfterEffectsIsArray(options)) {
    throw new Error("After Effects " + label + " options must be an object");
  }
  return options;
}

function adobepyAfterEffectsOptionalLayerName(options) {
  var candidate = adobepySafeValue(options, "name");
  if (typeof candidate === "undefined" || candidate === null) return undefined;
  if (typeof candidate !== "string" || !candidate) {
    throw new Error("Invalid layer name: expected a non-empty string");
  }
  return candidate;
}

function adobepyAfterEffectsAssignLayerName(layer, name) {
  if (typeof name === "undefined") return;
  try {
    layer.name = name;
  } catch (error) {
    throw new Error("Failed to set After Effects layer name: " + (error && error.message ? error.message : String(error)));
  }
  if (String(adobepySafeValue(layer, "name") || "") !== name) {
    throw new Error("After Effects layer name readback mismatch: expected " + name);
  }
}

function adobepyAfterEffectsCenterPoint(comp, options) {
  var raw = adobepySafeValue(options, "centerPoint");
  if (typeof raw === "undefined" || raw === null) {
    return [Number(comp.width) / 2, Number(comp.height) / 2];
  }
  if (!adobepyAfterEffectsIsArray(raw) || raw.length !== 2) {
    throw new Error("Invalid centerPoint: expected [x, y]");
  }
  return [
    adobepyAfterEffectsFiniteNumber(raw[0], "centerPoint[0]"),
    adobepyAfterEffectsFiniteNumber(raw[1], "centerPoint[1]")
  ];
}

function adobepyAfterEffectsCreateNullLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  options = adobepyAfterEffectsLayerOptions(options, "createNull");
  var name = adobepyAfterEffectsOptionalLayerName(options);
  var duration = adobepySafeValue(options, "duration");
  if (typeof duration !== "undefined" && duration !== null) {
    duration = adobepyAfterEffectsFiniteNumber(duration, "duration");
    if (duration <= 0) throw new Error("Invalid duration for After Effects null layer: " + duration);
  } else {
    duration = undefined;
  }
  if (!comp.layers || typeof comp.layers.addNull !== "function") {
    throw new Error("After Effects LayerCollection.addNull unavailable");
  }
  var layer = typeof duration === "undefined" ? comp.layers.addNull() : comp.layers.addNull(duration);
  if (!layer) throw new Error("After Effects LayerCollection.addNull returned no layer");
  adobepyAfterEffectsAssignLayerName(layer, name);
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsCreateCameraLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  options = adobepyAfterEffectsLayerOptions(options, "createCamera");
  var name = adobepyAfterEffectsOptionalLayerName(options);
  if (typeof name === "undefined") name = "Camera";
  var centerPoint = adobepyAfterEffectsCenterPoint(comp, options);
  if (!comp.layers || typeof comp.layers.addCamera !== "function") {
    throw new Error("After Effects LayerCollection.addCamera unavailable");
  }
  var layer = comp.layers.addCamera(name, centerPoint);
  if (!layer) throw new Error("After Effects LayerCollection.addCamera returned no layer");
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsCreateLightLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  options = adobepyAfterEffectsLayerOptions(options, "createLight");
  var name = adobepyAfterEffectsOptionalLayerName(options);
  if (typeof name === "undefined") name = "Light";
  var centerPoint = adobepyAfterEffectsCenterPoint(comp, options);
  if (!comp.layers || typeof comp.layers.addLight !== "function") {
    throw new Error("After Effects LayerCollection.addLight unavailable");
  }
  var layer = comp.layers.addLight(name, centerPoint);
  if (!layer) throw new Error("After Effects LayerCollection.addLight returned no layer");
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsCreateShapeLayer(project, compKey, options) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  options = adobepyAfterEffectsLayerOptions(options, "createShape");
  var name = adobepyAfterEffectsOptionalLayerName(options);
  if (!comp.layers || typeof comp.layers.addShape !== "function") {
    throw new Error("After Effects LayerCollection.addShape unavailable");
  }
  var layer = comp.layers.addShape();
  if (!layer) throw new Error("After Effects LayerCollection.addShape returned no layer");
  adobepyAfterEffectsAssignLayerName(layer, name);
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsSameLayer(first, second) {
  if (first === second) return true;
  var firstId = adobepySafeValue(first, "id");
  var secondId = adobepySafeValue(second, "id");
  return typeof firstId !== "undefined" && firstId !== null && String(firstId) === String(secondId);
}

function adobepyAfterEffectsSetLayerProperty(layer, name, value, applied) {
  try {
    layer[name] = value;
  } catch (error) {
    var message = "Failed to set After Effects layer property " + name + ": " + (error && error.message ? error.message : String(error));
    if (applied && applied.length) message += " (already applied: " + applied.join(", ") + ")";
    throw new Error(message);
  }
  if (applied) applied.push(name);
}

function adobepyAfterEffectsLayerWriteVerificationError(detail, applied) {
  var names = applied && applied.length ? applied.join(", ") : "none";
  return new Error(
    detail +
    " (already applied: " + names + "). Some properties may already have taken effect; re-query the layer by its stable id to inspect its current state before retrying."
  );
}

function adobepyAfterEffectsUpdateLayer(project, compKey, layerKey, values) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var layer = adobepyAfterEffectsRequireLayerById(comp, layerKey);
  if (!values || typeof values !== "object" || adobepyAfterEffectsIsArray(values)) {
    throw new Error("After Effects layer property updates must be an object");
  }
  var aliases = {
    threeDLayer: "threeDLayer",
    three_d_layer: "threeDLayer",
    parent: "parent",
    inPoint: "inPoint",
    in_point: "inPoint",
    outPoint: "outPoint",
    out_point: "outPoint",
    startTime: "startTime",
    start_time: "startTime",
    enabled: "enabled",
    locked: "locked"
  };
  var updates = {};
  var has = {};
  for (var rawName in values) {
    if (!Object.prototype.hasOwnProperty.call(values, rawName)) continue;
    if (!Object.prototype.hasOwnProperty.call(aliases, rawName)) {
      throw new Error("Unsupported or read-only After Effects layer property: " + rawName);
    }
    var canonical = aliases[rawName];
    if (Object.prototype.hasOwnProperty.call(has, canonical)) {
      throw new Error("Duplicate After Effects layer property: " + canonical);
    }
    has[canonical] = true;
    updates[canonical] = values[rawName];
  }
  var planned = {};
  var index;
  var boolNames = ["threeDLayer", "enabled", "locked"];
  for (index = 0; index < boolNames.length; index += 1) {
    var boolName = boolNames[index];
    if (!has[boolName]) continue;
    if (typeof updates[boolName] !== "boolean") {
      throw new Error("Invalid boolean value for After Effects layer property " + boolName);
    }
    if (boolName === "threeDLayer") {
      var layerType = adobepyAfterEffectsLayerType(layer);
      if (layerType === "camera" || layerType === "light") {
        throw new Error("After Effects camera and light layers are always 3D; threeDLayer cannot be changed");
      }
      if (typeof adobepySafeValue(layer, "threeDLayer") === "undefined") {
        throw new Error("After Effects layer does not support threeDLayer");
      }
    }
    planned[boolName] = updates[boolName];
  }
  var timeNames = ["startTime", "inPoint", "outPoint"];
  for (index = 0; index < timeNames.length; index += 1) {
    var timeName = timeNames[index];
    if (!has[timeName]) continue;
    var timeValue = adobepyAfterEffectsFiniteNumber(updates[timeName], timeName);
    if (timeValue < -10800 || timeValue > 10800) {
      throw new Error("After Effects layer " + timeName + " out of range [-10800, 10800]: " + timeValue);
    }
    planned[timeName] = timeValue;
  }
  if (has.startTime || has.inPoint || has.outPoint) {
    // startTime moves the layer endpoints by the same delta in After Effects, so
    // project them before checking one-sided endpoint updates. This keeps the
    // whole request rejectable before the first host write.
    // Host values must already be finite numbers: never coerce null/strings.
    var rawStartTime = adobepySafeValue(layer, "startTime");
    var rawInPoint = adobepySafeValue(layer, "inPoint");
    var rawOutPoint = adobepySafeValue(layer, "outPoint");
    if (typeof rawStartTime !== "number" || !isFinite(rawStartTime) ||
        typeof rawInPoint !== "number" || !isFinite(rawInPoint) ||
        typeof rawOutPoint !== "number" || !isFinite(rawOutPoint)) {
      throw new Error("After Effects layer timing values are not finite numbers; cannot preflight update");
    }
    var currentStartTime = rawStartTime;
    var currentInPoint = rawInPoint;
    var currentOutPoint = rawOutPoint;
    var delta = has.startTime ? planned.startTime - currentStartTime : 0;
    var projectedInPoint = currentInPoint + delta;
    var projectedOutPoint = currentOutPoint + delta;
    if (!isFinite(projectedInPoint) || !isFinite(projectedOutPoint)) {
      throw new Error("After Effects projected layer endpoints are not finite; cannot preflight update");
    }
    var plannedInPoint = has.inPoint ? planned.inPoint : projectedInPoint;
    var plannedOutPoint = has.outPoint ? planned.outPoint : projectedOutPoint;
    if (has.inPoint && !(planned.inPoint < plannedOutPoint)) {
      throw new Error("After Effects layer inPoint must be less than outPoint (" + planned.inPoint + " >= " + plannedOutPoint + ")");
    }
    if (has.outPoint && !(plannedInPoint < planned.outPoint)) {
      throw new Error("After Effects layer outPoint must be greater than inPoint (" + planned.outPoint + " <= " + plannedInPoint + ")");
    }
    if (!has.inPoint && !has.outPoint && !(plannedInPoint < plannedOutPoint)) {
      throw new Error("After Effects layer inPoint must be less than outPoint (" + plannedInPoint + " >= " + plannedOutPoint + ")");
    }
  }
  if (has.parent) {
    var parentRaw = updates.parent;
    if (parentRaw === null) {
      planned.parent = null;
    } else {
      if (typeof parentRaw !== "number" && typeof parentRaw !== "string") {
        throw new Error("Invalid parent for After Effects layer: expected a layer key or null");
      }
      var parentCandidate = adobepyAfterEffectsFindLayerById(comp, parentRaw);
      if (!parentCandidate) throw new Error("After Effects parent layer unavailable for stable id: " + String(parentRaw));
      if (adobepyAfterEffectsSameLayer(parentCandidate, layer)) {
        throw new Error("After Effects layer cannot be parented to itself");
      }
      var cursor = parentCandidate;
      var depth = 0;
      var maxDepth = Number(adobepySafeValue(comp, "numLayers") || 0) + 1;
      while (cursor) {
        if (adobepyAfterEffectsSameLayer(cursor, layer)) {
          throw new Error("After Effects parent assignment would create a cycle");
        }
        cursor = adobepySafeValue(cursor, "parent");
        depth += 1;
        if (depth > maxDepth) throw new Error("After Effects layer parent hierarchy is too deep");
      }
      planned.parent = parentCandidate;
    }
  }
  var currentLocked = adobepySafeValue(layer, "locked") === true;
  if (currentLocked) {
    var changesOtherThanLocked = false;
    for (var updateName in has) {
      if (Object.prototype.hasOwnProperty.call(has, updateName) && updateName !== "locked") {
        changesOtherThanLocked = true;
        break;
      }
    }
    if (changesOtherThanLocked && !(has.locked && planned.locked === false)) {
      throw new Error("After Effects layer is locked; pass locked: false in the same update to change other properties");
    }
  }
  // Every value and target has been validated above. Apply writes only now so a
  // rejected request cannot leave a partially updated layer behind.
  var applied = [];
  function applyLayerProperty(name, value) {
    adobepyAfterEffectsSetLayerProperty(layer, name, value, applied);
  }
  if (has.locked && planned.locked === false) applyLayerProperty("locked", false);
  if (has.startTime) applyLayerProperty("startTime", planned.startTime);
  // After Effects extends outPoint when inPoint moves; write inPoint first, then the
  // requested outPoint, so the final pair matches the request (also on large offsets).
  if (has.inPoint && has.outPoint) {
    applyLayerProperty("inPoint", planned.inPoint);
    applyLayerProperty("outPoint", planned.outPoint);
  } else if (has.inPoint) {
    applyLayerProperty("inPoint", planned.inPoint);
  } else if (has.outPoint) {
    applyLayerProperty("outPoint", planned.outPoint);
  }
  if (has.parent) applyLayerProperty("parent", planned.parent);
  if (has.threeDLayer) applyLayerProperty("threeDLayer", planned.threeDLayer);
  if (has.enabled) applyLayerProperty("enabled", planned.enabled);
  if (has.locked && planned.locked === true) applyLayerProperty("locked", true);
  if (has.startTime || has.inPoint || has.outPoint) {
    var rawFinalInPoint = adobepySafeValue(layer, "inPoint");
    var rawFinalOutPoint = adobepySafeValue(layer, "outPoint");
    if (typeof rawFinalInPoint !== "number" || !isFinite(rawFinalInPoint) ||
        typeof rawFinalOutPoint !== "number" || !isFinite(rawFinalOutPoint) ||
        rawFinalInPoint >= rawFinalOutPoint) {
      throw adobepyAfterEffectsLayerWriteVerificationError("After Effects layer inPoint must be less than outPoint (" + String(rawFinalInPoint) + " >= " + String(rawFinalOutPoint) + ")", applied);
    }
  }
  var tolerance = 1e-4;
  var frameRate = Number(adobepySafeValue(comp, "frameRate"));
  if (isFinite(frameRate) && frameRate > 0) tolerance = Math.max(tolerance, 0.5 / frameRate + 1e-4);
  for (index = 0; index < timeNames.length; index += 1) {
    var checkName = timeNames[index];
    if (!has[checkName]) continue;
    var rawActualTime = adobepySafeValue(layer, checkName);
    if (typeof rawActualTime !== "number" || !isFinite(rawActualTime) || Math.abs(rawActualTime - planned[checkName]) > tolerance) {
      throw adobepyAfterEffectsLayerWriteVerificationError("After Effects layer " + checkName + " readback mismatch: expected " + planned[checkName] + ", got " + String(rawActualTime), applied);
    }
  }
  for (index = 0; index < boolNames.length; index += 1) {
    var checkBool = boolNames[index];
    if (!has[checkBool]) continue;
    var actualBool = adobepySafeValue(layer, checkBool);
    if (actualBool !== planned[checkBool]) {
      throw adobepyAfterEffectsLayerWriteVerificationError("After Effects layer " + checkBool + " readback mismatch: expected " + planned[checkBool] + ", got " + actualBool, applied);
    }
  }
  if (has.parent) {
    var actualParent;
    try {
      actualParent = layer.parent;
    } catch (parentReadError) {
      throw adobepyAfterEffectsLayerWriteVerificationError(
        "After Effects layer parent readback failed: " + (parentReadError && parentReadError.message ? parentReadError.message : String(parentReadError)),
        applied
      );
    }
    if (planned.parent === null) {
      if (actualParent !== null && typeof actualParent !== "undefined") {
        throw adobepyAfterEffectsLayerWriteVerificationError("After Effects layer parent readback mismatch: expected null", applied);
      }
    } else if (!adobepyAfterEffectsSameLayer(actualParent, planned.parent)) {
      throw adobepyAfterEffectsLayerWriteVerificationError("After Effects layer parent readback mismatch", applied);
    }
  }
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsDuplicateLayer(project, compKey, layerKey) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var layer = adobepyAfterEffectsRequireLayerById(comp, layerKey);
  if (typeof layer.duplicate !== "function") {
    throw new Error("After Effects Layer.duplicate unavailable");
  }
  var copy = layer.duplicate();
  if (!copy) throw new Error("After Effects Layer.duplicate returned no layer");
  if (adobepyAfterEffectsSameLayer(copy, layer)) {
    throw new Error("After Effects Layer.duplicate did not create a new layer");
  }
  return adobepyAfterEffectsLayer(copy, comp);
}

function adobepyAfterEffectsRemoveLayer(project, compKey, layerKey) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var layer = adobepyAfterEffectsRequireLayerById(comp, layerKey);
  if (typeof layer.remove !== "function") {
    throw new Error("After Effects Layer.remove unavailable");
  }
  var before = Number(adobepySafeValue(comp, "numLayers"));
  layer.remove();
  var after = Number(adobepySafeValue(comp, "numLayers"));
  if (!isFinite(before) || !isFinite(after) || after !== before - 1) {
    throw new Error("After Effects layer removal did not take effect");
  }
  return true;
}

function adobepyAfterEffectsSetTransform(project, compKey, layerKey, values) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var layer = adobepyAfterEffectsRequireLayer(comp, layerKey);
  for (var name in values) {
    if (values.hasOwnProperty(name)) adobepyAfterEffectsTransformProperty(layer, name).setValue(values[name]);
  }
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsIsArray(value) {
  return Object.prototype.toString.call(value) === "[object Array]";
}

function adobepyAfterEffectsFiniteNumber(value, label) {
  if (typeof value !== "number" || !isFinite(value)) {
    throw new Error("Invalid numeric value for " + label);
  }
  return value;
}

function adobepyAfterEffectsInterpName(value) {
  if (typeof KeyframeInterpolationType !== "undefined") {
    if (value === KeyframeInterpolationType.LINEAR) return "LINEAR";
    if (value === KeyframeInterpolationType.BEZIER) return "BEZIER";
    if (value === KeyframeInterpolationType.HOLD) return "HOLD";
  }
  var text = String(value || "").toUpperCase();
  if (text === "LINEAR" || text === "6612") return "LINEAR";
  if (text === "BEZIER" || text === "6613") return "BEZIER";
  if (text === "HOLD" || text === "6614") return "HOLD";
  return String(value);
}

var ADOBEPY_AE_LEGACY_TRANSFORM_NAMES = {
  anchor_point: "ADBE Anchor Point",
  position: "ADBE Position",
  scale: "ADBE Scale",
  rotation: "ADBE Rotate Z",
  opacity: "ADBE Opacity",
  "ADBE Anchor Point": "ADBE Anchor Point",
  "ADBE Position": "ADBE Position",
  "ADBE Scale": "ADBE Scale",
  "ADBE Rotate Z": "ADBE Rotate Z",
  "ADBE Opacity": "ADBE Opacity"
};

var ADOBEPY_AE_EXTENDED_TRANSFORM_NAMES = {
  x_rotation: "ADBE Rotate X",
  y_rotation: "ADBE Rotate Y",
  z_rotation: "ADBE Rotate Z",
  orientation: "ADBE Orientation",
  x_position: "ADBE Position_0",
  y_position: "ADBE Position_1",
  z_position: "ADBE Position_2"
};

var ADOBEPY_AE_KEYFRAME_ENTRY_FIELDS = {
  time: true,
  value: true,
  index: true,
  interpolation: true,
  inInterpolation: true,
  in_interpolation: true,
  outInterpolation: true,
  out_interpolation: true,
  inEase: true,
  in_ease: true,
  outEase: true,
  out_ease: true
};

function adobepyAfterEffectsRequireValidInterp(raw, label) {
  var name = adobepyAfterEffectsInterpName(raw);
  if (name !== "LINEAR" && name !== "BEZIER" && name !== "HOLD") {
    throw new Error("After Effects keyframe interpolation unavailable for " + label + ": " + String(raw));
  }
  return name;
}

function adobepyAfterEffectsRequireEaseArray(raw, dims, label) {
  if (!raw || typeof raw.length !== "number" || raw.length !== dims) {
    throw new Error("After Effects temporal ease unavailable or invalid length for " + label);
  }
  for (var idx = 0; idx < dims; idx += 1) {
    var entry = raw[idx];
    if (!entry || typeof entry.speed !== "number" || !isFinite(entry.speed) ||
        typeof entry.influence !== "number" || !isFinite(entry.influence)) {
      throw new Error("After Effects temporal ease entry unavailable for " + label + "[" + idx + "]");
    }
  }
  return raw;
}

function adobepyAfterEffectsEaseMatches(actualEase, expectedEase) {
  var tol = 1e-3;
  if (!adobepyAfterEffectsIsArray(actualEase) || !adobepyAfterEffectsIsArray(expectedEase)) return false;
  if (actualEase.length !== expectedEase.length) return false;
  for (var idx = 0; idx < expectedEase.length; idx += 1) {
    var a = actualEase[idx];
    var e = expectedEase[idx];
    if (!a || !e) return false;
    if (typeof a.speed !== "number" || !isFinite(a.speed) ||
        typeof a.influence !== "number" || !isFinite(a.influence) ||
        typeof e.speed !== "number" || !isFinite(e.speed) ||
        typeof e.influence !== "number" || !isFinite(e.influence)) {
      return false;
    }
    if (Math.abs(a.speed - e.speed) > tol || Math.abs(a.influence - e.influence) > tol) {
      return false;
    }
  }
  return true;
}

function adobepyAfterEffectsMinPositiveGap(timesA, timesB) {
  var minGap = 0;
  var i;
  var j;
  var diff;
  for (i = 1; i < timesA.length; i += 1) {
    diff = Math.abs(timesA[i] - timesA[i - 1]);
    if (diff > 0 && (minGap === 0 || diff < minGap)) minGap = diff;
  }
  if (timesB && timesB.length > 0 && timesA.length > 0) {
    // Both arrays are sorted ascending: two-pointer merge finds the exact
    // global minimum positive cross-gap in O(N + M) instead of O(N * M).
    i = 0;
    j = 0;
    while (i < timesA.length && j < timesB.length) {
      diff = Math.abs(timesA[i] - timesB[j]);
      if (diff > 0 && (minGap === 0 || diff < minGap)) minGap = diff;
      if (timesA[i] < timesB[j]) {
        i += 1;
      } else {
        j += 1;
      }
    }
  }
  return minGap;
}

function adobepyAfterEffectsRequireReadableKeyValue(rawVal, valueType, property, layer, keyIndex) {
  var idx;
  if (valueType === "OneD" || valueType === "LAYER_INDEX" || valueType === "MASK_INDEX") {
    if (typeof rawVal !== "number" || !isFinite(rawVal)) {
      throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
    }
    return rawVal;
  }
  if (!adobepyAfterEffectsIsArray(rawVal)) {
    throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
  }
  var len = rawVal.length;
  if (valueType === "TwoD" || valueType === "TwoD_SPATIAL") {
    if (len !== 2) throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
  } else if (valueType === "ThreeD" || valueType === "ThreeD_SPATIAL") {
    var matchName = String(adobepySafeValue(property, "matchName") || "");
    var allows2dShort = layer && adobepySafeValue(layer, "threeDLayer") === false &&
      "|ADBE Position|ADBE Anchor Point|ADBE Scale|".indexOf("|" + matchName + "|") >= 0;
    if (len !== 3 && !(allows2dShort && len === 2)) {
      throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
    }
  } else if (valueType === "COLOR") {
    if (len !== 3 && len !== 4) {
      throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
    }
  } else {
    throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
  }
  for (idx = 0; idx < len; idx += 1) {
    if (typeof rawVal[idx] !== "number" || !isFinite(rawVal[idx])) {
      throw new Error("After Effects keyframe value unavailable or invalid at index " + keyIndex);
    }
  }
  return rawVal;
}

function adobepyAfterEffectsInterpValue(raw, label) {
  if (typeof raw !== "string") {
    throw new Error("Unsupported keyframe interpolation for " + label + ": expected a string");
  }
  var text = raw.toUpperCase();
  if (typeof KeyframeInterpolationType !== "undefined") {
    if (text === "LINEAR") return KeyframeInterpolationType.LINEAR;
    if (text === "BEZIER") return KeyframeInterpolationType.BEZIER;
    if (text === "HOLD") return KeyframeInterpolationType.HOLD;
  } else if (text === "LINEAR" || text === "BEZIER" || text === "HOLD") {
    return text;
  }
  throw new Error("Unsupported keyframe interpolation for " + label + ": " + raw);
}

function adobepyAfterEffectsEaseDimension(property) {
  if (String(adobepySafeValue(property, "matchName") || "") === "ADBE Orientation") return 1;
  if (typeof PropertyValueType !== "undefined") {
    if (property.propertyValueType === PropertyValueType.TwoD) return 2;
    if (property.propertyValueType === PropertyValueType.ThreeD) return 3;
  }
  return 1;
}

function adobepyAfterEffectsBuildEaseArray(raw, dims, label, strict) {
  var items = adobepyAfterEffectsIsArray(raw) ? raw : null;
  if (items !== null && items.length !== dims) {
    throw new Error("Expected " + dims + " ease entry/entries for " + label + ", got " + items.length);
  }
  var result = [];
  for (var index = 0; index < dims; index += 1) {
    var spec = items !== null ? items[index] : raw;
    if (!adobepyAfterEffectsIsPlainObject(spec)) {
      throw new Error("Invalid ease specification for " + label);
    }
    if (strict) {
      for (var key in spec) {
        if (Object.prototype.hasOwnProperty.call(spec, key) && key !== "speed" && key !== "influence") {
          throw new Error("Unsupported ease field for " + label + ": " + key);
        }
      }
    }
    var speed;
    if (!Object.prototype.hasOwnProperty.call(spec, "speed") || typeof spec.speed === "undefined") {
      speed = 0;
    } else {
      speed = adobepyAfterEffectsFiniteNumber(spec.speed, label + ".speed");
    }
    var influence = adobepyAfterEffectsFiniteNumber(spec.influence, label + ".influence");
    if (influence < 0.1 || influence > 100) {
      throw new Error("Ease influence out of range [0.1, 100] for " + label + ": " + influence);
    }
    if (typeof KeyframeEase === "function") {
      result.push(new KeyframeEase(speed, influence));
    } else {
      result.push({ speed: speed, influence: influence });
    }
  }
  return result;
}

function adobepyAfterEffectsSerializeEaseArray(values, strict, expectedDims, label) {
  var out = [];
  if (strict) {
    if (!values || typeof values.length !== "number" || values.length === 0) {
      throw new Error("After Effects temporal ease unavailable for " + (label || "keyframe"));
    }
    if (typeof expectedDims === "number" && expectedDims > 0 && values.length !== expectedDims) {
      throw new Error("After Effects temporal ease length mismatch for " + (label || "keyframe") +
        ": expected " + expectedDims + ", got " + values.length);
    }
    for (var sIdx = 0; sIdx < values.length; sIdx += 1) {
      var rawEase = values[sIdx];
      if (!rawEase || typeof rawEase !== "object" ||
          typeof rawEase.speed !== "number" || !isFinite(rawEase.speed) ||
          typeof rawEase.influence !== "number" || !isFinite(rawEase.influence)) {
        throw new Error("After Effects temporal ease entry unavailable or invalid for " +
          (label || "keyframe") + "[" + sIdx + "]");
      }
      out.push({
        speed: rawEase.speed,
        influence: rawEase.influence
      });
    }
    return out;
  }
  if (!values || typeof values.length !== "number") return out;
  for (var index = 0; index < values.length; index += 1) {
    out.push({
      speed: Number(values[index].speed),
      influence: Number(values[index].influence)
    });
  }
  return out;
}

function adobepyAfterEffectsRequireKeyCount(property) {
  var raw = property.numKeys;
  if (typeof raw !== "number" || !isFinite(raw) || raw < 0 || Math.floor(raw) !== raw || raw > 9007199254740991) {
    throw new Error("After Effects property numKeys unavailable");
  }
  return raw;
}

function adobepyAfterEffectsRequireKeyTime(property, keyIndex) {
  if (typeof property.keyTime !== "function") {
    throw new Error("After Effects Property.keyTime unavailable");
  }
  var raw = property.keyTime(keyIndex);
  if (typeof raw !== "number" || !isFinite(raw)) {
    throw new Error("After Effects keyframe time unavailable at index " + keyIndex);
  }
  return raw;
}

function adobepyAfterEffectsFindKeyIndex(property, time) {
  if (!Number(property.numKeys || 0)) return 0;
  var keyIndex = property.nearestKeyIndex(time);
  return keyIndex >= 1 && Math.abs(Number(property.keyTime(keyIndex)) - time) <= 1e-4 ? keyIndex : 0;
}

function adobepyAfterEffectsLowerBound(sortedTimes, target) {
  var lo = 0;
  var hi = sortedTimes.length;
  while (lo < hi) {
    var mid = (lo + hi) >>> 1;
    if (sortedTimes[mid] < target) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function adobepyAfterEffectsFindFirstInSorted(sortedTimes, time, tolerance) {
  if (!sortedTimes.length) return 0;
  var pivot = adobepyAfterEffectsLowerBound(sortedTimes, time);
  var left = pivot;
  while (left > 0 && Math.abs(sortedTimes[left - 1] - time) <= tolerance) {
    left -= 1;
  }
  if (left < pivot) return left + 1;
  if (pivot < sortedTimes.length && Math.abs(sortedTimes[pivot] - time) <= tolerance) {
    return pivot + 1;
  }
  return 0;
}

function adobepyAfterEffectsFindUniqueIndexInSorted(sortedTimes, time, tolerance, ambiguousLabel) {
  if (!sortedTimes.length) return 0;
  var pivot = adobepyAfterEffectsLowerBound(sortedTimes, time);
  var left = pivot;
  while (left > 0 && Math.abs(sortedTimes[left - 1] - time) <= tolerance) {
    left -= 1;
  }
  var right = pivot;
  while (right < sortedTimes.length && Math.abs(sortedTimes[right] - time) <= tolerance) {
    right += 1;
  }
  var matchCount = right - left;
  if (matchCount === 0) return 0;
  if (matchCount > 1) {
    if (ambiguousLabel) {
      throw new Error("Ambiguous keyframe time " + time + " matched multiple " + ambiguousLabel);
    }
    var shown = [];
    var limit = Math.min(right, left + 10);
    for (var mi = left; mi < limit; mi += 1) {
      shown.push(mi + 1);
    }
    throw new Error("Ambiguous keyframe time " + time + " matched multiple indices: " +
      shown.join(", ") + (matchCount > 10 ? ", ..." : ""));
  }
  return left + 1;
}

function adobepyAfterEffectsFindUniqueKeyIndex(property, time, tolerance) {
  var count = adobepyAfterEffectsRequireKeyCount(property);
  var matches = [];
  for (var idx = 1; idx <= count; idx += 1) {
    var kt = adobepyAfterEffectsRequireKeyTime(property, idx);
    if (Math.abs(kt - time) <= tolerance) {
      matches.push(idx);
    }
  }
  if (matches.length > 1) {
    throw new Error("Ambiguous keyframe time " + time + " matched multiple indices: " + matches.join(", "));
  }
  return matches.length === 1 ? matches[0] : 0;
}

function adobepyAfterEffectsFirstDefined(entry, camelKey, snakeKey, strict) {
  var hasCamel = Object.prototype.hasOwnProperty.call(entry, camelKey) &&
    typeof entry[camelKey] !== "undefined" && entry[camelKey] !== null;
  var hasSnake = Boolean(snakeKey) && Object.prototype.hasOwnProperty.call(entry, snakeKey) &&
    typeof entry[snakeKey] !== "undefined" && entry[snakeKey] !== null;
  if (strict && hasCamel && hasSnake) {
    throw new Error("Duplicate keyframe field: specify either " + camelKey + " or " + snakeKey + ", not both");
  }
  if (hasCamel) return entry[camelKey];
  if (hasSnake) return entry[snakeKey];
  return undefined;
}

function adobepyAfterEffectsIsPlainObject(value) {
  return Boolean(value && typeof value === "object" && !adobepyAfterEffectsIsArray(value));
}

function adobepyAfterEffectsRequireUndoGroup() {
  if (typeof app.beginUndoGroup !== "function" || typeof app.endUndoGroup !== "function") {
    throw new Error("After Effects undo groups unavailable");
  }
}

function adobepyAfterEffectsUndoName(raw, fallback) {
  if (typeof raw === "undefined" || raw === null) return fallback;
  if (typeof raw !== "string" || raw.replace(/^\s+|\s+$/g, "") === "") {
    throw new Error("After Effects undoName must be a non-empty string");
  }
  return raw;
}

function adobepyAfterEffectsResolveKeyframePath(layer, path) {
  if (!adobepyAfterEffectsIsArray(path) || path.length === 0) {
    throw new Error("After Effects property path must be a non-empty array");
  }
  var resolved = adobepyAfterEffectsResolveDiscoveryPath(layer, path);
  if (resolved.isRoot || !resolved.target || typeof PropertyType === "undefined" ||
      resolved.target.propertyType !== PropertyType.PROPERTY) {
    throw new Error("After Effects property path must end at a value property");
  }
  return { property: resolved.target, path: resolved.path, segments: resolved.segments };
}

function adobepyAfterEffectsCheckKeyframeProperty(layer, property, mode, strictPathMode) {
  var isLeader;
  var isSeparated;
  var isFollower;
  var threeDLayer;
  if (strictPathMode) {
    isLeader = property.isSeparationLeader;
    if (isLeader === true) {
      isSeparated = property.dimensionsSeparated;
      if (typeof isSeparated !== "boolean") {
        throw new Error("After Effects property dimensionsSeparated state unavailable");
      }
      if (isSeparated === true) {
        throw new Error("After Effects property dimensions are separated; target individual dimension properties instead");
      }
    }
    isFollower = property.isSeparationFollower;
    if (isFollower === true) {
      var strictLeader = property.separationLeader;
      if (!strictLeader || strictLeader.dimensionsSeparated !== true) {
        throw new Error("After Effects separated dimension follower is unavailable while leader dimensions are not separated");
      }
    }
  } else {
    if (adobepySafeValue(property, "isSeparationLeader") === true &&
        adobepySafeValue(property, "dimensionsSeparated") === true) {
      throw new Error("After Effects property dimensions are separated; target individual dimension properties instead");
    }
    if (adobepySafeValue(property, "isSeparationFollower") === true) {
      var leader = adobepySafeValue(property, "separationLeader");
      if (!leader || adobepySafeValue(leader, "dimensionsSeparated") !== true) {
        throw new Error("After Effects separated dimension follower is unavailable while leader dimensions are not separated");
      }
    }
  }
  var matchName = String(adobepySafeValue(property, "matchName") || "");
  if (strictPathMode && "|ADBE Rotate X|ADBE Rotate Y|ADBE Orientation|ADBE Position_2|".indexOf("|" + matchName + "|") >= 0) {
    var layerType = adobepyAfterEffectsLayerType(layer);
    if (layerType === "camera" || layerType === "light") {
      threeDLayer = true;
    } else {
      threeDLayer = layer.threeDLayer;
      if (typeof threeDLayer !== "boolean") {
        throw new Error("After Effects layer threeDLayer state unavailable");
      }
    }
    if (threeDLayer === false) {
      throw new Error("After Effects 3D property requires threeDLayer=true: " + matchName);
    }
  } else if (adobepySafeValue(layer, "threeDLayer") === false &&
      "|ADBE Rotate X|ADBE Rotate Y|ADBE Orientation|ADBE Position_2|".indexOf("|" + matchName + "|") >= 0) {
    throw new Error("After Effects 3D property requires threeDLayer=true: " + matchName);
  }
  if (typeof PropertyValueType !== "undefined" &&
      typeof PropertyValueType.NO_VALUE !== "undefined" &&
      adobepySafeValue(property, "propertyValueType") === PropertyValueType.NO_VALUE) {
    throw new Error("After Effects property has no value and cannot hold keyframes");
  }
  if (strictPathMode && mode !== "read" && property.canVaryOverTime !== true) {
    throw new Error("After Effects property cannot vary over time");
  }
  if (strictPathMode) {
    return adobepyAfterEffectsPropertyValueType(property);
  }
  return null;
}

function adobepyAfterEffectsKeyframeValue(value, valueType, property, target) {
  if (valueType === "OneD" || valueType === "LAYER_INDEX" || valueType === "MASK_INDEX") {
    adobepyAfterEffectsFiniteNumber(value, valueType);
    if (valueType === "LAYER_INDEX" || valueType === "MASK_INDEX") {
      if (value < 0 || Math.floor(value) !== value) {
        throw new Error("Invalid After Effects " + valueType + " value");
      }
      if (valueType === "LAYER_INDEX") {
        var numLayers = target.comp.numLayers;
        if (typeof numLayers !== "number" || !isFinite(numLayers) || numLayers < 0 || Math.floor(numLayers) !== numLayers) {
          throw new Error("After Effects composition numLayers unavailable");
        }
        if (value > numLayers) {
          throw new Error("After Effects Layer Control index out of range");
        }
      }
      if (valueType === "MASK_INDEX") {
        var masks = adobepyPropertyGroup(target.layer, "ADBE Mask Parade");
        var maskCount = Number(adobepySafeValue(masks, "numProperties") || 0);
        if (value > maskCount) {
          throw new Error("After Effects mask index out of range");
        }
      }
    }
    if (typeof property.hasMin === "boolean" && property.hasMin === true &&
        typeof property.minValue === "number" && value < property.minValue) {
      throw new Error("After Effects property value out of range");
    }
    if (typeof property.hasMax === "boolean" && property.hasMax === true &&
        typeof property.maxValue === "number" && value > property.maxValue) {
      throw new Error("After Effects property value out of range");
    }
    return value;
  }
  if (!adobepyAfterEffectsIsArray(value)) {
    throw new Error("Invalid After Effects " + valueType + " value dimensions");
  }
  var len = value.length;
  var idx;
  if (valueType === "TwoD" || valueType === "TwoD_SPATIAL") {
    if (len !== 2) throw new Error("Invalid After Effects " + valueType + " value dimensions");
    for (idx = 0; idx < len; idx += 1) adobepyAfterEffectsFiniteNumber(value[idx], valueType);
    return value;
  }
  if (valueType === "ThreeD" || valueType === "ThreeD_SPATIAL") {
    var matchName = String(adobepySafeValue(property, "matchName") || "");
    var allows2dShort = target && adobepySafeValue(target.layer, "threeDLayer") === false &&
      "|ADBE Position|ADBE Anchor Point|ADBE Scale|".indexOf("|" + matchName + "|") >= 0;
    if (len !== 3 && !(allows2dShort && len === 2)) {
      throw new Error("Invalid After Effects " + valueType + " value dimensions");
    }
    for (idx = 0; idx < len; idx += 1) adobepyAfterEffectsFiniteNumber(value[idx], valueType);
    return value;
  }
  if (valueType === "COLOR") {
    if (len !== 3 && len !== 4) {
      throw new Error("Invalid After Effects COLOR value dimensions");
    }
    for (idx = 0; idx < len; idx += 1) adobepyAfterEffectsFiniteNumber(value[idx], "COLOR");
    // Normalize 3-element RGB explicitly to RGBA with alpha=1 without clamping HDR channels.
    if (len === 3) return [value[0], value[1], value[2], 1];
    return value;
  }
  throw new Error("Unsupported After Effects property value type");
}

function adobepyAfterEffectsValuesMatch(actual, expected, valueType) {
  var tol = 1e-3;
  if (typeof expected === "number") {
    return typeof actual === "number" && isFinite(actual) && Math.abs(actual - expected) <= tol;
  }
  if (!adobepyAfterEffectsIsArray(expected) || !adobepyAfterEffectsIsArray(actual)) return false;
  if (actual.length < expected.length) return false;
  if (valueType === "COLOR" && actual.length !== expected.length) return false;
  if (expected.length === 3 && actual.length !== 3) return false;
  for (var idx = 0; idx < expected.length; idx += 1) {
    if (typeof actual[idx] !== "number" || !isFinite(actual[idx]) || Math.abs(actual[idx] - expected[idx]) > tol) {
      return false;
    }
  }
  return true;
}

function adobepyAfterEffectsTrySerializeEase(property, methodName, index, strict, expectedDims) {
  if (typeof property[methodName] !== "function") return [];
  var bezier = typeof KeyframeInterpolationType !== "undefined"
    ? KeyframeInterpolationType.BEZIER
    : "BEZIER";
  if (strict && typeof property.isInterpolationTypeValid === "function" && !property.isInterpolationTypeValid(bezier)) {
    return [];
  }
  try {
    return adobepyAfterEffectsSerializeEaseArray(
      property[methodName](index),
      strict,
      expectedDims,
      methodName + "(" + index + ")"
    );
  } catch (error) {
    if (strict) {
      throw new Error("After Effects keyframe temporal ease unavailable at index " + index + ": " +
        (error && error.message ? error.message : String(error)));
    }
    return [];
  }
}

function adobepyAfterEffectsSerializeKeyframes(property, strict, valueType, layer) {
  var count = strict ? adobepyAfterEffectsRequireKeyCount(property) : Number(property.numKeys || 0);
  if (count === 0) return [];
  if (strict && typeof property.keyValue !== "function") {
    throw new Error("After Effects Property.keyValue unavailable");
  }
  var easeDims = strict ? adobepyAfterEffectsEaseDimension(property) : 0;
  var result = [];
  for (var index = 1; index <= count; index += 1) {
    var kt = strict ? adobepyAfterEffectsRequireKeyTime(property, index) : Number(property.keyTime(index));
    var kv = strict
      ? adobepyAfterEffectsRequireReadableKeyValue(property.keyValue(index), valueType, property, layer, index)
      : property.keyValue(index);
    var inInterp = null;
    if (typeof property.keyInInterpolationType === "function") {
      inInterp = strict
        ? adobepyAfterEffectsRequireValidInterp(property.keyInInterpolationType(index), "key[" + index + "].inInterpolation")
        : adobepyAfterEffectsInterpName(property.keyInInterpolationType(index));
    }
    var outInterp = null;
    if (typeof property.keyOutInterpolationType === "function") {
      outInterp = strict
        ? adobepyAfterEffectsRequireValidInterp(property.keyOutInterpolationType(index), "key[" + index + "].outInterpolation")
        : adobepyAfterEffectsInterpName(property.keyOutInterpolationType(index));
    }
    result.push({
      index: index,
      time: kt,
      value: kv,
      inInterpolation: inInterp,
      outInterpolation: outInterp,
      inEase: adobepyAfterEffectsTrySerializeEase(property, "keyInTemporalEase", index, strict, easeDims),
      outEase: adobepyAfterEffectsTrySerializeEase(property, "keyOutTemporalEase", index, strict, easeDims)
    });
  }
  return result;
}

function adobepyAfterEffectsFormatBatchError(opName, stage, completed, total, failedTarget, failure, closeFailure, phaseSummary) {
  var msg = "After Effects " + opName + " failed during " + stage +
    " after completing " + completed + " of " + total;
  if (phaseSummary) {
    msg += " (" + phaseSummary + ")";
  }
  if (failedTarget !== null && typeof failedTarget !== "undefined") {
    msg += " (target=" + String(failedTarget) + ")";
  }
  if (failure !== null) {
    msg += ": " + failure;
  }
  if (closeFailure !== null) {
    msg += "; endUndoGroup failed: " + closeFailure;
  }
  msg += "; partial changes may remain; inspect the layer by stable id before retrying";
  return msg;
}

function adobepyAfterEffectsGetKeyframes(project, compKey, layerKey, propertyOrPath) {
  var comp;
  var layer;
  var property;
  var isStrict = false;
  var valueType = null;
  if (adobepyAfterEffectsIsArray(propertyOrPath)) {
    isStrict = true;
    var target = adobepyAfterEffectsPropertyTarget(project, compKey, layerKey, false);
    comp = target.comp;
    layer = target.layer;
    var resolved = adobepyAfterEffectsResolveKeyframePath(layer, propertyOrPath);
    property = resolved.property;
    valueType = adobepyAfterEffectsCheckKeyframeProperty(layer, property, "read", true);
  } else if (typeof propertyOrPath === "string") {
    if (Object.prototype.hasOwnProperty.call(ADOBEPY_AE_EXTENDED_TRANSFORM_NAMES, propertyOrPath)) {
      isStrict = true;
      var extTarget = adobepyAfterEffectsPropertyTarget(project, compKey, layerKey, false);
      comp = extTarget.comp;
      layer = extTarget.layer;
      property = adobepyAfterEffectsTransformProperty(layer, propertyOrPath);
      valueType = adobepyAfterEffectsCheckKeyframeProperty(layer, property, "read", true);
    } else {
      comp = adobepyAfterEffectsRequireComp(project, compKey);
      layer = adobepyAfterEffectsRequireLayer(comp, layerKey);
      property = adobepyAfterEffectsTransformProperty(layer, propertyOrPath);
      adobepyAfterEffectsCheckKeyframeProperty(layer, property, "read", false);
    }
  } else {
    throw new Error("After Effects keyframe target must be a property name string or non-empty path array");
  }
  return adobepyAfterEffectsSerializeKeyframes(property, isStrict, valueType, layer);
}

function adobepyAfterEffectsSetKeyframes(project, compKey, layerKey, options, methodName) {
  if (!adobepyAfterEffectsIsPlainObject(options)) {
    throw new Error("After Effects setKeyframes options object required");
  }
  var hasPath = Object.prototype.hasOwnProperty.call(options, "path") &&
    typeof options.path !== "undefined" && options.path !== null;
  var hasProperty = Object.prototype.hasOwnProperty.call(options, "property") &&
    typeof options.property !== "undefined" && options.property !== null;
  var hasExpectedPath = Object.prototype.hasOwnProperty.call(options, "expectedProjectPath") &&
    typeof options.expectedProjectPath !== "undefined" && options.expectedProjectPath !== null;
  var hasUndoName = Object.prototype.hasOwnProperty.call(options, "undoName") &&
    typeof options.undoName !== "undefined" && options.undoName !== null;
  if (hasPath && hasProperty) {
    throw new Error("Specify either path or property, not both");
  }
  if (hasProperty && typeof options.property !== "string") {
    throw new Error("After Effects property name must be a string");
  }
  var isNewAlias = hasProperty && Object.prototype.hasOwnProperty.call(ADOBEPY_AE_EXTENDED_TRANSFORM_NAMES, options.property);
  var isProtected = hasPath || hasExpectedPath || hasUndoName || isNewAlias;
  if (isProtected && methodName !== "setKeyframesWithOptions") {
    throw new Error("Property path, extended aliases, expectedProjectPath, and undoName require layer.setKeyframesWithOptions");
  }
  var comp;
  var layer;
  var property;
  var valueType = null;
  var target = null;
  var undoName = null;
  if (isProtected) {
    adobepyAfterEffectsEditFields(options, "|path|property|keyframes|expectedProjectPath|undoName|");
    project = adobepyAfterEffectsRequireEditProject(options.expectedProjectPath);
    undoName = adobepyAfterEffectsUndoName(options.undoName, "Set property keyframes");
    target = adobepyAfterEffectsPropertyTarget(project, compKey, layerKey, true);
    comp = target.comp;
    layer = target.layer;
    if (hasPath) {
      var resolved = adobepyAfterEffectsResolveKeyframePath(layer, options.path);
      property = resolved.property;
    } else {
      if (!options.property) throw new Error("After Effects property name must be a non-empty string");
      property = adobepyAfterEffectsTransformProperty(layer, options.property);
    }
    valueType = adobepyAfterEffectsCheckKeyframeProperty(layer, property, "write", true);
  } else {
    adobepyAfterEffectsEditFields(options, "|property|keyframes|");
    comp = adobepyAfterEffectsRequireComp(project, compKey);
    layer = adobepyAfterEffectsRequireLayer(comp, layerKey);
    property = adobepyAfterEffectsTransformProperty(layer, String(options.property || ""));
    adobepyAfterEffectsCheckKeyframeProperty(layer, property, "write", false);
  }
  var keyframes = options.keyframes;
  if (typeof keyframes === "undefined" || keyframes === null) {
    if (isProtected) throw new Error("After Effects keyframes must be a non-empty array");
    keyframes = [];
  } else if (!adobepyAfterEffectsIsArray(keyframes)) {
    throw new Error("After Effects keyframes must be an array");
  }
  if (isProtected && keyframes.length === 0) {
    throw new Error("After Effects keyframes must be a non-empty array");
  }
  if (isProtected && keyframes.length > 10000) {
    throw new Error("After Effects keyframes batch exceeds maximum size of 10000");
  }
  var plans = [];
  var firstValue = -1;
  var anyEase = false;
  var anyCurve = false;
  var easeDims = adobepyAfterEffectsEaseDimension(property);
  var bezier = typeof KeyframeInterpolationType !== "undefined"
    ? KeyframeInterpolationType.BEZIER
    : "BEZIER";
  var bezierUnsupported = typeof property.isInterpolationTypeValid === "function" &&
    !property.isInterpolationTypeValid(bezier);
  var index;
  for (index = 0; index < keyframes.length; index += 1) {
    var entry = keyframes[index];
    if (isProtected) {
      if (!adobepyAfterEffectsIsPlainObject(entry)) {
        throw new Error("After Effects keyframes[" + index + "] must be an object");
      }
      for (var ek in entry) {
        if (Object.prototype.hasOwnProperty.call(entry, ek) &&
            !Object.prototype.hasOwnProperty.call(ADOBEPY_AE_KEYFRAME_ENTRY_FIELDS, ek)) {
          throw new Error("Unsupported After Effects keyframe field: " + ek);
        }
      }
      if (Object.prototype.hasOwnProperty.call(entry, "index") &&
          typeof entry.index !== "undefined" && entry.index !== null) {
        if (typeof entry.index !== "number" || !isFinite(entry.index) || entry.index < 1 || Math.floor(entry.index) !== entry.index) {
          throw new Error("Invalid After Effects keyframe index at keyframes[" + index + "]");
        }
      }
    } else {
      entry = entry || {};
    }
    var hasValue = typeof entry.value !== "undefined";
    if (firstValue < 0 && hasValue) firstValue = index;
    var time = adobepyAfterEffectsFiniteNumber(entry.time, "keyframes[" + index + "].time");
    var plannedValue = entry.value;
    if (isProtected && hasValue) {
      plannedValue = adobepyAfterEffectsKeyframeValue(entry.value, valueType, property, target);
    }
    var sharedRaw = entry.interpolation;
    var inInterpRaw = adobepyAfterEffectsFirstDefined(entry, "inInterpolation", "in_interpolation", isProtected);
    var outInterpRaw = adobepyAfterEffectsFirstDefined(entry, "outInterpolation", "out_interpolation", isProtected);
    var inEaseRaw = adobepyAfterEffectsFirstDefined(entry, "inEase", "in_ease", isProtected);
    var outEaseRaw = adobepyAfterEffectsFirstDefined(entry, "outEase", "out_ease", isProtected);
    if (bezierUnsupported && adobepyAfterEffectsIsArray(inEaseRaw) && inEaseRaw.length === 0) {
      inEaseRaw = undefined;
    }
    if (bezierUnsupported && adobepyAfterEffectsIsArray(outEaseRaw) && outEaseRaw.length === 0) {
      outEaseRaw = undefined;
    }
    var sharedInterp = typeof sharedRaw !== "undefined" && sharedRaw !== null
      ? adobepyAfterEffectsInterpValue(sharedRaw, "keyframes[" + index + "].interpolation")
      : undefined;
    var hasInInterp = typeof inInterpRaw !== "undefined" && inInterpRaw !== null;
    var hasOutInterp = typeof outInterpRaw !== "undefined" && outInterpRaw !== null;
    var inInterp = hasInInterp
      ? adobepyAfterEffectsInterpValue(inInterpRaw, "keyframes[" + index + "].inInterpolation")
      : sharedInterp;
    var outInterp = hasOutInterp
      ? adobepyAfterEffectsInterpValue(outInterpRaw, "keyframes[" + index + "].outInterpolation")
      : sharedInterp;
    var inEase = typeof inEaseRaw !== "undefined" && inEaseRaw !== null
      ? adobepyAfterEffectsBuildEaseArray(inEaseRaw, easeDims, "keyframes[" + index + "].inEase", isProtected)
      : undefined;
    var outEase = typeof outEaseRaw !== "undefined" && outEaseRaw !== null
      ? adobepyAfterEffectsBuildEaseArray(outEaseRaw, easeDims, "keyframes[" + index + "].outEase", isProtected)
      : undefined;
    if (isProtected && (inEase || outEase) && bezierUnsupported) {
      throw new Error("Temporal ease is not supported for property that does not allow BEZIER interpolation");
    }
    // Explicit interpolation wins. Only infer Bezier on a side with supplied ease.
    if (inEase && typeof inInterp === "undefined") inInterp = bezier;
    if (outEase && typeof outInterp === "undefined") outInterp = bezier;
    var wantsCurve = typeof inInterp !== "undefined" || typeof outInterp !== "undefined" ||
      typeof inEase !== "undefined" || typeof outEase !== "undefined";
    if (inEase || outEase) anyEase = true;
    if (wantsCurve) anyCurve = true;
    if (isProtected && !hasValue && !wantsCurve) {
      throw new Error("After Effects keyframes[" + index + "] must specify value or curve options");
    }
    if (typeof property.isInterpolationTypeValid === "function") {
      if (typeof inInterp !== "undefined" && !property.isInterpolationTypeValid(inInterp)) {
        throw new Error("Unsupported interpolation " + adobepyAfterEffectsInterpName(inInterp) +
          " for keyframes[" + index + "].inInterpolation");
      }
      if (typeof outInterp !== "undefined" && !property.isInterpolationTypeValid(outInterp)) {
        throw new Error("Unsupported interpolation " + adobepyAfterEffectsInterpName(outInterp) +
          " for keyframes[" + index + "].outInterpolation");
      }
    }
    plans.push({
      time: time,
      hasValue: hasValue,
      value: plannedValue,
      inInterp: inInterp,
      outInterp: outInterp,
      inEase: inEase,
      outEase: outEase,
      wantsCurve: wantsCurve
    });
  }
  var beforeCount = 0;
  var existingTimes = [];
  var existingRoving = [];
  var plannedTimes = [];
  var plannedSlots = [];
  var hasRovingKey = false;
  if (isProtected) {
    if (typeof property.keyTime !== "function") {
      throw new Error("After Effects Property.keyTime unavailable");
    }
    if (typeof property.keyValue !== "function") {
      throw new Error("After Effects Property.keyValue unavailable");
    }
    beforeCount = adobepyAfterEffectsRequireKeyCount(property);
    var prevExistingTime = null;
    for (index = 1; index <= beforeCount; index += 1) {
      var existingKt = adobepyAfterEffectsRequireKeyTime(property, index);
      if (prevExistingTime !== null && existingKt <= prevExistingTime) {
        throw new Error("After Effects keyframe times are not strictly increasing at index " + index +
          ": previous " + prevExistingTime + ", got " + existingKt);
      }
      prevExistingTime = existingKt;
      existingTimes.push(existingKt);
      var slotIsRoving = Boolean(
        property.isSpatial &&
        typeof property.keyRoving === "function" &&
        property.keyRoving(index)
      );
      existingRoving.push(slotIsRoving);
      if (slotIsRoving) hasRovingKey = true;
    }
    for (index = 0; index < existingTimes.length; index += 1) {
      plannedSlots.push({ time: existingTimes[index], isRoving: existingRoving[index] });
    }
    var newValueTimes = [];
    for (index = 0; index < plans.length; index += 1) {
      if (!plans[index].hasValue) continue;
      var pt = plans[index].time;
      if (adobepyAfterEffectsFindFirstInSorted(existingTimes, pt, 1e-9) === 0) {
        newValueTimes.push(pt);
      }
    }
    newValueTimes.sort(function (a, b) { return a - b; });
    var lastNewTime = null;
    for (index = 0; index < newValueTimes.length; index += 1) {
      if (lastNewTime === null || Math.abs(newValueTimes[index] - lastNewTime) > 1e-9) {
        plannedSlots.push({ time: newValueTimes[index], isRoving: false });
        lastNewTime = newValueTimes[index];
      }
    }
    plannedSlots.sort(function (a, b) { return a.time - b.time; });
    for (index = 0; index < plannedSlots.length; index += 1) {
      plannedTimes.push(plannedSlots[index].time);
    }
    if (firstValue >= 0 && typeof property.setValueAtTime !== "function") {
      throw new Error("After Effects Property.setValueAtTime unavailable");
    }
    if (anyCurve) {
      if (typeof property.setInterpolationTypeAtKey !== "function" ||
          typeof property.keyInInterpolationType !== "function" ||
          typeof property.keyOutInterpolationType !== "function" ||
          typeof property.nearestKeyIndex !== "function" ||
          typeof property.keyTime !== "function") {
        throw new Error("After Effects keyframe interpolation methods unavailable");
      }
    }
    if (anyEase) {
      if (typeof property.setTemporalEaseAtKey !== "function" ||
          typeof property.keyInTemporalEase !== "function" ||
          typeof property.keyOutTemporalEase !== "function") {
        throw new Error("After Effects keyframe temporal ease methods unavailable");
      }
      if (beforeCount > 0) {
        adobepyAfterEffectsRequireEaseArray(property.keyInTemporalEase(1), easeDims, "key[1].inEase");
        adobepyAfterEffectsRequireEaseArray(property.keyOutTemporalEase(1), easeDims, "key[1].outEase");
      }
    }
  }
  // Value writes can retime roving keys onto later target times. Preflight the whole batch
  // before any write so an unsafe batch cannot leave a partially modified animation.
  if (firstValue >= 0 && property.isSpatial) {
    if (!isProtected) {
      for (index = 1; index <= Number(property.numKeys || 0); index += 1) {
        if (typeof property.keyRoving === "function" && property.keyRoving(index)) {
          hasRovingKey = true;
          break;
        }
      }
    }
    if (hasRovingKey) {
      for (index = 0; index < plans.length; index += 1) {
        var planned = plans[index];
        var plansValue = planned.hasValue;
        var plansCurve = planned.wantsCurve;
        if (!plansValue && !plansCurve) continue;
        var targetIdx = adobepyAfterEffectsFindKeyIndex(property, planned.time);
        // Curves may run after a value write retimes a roving key. The first value
        // write runs before any retiming, so single or leading value-only writes
        // (including creating a new key or updating a roving key) remain safe.
        if (plansValue && index !== firstValue) {
          if (isProtected) {
            var matchedExistingIdx = adobepyAfterEffectsFindFirstInSorted(existingTimes, planned.time, 1e-9);
            var exactFixedMatch = matchedExistingIdx > 0 && !existingRoving[matchedExistingIdx - 1];
            if (!exactFixedMatch) {
              throw new Error("Cannot target a roving key after a value write. Write values separately, then read back key times.");
            }
          } else if (!targetIdx || property.keyRoving(targetIdx)) {
            throw new Error("Cannot target a roving key after a value write. Write values separately, then read back key times.");
          }
        }
        if (plansCurve && (index !== firstValue || (targetIdx && property.keyRoving(targetIdx)))) {
          throw new Error("Cannot target a roving key after a value write. Write values separately, then read back key times.");
        }
      }
    }
  }
  for (index = 0; index < plans.length; index += 1) {
    var pending = plans[index];
    if (isProtected && pending.hasValue) {
      var valSlotIdx = adobepyAfterEffectsFindFirstInSorted(plannedTimes, pending.time, 1e-9);
      if (valSlotIdx > 0) {
        pending.canonicalTime = plannedSlots[valSlotIdx - 1].time;
        pending.boundIndex = valSlotIdx;
        pending.isRoving = plannedSlots[valSlotIdx - 1].isRoving;
      }
    }
    if (!pending.wantsCurve) continue;
    pending.keyIndex = isProtected
      ? adobepyAfterEffectsFindUniqueIndexInSorted(existingTimes, pending.time, 1e-4)
      : adobepyAfterEffectsFindKeyIndex(property, pending.time);
    if (isProtected) {
      var plannedIdx = adobepyAfterEffectsFindUniqueIndexInSorted(
        plannedTimes,
        pending.time,
        1e-4,
        "planned keys"
      );
      if (plannedIdx === 0) {
        throw new Error("Unable to locate keyframe at time " + pending.time);
      }
      pending.canonicalTime = plannedSlots[plannedIdx - 1].time;
      pending.boundIndex = plannedIdx;
      pending.isRoving = plannedSlots[plannedIdx - 1].isRoving;
      if (pending.keyIndex > 0) {
        if (!pending.hasValue) {
          adobepyAfterEffectsRequireReadableKeyValue(
            property.keyValue(pending.keyIndex),
            valueType,
            property,
            layer,
            pending.keyIndex
          );
        }
        if (typeof pending.inInterp === "undefined") {
          adobepyAfterEffectsRequireValidInterp(property.keyInInterpolationType(pending.keyIndex), "key[" + pending.keyIndex + "].inInterpolation");
        }
        if (typeof pending.outInterp === "undefined") {
          adobepyAfterEffectsRequireValidInterp(property.keyOutInterpolationType(pending.keyIndex), "key[" + pending.keyIndex + "].outInterpolation");
        }
        if (pending.inEase || pending.outEase) {
          if (typeof pending.inEase === "undefined") {
            adobepyAfterEffectsRequireEaseArray(property.keyInTemporalEase(pending.keyIndex), easeDims, "key[" + pending.keyIndex + "].inEase");
          }
          if (typeof pending.outEase === "undefined") {
            adobepyAfterEffectsRequireEaseArray(property.keyOutTemporalEase(pending.keyIndex), easeDims, "key[" + pending.keyIndex + "].outEase");
          }
        }
      }
    } else {
      var found = pending.keyIndex > 0;
      for (var other = 0; !found && other < plans.length; other += 1) {
        found = plans[other].hasValue && Math.abs(plans[other].time - pending.time) <= 1e-4;
      }
      if (!found) throw new Error("Unable to locate keyframe at time " + pending.time);
    }
  }
  var expectedByTime = [];
  var fixedPlannedTimes = [];
  if (isProtected) {
    for (index = 0; index < plannedSlots.length; index += 1) {
      if (!plannedSlots[index].isRoving) fixedPlannedTimes.push(plannedSlots[index].time);
    }
  }
  var minSetGap = isProtected ? adobepyAfterEffectsMinPositiveGap(fixedPlannedTimes) : 0;
  var setTimeTol = isProtected && minSetGap > 0 ? Math.min(1e-4, minSetGap / 4) : 1e-4;
  if (isProtected) {
    var expectedByBoundIndex = {};
    for (index = 0; index < plans.length; index += 1) {
      var pItem = plans[index];
      var expBoundIndex = pItem.boundIndex;
      var expTime = typeof pItem.canonicalTime === "number" ? pItem.canonicalTime : pItem.time;
      var expIsRoving = Boolean(pItem.isRoving);
      var expKey = String(expBoundIndex);
      var existingExp = Object.prototype.hasOwnProperty.call(expectedByBoundIndex, expKey)
        ? expectedByBoundIndex[expKey]
        : null;
      if (!existingExp) {
        existingExp = {
          boundIndex: expBoundIndex,
          time: expTime,
          isRoving: expIsRoving,
          hasValue: false,
          value: undefined,
          inInterp: undefined,
          outInterp: undefined,
          inEase: undefined,
          outEase: undefined
        };
        expectedByBoundIndex[expKey] = existingExp;
        expectedByTime.push(existingExp);
      }
      if (pItem.hasValue) {
        existingExp.hasValue = true;
        existingExp.value = pItem.value;
      }
      if (typeof pItem.inInterp !== "undefined") existingExp.inInterp = pItem.inInterp;
      if (typeof pItem.outInterp !== "undefined") existingExp.outInterp = pItem.outInterp;
      if (typeof pItem.inEase !== "undefined") existingExp.inEase = pItem.inEase;
      if (typeof pItem.outEase !== "undefined") existingExp.outEase = pItem.outEase;
    }
  }
  var stage = "preflight";
  var valuesWritten = 0;
  var curvesApplied = 0;
  var verifiedCount = 0;
  var totalValueOps = 0;
  var totalCurveOps = 0;
  for (index = 0; index < plans.length; index += 1) {
    if (plans[index].hasValue) totalValueOps += 1;
    if (plans[index].wantsCurve) totalCurveOps += 1;
  }
  var failedTarget = null;
  function applyKeyframeBatch() {
    stage = "setValueAtTime";
    for (index = 0; index < plans.length; index += 1) {
      if (plans[index].hasValue) {
        failedTarget = "time=" + plans[index].time;
        property.setValueAtTime(plans[index].time, plans[index].value);
        valuesWritten += 1;
      }
    }
    stage = "setCurve";
    var postValueTimes = null;
    if (isProtected && !hasRovingKey && firstValue >= 0 && anyCurve) {
      var postCount = adobepyAfterEffectsRequireKeyCount(property);
      postValueTimes = [];
      var prevPostTime = null;
      for (var pki = 1; pki <= postCount; pki += 1) {
        var postKt = adobepyAfterEffectsRequireKeyTime(property, pki);
        if (prevPostTime !== null && postKt <= prevPostTime) {
          throw new Error("After Effects keyframe times are not strictly increasing at index " + pki +
            ": previous " + prevPostTime + ", got " + postKt);
        }
        prevPostTime = postKt;
        postValueTimes.push(postKt);
      }
    }
    for (index = 0; index < plans.length; index += 1) {
      var plan = plans[index];
      if (!plan.wantsCurve) continue;
      var targetTime = isProtected && typeof plan.canonicalTime === "number" ? plan.canonicalTime : plan.time;
      failedTarget = "time=" + targetTime;
      // Easing can retime roving keys. Only value writes can insert keys and shift indices.
      var keyIndex;
      if (firstValue < 0) {
        keyIndex = plan.keyIndex;
      } else if (isProtected && hasRovingKey) {
        keyIndex = plan.boundIndex;
        if (!plan.isRoving) {
          var curveActualTime = adobepyAfterEffectsRequireKeyTime(property, keyIndex);
          if (Math.abs(curveActualTime - targetTime) > setTimeTol) {
            throw new Error("After Effects keyframe time mismatch at index " + keyIndex +
              ": expected " + targetTime + ", got " + curveActualTime);
          }
        }
      } else if (isProtected) {
        keyIndex = adobepyAfterEffectsFindUniqueIndexInSorted(postValueTimes, targetTime, setTimeTol);
      } else {
        keyIndex = adobepyAfterEffectsFindKeyIndex(property, plan.time);
      }
      if (!keyIndex) throw new Error("Unable to locate keyframe at time " + targetTime);
      // Capture both sides first: setting temporal ease may reset interpolation on the side the caller omitted.
      var resolvedInInterp = typeof plan.inInterp !== "undefined" ? plan.inInterp : property.keyInInterpolationType(keyIndex);
      var resolvedOutInterp = typeof plan.outInterp !== "undefined" ? plan.outInterp : property.keyOutInterpolationType(keyIndex);
      if (typeof plan.inEase !== "undefined" || typeof plan.outEase !== "undefined") {
        property.setTemporalEaseAtKey(
          keyIndex,
          typeof plan.inEase !== "undefined" ? plan.inEase : property.keyInTemporalEase(keyIndex),
          typeof plan.outEase !== "undefined" ? plan.outEase : property.keyOutTemporalEase(keyIndex)
        );
      }
      property.setInterpolationTypeAtKey(keyIndex, resolvedInInterp, resolvedOutInterp);
      curvesApplied += 1;
    }
    if (isProtected) {
      stage = "readback";
      failedTarget = null;
      var finalCount = adobepyAfterEffectsRequireKeyCount(property);
      if (finalCount < 1) {
        throw new Error("After Effects keyframe readback returned empty key set");
      }
      if (finalCount !== plannedSlots.length) {
        throw new Error("After Effects keyframe count mismatch after set: expected " + plannedSlots.length + ", got " + finalCount);
      }
      var prevActualSetTime = null;
      var readbackTimes = [];
      for (index = 0; index < finalCount; index += 1) {
        failedTarget = "index=" + (index + 1);
        var actualSetTime = adobepyAfterEffectsRequireKeyTime(property, index + 1);
        if (prevActualSetTime !== null && actualSetTime <= prevActualSetTime) {
          throw new Error("After Effects keyframe times are not strictly increasing at index " + (index + 1) +
            ": previous " + prevActualSetTime + ", got " + actualSetTime);
        }
        prevActualSetTime = actualSetTime;
        readbackTimes.push(actualSetTime);
        if (!plannedSlots[index].isRoving && Math.abs(actualSetTime - plannedSlots[index].time) > setTimeTol) {
          throw new Error("After Effects keyframe time mismatch at index " + (index + 1) +
            ": expected " + plannedSlots[index].time + ", got " + actualSetTime);
        }
      }
      var verifyTol = setTimeTol;
      for (index = 0; index < expectedByTime.length; index += 1) {
        var exp = expectedByTime[index];
        var verifyIdx = exp.boundIndex;
        failedTarget = exp.isRoving ? ("index=" + verifyIdx) : ("time=" + exp.time);
        if (!verifyIdx || verifyIdx < 1 || verifyIdx > finalCount) {
          throw new Error("After Effects keyframe readback missing bound key at index " + verifyIdx);
        }
        if (!exp.isRoving) {
          var verifiedTime = readbackTimes[verifyIdx - 1];
          if (Math.abs(verifiedTime - exp.time) > verifyTol) {
            throw new Error("After Effects keyframe time mismatch at index " + verifyIdx +
              ": expected " + exp.time + ", got " + verifiedTime);
          }
        }
        var actualVal = adobepyAfterEffectsRequireReadableKeyValue(property.keyValue(verifyIdx), valueType, property, layer, verifyIdx);
        if (exp.hasValue && !adobepyAfterEffectsValuesMatch(actualVal, exp.value, valueType)) {
          throw new Error("After Effects keyframe value readback mismatch at " + failedTarget);
        }
        if (typeof exp.inInterp !== "undefined" && typeof property.keyInInterpolationType === "function") {
          var actualIn = adobepyAfterEffectsInterpName(property.keyInInterpolationType(verifyIdx));
          var wantIn = adobepyAfterEffectsInterpName(exp.inInterp);
          if (actualIn !== wantIn) {
            throw new Error("After Effects keyframe inInterpolation readback mismatch at " + failedTarget + ": expected " + wantIn + ", got " + actualIn);
          }
        }
        if (typeof exp.outInterp !== "undefined" && typeof property.keyOutInterpolationType === "function") {
          var actualOut = adobepyAfterEffectsInterpName(property.keyOutInterpolationType(verifyIdx));
          var wantOut = adobepyAfterEffectsInterpName(exp.outInterp);
          if (actualOut !== wantOut) {
            throw new Error("After Effects keyframe outInterpolation readback mismatch at " + failedTarget + ": expected " + wantOut + ", got " + actualOut);
          }
        }
        if (typeof exp.inEase !== "undefined") {
          var actualInEase = adobepyAfterEffectsTrySerializeEase(property, "keyInTemporalEase", verifyIdx, true, easeDims);
          if (!adobepyAfterEffectsEaseMatches(actualInEase, exp.inEase)) {
            throw new Error("After Effects keyframe inEase readback mismatch at " + failedTarget);
          }
        }
        if (typeof exp.outEase !== "undefined") {
          var actualOutEase = adobepyAfterEffectsTrySerializeEase(property, "keyOutTemporalEase", verifyIdx, true, easeDims);
          if (!adobepyAfterEffectsEaseMatches(actualOutEase, exp.outEase)) {
            throw new Error("After Effects keyframe outEase readback mismatch at " + failedTarget);
          }
        }
        verifiedCount += 1;
      }
    }
  }
  if (isProtected) {
    adobepyAfterEffectsRequireUndoGroup();
    var failure = null;
    var closeFailure = null;
    app.beginUndoGroup(undoName);
    try {
      applyKeyframeBatch();
      stage = "endUndoGroup";
      failedTarget = null;
    } catch (error) {
      failure = error && error.message ? String(error.message) : String(error);
    } finally {
      try {
        app.endUndoGroup();
      } catch (closeError) {
        closeFailure = closeError && closeError.message ? String(closeError.message) : String(closeError);
      }
    }
    if (failure !== null || closeFailure !== null) {
      var stageCompleted = stage === "setValueAtTime"
        ? valuesWritten
        : (stage === "setCurve" ? curvesApplied : verifiedCount);
      var stageTotal = stage === "setValueAtTime"
        ? totalValueOps
        : (stage === "setCurve" ? totalCurveOps : expectedByTime.length);
      var phaseSummary = "values=" + valuesWritten + "/" + totalValueOps +
        ", curves=" + curvesApplied + "/" + totalCurveOps +
        ", verified=" + verifiedCount + "/" + expectedByTime.length;
      throw new Error(adobepyAfterEffectsFormatBatchError("setKeyframesWithOptions", stage, stageCompleted, stageTotal, failedTarget, failure, closeFailure, phaseSummary));
    }
    var layerResult = adobepyAfterEffectsLayer(layer, comp);
    if (!layerResult || String(layerResult.compId) !== String(adobepySafeValue(comp, "id")) ||
        String(layerResult.id) !== String(adobepySafeValue(layer, "id"))) {
      throw new Error("After Effects layer identity mismatch after setKeyframesWithOptions; inspect the layer before retrying");
    }
    return layerResult;
  }
  applyKeyframeBatch();
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsRemoveKeyframes(project, compKey, layerKey, options) {
  if (!adobepyAfterEffectsIsPlainObject(options)) {
    throw new Error("After Effects removeKeyframes options object required");
  }
  adobepyAfterEffectsEditFields(
    options,
    "|path|property|indices|times|startTime|endTime|all|timeTolerance|expectedProjectPath|undoName|"
  );
  project = adobepyAfterEffectsRequireEditProject(options.expectedProjectPath);
  var undoName = adobepyAfterEffectsUndoName(options.undoName, "Remove property keyframes");
  var target = adobepyAfterEffectsPropertyTarget(project, compKey, layerKey, true);
  var comp = target.comp;
  var layer = target.layer;
  var hasPath = Object.prototype.hasOwnProperty.call(options, "path") &&
    typeof options.path !== "undefined" && options.path !== null;
  var hasProperty = Object.prototype.hasOwnProperty.call(options, "property") &&
    typeof options.property !== "undefined" && options.property !== null;
  if (hasPath === hasProperty) {
    throw new Error("Specify either path or property, not both");
  }
  var property;
  var canonicalPath;
  var resolvedSegments;
  if (hasPath) {
    var resolved = adobepyAfterEffectsResolveKeyframePath(layer, options.path);
    property = resolved.property;
    canonicalPath = resolved.path;
    resolvedSegments = resolved.segments;
  } else {
    if (typeof options.property !== "string" || options.property.length === 0) {
      throw new Error("After Effects property name must be a non-empty string");
    }
    property = adobepyAfterEffectsTransformProperty(layer, options.property);
    var propMn = String(adobepySafeValue(property, "matchName") || options.property);
    var txGroup = adobepySafeValue(layer, "property") ? layer.property("ADBE Transform Group") : null;
    canonicalPath = ["ADBE Transform Group", propMn];
    resolvedSegments = [
      {
        matchName: "ADBE Transform Group",
        name: adobepyStringOrNull(adobepySafeValue(txGroup, "name")),
        matchedBy: "matchName"
      },
      {
        matchName: adobepyStringOrNull(adobepySafeValue(property, "matchName")),
        name: adobepyStringOrNull(adobepySafeValue(property, "name")),
        matchedBy: (options.property === propMn ||
          Object.prototype.hasOwnProperty.call(ADOBEPY_AE_LEGACY_TRANSFORM_NAMES, options.property) ||
          Object.prototype.hasOwnProperty.call(ADOBEPY_AE_EXTENDED_TRANSFORM_NAMES, options.property))
          ? "matchName"
          : "name"
      }
    ];
  }
  var valueType = adobepyAfterEffectsCheckKeyframeProperty(layer, property, "remove", true);
  if (typeof property.removeKey !== "function") {
    throw new Error("After Effects Property.removeKey unavailable");
  }
  var hasTolerance = Object.prototype.hasOwnProperty.call(options, "timeTolerance") &&
    typeof options.timeTolerance !== "undefined" && options.timeTolerance !== null;
  var hasIndices = Object.prototype.hasOwnProperty.call(options, "indices") &&
    typeof options.indices !== "undefined" && options.indices !== null;
  var hasTimes = Object.prototype.hasOwnProperty.call(options, "times") &&
    typeof options.times !== "undefined" && options.times !== null;
  var hasStart = Object.prototype.hasOwnProperty.call(options, "startTime") &&
    typeof options.startTime !== "undefined" && options.startTime !== null;
  var hasEnd = Object.prototype.hasOwnProperty.call(options, "endTime") &&
    typeof options.endTime !== "undefined" && options.endTime !== null;
  var hasAll = Object.prototype.hasOwnProperty.call(options, "all") &&
    typeof options.all !== "undefined" && options.all !== null;
  if (hasStart !== hasEnd) {
    throw new Error("startTime and endTime must be provided together");
  }
  var hasRange = hasStart && hasEnd;
  var selectorCount = (hasIndices ? 1 : 0) + (hasTimes ? 1 : 0) + (hasRange ? 1 : 0) + (hasAll ? 1 : 0);
  if (selectorCount !== 1) {
    throw new Error("Specify exactly one selector: indices, times, startTime/endTime, or all");
  }
  if (hasTolerance && !hasTimes) {
    throw new Error("After Effects timeTolerance is only supported with the times selector");
  }
  var tolerance = 1e-4;
  if (hasTolerance) {
    tolerance = adobepyAfterEffectsFiniteNumber(options.timeTolerance, "timeTolerance");
    if (tolerance < 0 || tolerance > 0.5) {
      throw new Error("After Effects timeTolerance must be within [0, 0.5]");
    }
  }
  if (hasAll && options.all !== true) {
    throw new Error("After Effects all selector must be boolean true");
  }
  var beforeCount = adobepyAfterEffectsRequireKeyCount(property);
  var keyTimes = [];
  var keyRoving = [];
  var prevRmKeyTime = null;
  var i;
  for (i = 1; i <= beforeCount; i += 1) {
    var rmKt = adobepyAfterEffectsRequireKeyTime(property, i);
    if (prevRmKeyTime !== null && rmKt <= prevRmKeyTime) {
      throw new Error("After Effects keyframe times are not strictly increasing at index " + i +
        ": previous " + prevRmKeyTime + ", got " + rmKt);
    }
    prevRmKeyTime = rmKt;
    keyTimes.push(rmKt);
    keyRoving.push(Boolean(
      property.isSpatial &&
      i > 1 &&
      i < beforeCount &&
      typeof property.keyRoving === "function" &&
      property.keyRoving(i)
    ));
  }
  var targetIndices = [];
  var seen = {};
  if (hasIndices) {
    if (!adobepyAfterEffectsIsArray(options.indices) || options.indices.length === 0) {
      throw new Error("After Effects indices must be a non-empty array");
    }
    for (i = 0; i < options.indices.length; i += 1) {
      var rawIdx = options.indices[i];
      if (typeof rawIdx !== "number" || !isFinite(rawIdx) || Math.floor(rawIdx) !== rawIdx || rawIdx < 1) {
        throw new Error("After Effects keyframe indices must be 1-based positive integers");
      }
      if (rawIdx > beforeCount) {
        throw new Error("After Effects keyframe index out of range: " + rawIdx + " (numKeys=" + beforeCount + ")");
      }
      if (Object.prototype.hasOwnProperty.call(seen, String(rawIdx))) {
        throw new Error("Duplicate After Effects keyframe index: " + rawIdx);
      }
      seen[String(rawIdx)] = true;
      targetIndices.push(rawIdx);
    }
  } else if (hasTimes) {
    if (!adobepyAfterEffectsIsArray(options.times) || options.times.length === 0) {
      throw new Error("After Effects times must be a non-empty array");
    }
    for (i = 0; i < options.times.length; i += 1) {
      var reqTime = adobepyAfterEffectsFiniteNumber(options.times[i], "times[" + i + "]");
      var matchedIdx = adobepyAfterEffectsFindUniqueIndexInSorted(keyTimes, reqTime, tolerance);
      if (matchedIdx === 0) {
        throw new Error("Unable to locate keyframe at time " + reqTime);
      }
      if (Object.prototype.hasOwnProperty.call(seen, String(matchedIdx))) {
        throw new Error("Duplicate After Effects keyframe target from times selector at index " + matchedIdx);
      }
      seen[String(matchedIdx)] = true;
      targetIndices.push(matchedIdx);
    }
  } else if (hasRange) {
    var startTime = adobepyAfterEffectsFiniteNumber(options.startTime, "startTime");
    var endTime = adobepyAfterEffectsFiniteNumber(options.endTime, "endTime");
    if (startTime > endTime) {
      throw new Error("startTime must be less than or equal to endTime");
    }
    // Exact closed interval [startTime, endTime]; timeTolerance is rejected for ranges.
    for (i = 0; i < keyTimes.length; i += 1) {
      if (keyTimes[i] >= startTime && keyTimes[i] <= endTime) {
        seen[String(i + 1)] = true;
        targetIndices.push(i + 1);
      }
    }
  } else if (hasAll) {
    for (i = 1; i <= beforeCount; i += 1) {
      seen[String(i)] = true;
      targetIndices.push(i);
    }
  }
  var removedIndices = targetIndices.slice(0).sort(function (a, b) { return a - b; });
  var removedTimes = [];
  for (i = 0; i < removedIndices.length; i += 1) {
    removedTimes.push(keyTimes[removedIndices[i] - 1]);
  }
  var expectedRemainingTimes = [];
  var expectedRemainingIndices = [];
  var expectedRemainingRoving = [];
  for (i = 0; i < keyTimes.length; i += 1) {
    if (!Object.prototype.hasOwnProperty.call(seen, String(i + 1))) {
      expectedRemainingTimes.push(keyTimes[i]);
      expectedRemainingIndices.push(i + 1);
      expectedRemainingRoving.push(keyRoving[i]);
    }
  }
  var expectedRemainingValues = [];
  if (expectedRemainingTimes.length > 0) {
    if (typeof property.keyValue !== "function") {
      throw new Error("After Effects Property.keyValue unavailable");
    }
    var rmEaseDims = adobepyAfterEffectsEaseDimension(property);
    for (i = 0; i < expectedRemainingIndices.length; i += 1) {
      var remIdx = expectedRemainingIndices[i];
      expectedRemainingValues.push(
        adobepyAfterEffectsRequireReadableKeyValue(
          property.keyValue(remIdx),
          valueType,
          property,
          layer,
          remIdx
        )
      );
      if (typeof property.keyInInterpolationType === "function") {
        adobepyAfterEffectsRequireValidInterp(
          property.keyInInterpolationType(remIdx),
          "key[" + remIdx + "].inInterpolation"
        );
      }
      if (typeof property.keyOutInterpolationType === "function") {
        adobepyAfterEffectsRequireValidInterp(
          property.keyOutInterpolationType(remIdx),
          "key[" + remIdx + "].outInterpolation"
        );
      }
      adobepyAfterEffectsTrySerializeEase(property, "keyInTemporalEase", remIdx, true, rmEaseDims);
      adobepyAfterEffectsTrySerializeEase(property, "keyOutTemporalEase", remIdx, true, rmEaseDims);
    }
  }
  var descIndices = removedIndices.slice(0).reverse();
  var rmFailure = null;
  var rmCloseFailure = null;
  var rmCompleted = 0;
  var rmStage = "removeKey";
  var rmFailedTarget = null;
  if (descIndices.length > 0) {
    adobepyAfterEffectsRequireUndoGroup();
    app.beginUndoGroup(undoName);
    try {
      for (i = 0; i < descIndices.length; i += 1) {
        rmFailedTarget = "index=" + descIndices[i];
        property.removeKey(descIndices[i]);
        rmCompleted += 1;
      }
      rmStage = "endUndoGroup";
      rmFailedTarget = null;
    } catch (rmErr) {
      rmFailure = rmErr && rmErr.message ? String(rmErr.message) : String(rmErr);
    } finally {
      try {
        app.endUndoGroup();
      } catch (rmCloseErr) {
        rmCloseFailure = rmCloseErr && rmCloseErr.message ? String(rmCloseErr.message) : String(rmCloseErr);
      }
    }
    if (rmFailure !== null || rmCloseFailure !== null) {
      throw new Error(adobepyAfterEffectsFormatBatchError(
        "removeKeyframes",
        rmStage,
        rmCompleted,
        descIndices.length,
        rmFailedTarget,
        rmFailure,
        rmCloseFailure,
        "removed=" + rmCompleted + "/" + descIndices.length
      ));
    }
  }
  var remainingCount;
  var remainingKeyframes;
  var retimedRemainingKeys = [];
  try {
    remainingCount = adobepyAfterEffectsRequireKeyCount(property);
    var expectedRemaining = beforeCount - descIndices.length;
    if (remainingCount !== expectedRemaining) {
      throw new Error("After Effects keyframe removal count mismatch: expected " + expectedRemaining + ", got " + remainingCount);
    }
    remainingKeyframes = adobepyAfterEffectsSerializeKeyframes(property, true, valueType, layer);
    if (remainingKeyframes.length !== expectedRemainingTimes.length) {
      throw new Error("After Effects remaining keyframe list mismatch: expected " + expectedRemainingTimes.length + ", got " + remainingKeyframes.length);
    }
    var minRmGap = adobepyAfterEffectsMinPositiveGap(expectedRemainingTimes, removedTimes);
    var rmTimeTol = minRmGap > 0 ? Math.min(1e-6, minRmGap / 4) : 1e-6;
    for (i = 0; i < expectedRemainingTimes.length; i += 1) {
      rmFailedTarget = "index=" + (i + 1);
      if (i > 0 && remainingKeyframes[i].time <= remainingKeyframes[i - 1].time) {
        throw new Error("After Effects remaining keyframe times are not strictly increasing at index " + (i + 1) +
          ": previous " + remainingKeyframes[i - 1].time + ", got " + remainingKeyframes[i].time);
      }
      var timeDelta = Math.abs(remainingKeyframes[i].time - expectedRemainingTimes[i]);
      if (descIndices.length > 0 && expectedRemainingRoving[i]) {
        if (remainingKeyframes[i].time !== expectedRemainingTimes[i]) {
          retimedRemainingKeys.push({
            index: i + 1,
            previousTime: expectedRemainingTimes[i],
            time: remainingKeyframes[i].time
          });
        }
      } else if (timeDelta > rmTimeTol) {
        throw new Error("After Effects remaining keyframe time mismatch: expected " + expectedRemainingTimes[i] + ", got " + remainingKeyframes[i].time);
      }
      if (!adobepyAfterEffectsValuesMatch(remainingKeyframes[i].value, expectedRemainingValues[i], valueType)) {
        throw new Error("After Effects remaining keyframe value mismatch at index " + (i + 1));
      }
    }
  } catch (readErr) {
    throw new Error(adobepyAfterEffectsFormatBatchError(
      "removeKeyframes",
      "readback",
      rmCompleted,
      descIndices.length,
      rmFailedTarget,
      readErr && readErr.message ? String(readErr.message) : String(readErr),
      null,
      "removed=" + rmCompleted + "/" + descIndices.length
    ));
  }
  var removeReceipt = {
    compId: adobepySafeValue(comp, "id"),
    layerId: adobepySafeValue(layer, "id"),
    path: canonicalPath,
    resolvedSegments: resolvedSegments,
    propertyName: String(adobepySafeValue(property, "name") || ""),
    matchName: String(adobepySafeValue(property, "matchName") || ""),
    removedCount: descIndices.length,
    removedIndices: removedIndices,
    removedTimes: removedTimes,
    remainingCount: remainingCount,
    remainingKeyframes: remainingKeyframes
  };
  if (retimedRemainingKeys.length > 0) {
    removeReceipt.retimedRemainingKeys = retimedRemainingKeys;
  }
  return removeReceipt;
}

function adobepyAfterEffectsMoveLayer(project, compKey, layerKey, method, targetKey) {
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var layer = adobepyAfterEffectsRequireLayer(comp, layerKey);
  if (typeof layer[method] !== "function") throw new Error("After Effects Layer." + method + " unavailable");
  if (method === "moveBefore" || method === "moveAfter") {
    layer[method](adobepyAfterEffectsRequireLayer(comp, targetKey));
  } else {
    layer[method]();
  }
  return adobepyAfterEffectsLayer(layer, comp);
}

function adobepyAfterEffectsTransformProperty(layer, name) {
  var names = {
    anchor_point: "ADBE Anchor Point",
    position: "ADBE Position",
    scale: "ADBE Scale",
    rotation: "ADBE Rotate Z",
    opacity: "ADBE Opacity",
    x_rotation: "ADBE Rotate X",
    y_rotation: "ADBE Rotate Y",
    z_rotation: "ADBE Rotate Z",
    orientation: "ADBE Orientation",
    x_position: "ADBE Position_0",
    y_position: "ADBE Position_1",
    z_position: "ADBE Position_2"
  };
  var matchName = names[name] || name;
  var transform = layer.property("ADBE Transform Group");
  var property = transform && transform.property(matchName);
  if (!property) throw new Error("After Effects transform property unavailable: " + name);
  return property;
}

function adobepyAfterEffectsItems(project) {
  var result = [];
  if (!project) return result;
  for (var index = 1; index <= Number(project.numItems || 0); index += 1) {
    var item = project.item(index);
    var serialized = adobepyAfterEffectsItem(item, project, index);
    if (serialized) result.push(serialized);
  }
  return result;
}

function adobepyAfterEffectsItemsByType(project, itemType) {
  var items = adobepyAfterEffectsItems(project);
  var result = [];
  for (var index = 0; index < items.length; index += 1) {
    if (items[index].itemType === itemType) result.push(items[index]);
  }
  return result;
}

function adobepyAfterEffectsSelectedItems(project) {
  var items = adobepyAfterEffectsItems(project);
  var result = [];
  for (var index = 0; index < items.length; index += 1) {
    if (items[index].selected === true) result.push(items[index]);
  }
  return result;
}

function adobepyAfterEffectsItemsByName(project, name) {
  var items = adobepyAfterEffectsItems(project);
  var result = [];
  for (var index = 0; index < items.length; index += 1) {
    if (items[index].name === name) result.push(items[index]);
  }
  return result;
}

function adobepyAfterEffectsFindItemById(project, id) {
  if (!project) return null;
  for (var index = 1; index <= Number(project.numItems || 0); index += 1) {
    var item = project.item(index);
    if (String(adobepySafeValue(item, "id")) === String(id)) return item;
  }
  return null;
}

function adobepyAfterEffectsItem(item, project, index) {
  if (!item) return null;
  var parent = adobepySafeValue(item, "parentFolder");
  var source = adobepySafeValue(item, "mainSource");
  var sourceFile = source ? adobepySafeValue(source, "file") : null;
  var file = adobepySafeValue(item, "file") || sourceFile;
  var itemType = adobepyAfterEffectsItemType(item);
  var missingFootage = adobepySafeValue(item, "footageMissing");
  if (typeof missingFootage === "undefined") missingFootage = adobepySafeValue(source, "missingFootage");
  return {
    id: adobepySafeValue(item, "id"),
    index: typeof index === "number" ? index : adobepyAfterEffectsItemIndex(project, item),
    name: String(adobepySafeValue(item, "name") || ""),
    typeName: String(adobepySafeValue(item, "typeName") || ""),
    itemType: itemType,
    parentFolderId: parent ? adobepySafeValue(parent, "id") : null,
    parentFolderName: parent ? String(adobepySafeValue(parent, "name") || "") : null,
    selected: Boolean(adobepySafeValue(item, "selected")),
    isActive: Boolean(project && project.activeItem === item),
    width: adobepyNumberOrNull(adobepySafeValue(item, "width")),
    height: adobepyNumberOrNull(adobepySafeValue(item, "height")),
    duration: adobepyNumberOrNull(adobepySafeValue(item, "duration")),
    frameRate: adobepyNumberOrNull(adobepySafeValue(item, "frameRate")),
    hasVideo: adobepyBooleanOrNull(adobepySafeValue(item, "hasVideo")),
    hasAudio: adobepyBooleanOrNull(adobepySafeValue(item, "hasAudio")),
    filePath: file ? String(adobepySafeValue(file, "fsName") || adobepySafeValue(file, "fullName") || "") : null,
    missingFootage: adobepyBooleanOrNull(missingFootage),
    itemCount: adobepyNumberOrNull(adobepySafeValue(item, "numItems")),
    numLayers: adobepyNumberOrNull(adobepySafeValue(item, "numLayers")),
    workAreaStart: adobepyNumberOrNull(adobepySafeValue(item, "workAreaStart")),
    workAreaDuration: adobepyNumberOrNull(adobepySafeValue(item, "workAreaDuration")),
    pixelAspect: adobepyNumberOrNull(adobepySafeValue(item, "pixelAspect")),
    bgColor: itemType === "composition" ? adobepyAfterEffectsA3ColorOrNull(adobepySafeValue(item, "bgColor")) : null,
    displayStartTime: adobepyNumberOrNull(adobepySafeValue(item, "displayStartTime")),
    motionBlur: adobepyBooleanOrNull(adobepySafeValue(item, "motionBlur")),
    shutterAngle: adobepyNumberOrNull(adobepySafeValue(item, "shutterAngle")),
    renderer: typeof adobepySafeValue(item, "renderer") === "string" ? item.renderer : null,
    renderers: itemType === "composition" ? adobepyAfterEffectsA3RenderersOrNull(adobepySafeValue(item, "renderers")) : null,
    typename: itemType === "composition" ? "CompItem" : itemType === "footage" ? "FootageItem" : itemType === "folder" ? "FolderItem" : "Item"
  };
}

function adobepyAfterEffectsItemType(item) {
  var typeName = String(adobepySafeValue(item, "typeName") || "").toLowerCase();
  if (typeName.indexOf("composition") >= 0 || typeof adobepySafeValue(item, "numLayers") !== "undefined") return "composition";
  if (typeName.indexOf("footage") >= 0 || adobepySafeValue(item, "mainSource")) return "footage";
  if (typeName.indexOf("folder") >= 0 || typeof adobepySafeValue(item, "numItems") !== "undefined") return "folder";
  return typeName || "item";
}

function adobepyAfterEffectsItemIndex(project, item) {
  if (!project || !item) return null;
  for (var index = 1; index <= Number(project.numItems || 0); index += 1) {
    if (project.item(index) === item) return index;
  }
  return null;
}

function adobepyAfterEffectsRequireComp(project, idOrName) {
  var comp = adobepyAfterEffectsFindItemById(project, idOrName);
  if (!comp) {
    var byName = adobepyAfterEffectsItemsByName(project, String(idOrName || ""));
    if (byName.length > 0) comp = adobepyAfterEffectsFindItemById(project, byName[0].id);
  }
  if (!comp || adobepyAfterEffectsItemType(comp) !== "composition") throw new Error("After Effects composition unavailable");
  return comp;
}

function adobepyAfterEffectsLayers(comp) {
  var result = [];
  var count = Number(adobepySafeValue(comp, "numLayers") || 0);
  for (var index = 1; index <= count; index += 1) {
    result.push(adobepyAfterEffectsLayer(comp.layer(index), comp));
  }
  return result;
}

function adobepyAfterEffectsSelectedLayers(comp) {
  var selected = adobepySafeValue(comp, "selectedLayers") || [];
  var result = [];
  for (var index = 0; index < selected.length; index += 1) {
    result.push(adobepyAfterEffectsLayer(selected[index], comp));
  }
  return result;
}

function adobepyAfterEffectsFindLayer(comp, idOrName) {
  if (!comp) return null;
  var count = Number(adobepySafeValue(comp, "numLayers") || 0);
  for (var index = 1; index <= count; index += 1) {
    var candidate = comp.layer(index);
    if (String(adobepySafeValue(candidate, "id")) === String(idOrName)) return candidate;
  }
  for (var index = 1; index <= count; index += 1) {
    var layer = comp.layer(index);
    var values = [adobepySafeValue(layer, "index"), adobepySafeValue(layer, "name"), index];
    for (var valueIndex = 0; valueIndex < values.length; valueIndex += 1) {
      if (String(values[valueIndex]) === String(idOrName)) return layer;
    }
  }
  return null;
}

function adobepyAfterEffectsRequireLayer(comp, idOrName) {
  var layer = adobepyAfterEffectsFindLayer(comp, idOrName);
  if (!layer) throw new Error("After Effects layer unavailable");
  return layer;
}

function adobepyAfterEffectsFindLayerById(comp, layerId) {
  if (!comp || layerId === null || typeof layerId === "undefined") return null;
  if (typeof layerId !== "number" && typeof layerId !== "string") return null;
  if (String(layerId) === "") return null;
  var count = Number(adobepySafeValue(comp, "numLayers") || 0);
  for (var index = 1; index <= count; index += 1) {
    var candidate = comp.layer(index);
    var candidateId = adobepySafeValue(candidate, "id");
    if (candidateId !== null && typeof candidateId !== "undefined" && String(candidateId) === String(layerId)) return candidate;
  }
  return null;
}

function adobepyAfterEffectsRequireLayerById(comp, layerId) {
  if (layerId === null || typeof layerId === "undefined" || String(layerId) === "") {
    throw new Error("After Effects stable layer id required");
  }
  var layer = adobepyAfterEffectsFindLayerById(comp, layerId);
  if (!layer) throw new Error("After Effects layer unavailable for stable id: " + String(layerId));
  return layer;
}

function adobepyAfterEffectsLayer(layer, comp) {
  if (!layer) return null;
  var source = adobepySafeValue(layer, "source");
  var parent = adobepySafeValue(layer, "parent");
  var layerType = adobepyAfterEffectsLayerType(layer);
  var typeName = adobepyAfterEffectsLayerClassName(layer);
  var threeDLayer = adobepySafeValue(layer, "threeDLayer");
  if (typeof threeDLayer === "undefined" && (layerType === "camera" || layerType === "light")) threeDLayer = true;
  return {
    id: adobepySafeValue(layer, "id"),
    index: adobepyNumberOrNull(adobepySafeValue(layer, "index")),
    name: String(adobepySafeValue(layer, "name") || ""),
    typeName: typeName,
    layerType: layerType,
    compId: adobepySafeValue(comp, "id"),
    sourceId: source ? adobepySafeValue(source, "id") : null,
    sourceName: source ? String(adobepySafeValue(source, "name") || "") : null,
    selected: adobepyBooleanOrNull(adobepySafeValue(layer, "selected")),
    enabled: adobepyBooleanOrNull(adobepySafeValue(layer, "enabled")),
    solo: adobepyBooleanOrNull(adobepySafeValue(layer, "solo")),
    locked: adobepyBooleanOrNull(adobepySafeValue(layer, "locked")),
    shy: adobepyBooleanOrNull(adobepySafeValue(layer, "shy")),
    isText: layerType === "text",
    threeDLayer: adobepyBooleanOrNull(threeDLayer),
    nullLayer: adobepyBooleanOrNull(adobepySafeValue(layer, "nullLayer")),
    parentId: parent ? adobepySafeValue(parent, "id") : null,
    parentName: parent ? String(adobepySafeValue(parent, "name") || "") : null,
    startTime: adobepyNumberOrNull(adobepySafeValue(layer, "startTime")),
    inPoint: adobepyNumberOrNull(adobepySafeValue(layer, "inPoint")),
    outPoint: adobepyNumberOrNull(adobepySafeValue(layer, "outPoint")),
    stretch: adobepyNumberOrNull(adobepySafeValue(layer, "stretch")),
    width: adobepyNumberOrNull(adobepySafeValue(layer, "width")),
    height: adobepyNumberOrNull(adobepySafeValue(layer, "height")),
    hasVideo: adobepyBooleanOrNull(adobepySafeValue(layer, "hasVideo")),
    hasAudio: adobepyBooleanOrNull(adobepySafeValue(layer, "hasAudio")),
    typename: layerType === "text" ? "TextLayer" : layerType === "camera" ? "CameraLayer" : layerType === "light" ? "LightLayer" : layerType === "shapelayer" ? "ShapeLayer" : "Layer"
  };
}

function adobepyAfterEffectsLayerClassName(layer) {
  var declared = adobepySafeValue(layer, "typeName");
  if (typeof declared === "string" && declared) return declared;
  // ExtendScript Layer objects in After Effects 25.6 do not expose a usable
  // typeName/typename string; their native constructor identifies the kind.
  try {
    if (typeof TextLayer !== "undefined" && layer instanceof TextLayer) return "TextLayer";
    if (typeof CameraLayer !== "undefined" && layer instanceof CameraLayer) return "CameraLayer";
    if (typeof LightLayer !== "undefined" && layer instanceof LightLayer) return "LightLayer";
    if (typeof ShapeLayer !== "undefined" && layer instanceof ShapeLayer) return "ShapeLayer";
    if (typeof AVLayer !== "undefined" && layer instanceof AVLayer) return "AVLayer";
  } catch (error) {
    // Fall through to the empty type; old mock objects may not provide constructors.
  }
  return "";
}

function adobepyAfterEffectsLayerType(layer) {
  var typeName = adobepyAfterEffectsLayerClassName(layer).toLowerCase();
  if (typeName.indexOf("text") >= 0 || adobepyAfterEffectsTextProperty(layer)) return "text";
  if (typeName.indexOf("camera") >= 0) return "camera";
  if (typeName.indexOf("light") >= 0) return "light";
  return typeName || "av";
}

function adobepyAfterEffectsMasks(layer) {
  var group = adobepyPropertyGroup(layer, "ADBE Mask Parade");
  var result = [];
  var count = Number(adobepySafeValue(group, "numProperties") || 0);
  for (var index = 1; index <= count; index += 1) {
    result.push(adobepyAfterEffectsMask(group.property(index), index));
  }
  return result;
}

function adobepyAfterEffectsMask(mask, index) {
  if (!mask) return null;
  return {
    id: adobepySafeValue(mask, "id"),
    index: index,
    name: String(adobepySafeValue(mask, "name") || ""),
    maskMode: String(adobepySafeValue(mask, "maskMode") || ""),
    inverted: adobepyBooleanOrNull(adobepySafeValue(mask, "inverted")),
    locked: adobepyBooleanOrNull(adobepySafeValue(mask, "locked")),
    rotoBezier: adobepyBooleanOrNull(adobepySafeValue(mask, "rotoBezier")),
    opacity: adobepyPropertyValue(mask, "ADBE Mask Opacity"),
    feather: adobepyPropertyValue(mask, "ADBE Mask Feather"),
    expansion: adobepyPropertyValue(mask, "ADBE Mask Expansion"),
    typename: "MaskPropertyGroup"
  };
}

function adobepyAfterEffectsEffects(layer) {
  var group = adobepyPropertyGroup(layer, "ADBE Effect Parade");
  var result = [];
  var count = Number(adobepySafeValue(group, "numProperties") || 0);
  for (var index = 1; index <= count; index += 1) {
    result.push(adobepyAfterEffectsEffect(group.property(index), index));
  }
  return result;
}

function adobepyAfterEffectsEffectByName(layer, name) {
  var effects = adobepyAfterEffectsEffects(layer);
  for (var index = 0; index < effects.length; index += 1) {
    if (effects[index].name === name || effects[index].matchName === name) return effects[index];
  }
  return null;
}

function adobepyAfterEffectsEffect(effect, index) {
  if (!effect) return null;
  return {
    id: adobepySafeValue(effect, "id"),
    index: index,
    name: String(adobepySafeValue(effect, "name") || ""),
    matchName: String(adobepySafeValue(effect, "matchName") || ""),
    enabled: adobepyBooleanOrNull(adobepySafeValue(effect, "enabled")),
    active: adobepyBooleanOrNull(adobepySafeValue(effect, "active")),
    selected: adobepyBooleanOrNull(adobepySafeValue(effect, "selected")),
    propertyCount: adobepyNumberOrNull(adobepySafeValue(effect, "numProperties")),
    typename: "EffectPropertyGroup"
  };
}

var ADOBEPY_AE_LIST_PROPS_DEFAULT_MAX_DEPTH = 3;
var ADOBEPY_AE_LIST_PROPS_MAX_DEPTH_LIMIT = 16;
var ADOBEPY_AE_LIST_PROPS_DEFAULT_MAX_NODES = 200;
var ADOBEPY_AE_LIST_PROPS_MAX_NODES_LIMIT = 2000;
var ADOBEPY_AE_MAX_SIBLING_HINTS = 20;
var ADOBEPY_AE_ROOT_NAMED_GROUPS = [
  "ADBE Marker",
  "ADBE Time Remapping",
  "ADBE MTrackers",
  "ADBE Mask Parade",
  "ADBE Effect Parade",
  "ADBE Transform Group",
  "ADBE Layer Styles",
  "ADBE Geometry Options Group",
  "ADBE Extrsn Options Group",
  "ADBE Material Options Group",
  "ADBE Audio Group",
  "ADBE Text Properties",
  "ADBE Root Vectors Group",
  "ADBE Camera Options Group",
  "ADBE Light Options Group",
  "ADBE Plane Options Group",
  "ADBE Data Group"
];
var ADOBEPY_AE_PROPERTY_VALUE_TYPES = [
  "NO_VALUE",
  "ThreeD_SPATIAL",
  "ThreeD",
  "TwoD_SPATIAL",
  "TwoD",
  "OneD",
  "COLOR",
  "CUSTOM_VALUE",
  "MARKER",
  "LAYER_INDEX",
  "MASK_INDEX",
  "SHAPE",
  "TEXT_DOCUMENT"
];

function adobepyAfterEffectsIsPlainObject(value) {
  return value !== null && typeof value === "object" && !adobepyAfterEffectsIsArray(value);
}

function adobepyAfterEffectsAvailableEffects(filter) {
  var queryFilter = null;
  var categoryFilter = null;
  var limitFilter = null;
  if (filter !== null && typeof filter !== "undefined") {
    if (!adobepyAfterEffectsIsPlainObject(filter)) {
      throw new Error("After Effects effects filter must be an object");
    }
    for (var key in filter) {
      if (!Object.prototype.hasOwnProperty.call(filter, key)) continue;
      if (key !== "query" && key !== "category" && key !== "limit") {
        throw new Error("Unsupported After Effects effects filter key: " + key);
      }
      var val = filter[key];
      if (val !== null && typeof val !== "undefined") {
        if (key === "limit") {
          if (typeof val !== "number" || !isFinite(val) || val < 0 || Math.floor(val) !== val) {
            throw new Error("After Effects effects filter limit must be a non-negative integer");
          }
          limitFilter = val;
        } else {
          if (typeof val !== "string") {
            throw new Error("After Effects effects filter " + key + " must be a string");
          }
          if (key === "query") queryFilter = val.toLowerCase();
          if (key === "category") categoryFilter = val.toLowerCase();
        }
      }
    }
  }
  var catalog = adobepySafeValue(app, "effects");
  if (!catalog || typeof catalog !== "object") {
    throw new Error("After Effects app.effects unavailable");
  }
  var total = adobepySafeValue(catalog, "length");
  if (typeof total !== "number" || !isFinite(total) || total < 0 || Math.floor(total) !== total) {
    throw new Error("After Effects app.effects unavailable");
  }
  var matched = [];
  var categorySeen = {};
  var categories = [];
  for (var index = 0; index < total; index += 1) {
    if (limitFilter !== null && matched.length >= limitFilter) break;
    var item = catalog[index];
    if (!item || typeof item !== "object") continue;
    var displayNameRaw = adobepySafeValue(item, "displayName");
    var matchNameRaw = adobepySafeValue(item, "matchName");
    var categoryRaw = adobepySafeValue(item, "category");
    var versionRaw = adobepySafeValue(item, "version");
    var displayName = typeof displayNameRaw === "string" ? displayNameRaw : (displayNameRaw !== null && typeof displayNameRaw !== "undefined" ? String(displayNameRaw) : "");
    var matchName = typeof matchNameRaw === "string" ? matchNameRaw : (matchNameRaw !== null && typeof matchNameRaw !== "undefined" ? String(matchNameRaw) : "");
    var category = typeof categoryRaw === "string" ? categoryRaw : (categoryRaw !== null && typeof categoryRaw !== "undefined" ? String(categoryRaw) : "");
    var version = null;
    if (typeof versionRaw === "string" && versionRaw.length > 0) {
      version = versionRaw;
    } else if (typeof versionRaw === "number" && isFinite(versionRaw)) {
      version = String(versionRaw);
    }
    if (categoryFilter !== null && category.toLowerCase() !== categoryFilter) continue;
    if (queryFilter !== null && queryFilter.length > 0) {
      if (displayName.toLowerCase().indexOf(queryFilter) < 0 &&
          matchName.toLowerCase().indexOf(queryFilter) < 0 &&
          category.toLowerCase().indexOf(queryFilter) < 0) {
        continue;
      }
    }
    matched.push({
      displayName: displayName,
      matchName: matchName,
      category: category,
      version: version
    });
    if (!Object.prototype.hasOwnProperty.call(categorySeen, category)) {
      categorySeen[category] = true;
      categories.push(category);
    }
  }
  categories.sort();
  return {
    totalCount: total,
    matchedCount: matched.length,
    categories: categories,
    effects: matched
  };
}

function adobepyAfterEffectsParseListPropertiesOptions(rawOptions) {
  var options = {
    maxDepth: ADOBEPY_AE_LIST_PROPS_DEFAULT_MAX_DEPTH,
    maxNodes: ADOBEPY_AE_LIST_PROPS_DEFAULT_MAX_NODES,
    onlyAnimated: false,
    includeExpressions: true,
    includeHidden: false,
    includeValues: false,
    time: null
  };
  if (rawOptions === null || typeof rawOptions === "undefined") return options;
  if (!adobepyAfterEffectsIsPlainObject(rawOptions)) {
    throw new Error("After Effects listProperties options must be an object");
  }
  for (var key in rawOptions) {
    if (!Object.prototype.hasOwnProperty.call(rawOptions, key)) continue;
    var val = rawOptions[key];
    if (typeof val === "undefined") continue;
    if (key === "maxDepth") {
      if (typeof val !== "number" || !isFinite(val) || Math.floor(val) !== val ||
          val < 0 || val > ADOBEPY_AE_LIST_PROPS_MAX_DEPTH_LIMIT) {
        throw new Error("After Effects listProperties maxDepth must be an integer within [0, " + ADOBEPY_AE_LIST_PROPS_MAX_DEPTH_LIMIT + "]");
      }
      options.maxDepth = val;
    } else if (key === "maxNodes") {
      if (typeof val !== "number" || !isFinite(val) || Math.floor(val) !== val ||
          val < 1 || val > ADOBEPY_AE_LIST_PROPS_MAX_NODES_LIMIT) {
        throw new Error("After Effects listProperties maxNodes must be an integer within [1, " + ADOBEPY_AE_LIST_PROPS_MAX_NODES_LIMIT + "]");
      }
      options.maxNodes = val;
    } else if (key === "onlyAnimated" || key === "includeExpressions" || key === "includeHidden" || key === "includeValues") {
      if (typeof val !== "boolean") {
        throw new Error("After Effects listProperties " + key + " must be a boolean");
      }
      options[key] = val;
    } else if (key === "time") {
      if (typeof val !== "number" || !isFinite(val) || val < 0) {
        throw new Error("After Effects listProperties time must be a non-negative finite number");
      }
      options.time = val;
    } else {
      throw new Error("Unsupported After Effects listProperties option: " + key);
    }
  }
  return options;
}

function adobepyAfterEffectsReadField(object, key, errors) {
  try {
    return object ? object[key] : undefined;
  } catch (error) {
    if (errors) {
      errors[key] = error && error.message ? String(error.message) : String(error);
    }
    return undefined;
  }
}

function adobepyAfterEffectsHasOwnKeys(object) {
  for (var key in object) {
    if (Object.prototype.hasOwnProperty.call(object, key)) return true;
  }
  return false;
}

function adobepyAfterEffectsPropertyTypeName(node, errors) {
  var rawType = adobepyAfterEffectsReadField(node, "propertyType", errors);
  if (typeof PropertyType !== "undefined") {
    if (typeof PropertyType.PROPERTY !== "undefined" && rawType === PropertyType.PROPERTY) return "PROPERTY";
    if (typeof PropertyType.INDEXED_GROUP !== "undefined" && rawType === PropertyType.INDEXED_GROUP) return "INDEXED_GROUP";
    if (typeof PropertyType.NAMED_GROUP !== "undefined" && rawType === PropertyType.NAMED_GROUP) return "NAMED_GROUP";
  }
  var count = adobepySafeValue(node, "numProperties");
  if (typeof count === "number" && isFinite(count) && count >= 0) return "NAMED_GROUP";
  return "PROPERTY";
}

function adobepyAfterEffectsAllPropertyValueType(property, errors) {
  var rawValueType = adobepyAfterEffectsReadField(property, "propertyValueType", errors);
  if (typeof PropertyValueType !== "undefined") {
    for (var index = 0; index < ADOBEPY_AE_PROPERTY_VALUE_TYPES.length; index += 1) {
      var name = ADOBEPY_AE_PROPERTY_VALUE_TYPES[index];
      if (typeof PropertyValueType[name] !== "undefined" && rawValueType === PropertyValueType[name]) {
        return name;
      }
    }
  }
  return "UNKNOWN";
}

var ADOBEPY_AE_MAX_PATH_SCAN = ADOBEPY_AE_LIST_PROPS_MAX_NODES_LIMIT;

function adobepyAfterEffectsReadSlot(group, index) {
  if (!group || typeof group.property !== "function") {
    return { ok: false, child: null, error: "After Effects property group unavailable" };
  }
  var child = null;
  try {
    child = group.property(index);
  } catch (error) {
    return {
      ok: false,
      child: null,
      error: error && error.message ? String(error.message) : String(error)
    };
  }
  if (!child) {
    return {
      ok: false,
      child: null,
      error: "Declared property slot " + index + " unavailable"
    };
  }
  return { ok: true, child: child, error: null };
}

function adobepyAfterEffectsReadNumProperties(group) {
  if (!group) {
    return { ok: false, count: 0, error: "After Effects property group unavailable" };
  }
  var rawCount;
  try {
    rawCount = group.numProperties;
  } catch (error) {
    return {
      ok: false,
      count: 0,
      error: error && error.message ? String(error.message) : String(error)
    };
  }
  if (typeof rawCount === "number" && isFinite(rawCount) && rawCount >= 0 && Math.floor(rawCount) === rawCount) {
    return { ok: true, count: rawCount, error: null };
  }
  return { ok: false, count: 0, error: "After Effects property group numProperties unavailable" };
}

function adobepyAfterEffectsReadIdentityField(node, key) {
  var value;
  try {
    value = node ? node[key] : undefined;
  } catch (error) {
    return { ok: false, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, value: null };
  }
  return { ok: true, value: value };
}

function adobepyAfterEffectsHasRootNamedGroup(group, seenRefs, seenMatchNames) {
  if (!group || typeof group.property !== "function") return false;
  for (var groupIndex = 0; groupIndex < ADOBEPY_AE_ROOT_NAMED_GROUPS.length; groupIndex += 1) {
    var probeName = ADOBEPY_AE_ROOT_NAMED_GROUPS[groupIndex];
    if (seenMatchNames && Object.prototype.hasOwnProperty.call(seenMatchNames, probeName)) continue;
    var probeRes = adobepyAfterEffectsProbeNamedRoot(group, probeName);
    if (!probeRes.ok) return true;
    var probed = probeRes.group;
    if (!probed) continue;
    var duplicate = false;
    if (seenRefs) {
      for (var refIndex = 0; refIndex < seenRefs.length; refIndex += 1) {
        if (seenRefs[refIndex] === probed) {
          duplicate = true;
          break;
        }
      }
    }
    if (duplicate) continue;
    var pMnRes = adobepyAfterEffectsReadIdentityField(probed, "matchName");
    var probedMatchName = pMnRes.ok && pMnRes.value ? pMnRes.value : probeName;
    if (seenMatchNames && Object.prototype.hasOwnProperty.call(seenMatchNames, probedMatchName)) continue;
    return true;
  }
  return false;
}

function adobepyAfterEffectsSummarizeProbeErrors(probeErrors) {
  var parts = [];
  for (var key in probeErrors) {
    if (!Object.prototype.hasOwnProperty.call(probeErrors, key)) continue;
    parts.push(key + ": " + probeErrors[key]);
    if (parts.length >= 4) break;
  }
  return parts.join("; ");
}

function adobepyAfterEffectsProbeNamedRoot(group, probeName) {
  if (!group || typeof group.property !== "function") {
    return { ok: true, group: null, error: null };
  }
  var child = null;
  try {
    child = group.property(probeName);
  } catch (error) {
    return {
      ok: false,
      group: null,
      error: error && error.message ? String(error.message) : String(error)
    };
  }
  return { ok: true, group: child || null, error: null };
}

function adobepyAfterEffectsCollectNamedRootProbes(group, enumItems, seenRefs, seenMatchNames, remainingSlots) {
  var allCandidates = [];
  var emitted = [];
  var probeErrors = {};
  var localRefs = seenRefs.slice(0);
  var localMatchNames = {};
  for (var mk in seenMatchNames) {
    if (Object.prototype.hasOwnProperty.call(seenMatchNames, mk)) localMatchNames[mk] = true;
  }
  var hasReadError = false;
  var hasIdentityError = false;
  var hasCollision = false;
  var budgetTruncated = false;

  if (typeof group.property !== "function") {
    return {
      emitted: emitted,
      allCandidates: allCandidates,
      budgetTruncated: false,
      hasReadError: false,
      hasIdentityError: false,
      hasCollision: false,
      probeErrors: probeErrors,
      allSelectorCounts: adobepyAfterEffectsSelectorCounts(enumItems)
    };
  }

  // Phase 1: scan all fixed root named-group candidates for identity & lookup integrity.
  for (var groupIndex = 0; groupIndex < ADOBEPY_AE_ROOT_NAMED_GROUPS.length; groupIndex += 1) {
    var probeName = ADOBEPY_AE_ROOT_NAMED_GROUPS[groupIndex];
    if (Object.prototype.hasOwnProperty.call(localMatchNames, probeName)) continue;
    var probeRes = adobepyAfterEffectsProbeNamedRoot(group, probeName);
    if (!probeRes.ok) {
      hasReadError = true;
      probeErrors[probeName] = probeRes.error;
      continue;
    }
    var probed = probeRes.group;
    if (!probed) continue;
    var duplicate = false;
    for (var refIndex = 0; refIndex < localRefs.length; refIndex += 1) {
      if (localRefs[refIndex] === probed) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) continue;
    var pMnRes = adobepyAfterEffectsReadIdentityField(probed, "matchName");
    var pNmRes = adobepyAfterEffectsReadIdentityField(probed, "name");
    var probedMatchName = (pMnRes.ok && pMnRes.value) ? pMnRes.value : probeName;
    if (Object.prototype.hasOwnProperty.call(localMatchNames, probedMatchName)) continue;
    localRefs.push(probed);
    localMatchNames[probedMatchName] = true;
    var cand = {
      child: probed,
      slotIndex: null,
      fromNamedProbe: true,
      verifiedNamedSegment: null,
      matchName: pMnRes.ok ? pMnRes.value : null,
      name: pNmRes.ok ? pNmRes.value : null
    };
    if (!pMnRes.ok || !pNmRes.ok || !pMnRes.value) {
      hasIdentityError = true;
      probeErrors[probeName] = "Named root group identity unavailable";
      allCandidates.push(cand);
      continue;
    }
    var verifyRes = adobepyAfterEffectsProbeNamedRoot(group, pMnRes.value);
    if (!verifyRes.ok || verifyRes.group !== probed) {
      hasReadError = true;
      probeErrors[pMnRes.value] = verifyRes.ok ? "Named root group lookup mismatch" : verifyRes.error;
      allCandidates.push(cand);
      continue;
    }
    allCandidates.push(cand);
  }

  // Phase 2: if any candidate failed identity or lookup verification, omit ALL
  // named-only root groups because resolver lookup cannot guarantee integrity.
  if (hasReadError || hasIdentityError) {
    return {
      emitted: emitted,
      allCandidates: allCandidates,
      budgetTruncated: false,
      hasReadError: hasReadError,
      hasIdentityError: hasIdentityError,
      hasCollision: false,
      probeErrors: probeErrors,
      allSelectorCounts: null
    };
  }

  // Compute bidirectional selector counts across ALL enumerated slots + ALL root candidates.
  var combined = enumItems.concat(allCandidates);
  var allSelectorCounts = adobepyAfterEffectsSelectorCounts(combined);
  var validUncollided = [];
  for (var cIdx = 0; cIdx < allCandidates.length; cIdx += 1) {
    var candidate = allCandidates[cIdx];
    if (allSelectorCounts[candidate.matchName] !== 1) {
      hasCollision = true;
      probeErrors[candidate.matchName] = "Ambiguous named root group selector";
      continue;
    }
    candidate.verifiedNamedSegment = candidate.matchName;
    validUncollided.push(candidate);
  }

  var remaining = remainingSlots < 0 ? 0 : remainingSlots;
  for (var vIdx = 0; vIdx < validUncollided.length; vIdx += 1) {
    if (remaining <= 0) {
      budgetTruncated = true;
      break;
    }
    emitted.push(validUncollided[vIdx]);
    remaining -= 1;
  }

  return {
    emitted: emitted,
    allCandidates: allCandidates,
    budgetTruncated: budgetTruncated,
    hasReadError: hasReadError,
    hasIdentityError: hasIdentityError,
    hasCollision: hasCollision,
    probeErrors: probeErrors,
    allSelectorCounts: allSelectorCounts
  };
}

function adobepyAfterEffectsCollectChildrenBounded(group, isRootLayer, maxSlots) {
  var items = [];
  var allLookupItems = [];
  var failedSlots = [];
  var seenRefs = [];
  var seenMatchNames = {};
  var probeErrors = {};
  var hasReadError = false;
  var hasProbeReadError = false;
  var hasProbeIdentityError = false;
  var hasCollision = false;
  var identitiesIncomplete = false;
  var enumeratedAll = true;
  var allSelectorCounts = null;
  var countRes = adobepyAfterEffectsReadNumProperties(group);
  if (!countRes.ok) {
    return {
      items: items,
      allLookupItems: allLookupItems,
      failedSlots: failedSlots,
      enumeratedAll: false,
      hasReadError: true,
      hasProbeReadError: false,
      hasProbeIdentityError: false,
      hasCollision: false,
      identitiesIncomplete: true,
      declaredCount: 0,
      countError: countRes.error,
      probeErrors: probeErrors,
      probeErrorSummary: "",
      allSelectorCounts: null
    };
  }
  var count = countRes.count;
  var budget = maxSlots < 0 ? 0 : maxSlots;
  var enumLimit = count < budget ? count : budget;
  if (count > enumLimit) enumeratedAll = false;
  for (var index = 1; index <= enumLimit; index += 1) {
    var slot = adobepyAfterEffectsReadSlot(group, index);
    if (!slot.ok) {
      failedSlots.push({ slotIndex: index, error: slot.error });
      hasReadError = true;
      continue;
    }
    var mnRes = adobepyAfterEffectsReadIdentityField(slot.child, "matchName");
    var nmRes = adobepyAfterEffectsReadIdentityField(slot.child, "name");
    if (!mnRes.ok || !nmRes.ok) identitiesIncomplete = true;
    var enumItem = {
      child: slot.child,
      slotIndex: index,
      fromNamedProbe: false,
      verifiedNamedSegment: null,
      matchName: mnRes.value,
      name: nmRes.value
    };
    items.push(enumItem);
    allLookupItems.push(enumItem);
    seenRefs.push(slot.child);
    if (mnRes.value) seenMatchNames[mnRes.value] = true;
  }
  // Named-only root groups can only be verified and emitted when all declared
  // enumerated slots were read completely with strict string identities.
  if (isRootLayer && enumeratedAll && !hasReadError && !identitiesIncomplete) {
    var probeRes = adobepyAfterEffectsCollectNamedRootProbes(
      group,
      items,
      seenRefs,
      seenMatchNames,
      budget - (items.length + failedSlots.length)
    );
    items = items.concat(probeRes.emitted);
    allLookupItems = allLookupItems.concat(probeRes.allCandidates);
    probeErrors = probeRes.probeErrors;
    allSelectorCounts = probeRes.allSelectorCounts;
    if (probeRes.budgetTruncated) enumeratedAll = false;
    if (probeRes.hasReadError) hasProbeReadError = true;
    if (probeRes.hasIdentityError) hasProbeIdentityError = true;
    if (probeRes.hasCollision) hasCollision = true;
  } else if (isRootLayer && enumeratedAll && (hasReadError || identitiesIncomplete)) {
    if (adobepyAfterEffectsHasRootNamedGroup(group, seenRefs, seenMatchNames)) {
      probeErrors.rootNamedGroups = "Skipped named-only root groups because declared root slot identities are incomplete";
    }
  }
  return {
    items: items,
    allLookupItems: allLookupItems,
    failedSlots: failedSlots,
    enumeratedAll: enumeratedAll,
    hasReadError: hasReadError,
    hasProbeReadError: hasProbeReadError,
    hasProbeIdentityError: hasProbeIdentityError,
    hasCollision: hasCollision,
    identitiesIncomplete: identitiesIncomplete,
    declaredCount: count,
    countError: null,
    probeErrors: probeErrors,
    probeErrorSummary: adobepyAfterEffectsSummarizeProbeErrors(probeErrors),
    allSelectorCounts: allSelectorCounts
  };
}

function adobepyAfterEffectsSelectorCounts(items) {
  var counts = {};
  for (var index = 0; index < items.length; index += 1) {
    var mn = items[index].matchName;
    var nm = items[index].name;
    if (mn) {
      counts[mn] = Object.prototype.hasOwnProperty.call(counts, mn) ? counts[mn] + 1 : 1;
    }
    if (nm && nm !== mn) {
      counts[nm] = Object.prototype.hasOwnProperty.call(counts, nm) ? counts[nm] + 1 : 1;
    }
  }
  return counts;
}

function adobepyAfterEffectsChildSegment(childInfo, selectorCounts, canProveUnique) {
  if (childInfo.fromNamedProbe === true) {
    return childInfo.verifiedNamedSegment;
  }
  var mn = childInfo.matchName;
  if (canProveUnique && selectorCounts && mn && selectorCounts[mn] === 1) {
    return mn;
  }
  return childInfo.slotIndex;
}

function adobepyAfterEffectsFormatSiblingHint(mn, nm, slotIndex) {
  if (mn && nm && mn !== nm) return nm + " (" + mn + ")";
  if (mn) return mn;
  if (nm) return nm;
  if (slotIndex !== null && typeof slotIndex !== "undefined") return "#" + slotIndex;
  return "";
}

function adobepyAfterEffectsResolveDiscoveryPath(layer, path) {
  if (path === null || typeof path === "undefined") {
    return { target: layer, isRoot: true, path: [] };
  }
  if (!adobepyAfterEffectsIsArray(path)) {
    throw new Error("After Effects property path must be an array");
  }
  var current = layer;
  var isRoot = true;
  var resolvedPath = [];
  var resolvedSegments = [];
  for (var index = 0; index < path.length; index += 1) {
    var segment = path[index];
    if (!current || typeof current.property !== "function") {
      throw new Error("After Effects property group unavailable");
    }
    var nextNode = null;
    var nextSeg = null;
    var matchedBy = null;
    if (typeof segment === "number" && isFinite(segment) && segment >= 1 && Math.floor(segment) === segment) {
      var indexedSlot = adobepyAfterEffectsReadSlot(current, segment);
      if (!indexedSlot.ok) {
        var idxHints = [];
        var idxCountRaw = adobepySafeValue(current, "numProperties");
        var idxCount = (typeof idxCountRaw === "number" && isFinite(idxCountRaw) && idxCountRaw >= 0) ? Math.floor(idxCountRaw) : 0;
        var hintLimit = idxCount < ADOBEPY_AE_MAX_SIBLING_HINTS ? idxCount : ADOBEPY_AE_MAX_SIBLING_HINTS;
        for (var hi = 1; hi <= hintLimit; hi += 1) {
          var hs = adobepyAfterEffectsReadSlot(current, hi);
          if (!hs.ok) continue;
          var hMn = adobepyStringOrNull(adobepySafeValue(hs.child, "matchName"));
          var hNm = adobepyStringOrNull(adobepySafeValue(hs.child, "name"));
          var hText = adobepyAfterEffectsFormatSiblingHint(hMn, hNm, hi);
          if (hText) idxHints.push(hText);
        }
        if (idxCount > hintLimit) idxHints.push("... (" + (idxCount - hintLimit) + " more)");
        throw new Error(
          "After Effects property unavailable: " + String(segment) +
          (idxHints.length > 0 ? "; available siblings: " + idxHints.join(", ") : "")
        );
      }
      nextNode = indexedSlot.child;
      // Preserve explicit 1-based index for O(1) lookup and guaranteed uniqueness.
      nextSeg = segment;
      matchedBy = "index";
    } else if (typeof segment === "string" && segment.length > 0) {
      var indexedGroup = typeof PropertyType !== "undefined" &&
        typeof PropertyType.INDEXED_GROUP !== "undefined" &&
        adobepySafeValue(current, "propertyType") === PropertyType.INDEXED_GROUP;
      var countRes = adobepyAfterEffectsReadNumProperties(current);
      if (!countRes.ok) {
        throw new Error(countRes.error);
      }
      var count = countRes.count;
      if (count > ADOBEPY_AE_MAX_PATH_SCAN) {
        throw new Error(
          "After Effects property group exceeds bounded string lookup limit (" +
          ADOBEPY_AE_MAX_PATH_SCAN + "); use an explicit 1-based index"
        );
      }
      var collected = adobepyAfterEffectsCollectChildrenBounded(current, isRoot, ADOBEPY_AE_MAX_PATH_SCAN + ADOBEPY_AE_ROOT_NAMED_GROUPS.length);
      if (collected.countError) {
        throw new Error(collected.countError);
      }
      var lookupItems = collected.allLookupItems;
      var foundInfo = null;
      var hints = [];
      for (var sIndex = 0; sIndex < lookupItems.length; sIndex += 1) {
        var info = lookupItems[sIndex];
        if (hints.length < ADOBEPY_AE_MAX_SIBLING_HINTS) {
          var hint = adobepyAfterEffectsFormatSiblingHint(info.matchName, info.name, info.slotIndex);
          if (hint) hints.push(hint);
        }
        if (info.matchName === segment || info.name === segment) {
          if (foundInfo) {
            throw new Error("Ambiguous After Effects property: " + segment + "; use an explicit index");
          }
          foundInfo = info;
        }
      }
      if (foundInfo) {
        if (collected.failedSlots.length > 0) {
          throw new Error(
            "After Effects property group child unavailable: " +
            collected.failedSlots[0].slotIndex + "; use an explicit index"
          );
        }
        if (collected.identitiesIncomplete || collected.hasProbeIdentityError) {
          throw new Error(
            "After Effects property identity unavailable during lookup: " +
            segment + (collected.probeErrorSummary ? " (" + collected.probeErrorSummary + ")" : "") +
            "; use an explicit index"
          );
        }
        if (collected.hasProbeReadError) {
          throw new Error(
            "After Effects named root group validation failed (" +
            (collected.probeErrorSummary || "lookup mismatch") +
            "); use an explicit index"
          );
        }
        var selectorCounts = collected.allSelectorCounts || adobepyAfterEffectsSelectorCounts(lookupItems);
        var canProveUnique = collected.enumeratedAll && !collected.hasReadError &&
          !collected.identitiesIncomplete && !collected.hasProbeReadError && !collected.hasProbeIdentityError;
        if (foundInfo.fromNamedProbe) {
          if (!foundInfo.verifiedNamedSegment) {
            throw new Error(
              "Ambiguous After Effects named root group canonical path: " +
              String(foundInfo.matchName || segment) +
              (collected.probeErrorSummary ? " (" + collected.probeErrorSummary + ")" : "")
            );
          }
          nextNode = foundInfo.child;
          nextSeg = foundInfo.verifiedNamedSegment;
        } else {
          nextNode = foundInfo.child;
          nextSeg = adobepyAfterEffectsChildSegment(foundInfo, selectorCounts, canProveUnique);
        }
        matchedBy = foundInfo.matchName === segment ? "matchName" : "name";
      } else if (!indexedGroup && !collected.hasReadError && !collected.hasProbeReadError &&
                 !collected.identitiesIncomplete && !collected.hasProbeIdentityError && collected.enumeratedAll) {
        var fallbackProbe = adobepyAfterEffectsProbeNamedRoot(current, segment);
        if (!fallbackProbe.ok) {
          throw new Error(
            "After Effects named root group validation failed (" + fallbackProbe.error +
            "); use an explicit index"
          );
        }
        var named = fallbackProbe.group;
        if (named) {
          var namedMn = adobepyAfterEffectsReadIdentityField(named, "matchName");
          var namedNm = adobepyAfterEffectsReadIdentityField(named, "name");
          if (namedMn.ok && namedNm.ok && (namedMn.value === segment || namedNm.value === segment)) {
            nextNode = named;
            nextSeg = namedMn.value || segment;
            matchedBy = namedMn.value === segment ? "matchName" : "name";
          }
        }
      }
      if (!nextNode) {
        if (lookupItems.length > ADOBEPY_AE_MAX_SIBLING_HINTS) {
          hints.push("... (" + (lookupItems.length - ADOBEPY_AE_MAX_SIBLING_HINTS) + " more)");
        }
        var failureNote = "";
        if (collected.failedSlots.length > 0) {
          failureNote = "; slot " + collected.failedSlots[0].slotIndex + " unreadable";
        } else if (collected.probeErrorSummary) {
          failureNote = "; " + collected.probeErrorSummary;
        }
        throw new Error(
          "After Effects property unavailable: " + String(segment) +
          failureNote +
          (hints.length > 0 ? "; available siblings: " + hints.join(", ") : "")
        );
      }
    } else {
      throw new Error("Invalid After Effects property path segment");
    }
    resolvedPath.push(nextSeg);
    resolvedSegments.push({
      matchName: adobepyStringOrNull(adobepySafeValue(nextNode, "matchName")),
      name: adobepyStringOrNull(adobepySafeValue(nextNode, "name")),
      matchedBy: matchedBy
    });
    current = nextNode;
    isRoot = false;
  }
  return { target: current, isRoot: isRoot, path: resolvedPath, segments: resolvedSegments };
}

function adobepyAfterEffectsBuildNodeMetadata(node, nodePath, fallbackIndex, options, errors) {
  var nameRaw = adobepyAfterEffectsReadField(node, "name", errors);
  var matchNameRaw = adobepyAfterEffectsReadField(node, "matchName", errors);
  var propIndexRaw = adobepyAfterEffectsReadField(node, "propertyIndex", errors);
  var propertyType = adobepyAfterEffectsPropertyTypeName(node, errors);
  var elidedRaw = adobepyAfterEffectsReadField(node, "elided", errors);
  var activeRaw = adobepyAfterEffectsReadField(node, "active", errors);
  var enabledRaw = adobepyAfterEffectsReadField(node, "enabled", errors);
  var canSetEnabledRaw = adobepyAfterEffectsReadField(node, "canSetEnabled", errors);
  var isModifiedRaw = adobepyAfterEffectsReadField(node, "isModified", errors);
  var propIndex = adobepyNumberOrNull(propIndexRaw);
  if (propIndex === null && fallbackIndex !== null && fallbackIndex >= 1) propIndex = fallbackIndex;
  return {
    name: typeof nameRaw === "string" ? nameRaw : (nameRaw !== null && typeof nameRaw !== "undefined" ? String(nameRaw) : ""),
    matchName: typeof matchNameRaw === "string" ? matchNameRaw : (matchNameRaw !== null && typeof matchNameRaw !== "undefined" ? String(matchNameRaw) : ""),
    propertyIndex: propIndex,
    propertyType: propertyType,
    path: nodePath,
    elided: adobepyBooleanOrNull(elidedRaw),
    active: adobepyBooleanOrNull(activeRaw),
    enabled: adobepyBooleanOrNull(enabledRaw),
    canSetEnabled: adobepyBooleanOrNull(canSetEnabledRaw),
    isModified: adobepyBooleanOrNull(isModifiedRaw)
  };
}

function adobepyAfterEffectsIsHiddenNode(base, valueType) {
  if (base.elided === true) return false;
  if (base.propertyType === "PROPERTY" && valueType === "NO_VALUE") return true;
  if (base.active === false && base.canSetEnabled !== true) return true;
  return false;
}

function adobepyAfterEffectsLeafValue(node, valueType, options, errors) {
  if (!options.includeValues || valueType === "NO_VALUE" || valueType === "UNKNOWN") {
    return { hasValue: false, value: null, valueAtTime: null };
  }
  var sampleTime = options.time;
  var read = null;
  try {
    if (sampleTime !== null) {
      if (typeof node.valueAtTime !== "function") {
        throw new Error("Property does not support time-based value reads");
      }
      read = node.valueAtTime(sampleTime, false);
    } else {
      read = node.value;
    }
  } catch (error) {
    errors.value = error && error.message ? String(error.message) : String(error);
    return { hasValue: true, value: null, valueAtTime: sampleTime };
  }
  if (typeof read === "number") {
    if (!isFinite(read)) {
      errors.value = "Property value is not a finite number";
      return { hasValue: true, value: null, valueAtTime: sampleTime };
    }
    return { hasValue: true, value: read, valueAtTime: sampleTime };
  }
  if (typeof read === "boolean" || typeof read === "string" || read === null || typeof read === "undefined") {
    return { hasValue: true, value: read === undefined ? null : read, valueAtTime: sampleTime };
  }
  if (adobepyAfterEffectsIsArray(read)) {
    var values = [];
    for (var index = 0; index < read.length; index += 1) {
      var item = read[index];
      if (typeof item === "number") {
        if (!isFinite(item)) {
          errors.value = "Property value is not a finite number";
          return { hasValue: true, value: null, valueAtTime: sampleTime };
        }
        values.push(item);
      } else if (typeof item === "boolean" || typeof item === "string" || item === null || typeof item === "undefined") {
        values.push(item === undefined ? null : item);
      } else {
        values.push(null);
        errors.value = "Unsupported After Effects property value element";
        return { hasValue: true, value: values, valueAtTime: sampleTime };
      }
    }
    return { hasValue: true, value: values, valueAtTime: sampleTime };
  }
  errors.value = "Unsupported After Effects property value type";
  return { hasValue: true, value: null, valueAtTime: sampleTime };
}

function adobepyAfterEffectsSerializeLeaf(node, base, options, errors, state) {
  var valueType = adobepyAfterEffectsAllPropertyValueType(node, errors);
  var valueInfo = adobepyAfterEffectsLeafValue(node, valueType, options, errors);
  var numKeysRaw = adobepyAfterEffectsReadField(node, "numKeys", errors);
  var canVaryRaw = adobepyAfterEffectsReadField(node, "canVaryOverTime", errors);
  var isVaryingRaw = adobepyAfterEffectsReadField(node, "isTimeVarying", errors);
  var unitsRaw = adobepyAfterEffectsReadField(node, "unitsText", errors);
  var hasMinRaw = adobepyAfterEffectsReadField(node, "hasMin", errors);
  var hasMaxRaw = adobepyAfterEffectsReadField(node, "hasMax", errors);
  var hasMin = adobepyBooleanOrNull(hasMinRaw);
  var hasMax = adobepyBooleanOrNull(hasMaxRaw);
  var minValue = null;
  var maxValue = null;
  if (hasMin === true) {
    minValue = adobepyNumberOrNull(adobepyAfterEffectsReadField(node, "minValue", errors));
  }
  if (hasMax === true) {
    maxValue = adobepyNumberOrNull(adobepyAfterEffectsReadField(node, "maxValue", errors));
  }
  var isDropdownRaw = adobepyAfterEffectsReadField(node, "isDropdownEffect", errors);
  var isSepLeaderRaw = adobepyAfterEffectsReadField(node, "isSeparationLeader", errors);
  var isSepFollowerRaw = adobepyAfterEffectsReadField(node, "isSeparationFollower", errors);
  var isSepLeader = adobepyBooleanOrNull(isSepLeaderRaw);
  var isSepFollower = adobepyBooleanOrNull(isSepFollowerRaw);
  var dimensionsSeparated = null;
  if (isSepLeader === true) {
    dimensionsSeparated = adobepyBooleanOrNull(adobepyAfterEffectsReadField(node, "dimensionsSeparated", errors));
  }
  var separationDimension = null;
  if (isSepFollower === true) {
    separationDimension = adobepyNumberOrNull(adobepyAfterEffectsReadField(node, "separationDimension", errors));
  }
  var exprEnabledForFilter = false;
  var canSetExpr = null;
  var exprEnabled = false;
  var exprText = "";
  var exprError = "";
  if (options.includeExpressions || options.onlyAnimated) {
    var canSetExprRaw = adobepyAfterEffectsReadField(node, "canSetExpression", errors);
    canSetExpr = adobepyBooleanOrNull(canSetExprRaw);
    if (canSetExpr === true) {
      var exprEnabledRaw = adobepyAfterEffectsReadField(node, "expressionEnabled", errors);
      exprEnabled = exprEnabledRaw === true;
      exprEnabledForFilter = exprEnabled;
      if (options.includeExpressions) {
        var exprRaw = adobepyAfterEffectsReadField(node, "expression", errors);
        var exprErrRaw = adobepyAfterEffectsReadField(node, "expressionError", errors);
        exprText = typeof exprRaw === "string" ? exprRaw : (exprRaw !== null && typeof exprRaw !== "undefined" ? String(exprRaw) : "");
        exprError = typeof exprErrRaw === "string" ? exprErrRaw : (exprErrRaw !== null && typeof exprErrRaw !== "undefined" ? String(exprErrRaw) : "");
      }
    }
  }
  var out = {
    name: base.name,
    matchName: base.matchName,
    propertyIndex: base.propertyIndex,
    propertyType: base.propertyType,
    path: base.path,
    elided: base.elided,
    active: base.active,
    enabled: base.enabled,
    canSetEnabled: base.canSetEnabled,
    isModified: base.isModified,
    valueType: valueType,
    numKeys: adobepyNumberOrNull(numKeysRaw),
    canVaryOverTime: adobepyBooleanOrNull(canVaryRaw),
    isTimeVarying: adobepyBooleanOrNull(isVaryingRaw),
    unitsText: adobepyStringOrNull(unitsRaw),
    hasMin: hasMin,
    minValue: minValue,
    hasMax: hasMax,
    maxValue: maxValue,
    isDropdownEffect: adobepyBooleanOrNull(isDropdownRaw),
    isSeparationLeader: isSepLeader,
    isSeparationFollower: isSepFollower,
    dimensionsSeparated: dimensionsSeparated,
    separationDimension: separationDimension
  };
  if (options.includeExpressions) {
    out.canSetExpression = canSetExpr;
    out.expressionEnabled = exprEnabled;
    out.expression = exprText;
    out.expressionError = exprError;
  }
  if (valueInfo.hasValue) {
    out.value = valueInfo.value;
    out.valueAtTime = valueInfo.valueAtTime;
  }
  // Animation state is uncertain when numKeys or isTimeVarying could not be read;
  // never let onlyAnimated silently drop the leaf and its diagnostics.
  var animationUnknown = Object.prototype.hasOwnProperty.call(errors, "numKeys") ||
    Object.prototype.hasOwnProperty.call(errors, "isTimeVarying");
  if (adobepyAfterEffectsHasOwnKeys(errors)) {
    out.metadataErrors = errors;
  }
  if (animationUnknown) state.hitReadError = true;
  return {
    node: out,
    valueType: valueType,
    isAnimated: (out.numKeys !== null && out.numKeys > 0) || out.isTimeVarying === true || exprEnabledForFilter,
    animationUnknown: animationUnknown
  };
}

function adobepyAfterEffectsHasVisibleDescendantAtDepthLimit(group, isRootLayer, options, state, parentErrors) {
  var hasVisible = false;
  var countRes = adobepyAfterEffectsReadNumProperties(group);
  if (!countRes.ok) {
    if (parentErrors && !Object.prototype.hasOwnProperty.call(parentErrors, "numProperties")) {
      parentErrors.numProperties = countRes.error;
    }
    state.hitReadError = true;
    return true;
  }
  var count = countRes.count;
  if (options.includeHidden && count > 0) {
    if (!isRootLayer) return true;
    // Root layers must still validate named-only root probes below.
    hasVisible = true;
  }
  if (count === 0 && !isRootLayer) {
    return false;
  }
  var seenRefs = [];
  var seenMatchNames = {};
  for (var index = 1; index <= count; index += 1) {
    if (state.probeCount >= state.probeLimit) {
      state.hitMaxNodes = true;
      return hasVisible;
    }
    state.probeCount += 1;
    var slot = adobepyAfterEffectsReadSlot(group, index);
    if (!slot.ok) {
      if (parentErrors) {
        parentErrors["slot:" + index] = slot.error;
      }
      state.hitReadError = true;
      return true;
    }
    if (hasVisible) {
      seenRefs.push(slot.child);
      continue;
    }
    var tmpErrors = {};
    var tmpBase = adobepyAfterEffectsBuildNodeMetadata(slot.child, [], index, options, tmpErrors);
    var valueType = tmpBase.propertyType === "PROPERTY" ? adobepyAfterEffectsAllPropertyValueType(slot.child, tmpErrors) : null;
    if (options.includeHidden || !adobepyAfterEffectsIsHiddenNode(tmpBase, valueType)) {
      hasVisible = true;
      if (!isRootLayer) return true;
    }
    seenRefs.push(slot.child);
    if (tmpBase.matchName) seenMatchNames[tmpBase.matchName] = true;
  }
  if (isRootLayer && typeof group.property === "function") {
    // Named-only root probes are validated once here, including when a declared
    // slot already proved visibility, so throwing lookups are never mistaken for
    // a normal maxDepth truncation and maxNodes is never double-charged.
    for (var groupIndex = 0; groupIndex < ADOBEPY_AE_ROOT_NAMED_GROUPS.length; groupIndex += 1) {
      var probeName = ADOBEPY_AE_ROOT_NAMED_GROUPS[groupIndex];
      if (Object.prototype.hasOwnProperty.call(seenMatchNames, probeName)) continue;
      if (state.probeCount >= state.probeLimit) {
        state.hitMaxNodes = true;
        return hasVisible;
      }
      state.probeCount += 1;
      var probeRes = adobepyAfterEffectsProbeNamedRoot(group, probeName);
      if (!probeRes.ok) {
        state.hitReadError = true;
        if (parentErrors) parentErrors["namedGroup:" + probeName] = probeRes.error;
        return true;
      }
      var probed = probeRes.group;
      if (!probed) continue;
      var duplicate = false;
      for (var refIndex = 0; refIndex < seenRefs.length; refIndex += 1) {
        if (seenRefs[refIndex] === probed) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) continue;
      seenRefs.push(probed);
      if (hasVisible) continue;
      var pErrors = {};
      var pBase = adobepyAfterEffectsBuildNodeMetadata(probed, [], null, options, pErrors);
      var pMatchName = pBase.matchName || probeName;
      if (Object.prototype.hasOwnProperty.call(seenMatchNames, pMatchName)) continue;
      var pValueType = pBase.propertyType === "PROPERTY" ? adobepyAfterEffectsAllPropertyValueType(probed, pErrors) : null;
      if (options.includeHidden || !adobepyAfterEffectsIsHiddenNode(pBase, pValueType)) {
        hasVisible = true;
      }
      seenMatchNames[pMatchName] = true;
    }
  }
  return hasVisible;
}

function adobepyAfterEffectsVisitChild(child, childPath, slotIndex, depth, options, state, result) {
  var errors = {};
  var base = adobepyAfterEffectsBuildNodeMetadata(child, childPath, slotIndex, options, errors);
  if (base.propertyType === "PROPERTY") {
    var leaf = adobepyAfterEffectsSerializeLeaf(child, base, options, errors, state);
    if (!options.includeHidden && adobepyAfterEffectsIsHiddenNode(base, leaf.valueType)) {
      return;
    }
    if (options.onlyAnimated && !leaf.isAnimated && !leaf.animationUnknown) {
      return;
    }
    state.returnedCount += 1;
    result.children.push(leaf.node);
    return;
  }
  if (!options.includeHidden && adobepyAfterEffectsIsHiddenNode(base, null)) {
    return;
  }
  var numPropsRes = adobepyAfterEffectsReadNumProperties(child);
  var numProps = numPropsRes.ok ? numPropsRes.count : null;
  if (!numPropsRes.ok) {
    errors.numProperties = numPropsRes.error;
  }
  var groupNode = {
    name: base.name,
    matchName: base.matchName,
    propertyIndex: base.propertyIndex,
    propertyType: base.propertyType,
    path: base.path,
    elided: base.elided,
    active: base.active,
    enabled: base.enabled,
    canSetEnabled: base.canSetEnabled,
    isModified: base.isModified,
    numProperties: numProps,
    children: [],
    childrenTruncated: false
  };
  if (!numPropsRes.ok) {
    groupNode.childrenTruncated = true;
    state.hitReadError = true;
  } else if (depth >= options.maxDepth) {
    state.probeLimit = state.slotReadLimit - state.slotReads;
    if (adobepyAfterEffectsHasVisibleDescendantAtDepthLimit(child, false, options, state, errors)) {
      groupNode.childrenTruncated = true;
      if (!state.hitReadError) state.hitMaxDepth = true;
    }
  } else {
    var sub = adobepyAfterEffectsWalkChildren(child, false, childPath, depth + 1, options, state, errors);
    groupNode.children = sub.children;
    groupNode.childrenTruncated = sub.truncated;
  }
  if (adobepyAfterEffectsHasOwnKeys(errors)) {
    groupNode.metadataErrors = errors;
  }
  if (options.onlyAnimated && groupNode.children.length === 0 && !groupNode.childrenTruncated) {
    return;
  }
  state.returnedCount += 1;
  result.children.push(groupNode);
}

// Budget accounting:
// - state.slotReads <= options.maxNodes across the entire tree (reserved BEFORE reading slots so recursion cannot double-spend).
// - state.probeCount shares the same tree-wide allowance with state.slotReads for depth-limit visibility checks.
// - Fixed root named-group probes check at most ADOBEPY_AE_ROOT_NAMED_GROUPS.length constants.
// - Start path resolution uses O(1) indexed lookup or a single scan bounded by ADOBEPY_AE_MAX_PATH_SCAN (2000).
function adobepyAfterEffectsWalkChildren(group, isRootLayer, basePath, depth, options, state, parentErrors) {
  var result = { children: [], truncated: false };
  var countRes = adobepyAfterEffectsReadNumProperties(group);
  if (!countRes.ok) {
    if (parentErrors && !Object.prototype.hasOwnProperty.call(parentErrors, "numProperties")) {
      parentErrors.numProperties = countRes.error;
    }
    state.hitReadError = true;
    result.truncated = true;
    return result;
  }
  var count = countRes.count;
  var remainingNodes = options.maxNodes - state.visitedCount;
  var remainingReads = state.slotReadLimit - state.slotReads;
  if (remainingNodes <= 0 || remainingReads <= 0) {
    if (count > 0 || (isRootLayer && adobepyAfterEffectsHasRootNamedGroup(group, null, null))) {
      state.hitMaxNodes = true;
      result.truncated = true;
    }
    return result;
  }
  // Mode 1: all declared slots fit within remaining tree budgets -- reserve them up front
  // so uniqueness can be proven without any child recursion double-spending those reads.
  if (count <= remainingNodes && count <= remainingReads) {
    state.slotReads += count;
    var items = [];
    var failedSlots = [];
    var seenRefs = [];
    var seenMatchNames = {};
    var hasReadError = false;
    var hasProbeReadError = false;
    var hasProbeIdentityError = false;
    var identitiesIncomplete = false;
    var budgetTruncated = false;
    var selectorCounts = null;
    for (var sIdx = 1; sIdx <= count; sIdx += 1) {
      var slot = adobepyAfterEffectsReadSlot(group, sIdx);
      if (!slot.ok) {
        failedSlots.push({ slotIndex: sIdx, error: slot.error });
        hasReadError = true;
        continue;
      }
      var mnRes = adobepyAfterEffectsReadIdentityField(slot.child, "matchName");
      var nmRes = adobepyAfterEffectsReadIdentityField(slot.child, "name");
      if (!mnRes.ok || !nmRes.ok) identitiesIncomplete = true;
      items.push({
        child: slot.child,
        slotIndex: sIdx,
        fromNamedProbe: false,
        verifiedNamedSegment: null,
        matchName: mnRes.value,
        name: nmRes.value
      });
      seenRefs.push(slot.child);
      if (mnRes.value) seenMatchNames[mnRes.value] = true;
    }
    if (isRootLayer && !hasReadError && !identitiesIncomplete) {
      var probeRes = adobepyAfterEffectsCollectNamedRootProbes(
        group,
        items,
        seenRefs,
        seenMatchNames,
        remainingNodes - count
      );
      items = items.concat(probeRes.emitted);
      selectorCounts = probeRes.allSelectorCounts;
      if (probeRes.budgetTruncated) budgetTruncated = true;
      if (probeRes.hasReadError) hasProbeReadError = true;
      if (probeRes.hasIdentityError) hasProbeIdentityError = true;
      if (probeRes.hasReadError || probeRes.hasIdentityError || probeRes.hasCollision) {
        state.hitReadError = true;
        result.truncated = true;
        if (parentErrors) {
          for (var pKey in probeRes.probeErrors) {
            if (Object.prototype.hasOwnProperty.call(probeRes.probeErrors, pKey)) {
              parentErrors["namedGroup:" + pKey] = probeRes.probeErrors[pKey];
            }
          }
        }
      }
    } else if (isRootLayer && (hasReadError || identitiesIncomplete)) {
      if (adobepyAfterEffectsHasRootNamedGroup(group, seenRefs, seenMatchNames)) {
        state.hitReadError = true;
        result.truncated = true;
        if (parentErrors) {
          parentErrors.rootNamedGroups = "Skipped named-only root groups because declared root slot identities are incomplete";
        }
      }
    }
    if (failedSlots.length > 0) {
      state.hitReadError = true;
      result.truncated = true;
      for (var fIndex = 0; fIndex < failedSlots.length; fIndex += 1) {
        var fail = failedSlots[fIndex];
        state.visitedCount += 1;
        if (parentErrors) {
          parentErrors["slot:" + fail.slotIndex] = fail.error;
        }
      }
    }
    if (budgetTruncated) {
      state.hitMaxNodes = true;
      result.truncated = true;
    }
    var canProveUnique = !budgetTruncated && !hasReadError && !identitiesIncomplete &&
      !hasProbeReadError && !hasProbeIdentityError;
    if (canProveUnique && !selectorCounts) {
      selectorCounts = adobepyAfterEffectsSelectorCounts(items);
    }
    for (var index = 0; index < items.length; index += 1) {
      if (state.visitedCount >= options.maxNodes) {
        state.hitMaxNodes = true;
        result.truncated = true;
        break;
      }
      state.visitedCount += 1;
      var childInfo = items[index];
      var childSeg = adobepyAfterEffectsChildSegment(childInfo, selectorCounts, canProveUnique);
      var childPath = basePath.slice(0);
      childPath.push(childSeg);
      adobepyAfterEffectsVisitChild(childInfo.child, childPath, childInfo.slotIndex, depth, options, state, result);
    }
    return result;
  }
  // Mode 2: wide group exceeds remaining budget -- stream slots on demand with verified
  // 1-based integer indices so total property(index) reads never exceed options.maxNodes.
  for (var wIndex = 1; wIndex <= count; wIndex += 1) {
    if (state.visitedCount >= options.maxNodes || state.slotReads >= state.slotReadLimit) {
      state.hitMaxNodes = true;
      result.truncated = true;
      break;
    }
    state.slotReads += 1;
    state.visitedCount += 1;
    var wSlot = adobepyAfterEffectsReadSlot(group, wIndex);
    if (!wSlot.ok) {
      state.hitReadError = true;
      result.truncated = true;
      if (parentErrors) {
        parentErrors["slot:" + wIndex] = wSlot.error;
      }
      continue;
    }
    var wPath = basePath.slice(0);
    wPath.push(wIndex);
    adobepyAfterEffectsVisitChild(wSlot.child, wPath, wIndex, depth, options, state, result);
  }
  return result;
}

function adobepyAfterEffectsTruncatedReason(state) {
  var reasons = [];
  if (state.hitMaxDepth) reasons.push("maxDepth");
  if (state.hitMaxNodes) reasons.push("maxNodes");
  if (state.hitReadError) reasons.push("readError");
  return reasons.length > 0 ? reasons.join(",") : null;
}

function adobepyAfterEffectsListProperties(project, args) {
  var target = adobepyAfterEffectsPropertyTarget(project, args[0], args[1], false);
  var options = adobepyAfterEffectsParseListPropertiesOptions(args[3]);
  var resolved = adobepyAfterEffectsResolveDiscoveryPath(target.layer, args[2]);
  var state = {
    visitedCount: 0,
    returnedCount: 0,
    slotReads: 0,
    slotReadLimit: options.maxNodes,
    probeCount: 0,
    probeLimit: 0,
    hitMaxNodes: false,
    hitMaxDepth: false,
    hitReadError: false
  };
  var rootErrors = {};
  var rootBase = adobepyAfterEffectsBuildNodeMetadata(resolved.target, resolved.path, null, options, rootErrors);
  var properties = [];
  var rootSummary = null;
  if (!resolved.isRoot && rootBase.propertyType === "PROPERTY") {
    state.visitedCount = 1;
    var rootLeaf = adobepyAfterEffectsSerializeLeaf(resolved.target, rootBase, options, rootErrors);
    rootSummary = rootLeaf.node;
    var includeRoot = (options.includeHidden || !adobepyAfterEffectsIsHiddenNode(rootBase, rootLeaf.valueType)) &&
      (!options.onlyAnimated || rootLeaf.isAnimated);
    if (includeRoot) {
      state.returnedCount = 1;
      properties = [rootLeaf.node];
    }
  } else {
    var rootCountRes = adobepyAfterEffectsReadNumProperties(resolved.target);
    var rootNumProps = rootCountRes.ok ? rootCountRes.count : null;
    if (!rootCountRes.ok) {
      rootErrors.numProperties = rootCountRes.error;
    }
    rootSummary = {
      name: rootBase.name,
      matchName: rootBase.matchName,
      propertyIndex: rootBase.propertyIndex,
      propertyType: resolved.isRoot ? "LAYER" : rootBase.propertyType,
      path: resolved.path,
      elided: rootBase.elided,
      active: rootBase.active,
      enabled: rootBase.enabled,
      canSetEnabled: rootBase.canSetEnabled,
      isModified: rootBase.isModified,
      numProperties: rootNumProps,
      childrenTruncated: false
    };
    if (!rootCountRes.ok) {
      rootSummary.childrenTruncated = true;
      state.hitReadError = true;
    } else if (options.maxDepth === 0) {
      state.probeLimit = state.slotReadLimit - state.slotReads;
      if (adobepyAfterEffectsHasVisibleDescendantAtDepthLimit(resolved.target, resolved.isRoot, options, state, rootErrors)) {
        rootSummary.childrenTruncated = true;
        if (!state.hitReadError) state.hitMaxDepth = true;
      }
    } else {
      var walked = adobepyAfterEffectsWalkChildren(resolved.target, resolved.isRoot, resolved.path, 1, options, state, rootErrors);
      properties = walked.children;
      rootSummary.childrenTruncated = walked.truncated;
    }
    if (adobepyAfterEffectsHasOwnKeys(rootErrors)) {
      rootSummary.metadataErrors = rootErrors;
    }
  }
  return {
    compId: adobepySafeValue(target.comp, "id"),
    layerId: adobepySafeValue(target.layer, "id"),
    rootPath: resolved.path,
    root: rootSummary,
    properties: properties,
    maxDepth: options.maxDepth,
    maxNodes: options.maxNodes,
    visitedCount: state.visitedCount,
    returnedCount: state.returnedCount,
    truncated: state.hitMaxNodes || state.hitMaxDepth || state.hitReadError,
    truncatedReason: adobepyAfterEffectsTruncatedReason(state)
  };
}

// B2 targets require the actual composition and layer IDs, never a name or
// positional layer index. A property path is a sequence of exact names,
// match names, or explicit 1-based indices (e.g. duplicate effects).
function adobepyAfterEffectsPropertyTarget(project, compId, layerId, writable) {
  adobepyAfterEffectsRequireEditId(compId, "composition");
  adobepyAfterEffectsRequireEditId(layerId, "layer");
  var comp = adobepyAfterEffectsFindItemById(project, compId);
  if (!comp || adobepyAfterEffectsItemType(comp) !== "composition") {
    throw new Error("After Effects stable composition id required");
  }
  var layer = adobepyAfterEffectsRequireLayerById(comp, layerId);
  if (writable && layer.locked !== false) throw new Error("After Effects layer is locked or lock state unavailable");
  return { comp: comp, layer: layer };
}

function adobepyAfterEffectsPropertySegment(group, segment) {
  if (!group || typeof group.property !== "function") throw new Error("After Effects property group unavailable");
  if (typeof segment === "number" && isFinite(segment) && segment >= 1 && Math.floor(segment) === segment) {
    var indexed = adobepyPropertyGroup(group, segment);
    if (indexed) return indexed;
  } else if (typeof segment === "string" && segment.length > 0) {
    var found = null;
    var indexedGroup = typeof PropertyType !== "undefined" &&
      typeof PropertyType.INDEXED_GROUP !== "undefined" && group.propertyType === PropertyType.INDEXED_GROUP;
    // All children of indexed groups (effects, masks, shape contents) are
    // enumerable. Do not silently select the first of two equal names.
    var count = group.numProperties;
    if (typeof count !== "number" || !isFinite(count) || count < 0 || Math.floor(count) !== count) {
      throw new Error("After Effects property group children unavailable");
    }
    for (var index = 1; index <= count; index += 1) {
      var child = adobepyPropertyGroup(group, index);
      if (indexedGroup && (!child || typeof child.matchName !== "string" || typeof child.name !== "string")) {
        throw new Error("After Effects indexed property group child unavailable: " + index);
      }
      if (child && (child.matchName === segment || child.name === segment)) {
        if (found) throw new Error("Ambiguous After Effects property: " + segment + "; use an explicit index");
        found = child;
      }
    }
    if (found) return found;
    // AE layers expose named groups, such as Transform, outside numProperties.
    if (!indexedGroup) {
      var named = adobepyPropertyGroup(group, segment);
      if (named && (named.matchName === segment || named.name === segment)) return named;
    }
  } else {
    throw new Error("Invalid After Effects property path segment");
  }
  throw new Error("After Effects property unavailable: " + String(segment));
}

function adobepyAfterEffectsPropertyPath(group, path) {
  if (!adobepyAfterEffectsIsArray(path) || path.length === 0) {
    throw new Error("After Effects property path must be a non-empty array");
  }
  for (var index = 0; index < path.length; index += 1) {
    group = adobepyAfterEffectsPropertySegment(group, path[index]);
  }
  if (!group || typeof PropertyType === "undefined" || group.propertyType !== PropertyType.PROPERTY) {
    throw new Error("After Effects property path must end at a value property");
  }
  return group;
}

// Only native JSON numeric values are supported by this static interface.
// Complex host objects (Shape, TextDocument, MarkerValue, plugin-private
// values) retain their dedicated APIs / raw escape hatch.
function adobepyAfterEffectsPropertyValueType(property) {
  if (typeof PropertyValueType !== "undefined") {
    var types = ["OneD", "TwoD", "ThreeD", "TwoD_SPATIAL", "ThreeD_SPATIAL", "COLOR", "LAYER_INDEX", "MASK_INDEX"];
    for (var index = 0; index < types.length; index += 1) {
      var name = types[index];
      if (typeof PropertyValueType[name] !== "undefined" && property.propertyValueType === PropertyValueType[name]) return name;
    }
  }
  throw new Error("Unsupported After Effects property value type");
}

function adobepyAfterEffectsNumericPropertyValue(value, type) {
  var size = type === "COLOR" ? 4 : (type === "TwoD" || type === "TwoD_SPATIAL" ? 2 :
    (type === "ThreeD" || type === "ThreeD_SPATIAL" ? 3 : 0));
  if (size === 0) {
    adobepyAfterEffectsFiniteNumber(value, type);
    if ((type === "LAYER_INDEX" || type === "MASK_INDEX") && (value < 0 || Math.floor(value) !== value)) {
      throw new Error("Invalid After Effects " + type + " value");
    }
  } else {
    if (!adobepyAfterEffectsIsArray(value) || value.length !== size) throw new Error("Invalid After Effects " + type + " value dimensions");
    for (var index = 0; index < size; index += 1) adobepyAfterEffectsFiniteNumber(value[index], type);
  }
  return value;
}

function adobepyAfterEffectsReadProperty(property, comp) {
  var type = adobepyAfterEffectsPropertyValueType(property);
  var value = adobepyAfterEffectsNumericPropertyValue(property.value, type);
  var baseValue = property.canSetExpression === true && property.expressionEnabled === true
    ? adobepyAfterEffectsNumericPropertyValue(property.valueAtTime(comp.time, true), type) : value;
  var numKeys = adobepyAfterEffectsFiniteNumber(property.numKeys, "numKeys");
  return { name: String(property.name), matchName: String(property.matchName), valueType: type,
    value: value, baseValue: baseValue, numKeys: numKeys };
}

function adobepyAfterEffectsWriteProperty(target, property, value) {
  var before = adobepyAfterEffectsReadProperty(property, target.comp);
  adobepyAfterEffectsNumericPropertyValue(value, before.valueType);
  if (typeof property.setValue !== "function" || before.numKeys !== 0 ||
      (property.isSeparationLeader === true && property.dimensionsSeparated === true)) {
    throw new Error("After Effects static property write unavailable (keyframed, separated, or read-only property)");
  }
  if (before.valueType === "LAYER_INDEX" && value > target.comp.numLayers) {
    throw new Error("After Effects Layer Control index out of range");
  }
  if (before.valueType === "MASK_INDEX") {
    var masks = adobepyPropertyGroup(target.layer, "ADBE Mask Parade");
    if (value > Number(adobepySafeValue(masks, "numProperties") || 0)) throw new Error("After Effects mask index out of range");
  }
  if (typeof value === "number" &&
      ((property.hasMin === true && value < property.minValue) ||
       (property.hasMax === true && value > property.maxValue))) {
    throw new Error("After Effects property value out of range");
  }
  property.setValue(value);
  return adobepyAfterEffectsReadProperty(property, target.comp);
}

function adobepyAfterEffectsReadExpression(property) {
  if (property.canSetExpression !== true) throw new Error("After Effects property does not support expressions");
  var expression = property.expression;
  var enabled = property.expressionEnabled;
  var error = property.expressionError;
  if (typeof expression !== "string" || typeof enabled !== "boolean" || typeof error !== "string") {
    throw new Error("After Effects expression state unavailable");
  }
  return { expression: expression, expressionEnabled: enabled, expressionError: error };
}

function adobepyAfterEffectsWriteExpression(property, expression) {
  if (typeof expression !== "string") throw new Error("After Effects expression must be a string");
  adobepyAfterEffectsReadExpression(property); // validate before the sole write
  function sameText(actual) {
    return actual.replace(/\r\n/g, "\n") === expression.replace(/\r\n/g, "\n");
  }
  try {
    property.expression = expression;
  } catch (error) {
    // AE can store a syntactically invalid expression and disable it. Expose
    // its native error if it really retained the requested text; otherwise
    // preserve the host failure rather than claiming a successful write.
    var failed = adobepyAfterEffectsReadExpression(property);
    if (sameText(failed.expression) && failed.expressionError) return failed;
    throw error;
  }
  var actual = adobepyAfterEffectsReadExpression(property);
  if (!sameText(actual.expression)) {
    throw new Error("After Effects expression readback mismatch");
  }
  return actual;
}

function adobepyAfterEffectsPropertyRequest(project, method, args) {
  var writable = method === "setProperty" || method === "setExpression";
  var target = adobepyAfterEffectsPropertyTarget(project, args[0], args[1], writable);
  var property = adobepyAfterEffectsPropertyPath(target.layer, args[2]);
  if (method === "getProperty") return adobepyAfterEffectsReadProperty(property, target.comp);
  if (method === "setProperty") return adobepyAfterEffectsWriteProperty(target, property, args[3]);
  if (method === "getExpression") return adobepyAfterEffectsReadExpression(property);
  return adobepyAfterEffectsWriteExpression(property, args[3]);
}

function adobepyAfterEffectsEffectRequest(project, method, args) {
  var writable = method !== "getParameter";
  var target = adobepyAfterEffectsPropertyTarget(project, args[0], args[1], writable);
  var group = adobepyAfterEffectsPropertySegment(target.layer, "ADBE Effect Parade");
  if (method === "addEffect") {
    var matchName = args[2];
    if (typeof matchName !== "string" || !matchName ||
        typeof group.canAddProperty !== "function" || typeof group.addProperty !== "function" ||
        !group.canAddProperty(matchName)) throw new Error("After Effects effect cannot be added");
    // addProperty may invalidate every previous reference in the indexed group.
    var index = group.numProperties + 1;
    group.addProperty(matchName);
    group = adobepyAfterEffectsPropertySegment(target.layer, "ADBE Effect Parade");
    if (group.numProperties !== index) throw new Error("After Effects effect addition did not take effect");
    return adobepyAfterEffectsEffect(adobepyAfterEffectsPropertySegment(group, index), index);
  }
  var effect = adobepyAfterEffectsPropertySegment(group, args[2]);
  if (method === "removeEffect") {
    if (typeof effect.remove !== "function") throw new Error("After Effects effect cannot be removed");
    var before = group.numProperties;
    effect.remove();
    group = adobepyAfterEffectsPropertySegment(target.layer, "ADBE Effect Parade");
    if (group.numProperties !== before - 1) throw new Error("After Effects effect removal did not take effect");
    return true;
  }
  var property = adobepyAfterEffectsPropertyPath(effect, args[3]);
  if (method === "getParameter") return adobepyAfterEffectsReadProperty(property, target.comp);
  return adobepyAfterEffectsWriteProperty(target, property, args[4]);
}

// FontObject.location is not installation evidence: AE can report the substitute's
// file path for a missing font, and a real font may have no file location.
function adobepyAfterEffectsFontRecord(font, missing) {
  var name = adobepySafeValue(font, "postScriptName");
  if (typeof name !== "string" || !name) throw new Error("After Effects font identity unavailable; re-query fonts");
  var id = adobepySafeValue(font, "fontID");
  var substitute = adobepySafeValue(font, "isSubstitute");
  return {
    fontID: typeof id === "number" && isFinite(id) ? id : null,
    postScriptName: name,
    familyName: adobepyStringOrNull(adobepySafeValue(font, "familyName")),
    styleName: adobepyStringOrNull(adobepySafeValue(font, "styleName")),
    fullName: adobepyStringOrNull(adobepySafeValue(font, "fullName")),
    isSubstitute: typeof substitute === "boolean" ? substitute : null,
    location: missing ? null : adobepyStringOrNull(adobepySafeValue(font, "location"))
  };
}

function adobepyAfterEffectsMissingFonts(fonts) {
  var missing = adobepySafeValue(fonts, "missingOrSubstitutedFonts");
  if (!adobepyAfterEffectsIsArray(missing)) throw new Error("After Effects missingOrSubstitutedFonts unavailable (requires AE 24.0+)");
  var result = [];
  for (var index = 0; index < missing.length; index += 1) result.push(adobepyAfterEffectsFontRecord(missing[index], true));
  return result;
}

function adobepyAfterEffectsFontIsMissing(record, missing) {
  for (var index = 0; index < missing.length; index += 1) {
    var candidate = missing[index];
    if (record.fontID !== null && candidate.fontID !== null) {
      if (record.fontID === candidate.fontID) return true;
    } else if (record.postScriptName === candidate.postScriptName) {
      // Without both stable font IDs, conservatively refuse a name marked missing.
      return true;
    }
  }
  return false;
}

function adobepyAfterEffectsFonts() {
  var fonts = adobepySafeValue(app, "fonts");
  var families = adobepySafeValue(fonts, "allFonts");
  if (!adobepyAfterEffectsIsArray(families)) throw new Error("After Effects app.fonts unavailable (requires AE 24.0+)");
  var missing = adobepyAfterEffectsMissingFonts(fonts);
  var available = [];
  for (var familyIndex = 0; familyIndex < families.length; familyIndex += 1) {
    var family = families[familyIndex];
    if (!adobepyAfterEffectsIsArray(family)) throw new Error("After Effects allFonts family unavailable; re-query fonts");
    for (var index = 0; index < family.length; index += 1) {
      var record = adobepyAfterEffectsFontRecord(family[index], false);
      if (adobepyAfterEffectsFontIsMissing(record, missing) || record.isSubstitute === true) continue;
      if (record.isSubstitute !== false) throw new Error("After Effects font substitution state unavailable; re-query fonts");
      available.push(record);
    }
  }
  return { availableFonts: available, missingOrSubstitutedFonts: missing };
}

function adobepyAfterEffectsInstalledFont(name) {
  var fonts = adobepySafeValue(app, "fonts");
  if (!fonts || typeof fonts.getFontsByPostScriptName !== "function") throw new Error("After Effects font lookup unavailable (requires AE 24.0+)");
  var candidates = fonts.getFontsByPostScriptName(name);
  var missing = adobepyAfterEffectsMissingFonts(fonts);
  var found = null;
  if (!adobepyAfterEffectsIsArray(candidates)) throw new Error("After Effects font lookup failed");
  for (var index = 0; index < candidates.length; index += 1) {
    var record = adobepyAfterEffectsFontRecord(candidates[index], false);
    if (record.postScriptName !== name || record.isSubstitute !== false || adobepyAfterEffectsFontIsMissing(record, missing)) continue;
    if (found) throw new Error("After Effects font PostScript name is ambiguous: " + name);
    found = candidates[index];
  }
  if (!found) throw new Error("After Effects font is missing or substituted: " + name);
  return found;
}

function adobepyAfterEffectsSourceText(layer) {
  var property = adobepyAfterEffectsTextProperty(layer);
  if (!property) return null;
  return adobepyAfterEffectsTextDocument(adobepySafeValue(property, "value"));
}

function adobepyAfterEffectsSetSourceText(layer, payload) {
  var property = adobepyAfterEffectsTextProperty(layer);
  if (!property || typeof property.setValue !== "function") throw new Error("After Effects text source unavailable");
  if (adobepySafeValue(property, "numKeys") > 0) throw new Error("After Effects keyframed Source Text requires a style-only edit");
  var current = adobepySafeValue(property, "value");
  var text = String(adobepySafeValue(payload, "text") || "");
  // After Effects rejects style writes on an unassociated TextDocument ("Unable to set value as it is not
  // associated with a layer"), so mutate the layer's existing TextDocument in place when available.
  var doc = current && typeof current === "object"
    ? current
    : (typeof TextDocument === "function" ? new TextDocument(text) : {});
  doc.text = text;
  adobepyAssignTextDocumentField(doc, payload, "font");
  adobepyAssignTextDocumentField(doc, payload, "fontSize");
  adobepyAssignTextDocumentField(doc, payload, "fillColor");
  adobepyAssignTextDocumentField(doc, payload, "strokeColor");
  adobepyAssignTextDocumentField(doc, payload, "tracking");
  adobepyAssignTextDocumentField(doc, payload, "justification");
  property.setValue(doc);
  return adobepyAfterEffectsTextDocument(adobepySafeValue(property, "value"));
}

// This operation is deliberately a whole-document style edit, not a rich-text
// range editor or expression editor. Inspect each associated TextDocument first.
function adobepyAfterEffectsSourceTextStyle(payload) {
  if (!payload || typeof payload !== "object" || adobepyAfterEffectsIsArray(payload)) throw new Error("After Effects text style must be an object");
  var allowed = ["font", "fontSize", "fillColor", "strokeColor", "tracking", "justification"];
  var style = {};
  var count = 0;
  for (var key in payload) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
    var supported = false;
    for (var index = 0; index < allowed.length; index += 1) if (allowed[index] === key) supported = true;
    if (!supported) throw new Error("Unsupported After Effects text style: " + key);
    var value = payload[key];
    if (key === "font") {
      if (typeof value !== "string" || !value) throw new Error("After Effects font must be a PostScript name");
      style.fontObject = adobepyAfterEffectsInstalledFont(value);
    } else if (key === "justification") {
      if (typeof ParagraphJustification === "undefined") throw new Error("After Effects paragraph justification unavailable");
      var choices = ["LEFT_JUSTIFY", "RIGHT_JUSTIFY", "CENTER_JUSTIFY", "FULL_JUSTIFY_LASTLINE_LEFT",
        "FULL_JUSTIFY_LASTLINE_RIGHT", "FULL_JUSTIFY_LASTLINE_CENTER", "FULL_JUSTIFY_LASTLINE_FULL"];
      for (var choiceIndex = 0; choiceIndex < choices.length; choiceIndex += 1) {
        var choice = ParagraphJustification[choices[choiceIndex]];
        if (typeof choice !== "undefined" && (value === choices[choiceIndex] || String(value) === String(choice))) style.justification = choice;
      }
      if (typeof style.justification === "undefined") throw new Error("Invalid After Effects paragraph justification");
    } else if (key === "fillColor" || key === "strokeColor") {
      if (!adobepyAfterEffectsIsArray(value) || value.length !== 3) throw new Error("After Effects " + key + " must contain three RGB values");
      for (var rgb = 0; rgb < value.length; rgb += 1) {
        if (typeof value[rgb] !== "number" || !isFinite(value[rgb]) || value[rgb] < 0) throw new Error("Invalid After Effects " + key);
      }
      style[key] = value;
    } else {
      if (typeof value !== "number" || !isFinite(value) || (key === "fontSize" && value <= 0)) throw new Error("Invalid After Effects " + key);
      style[key] = value;
    }
    count += 1;
  }
  if (!count) throw new Error("After Effects style-only edit requires at least one style field");
  return style;
}

function adobepyAfterEffectsTextStyleMatches(actual, expected, key) {
  if (key === "fontObject") {
    return actual && actual.isSubstitute === false && actual.postScriptName === expected.postScriptName &&
      actual.fontID === expected.fontID;
  }
  if (key === "justification") return String(actual) === String(expected);
  if (adobepyAfterEffectsIsArray(expected)) {
    if (!adobepyAfterEffectsIsArray(actual) || actual.length !== expected.length) return false;
    for (var index = 0; index < expected.length; index += 1) {
      if (!adobepyAfterEffectsTextStyleMatches(actual[index], expected[index], "")) return false;
    }
    return true;
  }
  return typeof actual === "number" && isFinite(actual) && Math.abs(actual - expected) <= 0.0001;
}

function adobepyAfterEffectsVerifyTextStyle(doc, text, style) {
  if (!doc || doc.text !== text) throw new Error("After Effects source text changed unexpectedly");
  var range = null;
  for (var key in style) {
    if (!Object.prototype.hasOwnProperty.call(style, key)) continue;
    if (key !== "justification" && text.length > 1 && !range) range = doc.characterRange(0, -1);
    var target = key === "justification" || !range ? doc : range;
    if ((key === "fillColor" && target.applyFill !== true) ||
        (key === "strokeColor" && target.applyStroke !== true)) {
      throw new Error("After Effects " + key + " did not read back as enabled");
    }
    if (!adobepyAfterEffectsTextStyleMatches(target[key], style[key], key)) {
      throw new Error("After Effects " + key + " did not read back as requested");
    }
  }
}

function adobepyAfterEffectsPrepareTextStyle(doc, style) {
  if (!doc || typeof doc.text !== "string") throw new Error("After Effects TextDocument unavailable");
  var text = doc.text;
  var range = null;
  for (var key in style) {
    if (!Object.prototype.hasOwnProperty.call(style, key)) continue;
    // TextDocument character getters expose only the first character, not mixed
    // values. CharacterRange reports mixed values as undefined (AE 24.3+).
    if (key !== "justification" && text.length > 1 && !range) {
      if (typeof doc.characterRange !== "function") throw new Error("After Effects mixed text style cannot be verified (requires AE 24.3+)");
      range = doc.characterRange(0, -1);
      if (!range) throw new Error("After Effects character range unavailable");
    }
    var target = key === "justification" || !range ? doc : range;
    if (key === "fillColor" || key === "strokeColor") {
      var enabled = key === "fillColor" ? target.applyFill : target.applyStroke;
      if (typeof enabled !== "boolean") throw new Error("After Effects mixed fill or stroke state");
      // A uniformly disabled channel has no active color to compare.
      if (!enabled) continue;
    }
    var current = target[key];
    if (current === null || typeof current === "undefined" ||
        (key === "justification" && String(current) === String(ParagraphJustification.MULTIPLE_JUSTIFICATIONS))) {
      throw new Error("After Effects mixed or unavailable text style: " + key);
    }
  }
  // Prepare every detached, layer-associated value before making any host write.
  for (var field in style) {
    if (!Object.prototype.hasOwnProperty.call(style, field)) continue;
    // Do not rely on color assignment to enable a disabled channel.
    if (field === "fillColor" && doc.applyFill === false) doc.applyFill = true;
    if (field === "strokeColor" && doc.applyStroke === false) doc.applyStroke = true;
    doc[field] = style[field];
  }
  adobepyAfterEffectsVerifyTextStyle(doc, text, style);
  return { doc: doc, text: text };
}

function adobepyAfterEffectsSetSourceTextStyle(layer, payload) {
  var property = adobepyAfterEffectsTextProperty(layer);
  if (!property || layer.locked !== false || property.expressionEnabled !== false) {
    throw new Error("After Effects style edit requires unlocked, expression-free Source Text");
  }
  var count = property.numKeys;
  if (typeof count !== "number" || !isFinite(count) || count < 0 || Math.floor(count) !== count) throw new Error("After Effects Source Text key count unavailable");
  if (count && (typeof property.keyValue !== "function" || typeof property.keyTime !== "function" || typeof property.setValueAtKey !== "function")) {
    throw new Error("After Effects keyframed Source Text write unavailable");
  }
  if (!count && typeof property.setValue !== "function") throw new Error("After Effects Source Text write unavailable");
  var style = adobepyAfterEffectsSourceTextStyle(payload);
  var values = [];
  for (var index = 1; index <= count; index += 1) {
    var time = property.keyTime(index);
    if (typeof time !== "number" || !isFinite(time)) throw new Error("After Effects Source Text key time unavailable");
    var prepared = adobepyAfterEffectsPrepareTextStyle(property.keyValue(index), style);
    prepared.time = time;
    values.push(prepared);
  }
  if (!count) values.push(adobepyAfterEffectsPrepareTextStyle(property.value, style));
  var attempted = 0;
  try {
    for (var valueIndex = 0; valueIndex < values.length; valueIndex += 1) {
      attempted += 1;
      if (count) property.setValueAtKey(valueIndex + 1, values[valueIndex].doc);
      else property.setValue(values[valueIndex].doc);
    }
    if (property.numKeys !== count) throw new Error("After Effects Source Text key count changed unexpectedly");
    var result = adobepyAfterEffectsTextDocument(property.value);
    if (count) {
      result.keyframes = [];
      for (var keyIndex = 1; keyIndex <= count; keyIndex += 1) {
        var actual = property.keyValue(keyIndex);
        if (property.keyTime(keyIndex) !== values[keyIndex - 1].time) throw new Error("After Effects Source Text key time changed unexpectedly");
        adobepyAfterEffectsVerifyTextStyle(actual, values[keyIndex - 1].text, style);
        result.keyframes.push({ index: keyIndex, time: values[keyIndex - 1].time, value: adobepyAfterEffectsTextDocument(actual) });
      }
    } else {
      adobepyAfterEffectsVerifyTextStyle(property.value, values[0].text, style);
    }
    return result;
  } catch (error) {
    throw new Error("After Effects Source Text style write/readback failed after attempting " + attempted + " of " + values.length +
      " values: " + String(error) + "; inspect the layer before retrying");
  }
}

function adobepyAfterEffectsTextProperty(layer) {
  var textGroup = adobepyPropertyGroup(layer, "ADBE Text Properties");
  var sourceText = adobepyPropertyGroup(textGroup, "ADBE Text Document");
  if (sourceText) return sourceText;
  var text = adobepySafeValue(layer, "text");
  return text ? adobepySafeValue(text, "sourceText") : null;
}

function adobepyAfterEffectsTextDocument(doc) {
  if (!doc) return null;
  return {
    text: String(adobepySafeValue(doc, "text") || ""),
    font: adobepyStringOrNull(adobepySafeValue(doc, "font")),
    fontSize: adobepyNumberOrNull(adobepySafeValue(doc, "fontSize")),
    fillColor: adobepySafeValue(doc, "fillColor"),
    strokeColor: adobepySafeValue(doc, "strokeColor"),
    tracking: adobepySafeValue(doc, "tracking"),
    justification: adobepyStringOrNull(adobepySafeValue(doc, "justification")),
    typename: "TextDocument"
  };
}

function adobepyAfterEffectsRequireRenderQueue(project) {
  var queue = project ? adobepySafeValue(project, "renderQueue") : null;
  if (!queue) throw new Error("After Effects render queue unavailable");
  return queue;
}

function adobepyAfterEffectsRenderQueue(queue) {
  if (!queue) return null;
  return {
    numItems: adobepyNumberOrNull(adobepySafeValue(queue, "numItems")) || adobepyAfterEffectsRenderQueueItems(queue).length,
    canQueueInAME: adobepyBooleanOrNull(adobepySafeValue(queue, "canQueueInAME")),
    queueNotify: adobepyBooleanOrNull(adobepySafeValue(queue, "queueNotify")),
    rendering: adobepyBooleanOrNull(adobepySafeValue(queue, "rendering")),
    typename: "RenderQueue"
  };
}

function adobepyAfterEffectsRenderQueueItems(queue) {
  var result = [];
  var count = Number(adobepySafeValue(queue, "numItems") || 0);
  for (var index = 1; index <= count; index += 1) {
    var item = adobepyAfterEffectsFindRenderQueueItem(queue, index);
    if (item) result.push(adobepyAfterEffectsRenderQueueItem(item, index));
  }
  return result;
}

function adobepyAfterEffectsFindRenderQueueItem(queue, idOrIndex) {
  if (!queue) return null;
  var directIndex = Number(idOrIndex);
  if (!isNaN(directIndex)) {
    if (typeof queue.item === "function") return queue.item(directIndex);
    var directItems = adobepySafeValue(queue, "items");
    if (directItems && typeof directItems.item === "function") return directItems.item(directIndex);
    if (directItems && directItems[directIndex - 1]) return directItems[directIndex - 1];
  }
  var count = Number(adobepySafeValue(queue, "numItems") || 0);
  for (var index = 1; index <= count; index += 1) {
    var item = adobepyAfterEffectsFindRenderQueueItem(queue, index);
    var comp = adobepySafeValue(item, "comp");
    var values = [adobepySafeValue(item, "id"), adobepySafeValue(item, "index"), comp ? adobepySafeValue(comp, "id") : null, comp ? adobepySafeValue(comp, "name") : null];
    for (var valueIndex = 0; valueIndex < values.length; valueIndex += 1) {
      if (String(values[valueIndex]) === String(idOrIndex)) return item;
    }
  }
  return null;
}

function adobepyAfterEffectsRequireRenderQueueItem(queue, idOrIndex) {
  var item = adobepyAfterEffectsFindRenderQueueItem(queue, idOrIndex);
  if (!item) throw new Error("After Effects render queue item unavailable");
  return item;
}

function adobepyAfterEffectsRenderQueueItem(item, index) {
  if (!item) return null;
  var comp = adobepySafeValue(item, "comp");
  return {
    id: adobepySafeValue(item, "id") || index,
    index: adobepyNumberOrNull(adobepySafeValue(item, "index")) || adobepyNumberOrNull(index),
    compId: comp ? adobepySafeValue(comp, "id") : null,
    compName: comp ? String(adobepySafeValue(comp, "name") || "") : null,
    status: adobepyStringOrNull(adobepySafeValue(item, "status")),
    elapsedSeconds: adobepyNumberOrNull(adobepySafeValue(item, "elapsedSeconds")),
    render: adobepyBooleanOrNull(adobepySafeValue(item, "render")),
    skipFrames: adobepyNumberOrNull(adobepySafeValue(item, "skipFrames")),
    queueItemNotify: adobepyBooleanOrNull(adobepySafeValue(item, "queueItemNotify")),
    timeSpanStart: adobepyNumberOrNull(adobepySafeValue(item, "timeSpanStart")),
    timeSpanDuration: adobepyNumberOrNull(adobepySafeValue(item, "timeSpanDuration")),
    numOutputModules: adobepyAfterEffectsOutputModuleCount(item),
    templates: adobepyArrayOfStrings(adobepySafeValue(item, "templates")),
    settings: adobepyAfterEffectsGetSettings(item, "STRING"),
    typename: "RenderQueueItem"
  };
}

function adobepyAfterEffectsAddCompositionToRenderQueue(project, payload) {
  var queue = adobepyAfterEffectsRequireRenderQueue(project);
  var compKey = adobepySafeValue(payload, "comp") || adobepySafeValue(payload, "compId") || adobepySafeValue(payload, "compName") || adobepySafeValue(payload, "id") || payload;
  var comp = adobepyAfterEffectsRequireComp(project, compKey);
  var items = adobepySafeValue(queue, "items");
  if (!items || typeof items.add !== "function") throw new Error("After Effects render queue items.add unavailable");
  var item = items.add(comp);
  adobepyAfterEffectsConfigureRenderQueueItem(item, payload);
  return adobepyAfterEffectsRenderQueueItem(item, adobepyAfterEffectsRenderQueueItemIndex(queue, item));
}

function adobepyAfterEffectsQueueSelectedCompositions(project, payload) {
  var queue = adobepyAfterEffectsRequireRenderQueue(project);
  var items = adobepySafeValue(queue, "items");
  if (!items || typeof items.add !== "function") throw new Error("After Effects render queue items.add unavailable");
  var result = [];
  if (!project) return result;
  for (var index = 1; index <= Number(project.numItems || 0); index += 1) {
    var item = project.item(index);
    if (adobepyAfterEffectsItemType(item) === "composition" && Boolean(adobepySafeValue(item, "selected"))) {
      var queued = items.add(item);
      adobepyAfterEffectsConfigureRenderQueueItem(queued, payload);
      result.push(adobepyAfterEffectsRenderQueueItem(queued, adobepyAfterEffectsRenderQueueItemIndex(queue, queued)));
    }
  }
  return result;
}

function adobepyAfterEffectsConfigureRenderQueueItem(item, payload) {
  if (!item || !payload) return;
  var renderTemplate = adobepySafeValue(payload, "renderSettingsTemplate") || adobepySafeValue(payload, "render_settings_template");
  if (renderTemplate && typeof item.applyTemplate === "function") item.applyTemplate(String(renderTemplate));
  var settings = adobepySafeValue(payload, "settings");
  if (settings && typeof item.setSettings === "function") item.setSettings(settings);
  var outputModuleTemplate = adobepySafeValue(payload, "outputModuleTemplate") || adobepySafeValue(payload, "output_module_template");
  var outputPath = adobepySafeValue(payload, "outputPath") || adobepySafeValue(payload, "output_path");
  var outputDirectory = adobepySafeValue(payload, "outputDirectory") || adobepySafeValue(payload, "output_directory");
  var outputModule = adobepyAfterEffectsFindOutputModule(item, 1);
  if (outputModuleTemplate && outputModule && typeof outputModule.applyTemplate === "function") outputModule.applyTemplate(String(outputModuleTemplate));
  if (outputPath && outputModule) adobepyAfterEffectsAssignOutputModulePath(outputModule, String(outputPath));
  if (!outputPath && outputDirectory && outputModule) adobepyAfterEffectsAssignOutputModuleDirectory(outputModule, String(outputDirectory));
}

function adobepyAfterEffectsRenderQueueItemIndex(queue, item) {
  var count = Number(adobepySafeValue(queue, "numItems") || 0);
  for (var index = 1; index <= count; index += 1) {
    if (adobepyAfterEffectsFindRenderQueueItem(queue, index) === item) return index;
  }
  return null;
}

function adobepyAfterEffectsApplyRenderQueueItemTemplate(queue, itemKey, templateName) {
  var item = adobepyAfterEffectsRequireRenderQueueItem(queue, itemKey);
  if (!templateName || typeof item.applyTemplate !== "function") throw new Error("After Effects RenderQueueItem.applyTemplate unavailable");
  item.applyTemplate(templateName);
  return adobepyAfterEffectsRenderQueueItem(item, itemKey);
}

function adobepyAfterEffectsSetRenderQueueItemSettings(queue, itemKey, settings) {
  var item = adobepyAfterEffectsRequireRenderQueueItem(queue, itemKey);
  if (typeof item.setSettings !== "function") throw new Error("After Effects RenderQueueItem.setSettings unavailable");
  item.setSettings(settings || {});
  return adobepyAfterEffectsRenderQueueItem(item, itemKey);
}

function adobepyAfterEffectsOutputModules(item) {
  var result = [];
  var count = adobepyAfterEffectsOutputModuleCount(item);
  for (var index = 1; index <= count; index += 1) {
    var outputModule = adobepyAfterEffectsFindOutputModule(item, index);
    if (outputModule) result.push(adobepyAfterEffectsOutputModule(outputModule, item, adobepySafeValue(item, "index") || null, index));
  }
  return result;
}

function adobepyAfterEffectsOutputModuleCount(item) {
  var direct = adobepyNumberOrNull(adobepySafeValue(item, "numOutputModules"));
  if (direct !== null) return direct;
  return adobepyCollectionLength(adobepySafeValue(item, "outputModules"));
}

function adobepyAfterEffectsFindOutputModule(item, index) {
  if (!item) return null;
  var number = Number(index || 1);
  if (typeof item.outputModule === "function") return item.outputModule(number);
  var modules = adobepySafeValue(item, "outputModules");
  if (modules && typeof modules.item === "function") return modules.item(number);
  if (modules && modules[number - 1]) return modules[number - 1];
  return null;
}

function adobepyAfterEffectsRequireOutputModule(item, index) {
  var outputModule = adobepyAfterEffectsFindOutputModule(item, index);
  if (!outputModule) throw new Error("After Effects output module unavailable");
  return outputModule;
}

function adobepyAfterEffectsOutputModule(outputModule, item, itemIndex, index) {
  if (!outputModule) return null;
  var file = adobepySafeValue(outputModule, "file");
  var filePath = file ? String(adobepySafeValue(file, "fsName") || adobepySafeValue(file, "fullName") || "") : null;
  return {
    itemIndex: adobepyNumberOrNull(itemIndex) || adobepyNumberOrNull(adobepySafeValue(item, "index")),
    index: adobepyNumberOrNull(index),
    name: String(adobepySafeValue(outputModule, "name") || ""),
    filePath: filePath,
    outputPath: filePath,
    includeSourceXMP: adobepyBooleanOrNull(adobepySafeValue(outputModule, "includeSourceXMP")),
    postRenderAction: adobepyStringOrNull(adobepySafeValue(outputModule, "postRenderAction")),
    templates: adobepyArrayOfStrings(adobepySafeValue(outputModule, "templates")),
    settings: adobepyAfterEffectsGetSettings(outputModule, "STRING"),
    typename: "OutputModule"
  };
}

function adobepyAfterEffectsApplyOutputModuleTemplate(queue, itemKey, outputModuleIndex, templateName) {
  var item = adobepyAfterEffectsRequireRenderQueueItem(queue, itemKey);
  var outputModule = adobepyAfterEffectsRequireOutputModule(item, outputModuleIndex);
  if (!templateName || typeof outputModule.applyTemplate !== "function") throw new Error("After Effects OutputModule.applyTemplate unavailable");
  outputModule.applyTemplate(templateName);
  return adobepyAfterEffectsOutputModule(adobepyAfterEffectsFindOutputModule(item, outputModuleIndex), item, itemKey, outputModuleIndex);
}

function adobepyAfterEffectsSetOutputModuleSettings(queue, itemKey, outputModuleIndex, settings) {
  var item = adobepyAfterEffectsRequireRenderQueueItem(queue, itemKey);
  var outputModule = adobepyAfterEffectsRequireOutputModule(item, outputModuleIndex);
  if (typeof outputModule.setSettings !== "function") throw new Error("After Effects OutputModule.setSettings unavailable");
  outputModule.setSettings(settings || {});
  return adobepyAfterEffectsOutputModule(adobepyAfterEffectsFindOutputModule(item, outputModuleIndex), item, itemKey, outputModuleIndex);
}

function adobepyAfterEffectsSetOutputModulePath(queue, itemKey, outputModuleIndex, path) {
  var item = adobepyAfterEffectsRequireRenderQueueItem(queue, itemKey);
  var outputModule = adobepyAfterEffectsRequireOutputModule(item, outputModuleIndex);
  adobepyAfterEffectsAssignOutputModulePath(outputModule, path);
  return adobepyAfterEffectsOutputModule(adobepyAfterEffectsFindOutputModule(item, outputModuleIndex), item, itemKey, outputModuleIndex);
}

function adobepyAfterEffectsSaveOutputModuleTemplate(queue, itemKey, outputModuleIndex, templateName) {
  var item = adobepyAfterEffectsRequireRenderQueueItem(queue, itemKey);
  var outputModule = adobepyAfterEffectsRequireOutputModule(item, outputModuleIndex);
  if (!templateName || typeof outputModule.saveAsTemplate !== "function") throw new Error("After Effects OutputModule.saveAsTemplate unavailable");
  outputModule.saveAsTemplate(templateName);
  return adobepyAfterEffectsOutputModule(adobepyAfterEffectsFindOutputModule(item, outputModuleIndex), item, itemKey, outputModuleIndex);
}

function adobepyAfterEffectsAssignOutputModulePath(outputModule, path) {
  if (!path) return;
  if (typeof File === "function") {
    outputModule.file = new File(path);
  } else {
    outputModule.file = { fsName: path, fullName: path, name: adobepyBasename(path) };
  }
}

function adobepyAfterEffectsAssignOutputModuleDirectory(outputModule, directory) {
  var file = adobepySafeValue(outputModule, "file");
  var name = file ? String(adobepySafeValue(file, "name") || adobepyBasename(String(adobepySafeValue(file, "fsName") || ""))) : "";
  if (!name) return;
  var separator = directory.indexOf("\\") >= 0 ? "\\" : "/";
  var path = directory.replace(/[\\\/]$/, "") + separator + name;
  adobepyAfterEffectsAssignOutputModulePath(outputModule, path);
}

function adobepyAfterEffectsGetSettings(object, formatName) {
  if (!object || typeof object.getSettings !== "function") return null;
  try {
    return object.getSettings(adobepyAfterEffectsSettingsFormat(formatName));
  } catch (error) {
    try {
      return object.getSettings();
    } catch (ignored) {
      return null;
    }
  }
}

function adobepyAfterEffectsSettingsFormat(formatName) {
  var name = String(formatName || "STRING");
  if (typeof GetSettingsFormat !== "undefined" && typeof GetSettingsFormat[name] !== "undefined") return GetSettingsFormat[name];
  return name;
}

function adobepyPropertyGroup(object, name) {
  if (!object || typeof object.property !== "function") return null;
  try {
    return object.property(name);
  } catch (error) {
    return null;
  }
}

function adobepyPropertyValue(group, name) {
  var property = adobepyPropertyGroup(group, name);
  if (!property) return null;
  return adobepySafeValue(property, "value");
}

function adobepyAssignTextDocumentField(target, source, key) {
  if (typeof adobepySafeValue(source, key) !== "undefined") target[key] = adobepySafeValue(source, key);
}

function adobepySafeValue(object, key) {
  try {
    return object ? object[key] : undefined;
  } catch (error) {
    return undefined;
  }
}

function adobepyNumberOrNull(value) {
  return typeof value === "undefined" || value === null || isNaN(Number(value)) ? null : Number(value);
}

function adobepyBooleanOrNull(value) {
  if (typeof value === "undefined" || value === null) return null;
  return Boolean(value);
}

function adobepyStringOrNull(value) {
  if (typeof value === "undefined" || value === null) return null;
  return String(value);
}

function adobepyArrayOfStrings(value) {
  if (!value) return [];
  var result = [];
  var length = adobepyCollectionLength(value);
  for (var index = 0; index < length; index += 1) {
    var item = value[index];
    if (typeof item === "undefined" && typeof value.item === "function") item = value.item(index + 1);
    if (typeof item !== "undefined" && item !== null) result.push(String(item));
  }
  return result;
}

function adobepyCollectionLength(value) {
  if (!value) return 0;
  var direct = adobepyNumberOrNull(adobepySafeValue(value, "length"));
  if (direct !== null) return direct;
  direct = adobepyNumberOrNull(adobepySafeValue(value, "numItems"));
  if (direct !== null) return direct;
  direct = adobepyNumberOrNull(adobepySafeValue(value, "numProperties"));
  if (direct !== null) return direct;
  return 0;
}

function adobepyBasename(path) {
  var normalized = String(path || "").replace(/\\/g, "/");
  var parts = normalized.split("/");
  return parts.length ? parts[parts.length - 1] : normalized;
}

function adobepyResult(id, value) {
  return JSON.stringify({ jsonrpc: "2.0", id: id, result: typeof value === "undefined" ? null : value });
}

function adobepyError(id, code, message, data) {
  var response = { jsonrpc: "2.0", id: id, error: { code: code, message: message } };
  if (data) response.error.data = data;
  return JSON.stringify(response);
}
