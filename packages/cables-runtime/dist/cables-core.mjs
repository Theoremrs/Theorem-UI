var window = (typeof globalThis.window !== "undefined" ? globalThis.window : (globalThis.window = globalThis)); var CABLES = (globalThis.CABLES = globalThis.CABLES || {}); CABLES.OPS = CABLES.OPS || {};
var __defProp = Object.defineProperty;
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/utils.js
var exports_utils = {};
__export(exports_utils, {
  ajax: () => ajax,
  basename: () => basename,
  cacheBust: () => cacheBust,
  clamp: () => clamp,
  cleanJson: () => cleanJson,
  cloneObject: () => cloneObject,
  copyArray: () => copyArray,
  escapeHTML: () => escapeHTML,
  filename: () => filename,
  float32Concat: () => float32Concat,
  generateUUID: () => generateUUID,
  getShortOpName: () => getShortOpName,
  hashString: () => hashString,
  idleCallback: () => idleCallback,
  idleCallbackSoon: () => idleCallbackSoon,
  isNumeric: () => isNumeric,
  logErrorConsole: () => logErrorConsole,
  logStack: () => logStack,
  map: () => map,
  request: () => request,
  shortId: () => shortId,
  shuffleArray: () => shuffleArray,
  simpleId: () => simpleId,
  smoothStep: () => smoothStep,
  smootherStep: () => smootherStep,
  uniqueArray: () => uniqueArray,
  uuid: () => uuid
});

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables_dev/shared/client/src/eventlistener.js
class EventListener {
  constructor(emitter, id, eventName, cb) {
    this.targetObj = emitter;
    this.id = id;
    this.eventName = eventName;
    this.cb = cb;
  }
  remove() {
    this.targetObj.off(this.id);
  }
}
// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables_dev/shared/shared_constants.json
var shared_constants_default = {
  DATE_FORMAT_LOGDATE: "YYYY-MM-DD HH:mm",
  DATE_FORMAT_DISPLAYDATE_DATE: "YYYY-MM-DD HH:mm",
  DATE_FORMAT_DISPLAYDATE_DISPLAY: "MMM D, YYYY [at] HH:mm",
  DATE_FORMAT_TOOLTIPDATE: "MMM D, YYYY [at] HH:mm",
  DATE_FORMAT_DISPLAYDATE_NO_TIME_DATE: "YYYY-MM-DD",
  DATE_FORMAT_DISPLAYDATE_NO_TIME_DISPLAY: "MMM D, YYYY ",
  DATE_FORMAT_RELATIVEDATE_CUTOFF_DAYS: 7,
  DATE_FORMAT_RELATIVEDATE_FULL: "MMM D, YYYY [at] HH:mm",
  DATE_FORMAT_RELATIVEDATE_SHORT: "MMM D, YYYY",
  IFRAME_OPTIONS_ALLOW: "autoplay;clipboard-read;clipboard-write;gyroscope;accelerometer;magnetometer;geolocation;camera;microphone;midi;usb;serial;xr-spatial-tracking;web-share;ambient-light-sensor;window-management;bluetooth;local-network;loopback-network;local-network-access;hid;on-device-speech-recognition;display-capture",
  IFRAME_OPTIONS_SANDBOX: "allow-scripts allow-same-origin allow-forms allow-modals allow-orientation-lock allow-pointer-lock allow-presentation allow-downloads allow-popups allow-popups-to-escape-sandbox",
  FILETYPES: {
    image: [
      ".jpg",
      ".jpeg",
      ".png",
      ".gif",
      ".webp",
      ".avif",
      ".jxl"
    ],
    binary: [
      ".bin"
    ],
    audio: [
      ".mp3",
      ".wav",
      ".ogg",
      ".aac",
      ".mid",
      ".flac"
    ],
    video: [
      ".m4a",
      ".mp4",
      ".mpg",
      ".webm",
      ".mkv"
    ],
    gltf: [
      ".glb"
    ],
    "3d raw": [
      ".obj",
      ".fbx",
      ".3ds",
      ".ply",
      ".dae",
      ".blend",
      ".md2",
      ".md3",
      ".ase"
    ],
    JSON: [
      ".json"
    ],
    CSS: [
      ".css",
      ".scss"
    ],
    textfile: [
      ".txt",
      ".md"
    ],
    pointcloud: [
      ".pc.txt"
    ],
    shader: [
      ".frag",
      ".vert"
    ],
    SVG: [
      ".svg"
    ],
    CSV: [
      ".csv"
    ],
    XML: [
      ".xml"
    ],
    font: [
      ".otf",
      ".ttf",
      ".woff",
      ".woff2"
    ],
    hdr: [
      ".hdr"
    ],
    "mesh sequence": [
      ".seq.zip"
    ],
    "pointcloud json": [
      ".pc.txt"
    ],
    "3d json": [
      ".3d.json"
    ],
    javascript: [
      ".js",
      ".cjs",
      ".mjs"
    ],
    "ar markers": [
      ".iset",
      ".fset",
      ".fset3"
    ],
    subtitles: [
      ".srt",
      ".vtt"
    ],
    opdependency: [
      ".js",
      ".cjs",
      ".mjs"
    ],
    opattachment_static: [
      "*"
    ]
  },
  EDITABLE_FILETYPES: [
    "textfile",
    "CSS",
    "javascript",
    "XML",
    "JSON",
    "shader",
    "subtitles"
  ],
  text: {
    en: {
      leave_patch: "Leave Patch"
    }
  }
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables_dev/shared/client/client_contstants.js
var client_contstants_default = {
  ...shared_constants_default
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables_dev/shared/client/src/helper.js
class Helper {
  constructor() {
    this._simpleIdCounter = 0;
  }
  uuid() {
    let d = new Date().getTime();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (d + Math.random() * 16) % 16 | 0;
      d = Math.floor(d / 16);
      return (c === "x" ? r : r & 3 | 8).toString(16);
    });
  }
  isNumeric(n) {
    return !isNaN(parseFloat(n)) && isFinite(n);
  }
  simpleId() {
    this._simpleIdCounter++;
    return this._simpleIdCounter;
  }
  pathLookup(obj, path) {
    const parts = path.split(".");
    if (parts.length == 1) {
      return obj[parts[0]];
    }
    return this.pathLookup(obj[parts[0]], parts.slice(1).join("."));
  }
  formatDate(str, format, showFuture = false) {
    let date = "";
    let displayDate = "";
    let parseableDate = str;
    if (this.isNumeric(str)) {
      let timestamp = parseInt(str);
      if (String(str).length < 11) {
        timestamp *= 1000;
      }
      parseableDate = timestamp;
    }
    if (!parseableDate || !moment)
      return { date: str, displayDate: str };
    let momentDate = moment(parseableDate);
    switch (format) {
      case "logdate":
        date = momentDate.format(client_contstants_default.DATE_FORMAT_LOGDATE);
        displayDate = date;
        break;
      case "isodate":
        date = momentDate.toISOString();
        displayDate = date;
        break;
      case "displaydate":
        date = momentDate.format(client_contstants_default.DATE_FORMAT_DISPLAYDATE_DATE);
        displayDate = momentDate.format(client_contstants_default.DATE_FORMAT_DISPLAYDATE_DISPLAY);
        break;
      case "tooltipdate":
        date = momentDate.format(client_contstants_default.DATE_FORMAT_TOOLTIPDATE);
        displayDate = date;
        break;
      case "displaydateNoTime":
        date = momentDate.format(client_contstants_default.DATE_FORMAT_DISPLAYDATE_NO_TIME_DISPLAY);
        displayDate = momentDate.format(client_contstants_default.DATE_FORMAT_DISPLAYDATE_NO_TIME_DISPLAY);
        break;
      case "relativedate":
        const now = moment();
        if (!showFuture && now.isBefore(momentDate)) {
          date = now.format(client_contstants_default.DATE_FORMAT_RELATIVEDATE_FULL);
          displayDate = now.fromNow();
        } else {
          displayDate = momentDate.fromNow();
          if (momentDate.isBefore(now.subtract(client_contstants_default.DATE_FORMAT_RELATIVEDATE_CUTOFF_DAYS, "days")))
            displayDate = momentDate.format(client_contstants_default.DATE_FORMAT_RELATIVEDATE_SHORT);
          date = momentDate.format(client_contstants_default.DATE_FORMAT_RELATIVEDATE_FULL);
        }
        break;
    }
    return {
      date,
      displayDate
    };
  }
}
var helper_default = new Helper;

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables_dev/shared/client/src/logger.js
class Logger {
  constructor(initiator, options) {
    this.initiator = initiator;
    this._options = options;
    if (!this.initiator) {
      console.error("no log initiator given");
      CABLES.logStack();
    }
  }
  stack(t) {
    console.info("[" + this.initiator + "] ", t);
    console.log(new Error().stack);
  }
  groupCollapsed(t) {
    if (CABLES.UI && CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 0 }, ...arguments) || !CABLES.logSilent)
      console.log("[" + this.initiator + "]", ...arguments);
    console.groupCollapsed("[" + this.initiator + "] " + t);
  }
  table(t) {
    console.table(t);
  }
  groupEnd() {
    console.groupEnd();
  }
  error() {
    if (CABLES.UI && CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 2 }, ...arguments) || !CABLES.UI) {
      console.error("[" + this.initiator + "]", ...arguments);
    }
    if (this._options && this._options.onError) {
      this._options.onError(this.initiator, ...arguments);
    }
  }
  errorGui() {
    if (CABLES.UI)
      CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 2 }, ...arguments);
  }
  warn() {
    if (CABLES.UI && CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 1 }, ...arguments))
      console.warn("[" + this.initiator + "]", ...arguments);
    return null;
  }
  verbose() {
    if (CABLES.UI && CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 0 }, ...arguments) || !CABLES.logSilent)
      console.log("[" + this.initiator + "]", ...arguments);
  }
  info() {
    if (CABLES.UI && CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 0 }, ...arguments) || !CABLES.logSilent)
      console.info("[" + this.initiator + "]", ...arguments);
  }
  log() {
    if (CABLES.UI && CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 0 }, ...arguments) || !CABLES.logSilent)
      console.log("[" + this.initiator + "]", ...arguments);
  }
  logGui() {
    if (CABLES.UI)
      CABLES.UI.logFilter.filterLog({ initiator: this.initiator, level: 0 }, ...arguments);
  }
  userInteraction(text) {}
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables_dev/shared/client/src/eventtarget.js
class Events {
  #eventLog = new Logger("eventtarget");
  #listeners = {};
  #logEvents = false;
  #logName = "";
  #eventCallbacks = {};
  #countErrorUnknowns = 0;
  eventsPaused = false;
  constructor() {}
  on(eventName, cb, idPrefix = "") {
    const newId = (idPrefix || "") + helper_default.simpleId();
    const event = new EventListener(this, newId, eventName, cb);
    if (!this.#eventCallbacks[eventName])
      this.#eventCallbacks[eventName] = [event];
    else
      this.#eventCallbacks[eventName].push(event);
    this.#listeners[event.id] = event;
    return event;
  }
  removeAllEventListeners() {
    for (const i in this.#listeners) {
      this.off(this.#listeners[i]);
    }
  }
  addEventListener(which, cb, idPrefix = "") {
    return this.on(which, cb, idPrefix);
  }
  hasEventListener(id, cb = null) {
    if (id && !cb) {
      if (typeof id == "string")
        return !!this.#listeners[id];
      else
        return !!this.#listeners[id.id];
    } else {
      this.#eventLog.warn("old eventtarget function haseventlistener!");
      if (id && cb) {
        if (this.#eventCallbacks[id]) {
          const idx = this.#eventCallbacks[id].indexOf(cb);
          return idx !== -1;
        }
      }
    }
  }
  hasListenerForEventName(eventName) {
    return this.#eventCallbacks[eventName] && this.#eventCallbacks[eventName].length > 0;
  }
  removeEventListener(id) {
    return this.off(id);
  }
  off(listenerParam) {
    if (listenerParam === null || listenerParam === undefined) {
      this.#eventLog.warn("removeEventListener id null", listenerParam);
      return;
    }
    let id = listenerParam;
    if (listenerParam.eventName)
      id = listenerParam.id;
    if (typeof id != "string") {
      console.log("old function signature: removeEventListener! use listener id");
      return;
    }
    const event = this.#listeners[id];
    if (!event) {
      if (this.#countErrorUnknowns == 20)
        this.#eventLog.warn("stopped reporting unknown events");
      if (this.#countErrorUnknowns < 20) {
        this.#eventLog.warn("could not find event...", id, event);
        console.trace();
      }
      this.#countErrorUnknowns++;
      return;
    }
    let removeCount = 0;
    let found = true;
    while (found) {
      found = false;
      let index = -1;
      for (let i = 0;i < this.#eventCallbacks[event.eventName].length; i++) {
        if (this.#eventCallbacks[event.eventName][i].id.indexOf(id) === 0) {
          found = true;
          index = i;
        }
      }
      if (index !== -1) {
        this.#eventCallbacks[event.eventName].splice(index, 1);
        delete this.#listeners[id];
        removeCount++;
      }
    }
    if (removeCount == 0)
      console.log("no events removed", event.eventName, id);
    return;
  }
  logEvents(enabled, logName) {
    this.#logEvents = enabled;
    this.#logName = logName;
  }
  emitEvent(which, param1 = null, param2 = null, param3 = null, param4 = null, param5 = null, param6 = null, param7 = null, param8 = null) {
    if (this.#eventCallbacks[which]) {
      if (this.eventsPaused)
        return;
      if (this.#logEvents)
        this.#eventLog.log("[event] ", this.#logName, which, this.#eventCallbacks);
      for (let i = 0;i < this.#eventCallbacks[which].length; i++) {
        if (this.#eventCallbacks[which][i]) {
          this.#eventCallbacks[which][i].cb(param1, param2, param3, param4, param5, param6, param7, param8);
        }
      }
    } else {
      if (this.#logEvents)
        this.#eventLog.log("[event] has no event callback", which, this.#eventCallbacks);
    }
  }
}
// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/extendjs.js
Math.randomSeed = 1;
Math.setRandomSeed = function(seed) {
  Math.randomSeed = seed * 50728129;
  if (seed != 0) {
    Math.randomSeed = Math.seededRandom() * 17624813;
    Math.randomSeed = Math.seededRandom() * 9737333;
  }
};
Math.seededRandom = function(max, min) {
  if (Math.randomSeed === 0)
    Math.randomSeed = Math.random() * 999;
  max = max || 1;
  min = min || 0;
  Math.randomSeed = (Math.randomSeed * 9301 + 49297) % 233280;
  const rnd = Math.randomSeed / 233280;
  return min + rnd * (max - min);
};
String.prototype.endl = function() {
  return this + `
`;
};
String.prototype.contains = function(str) {
  console.warn("string.contains deprecated, use string.includes");
  console.log(new Error().stack);
  return this.includes(str);
};
if (!window.requestIdleCallback) {
  let shimIdleCb = function(cb, num) {
    return setTimeout(cb, num || 50);
  }, shimCancelIdleCb = function(to) {
    clearTimeout(to);
  };
  window.requestIdleCallback = shimIdleCb;
  window.cancelIdleCallback = shimCancelIdleCb;
}
function extendJs() {}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/loadingstatus.js
class LoadingStatus extends Events {
  #patch = null;
  _cbFinished = [];
  _assetTasks = [];
  _percent = 0;
  _count = 0;
  _countFinished = 0;
  _order = 0;
  _startTime = 0;
  _wasFinishedPrinted = false;
  _loadingAssetTaskCb = false;
  _loadingAssets = {};
  #log = new Logger("LoadingStatus");
  consoleLog = false;
  constructor(patch) {
    super();
    this.#patch = patch;
  }
  log(str, loadingTask) {
    if (!this.consoleLog)
      return;
    let lstr = "[load] " + str + " " + loadingTask?.name;
    if (loadingTask.op) {
      lstr += " op:" + loadingTask.op.name;
      if (loadingTask.op.tags && loadingTask.op.tags.length)
        lstr += " (tags: " + loadingTask.op.tags.join(",") + ")";
      else
        lstr += "(no tags)";
    }
    console.log(lstr);
  }
  setOnFinishedLoading(cb) {
    this._cbFinished.push(cb);
  }
  getNumAssets() {
    return this._countFinished;
  }
  getProgress() {
    return this._percent;
  }
  checkStatus() {
    this._countFinished = 0;
    this._count = 0;
    for (const i in this._loadingAssets) {
      this._count++;
      if (!this._loadingAssets[i].finished) {
        this._countFinished++;
      }
    }
    this._percent = (this._count - this._countFinished) / this._count;
    if (this._countFinished === 0) {
      for (let j = 0;j < this._cbFinished.length; j++) {
        if (this._cbFinished[j]) {
          const cb = this._cbFinished[j];
          setTimeout(() => {
            cb(this.#patch);
            this.emitEvent("finishedAll");
          }, 100);
        }
      }
      if (!this._wasFinishedPrinted) {
        this._wasFinishedPrinted = true;
        this.print();
      }
      this.emitEvent("finishedAll");
    }
  }
  getList() {
    let arr = [];
    for (const i in this._loadingAssets) {
      arr.push(this._loadingAssets[i]);
    }
    return arr;
  }
  getListJobs() {
    let arr = [];
    for (const i in this._loadingAssets) {
      if (!this._loadingAssets[i].finished)
        arr.push(this._loadingAssets[i].name);
    }
    return arr;
  }
  print() {
    if (this.#patch.config.silent)
      return;
    const rows = [];
    for (const i in this._loadingAssets) {
      rows.push([
        this._loadingAssets[i].order,
        this._loadingAssets[i].type,
        this._loadingAssets[i].name,
        (this._loadingAssets[i].timeEnd - this._loadingAssets[i].timeStart) / 1000 + "s"
      ]);
    }
    this.#log.groupCollapsed("finished loading " + this._order + " assets in " + (Date.now() - this._startTime) / 1000 + "s");
    this.#log.table(rows);
    this.#log.groupEnd();
  }
  finished(id) {
    const l = this._loadingAssets[id];
    if (l) {
      if (l.finished)
        this.#log.warn("loading job was already finished", l);
      if (l.op)
        l.op.setUiAttribs({ loading: false });
      l.finished = true;
      l.timeEnd = Date.now();
    }
    this.checkStatus();
    this.emitEvent("finishedTask");
    return null;
  }
  _startAssetTasks() {
    for (let i = 0;i < this._assetTasks.length; i++)
      CABLES.idleCallback(this._assetTasks[i]);
    this._assetTasks.length = 0;
  }
  addAssetLoadingTask(cb) {
    if (this.#patch.isEditorMode() && !CABLES.UI.loaded) {
      this._assetTasks.push(cb);
      if (!this._loadingAssetTaskCb)
        window.gui.addEventListener("uiloaded", this._startAssetTasks.bind(this));
      this._loadingAssetTaskCb = true;
    } else {
      CABLES.idleCallback(cb);
    }
    this.emitEvent("addAssetTask");
  }
  existByName(name) {
    for (let i in this._loadingAssets) {
      if (this._loadingAssets[i].name == name && !this._loadingAssets[i].finished)
        return true;
    }
  }
  start(type, name, op) {
    if (this._startTime == 0)
      this._startTime = Date.now();
    const id = generateUUID();
    name = name || "unknown";
    if (name.length > 100)
      name = name.substring(0, 100);
    if (op)
      op.setUiAttrib({ loading: true });
    this._loadingAssets[id] = {
      id,
      op,
      type,
      name,
      finished: false,
      timeStart: Date.now(),
      order: this._order
    };
    this._order++;
    this.emitEvent("startTask");
    return id;
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_variable.js
class PatchVariable extends Events {
  #name;
  constructor(name, val, type) {
    super();
    this.#name = name;
    this.type = type;
    this.setValue(val);
  }
  addListener(cb) {
    this.on("change", cb, "var");
  }
  getValue() {
    return this._v;
  }
  get name() {
    return this.#name;
  }
  getName() {
    return this.#name;
  }
  setValue(v) {
    this._v = v;
    this.emitEvent("change", v, this);
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/timer.js
var internalNow = function() {
  return window.performance.now();
};
var now = function() {
  return internalNow();
};

class Timer extends Events {
  static EVENT_PLAY_PAUSE = "playPause";
  static EVENT_TIME_CHANGED = "timeChange";
  #lastTime = 0;
  #timeOffset = 0;
  #currentTime = 0;
  #paused = true;
  #delay = 0;
  #timeStart = 0;
  #ts = 0;
  constructor() {
    super();
    this.#timeStart = 0;
    this.overwriteTime = -1;
    this.#lastTime;
  }
  reset() {
    this.#lastTime = 0;
    this.#timeOffset = 0;
    this.#currentTime = 0;
    this.#paused = true;
    this.#delay = 0;
    this.#timeStart = 0;
    this.overwriteTime = -1;
    this.emitEvent(Timer.EVENT_TIME_CHANGED);
    this.emitEvent(Timer.EVENT_PLAY_PAUSE);
  }
  #internalNow() {
    if (this.#ts)
      return this.#ts;
    return internalNow();
  }
  #getTime() {
    this.#lastTime = (this.#internalNow() - this.#timeStart) / 1000;
    return this.#lastTime + this.#timeOffset;
  }
  setDelay(d) {
    this.#delay = d;
    this.emitEvent(Timer.EVENT_TIME_CHANGED);
  }
  isPlaying() {
    return !this.#paused;
  }
  update(ts) {
    if (ts)
      this.#ts = ts;
    if (this.#paused)
      return;
    this.#currentTime = this.#getTime();
    return this.#currentTime;
  }
  getMillis() {
    return this.get() * 1000;
  }
  get() {
    return this.getTime();
  }
  getTime() {
    if (this.overwriteTime >= 0)
      return this.overwriteTime - this.#delay;
    return this.#currentTime - this.#delay;
  }
  togglePlay() {
    if (this.#paused)
      this.play();
    else
      this.pause();
  }
  setTime(t) {
    if (isNaN(t) || t < 0)
      t = 0;
    this.#timeStart = this.#internalNow();
    this.#timeOffset = t;
    this.#currentTime = t;
    this.emitEvent(Timer.EVENT_TIME_CHANGED);
  }
  setOffset(val) {
    if (this.#currentTime + val < 0) {
      this.#timeStart = this.#internalNow();
      this.#timeOffset = 0;
      this.#currentTime = 0;
    } else {
      this.#timeOffset += val;
      this.#currentTime = this.#lastTime + this.#timeOffset;
    }
    this.emitEvent(Timer.EVENT_TIME_CHANGED);
  }
  play() {
    this.#timeStart = this.#internalNow();
    this.#paused = false;
    this.emitEvent(Timer.EVENT_PLAY_PAUSE);
  }
  pause() {
    this.#timeOffset = this.#currentTime;
    this.#paused = true;
    this.emitEvent(Timer.EVENT_PLAY_PAUSE);
  }
  static now() {
    return window.performance.now();
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/renderloop.js
class RenderLoop extends Events {
  paused = false;
  frameNum = 0;
  frameStartTime = 0;
  exec(_timestamp) {}
  pause() {}
  resume() {}
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/perfprofiler.js
class PerfProfiler {
  numframes = 120;
  counts = new Map;
  countsFrames = {};
  durations = {};
  durationsFrames = {};
  #countNames = {};
  constructor() {}
  endFrame() {
    for (const i in this.durationsFrames) {
      while (this.durationsFrames[i].length < this.numframes)
        this.durationsFrames[i].push({ ms: 0 });
      this.durationsFrames[i] = this.durationsFrames[i] || [];
      if (this.durations.hasOwnProperty(i))
        this.durationsFrames[i].push({ ms: this.durations[i] });
      else if (this.durationsFrames[i] && this.durationsFrames[this.durationsFrames[i].length - 1])
        this.durationsFrames[i].push(this.durationsFrames[this.durationsFrames[i].length - 1]);
      while (this.durationsFrames[i].length > this.numframes)
        this.durationsFrames[i].shift();
    }
    for (const i in this.countsFrames) {
      while (this.countsFrames[i].length < this.numframes)
        this.countsFrames[i].push({ num: 0 });
      this.countsFrames[i] = this.countsFrames[i] || [];
      if (this.counts.has(i))
        this.countsFrames[i].push({ num: this.counts.get(i) });
      else if (this.countsFrames[i] && this.countsFrames[this.countsFrames[i].length - 1])
        this.countsFrames[i].push(this.countsFrames[this.countsFrames[i].length - 1]);
      while (this.countsFrames[i].length > this.numframes)
        this.countsFrames[i].shift();
    }
    this.reset();
  }
  reset() {
    this.counts.clear();
    this.durations = {};
  }
  getCount(name) {
    if (this.counts.has("count " + name)) {
      return this.counts.get("count " + name);
    }
    return -1;
  }
  count(_name, v = 1) {
    let name = this.#countNames[_name];
    if (!name) {
      name = this.#countNames[_name] = "count " + _name;
      this.countsFrames[name] = this.countsFrames[name] || 0;
    }
    this.counts.set(name, (this.counts.get(name) || 0) + (v || 1));
  }
  setDuration(_name, t) {
    const name = "duration " + _name;
    this.durations[name] = this.durations[name] || 0;
    this.durationsFrames[name] = this.durationsFrames[name] || 0;
    if (t)
      this.durations[name] += t;
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_patch.js
class Patch extends Events {
  static EVENT_OP_DELETED = "onOpDelete";
  static EVENT_OP_ADDED = "onOpAdd";
  static EVENT_PAUSE = "pause";
  static EVENT_RESUME = "resume";
  static EVENT_PATCHLOADEND = "patchLoadEnd";
  static EVENT_VARIABLES_CHANGED = "variablesChanged";
  static EVENT_RENDER_FRAME = "onRenderFrame";
  static EVENT_RENDERED_ONE_FRAME = "renderedOneFrame";
  static EVENT_LINK = "onLink";
  static EVENT_VALUESSET = "loadedValueSet";
  static EVENT_DISPOSE = "dispose";
  static EVENT_ANIM_MAXTIME_CHANGE = "animmaxtimechange";
  static EVENT_INIT_CGL = "INIT_CGL";
  static DEFAULT_SUBPATCHID = "0";
  #log;
  #renderOneFrame = false;
  #initialDeserialize = true;
  ops = [];
  settings = {};
  animMaxTime = 0;
  missingClipAnims = {};
  clipAnims = {};
  profiler = null;
  aborted = false;
  _crashedOps = [];
  animFrameOps = [];
  _animReq = null;
  _opIdCache = {};
  _triggerStack = [];
  #loopStack = [];
  #loopKey = "0";
  #loopKeyIsHead = true;
  #savedLoopStacks = [];
  #volumeListeners = [];
  #patchVolume = 1;
  #muted = false;
  namedTriggers = {};
  tempData = {};
  frameStore = {};
  perfProfiler = new PerfProfiler;
  constructor(cfg) {
    super();
    this.renderloop = null;
    this.config = cfg || {
      glCanvasResizeToWindow: false,
      prefixAssetPath: "",
      prefixJsPath: "",
      silent: true,
      onError: null,
      onFinishedLoading: null,
      onFirstFrameRendered: null,
      onPatchLoaded: null,
      fpsLimit: 0
    };
    this.#log = new Logger("core_patch", { onError: this.config.onError });
    this.timer = new Timer;
    this.freeTimer = new Timer;
    this.gui = null;
    CABLES.logSilent = this.silent = true;
    this.loading = new LoadingStatus(this);
    if (!function() {
      return !this;
    }())
      this.#log.warn("not in strict mode: core patch");
    if (this.config.hasOwnProperty("silent"))
      this.silent = CABLES.logSilent = this.config.silent;
    if (!this.config.hasOwnProperty("doRequestAnimation"))
      this.config.doRequestAnimation = true;
    if (!this.config.prefixAssetPath)
      this.config.prefixAssetPath = "";
    if (!this.config.prefixJsPath)
      this.config.prefixJsPath = "";
    if (!this.config.masterVolume)
      this.config.masterVolume = 1;
    this.#patchVolume = this.config.masterVolume;
    this._variables = {};
    this.vars = {};
    if (cfg && cfg.vars)
      this.vars = cfg.vars;
    this.cgl = null;
    this.cgp = null;
    this._subpatchOpCache = {};
    window.dispatchEvent(new CustomEvent(Patch.EVENT_INIT_CGL, { detail: this }));
    this.loading.setOnFinishedLoading(this.config.onFinishedLoading);
    if (!CABLES.OPS) {
      this.aborted = true;
      throw new Error("no CABLES.OPS found");
    }
    this.freeTimer.play();
    if (this.config.patch) {
      this.deSerialize(this.config.patch);
    } else if (this.config.patchFile) {
      ajax(this.config.patchFile, (err, _data) => {
        try {
          const data = JSON.parse(_data);
          if (err) {
            const txt = "";
            this.#log.error("err", err);
            this.#log.error("data", data);
            this.#log.error("data", data.msg);
            return;
          }
          this.deSerialize(data);
        } catch (e) {
          this.#log.error("could not load/parse patch ", e);
        }
      });
    }
    this.timer.play();
    console.log("made with https://cables.gl");
    this.cg = undefined;
  }
  clearSubPatchCache(patchId) {}
  _subPatchCacheAdd(patchId, op) {}
  renderOneFrame() {}
  on(eventName, cb, idPrefix) {
    return super.on(eventName, cb, idPrefix);
  }
  off(listenerParam) {
    return super.off(listenerParam);
  }
  emitEvent(which, param1, param2, param3, param4, param5, param6) {
    return super.emitEvent(which, param1, param2, param3, param4, param5, param6);
  }
  isPlaying() {
    if (this.renderloop)
      return !this.renderloop.paused;
    return false;
  }
  static getGui() {
    return window.gui;
  }
  isEditorMode() {
    return this.config.editorMode === true;
  }
  pause() {
    this.emitEvent(Patch.EVENT_PAUSE);
    if (this.renderloop)
      this.renderloop.pause();
    this.freeTimer.pause();
  }
  resume() {
    this.freeTimer.play();
    this.emitEvent(Patch.EVENT_RESUME);
    if (this.renderloop)
      this.renderloop.resume();
  }
  setVolume(v) {
    this.#patchVolume = v;
    this.#updateVolume();
  }
  setMuted(b) {
    this.#muted = b;
    this.#updateVolume();
  }
  isMuted() {
    return this.#muted;
  }
  #updateVolume() {
    const v = this.#muted ? 0 : this.#patchVolume;
    this.config.masterVolume = v;
    for (let i = 0;i < this.#volumeListeners.length; i++)
      this.#volumeListeners[i].onMasterVolumeChanged(v);
  }
  getAssetPath(patchId = null) {
    if (this.config.hasOwnProperty("assetPath")) {
      return this.config.assetPath;
    } else if (this.isEditorMode()) {
      let id = patchId || Patch.getGui().project()._id;
      return "/assets/" + id + "/";
    } else if (document.location.href.indexOf("cables.gl") > 0 || document.location.href.indexOf("cables.local") > 0) {
      const parts = document.location.pathname.split("/");
      let id = patchId || parts[parts.length - 1];
      return "/assets/" + id + "/";
    } else {
      return "assets/";
    }
  }
  getJsPath() {
    if (this.config.hasOwnProperty("jsPath")) {
      return this.config.jsPath;
    } else {
      return "js/";
    }
  }
  getFilePath(filename) {
    if (!filename)
      return filename;
    filename = String(filename);
    if (filename.indexOf("https:") === 0 || filename.indexOf("http:") === 0)
      return filename;
    if (filename.indexOf("data:") === 0)
      return filename;
    if (filename.indexOf("blob:") === 0)
      return filename;
    if (filename.indexOf("file:") === 0)
      return filename;
    filename = filename.replace("//", "/");
    if (filename.startsWith(this.config.prefixAssetPath))
      filename = filename.replace(this.config.prefixAssetPath, "");
    return this.config.prefixAssetPath + filename + (this.config.suffixAssetPath || "");
  }
  clear() {
    this.emitEvent("patchClearStart");
    this.animFrameOps.length = 0;
    this.timer.reset();
    while (this.ops.length > 0)
      this.deleteOp(this.ops[0].id);
    this._opIdCache = {};
    this.emitEvent("patchClearEnd");
  }
  createOp(identifier, id, opName = null) {
    let op = null;
    let objName = "";
    try {
      if (!identifier) {
        console.error("createop identifier false", identifier);
        console.log(new Error().stack);
        return;
      }
      if (identifier.indexOf("Ops.") === -1) {
        const opId = identifier;
        if (CABLES.OPS[opId]) {
          objName = CABLES.OPS[opId].objName;
          try {
            op = new CABLES.OPS[opId].f(this, objName, id, opId);
          } catch (e) {
            this._crashedOps.push(objName);
            this.#log.error("[instancing error] constructor: " + objName, e);
            if (!this.isEditorMode()) {
              this.#log.error("INSTANCE_ERR", "Instancing Error: " + objName, e);
            } else {
              op = new CABLES.Op(this, objName, id);
              op.setUiError("instancingError", "Failed to instanciate op", 3);
              op.setEnabled(false);
              if (this.#initialDeserialize)
                Patch.getGui().patchView.store.opCrashed = true;
            }
          }
          op.opId = opId;
        } else {
          if (opName) {
            identifier = opName;
            this.#log.warn("could not find op by id: " + opId);
          } else {
            throw new Error("could not find op by id: " + opId, { cause: "opId:" + opId });
          }
        }
      }
      if (!op) {
        objName = identifier;
        const parts = identifier.split(".");
        const opObj = Patch.getOpClass(objName);
        if (!opObj) {
          let msg = "could not get op by objname: " + objName;
          this.emitEvent("criticalError", { title: msg, text: msg });
          this.#log.error(msg);
          throw new Error(msg);
        } else {
          op = new opObj(this, objName, id);
        }
        if (op) {
          op.opId = null;
          for (const i in CABLES.OPS) {
            if (CABLES.OPS[i].objName == objName)
              op.opId = i;
          }
        }
      }
    } catch (e) {
      this._crashedOps.push(objName);
      this.#log.error("[instancing error] " + objName, e);
      if (!this.isEditorMode()) {
        this.#log.error("INSTANCE_ERR", "Instancing Error: " + objName, e);
      } else {
        if (this.#initialDeserialize)
          Patch.getGui().patchView.store.opCrashed = true;
      }
    }
    if (op) {
      op._objName = objName;
      op.patch = this;
    } else {
      this.#log.log("no op was created!?", identifier, id);
    }
    return op;
  }
  addOp(opIdentifier, uiAttribs, id, fromDeserialize = false, opName = null, opAttribs = {}) {
    const op = this.createOp(opIdentifier, id, opName);
    if (op) {
      op.attribs = opAttribs;
      if (op.attribs.stacked)
        op.setStacked(true, false);
      uiAttribs = uiAttribs || {};
      if (uiAttribs.area && uiAttribs.area.id && !op.attribs.areaId)
        op.attribs.areaId = uiAttribs.area.id;
      uiAttribs.subPatch = uiAttribs.subPatch || Patch.DEFAULT_SUBPATCHID;
      op.setUiAttribs(uiAttribs);
      if (op.onCreate)
        op.onCreate();
      if (op.hasOwnProperty("onAnimFrame") && op.onAnimFrame)
        this.addOnAnimFrame(op);
      if (op.hasOwnProperty("onAnimFramePre") && op.onAnimFramePre)
        this.addOnAnimFrame(op);
      if (op.hasOwnProperty("onMasterVolumeChanged"))
        this.#volumeListeners.push(op);
      if (this._opIdCache[op.id]) {
        this.#log.warn("opid with id " + op.id + " already exists in patch!");
        this.deleteOp(op.id);
      }
      this.ops.push(op);
      this._opIdCache[op.id] = op;
      if (this._subPatchCacheAdd)
        this._subPatchCacheAdd(uiAttribs.subPatch, op);
      this.emitEvent(Patch.EVENT_OP_ADDED, op, fromDeserialize);
      if (op.init)
        op.init();
      op.emitEvent(Op.EVENT_INIT, fromDeserialize);
    } else {
      this.#log.error("addop: op could not be created: ", opIdentifier);
    }
    return op;
  }
  createStackCopy(head) {
    const copy = this.createOp(head.opId || head.objName, null, head.objName);
    if (!copy)
      return null;
    copy.attribs = {};
    copy.isStackCopy = true;
    copy.setUiAttribs({ subPatch: head.getSubPatch() });
    if (copy.onCreate)
      copy.onCreate();
    if (copy.hasOwnProperty("onAnimFrame") && copy.onAnimFrame)
      this.addOnAnimFrame(copy);
    if (copy.hasOwnProperty("onAnimFramePre") && copy.onAnimFramePre)
      this.addOnAnimFrame(copy);
    if (copy.init)
      copy.init();
    return copy;
  }
  pushLoopIndex(i) {
    this.#loopStack.push(i);
    this.#updateLoopKey();
  }
  popLoopIndex() {
    this.#loopStack.pop();
    this.#updateLoopKey();
  }
  #updateLoopKey() {
    this.#loopKeyIsHead = true;
    for (let i = 0;i < this.#loopStack.length; i++)
      if (this.#loopStack[i] != 0)
        this.#loopKeyIsHead = false;
    if (this.#loopStack.length == 0)
      this.#loopKey = "0";
    else
      this.#loopKey = this.#loopStack.join("/");
  }
  isHeadLoopKey() {
    return this.#loopKeyIsHead;
  }
  getStackingAreaOp(areaId) {
    if (!areaId)
      return null;
    for (let i = 0;i < this.ops.length; i++) {
      const ua = this.ops[i].uiAttribs;
      if (ua.allowStacking && this.ops[i].attribs.areaId == areaId)
        return this.ops[i];
    }
    return null;
  }
  getStackKeys(op) {
    const counts = [];
    let areaOp = this.getStackingAreaOp(op.attribs.area);
    while (areaOp && counts.length <= Op.MAX_STACK_DEPTH) {
      counts.unshift(Math.max(0, Math.floor(areaOp.stackCount)));
      const outer = this.getStackingAreaOp(areaOp.attribs.area);
      if (outer == areaOp)
        break;
      areaOp = outer;
    }
    if (counts.length == 0)
      return null;
    let keys = [""];
    for (let i = 0;i < counts.length; i++) {
      const next = [];
      for (let j = 0;j < keys.length; j++)
        for (let k = 0;k < counts[i]; k++)
          next.push(keys[j] ? keys[j] + "/" + k : String(k));
      keys = next;
    }
    return keys;
  }
  pushLoopKey(indices) {
    this.#savedLoopStacks.push(this.#loopStack);
    this.#loopStack = indices.slice();
    this.#updateLoopKey();
  }
  popLoopKey() {
    this.#loopStack = this.#savedLoopStacks.pop() || [];
    this.#updateLoopKey();
  }
  isInLoop() {
    return this.#loopStack.length > 0;
  }
  getLoopKey() {
    return this.#loopKey;
  }
  addOnAnimFrame(op) {
    for (let i = 0;i < this.animFrameOps.length; i++)
      if (this.animFrameOps[i] == op) {
        return;
      }
    this.animFrameOps.push(op);
  }
  removeOnAnimFrame(op) {
    for (let i = this.animFrameOps.length - 1;i >= 0; i--)
      if (this.animFrameOps[i] == op)
        this.animFrameOps.splice(i, 1);
  }
  updateAnimMaxTimeSoon() {
    if (this.toAnimMaxTime)
      clearTimeout(this.toAnimMaxTime);
    this.toAnimMaxTime = setTimeout(() => {
      this.updateAnimMaxTime();
    }, 50);
  }
  updateAnimMaxTime() {
    let maxTime = 0;
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].hasAnimPort) {
        for (let j = 0;j < this.ops[i].portsIn.length; j++) {
          if (this.ops[i].portsIn[j].anim) {
            if (this.ops[i].portsIn[j].anim.lastKey && this.ops[i].portsIn[j].anim.lastKey.time > maxTime) {
              maxTime = this.ops[i].portsIn[j].anim.lastKey.time;
            }
          }
        }
      }
    }
    if (maxTime != this.animMaxTime) {
      this.animMaxTime = maxTime;
      this.emitEvent(Patch.EVENT_ANIM_MAXTIME_CHANGE);
    }
  }
  deleteOp(opid, tryRelink, reloadingOp) {
    let found = false;
    const perf = Patch.getGui()?.uiProfiler.start("[corepatch] delete op");
    this._opIdCache[opid];
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].id == opid) {
        const op = this.ops[i];
        let reLinkP1 = null;
        let reLinkP2 = null;
        if (op) {
          found = true;
          if (tryRelink) {
            if (op.portsIn.length > 0 && op.getFirstPortIn() && op.getFirstPortIn().isLinked() && (op.portsOut.length > 0 && op.getFirstPortOut() && op.getFirstPortOut().isLinked())) {
              if (op.getFirstPortIn().getType() == op.getFirstPortOut().getType() && op.getFirstPortIn().isLinked()) {
                reLinkP1 = op.getFirstPortIn()?.links[0]?.getOtherPort(op.getFirstPortIn());
                reLinkP2 = op.getFirstPortOut()?.links[0]?.getOtherPort(op.getFirstPortOut());
              }
            }
          }
          const opToDelete = this.ops[i];
          opToDelete.removeLinks();
          this.ops.splice(i, 1);
          opToDelete.emitEvent("delete", opToDelete);
          this.emitEvent(Patch.EVENT_OP_DELETED, opToDelete, reloadingOp);
          if (this.clearSubPatchCache)
            this.clearSubPatchCache(opToDelete.uiAttribs.subPatch);
          if (opToDelete.onDelete)
            opToDelete.onDelete(reloadingOp);
          opToDelete.cleanUp();
          this.removeOnAnimFrame(opToDelete);
          for (let j = this.#volumeListeners.length - 1;j >= 0; j--)
            if (this.#volumeListeners[j] == opToDelete)
              this.#volumeListeners.splice(j, 1);
          if (!reloadingOp && reLinkP1 && reLinkP2 && reLinkP1.op && reLinkP2.op) {
            this.link(reLinkP1.op, reLinkP1.getName(), reLinkP2.op, reLinkP2.getName());
          }
          delete this._opIdCache[opid];
          break;
        }
      }
    }
    perf?.finish();
    if (!found)
      this.#log.warn("core patch deleteop: not found...", opid);
    return found;
  }
  getFrameNum() {
    if (this.renderloop)
      return this.renderloop.frameNum;
  }
  updateAnims(time, delta, timestamp) {
    if (!this.renderloop)
      return;
    const startTime = performance.now();
    this.timer.update(timestamp);
    this.freeTimer.update(timestamp);
    time = time || this.timer.getTime();
    for (let i = 0;i < this.animFrameOps.length; ++i)
      if (this.animFrameOps[i].onAnimFramePre)
        this.animFrameOps[i].onAnimFramePre(time, this.renderloop.frameNum, delta);
    for (let i = 0;i < this.animFrameOps.length; ++i)
      if (this.animFrameOps[i].onAnimFrame)
        this.animFrameOps[i].onAnimFrame(time, this.renderloop.frameNum, delta);
    this.perfProfiler.setDuration("cpu", performance.now() - startTime);
  }
  link(op1, port1Name, op2, port2Name, lowerCase = false, fromDeserialize = false) {
    if (!op1)
      return this.#log.warn("link: op1 is null ");
    if (!op2)
      return this.#log.warn("link: op2 is null");
    const port1 = op1.getPort(port1Name, lowerCase);
    const port2 = op2.getPort(port2Name, lowerCase);
    if (!port1)
      return this.#log.warn("port1 not found! " + port1Name + " (" + op1.objName + ")");
    if (!port2)
      return this.#log.warn("port2 not found! " + port2Name + " of " + op2.name + "(" + op2.objName + ")", op2);
    if (!port1.shouldLink(port1, port2) || !port2.shouldLink(port1, port2))
      return null;
    if (Link.canLink(port1, port2)) {
      const link = new Link(this);
      if (port1 && port2)
        link.link(port1, port2);
      this.emitEvent(Patch.EVENT_LINK, port1, port2, link, fromDeserialize);
      return link;
    }
  }
  serialize(options) {
    const obj = {};
    options = options || {};
    obj.ops = [];
    obj.settings = this.settings;
    for (let i = 0;i < this.ops.length; i++) {
      const op = this.ops[i];
      if (op && op.getSerialized)
        obj.ops.push(op.getSerialized());
    }
    cleanJson(obj);
    if (options.asObject)
      return obj;
    return JSON.stringify(obj);
  }
  getOpsByRefId(refId) {
    const refOps = [];
    for (let i = 0;i < this.ops.length; i++)
      if (this.ops[i].storage && this.ops[i].storage.ref == refId)
        refOps.push(this.ops[i]);
    return refOps;
  }
  getOpById(opid) {
    return this._opIdCache[opid];
  }
  getOpsByObjName(name) {
    const arr = [];
    for (let i = 0;i < this.ops.length; i++)
      if (this.ops[i].objName == name)
        arr.push(this.ops[i]);
    return arr;
  }
  getOpsByOpId(opid) {
    const arr = [];
    for (let i = 0;i < this.ops.length; i++)
      if (this.ops[i].opId == opid)
        arr.push(this.ops[i]);
    return arr;
  }
  getSubPatchOpsByName(patchId, objName) {
    const arr = [];
    for (let i = 0;i < this.ops.length; i++)
      if (this.ops[i].uiAttribs && this.ops[i].uiAttribs.subPatch == patchId && this.ops[i].objName == objName)
        arr.push(this.ops[i]);
    return arr;
  }
  getSubPatchOp(patchId, objName) {
    return this.getFirstSubPatchOpByName(patchId, objName);
  }
  getFirstSubPatchOpByName(patchId, objName) {
    for (let i = 0;i < this.ops.length; i++)
      if (this.ops[i].uiAttribs && this.ops[i].uiAttribs.subPatch == patchId && this.ops[i].objName == objName)
        return this.ops[i];
    return null;
  }
  _addLink(opinid, opoutid, inName, outName) {
    return this.link(this.getOpById(opinid), inName, this.getOpById(opoutid), outName, false, true);
  }
  logStartup(s) {
    if (window.logStartup)
      window.logStartup(s);
  }
  deSerialize(obj, options = { genIds: false, createRef: false }) {
    if (this.aborted)
      return;
    const newOps = [];
    const loadingId = this.loading.start("core", "deserialize");
    if (typeof obj === "string")
      obj = JSON.parse(obj);
    if (this.#initialDeserialize) {
      this.namespace = obj.namespace || "";
      this.name = obj.name || "";
      this.settings = obj.settings;
    }
    this.emitEvent("patchLoadStart");
    obj.ops = obj.ops || [];
    this.logStartup("add " + obj.ops.length + " ops... ");
    const addedOps = [];
    for (let iop = 0;iop < obj.ops.length; iop++) {
      const start = CABLES.now();
      const opData = obj.ops[iop];
      let op = null;
      try {
        if (opData.opId)
          op = this.addOp(opData.opId, opData.uiAttribs, opData.id, true, opData.objName, opData.attribs);
        else
          op = this.addOp(opData.objName, opData.uiAttribs, opData.id, true, null, opData.attribs);
      } catch (e) {
        this.#log.error("[instancing error] op data:", opData, e);
      }
      if (op) {
        addedOps.push(op);
        if (options.genIds)
          op.id = shortId();
        op.portsInData = opData.portsIn;
        op.tempData.origData = structuredClone(opData);
        op.storage = opData.storage;
        if (opData.portsIn)
          for (let ipi = 0;ipi < opData.portsIn.length; ipi++) {
            const objPort = opData.portsIn[ipi];
            if (objPort && objPort.hasOwnProperty("name")) {
              const port = op.getPort(objPort.name);
              if (port && (port.uiAttribs.display == "bool" || port.uiAttribs.type == "bool") && !isNaN(objPort.value))
                objPort.value = objPort.value == true ? 1 : 0;
              if (port && objPort.value !== undefined && port.type != Port.TYPE_TEXTURE)
                port.set(objPort.value);
              if (port) {
                port.deSerializeSettings(objPort);
              } else {
                op.preservedPortValues = op.preservedPortValues || {};
                op.preservedPortValues[objPort.name] = objPort.value;
              }
            }
          }
        if (opData.portsOut)
          for (let ipo = 0;ipo < opData.portsOut.length; ipo++) {
            const objPort = opData.portsOut[ipo];
            if (objPort && objPort.hasOwnProperty("name")) {
              const port2 = op.getPort(objPort.name);
              if (port2) {
                port2.deSerializeSettings(objPort);
                if (port2.uiAttribs.hasOwnProperty("title")) {
                  op.preservedPortTitles = op.preservedPortTitles || {};
                  op.preservedPortTitles[port2.name] = port2.uiAttribs.title;
                }
                if (port2.type != Port.TYPE_TEXTURE && objPort.hasOwnProperty("value"))
                  port2.set(obj.ops[iop].portsOut[ipo].value);
                if (objPort.expose)
                  port2.setUiAttribs({ expose: true });
              }
            }
          }
        newOps.push(op);
      }
      const timeused = Math.round(100 * (CABLES.now() - start)) / 100;
      if (!this.silent && timeused > 5)
        console.log("long op init ", obj.ops[iop].objName, timeused);
    }
    this.logStartup("add ops done");
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].onLoadedValueSet) {
        this.ops[i].onLoadedValueSet(this.ops[i].tempData.origData);
        this.ops[i].onLoadedValueSet = null;
        this.ops[i].tempData.origData = null;
      }
      this.ops[i].emitEvent(Patch.EVENT_VALUESSET);
    }
    this.logStartup("creating links");
    if (options.opsCreated)
      options.opsCreated(addedOps);
    if (obj.ops) {
      for (let iop = 0;iop < obj.ops.length; iop++) {
        if (obj.ops[iop].portsIn) {
          for (let ipi2 = 0;ipi2 < obj.ops[iop].portsIn.length; ipi2++) {
            if (obj.ops[iop].portsIn[ipi2] && obj.ops[iop].portsIn[ipi2].links) {
              for (let ili = 0;ili < obj.ops[iop].portsIn[ipi2].links.length; ili++) {
                this._addLink(obj.ops[iop].portsIn[ipi2].links[ili].objIn, obj.ops[iop].portsIn[ipi2].links[ili].objOut, obj.ops[iop].portsIn[ipi2].links[ili].portIn, obj.ops[iop].portsIn[ipi2].links[ili].portOut);
              }
            }
          }
        }
        if (obj.ops[iop].portsOut) {
          for (let ipi2 = 0;ipi2 < obj.ops[iop].portsOut.length; ipi2++)
            if (obj.ops[iop].portsOut[ipi2] && obj.ops[iop].portsOut[ipi2].links) {
              for (let ili = 0;ili < obj.ops[iop].portsOut[ipi2].links.length; ili++) {
                if (obj.ops[iop].portsOut[ipi2].links[ili]) {
                  if (obj.ops[iop].portsOut[ipi2].links[ili].subOpRef) {
                    const outOp = this.getOpById(obj.ops[iop].portsOut[ipi2].links[ili].objOut);
                    let dstOp = null;
                    let theSubPatch = Patch.DEFAULT_SUBPATCHID;
                    for (let i = 0;i < this.ops.length; i++) {
                      if (this.ops[i].storage && this.ops[i].storage.ref == obj.ops[iop].portsOut[ipi2].links[ili].subOpRef && outOp.uiAttribs.subPatch == this.ops[i].uiAttribs.subPatch) {
                        theSubPatch = this.ops[i].patchId.get();
                        break;
                      }
                    }
                    for (let i = 0;i < this.ops.length; i++) {
                      if (this.ops[i].storage && this.ops[i].storage.ref == obj.ops[iop].portsOut[ipi2].links[ili].refOp && this.ops[i].uiAttribs.subPatch == theSubPatch) {
                        dstOp = this.ops[i];
                        break;
                      }
                    }
                    if (!dstOp)
                      this.#log.warn("could not find op for lost link");
                    else {
                      this._addLink(dstOp.id, obj.ops[iop].portsOut[ipi2].links[ili].objOut, obj.ops[iop].portsOut[ipi2].links[ili].portIn, obj.ops[iop].portsOut[ipi2].links[ili].portOut);
                    }
                  } else {
                    const l = this._addLink(obj.ops[iop].portsOut[ipi2].links[ili].objIn, obj.ops[iop].portsOut[ipi2].links[ili].objOut, obj.ops[iop].portsOut[ipi2].links[ili].portIn, obj.ops[iop].portsOut[ipi2].links[ili].portOut);
                    if (!l) {
                      const op1 = this.getOpById(obj.ops[iop].portsOut[ipi2].links[ili].objIn);
                      const op2 = this.getOpById(obj.ops[iop].portsOut[ipi2].links[ili].objOut);
                      if (!op1)
                        console.log("could not find link op1");
                      if (!op2)
                        console.log("could not find link op2");
                      const p1Name = obj.ops[iop].portsOut[ipi2].links[ili].portIn;
                      if (op1 && !op1.getPort(p1Name)) {
                        op1.preservedPortLinks[p1Name] = op1.preservedPortLinks[p1Name] || [];
                        op1.preservedPortLinks[p1Name].push(obj.ops[iop].portsOut[ipi2].links[ili]);
                      }
                      const p2Name = obj.ops[iop].portsOut[ipi2].links[ili].portOut;
                      if (op2 && !op2.getPort(p2Name)) {
                        op2.preservedPortLinks[p1Name] = op2.preservedPortLinks[p1Name] || [];
                        op2.preservedPortLinks[p1Name].push(obj.ops[iop].portsOut[ipi2].links[ili]);
                      }
                    }
                  }
                }
              }
            }
        }
      }
    }
    this.logStartup("calling ops onloaded");
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].onLoaded) {
        this.ops[i].onLoaded();
        this.ops[i].onLoaded = null;
      }
    }
    this.logStartup("initializing ops...");
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].init) {
        try {
          this.ops[i].init();
          this.ops[i].init = null;
        } catch (e) {
          console.error("op.init crash", e);
        }
      }
    }
    this.logStartup("initializing vars...");
    if (this.config.variables)
      for (const varName in this.config.variables)
        this.setVarValue(varName, this.config.variables[varName]);
    this.logStartup("initializing var ports");
    for (let i = 0;i < this.ops.length; i++)
      this.ops[i].initVarPorts();
    const pastedOps = new Set;
    for (let i = 0;i < addedOps.length; i++) {
      if (addedOps[i].uiAttribs.pasted)
        pastedOps.add(addedOps[i]);
      delete addedOps[i].uiAttribs.pasted;
    }
    setTimeout(() => {
      this.loading.finished(loadingId);
    }, 100);
    this.updateAnimMaxTime();
    for (let i = 0;i < addedOps.length; i++)
      if (addedOps[i].isStacked && !pastedOps.has(addedOps[i]))
        addedOps[i].updateStackCopies();
    if (this.config.onPatchLoaded)
      this.config.onPatchLoaded(this);
    this.emitEvent(Patch.EVENT_PATCHLOADEND, newOps, obj, options.genIds);
    this.#initialDeserialize = false;
  }
  setVariable(name, val) {
    if (this._variables[name] !== undefined) {
      this._variables[name].setValue(val);
    } else {
      this.#log.warn("variable " + name + " not found!");
    }
  }
  _sortVars() {
    if (!this.isEditorMode())
      return;
    const ordered = {};
    Object.keys(this._variables).sort((a, b) => {
      return a.localeCompare(b, "en", { sensitivity: "base" });
    }).forEach((key) => {
      ordered[key] = this._variables[key];
    });
    this._variables = ordered;
  }
  hasVar(name) {
    return this._variables[name] !== undefined;
  }
  setVarValue(name, val, type) {
    if (this.hasVar(name)) {
      this._variables[name].setValue(val);
    } else {
      this._variables[name] = new PatchVariable(name, val, type);
      this._sortVars();
      this.emitEvent(Patch.EVENT_VARIABLES_CHANGED);
    }
    return this._variables[name];
  }
  getVarValue(name, val) {
    if (this._variables.hasOwnProperty(name))
      return this._variables[name].getValue();
  }
  getVar(name) {
    if (this._variables.hasOwnProperty(name))
      return this._variables[name];
  }
  deleteVar(name) {
    for (let i = 0;i < this.ops.length; i++)
      for (let j = 0;j < this.ops[i].portsIn.length; j++)
        if (this.ops[i].portsIn[j].getVariableName() == name)
          this.ops[i].portsIn[j].setVariable(null);
    delete this._variables[name];
    this.emitEvent("variableDeleted", name);
    this.emitEvent("variablesChanged");
  }
  getVars(t = undefined) {
    if (t === undefined)
      return this._variables;
    if (t === 1)
      return {};
    const vars = [];
    let tStr = "";
    if (t == Port.TYPE_STRING)
      tStr = "string";
    else if (t == Port.TYPE_VALUE)
      tStr = "number";
    else if (t == Port.TYPE_ARRAY)
      tStr = "array";
    else if (t == Port.TYPE_OBJECT)
      tStr = "object";
    else if (t == Port.TYPE_DYNAMIC)
      tStr = "dynamic";
    else {
      console.log("unknown port type", t);
      console.log(new Error().stack);
    }
    for (const i in this._variables) {
      if (!this._variables[i].type || this._variables[i].type == tStr || this._variables[i].type == t)
        vars.push(this._variables[i]);
    }
    return vars;
  }
  preRenderOps() {
    this.#log.log("prerendering...");
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].preRender) {
        this.ops[i].preRender();
        this.#log.log("prerender " + this.ops[i].objName);
      }
    }
  }
  dispose() {
    this.pause();
    this.clear();
    this.emitEvent(Patch.EVENT_DISPOSE);
  }
  pushTriggerStack(p) {
    this._triggerStack.push(p);
  }
  popTriggerStack() {
    this._triggerStack.pop();
  }
  printTriggerStack() {
    if (this._triggerStack.length == 0) {
      return;
    }
    console.groupCollapsed("trigger port stack " + this._triggerStack[this._triggerStack.length - 1].op.objName + "." + this._triggerStack[this._triggerStack.length - 1].name);
    const rows = [];
    for (let i = 0;i < this._triggerStack.length; i++) {
      rows.push(i + ". " + this._triggerStack[i].op.objName + " " + this._triggerStack[i].name);
    }
    console.table(rows);
    console.groupEnd();
  }
  get containerElement() {
    if (this.config.containerElement)
      return this.config.containerElement;
    if (this.cg && this.cg.canvas.parentElement)
      return this.cg.canvas.parentElement;
    if (this.cgl && this.cgl.canvas.parentElement)
      return this.cgl.canvas.parentElement;
    return document.body;
  }
  getDocument() {
    return this.containerElement.ownerDocument;
  }
  static getOpClass(objName) {
    const parts = objName.split(".");
    let opObj = null;
    try {
      if (parts.length == 2)
        opObj = window[parts[0]][parts[1]];
      else if (parts.length == 3)
        opObj = window[parts[0]][parts[1]][parts[2]];
      else if (parts.length == 4)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]];
      else if (parts.length == 5)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]][parts[4]];
      else if (parts.length == 6)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]][parts[4]][parts[5]];
      else if (parts.length == 7)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]][parts[4]][parts[5]][parts[6]];
      else if (parts.length == 8)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]][parts[4]][parts[5]][parts[6]][parts[7]];
      else if (parts.length == 9)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]][parts[4]][parts[5]][parts[6]][parts[7]][parts[8]];
      else if (parts.length == 10)
        opObj = window[parts[0]][parts[1]][parts[2]][parts[3]][parts[4]][parts[5]][parts[6]][parts[7]][parts[8]][parts[9]];
      return opObj;
    } catch (e) {
      return null;
    }
  }
  static replaceOpIds(json, options) {
    const opids = {};
    for (const i in json.ops) {
      opids[json.ops[i].id] = json.ops[i];
    }
    for (const j in json.ops) {
      for (const k in json.ops[j].portsOut) {
        const links = json.ops[j].portsOut[k].links;
        if (links) {
          let l = links.length;
          while (l--) {
            if (links[l] && (!opids[links[l].objIn] || !opids[links[l].objOut])) {
              if (!options.doNotUnlinkLostLinks) {
                links.splice(l, 1);
              } else {
                if (options.fixLostLinks) {
                  const op = Patch.getGui().corePatch().getOpById(links[l].objIn);
                  if (!op)
                    console.log("op not found!");
                  else {
                    const outerOp = Patch.getGui().patchView.getSubPatchOuterOp(op.uiAttribs.subPatch);
                    if (outerOp) {
                      op.storage = op.storage || {};
                      op.storage.ref = op.storage.ref || shortId();
                      links[l].refOp = op.storage.ref;
                      links[l].subOpRef = outerOp.storage.ref;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    for (const i in json.ops) {
      const op = json.ops[i];
      const oldId = op.id;
      let newId = shortId();
      if (options.prefixHash)
        newId = hashString(options.prefixHash + oldId);
      else if (options.prefixId)
        newId = options.prefixId + oldId;
      else if (options.refAsId) {
        if (op.storage && op.storage.ref) {
          newId = op.storage.ref;
          delete op.storage.ref;
        } else {
          op.storage = op.storage || {};
          op.storage.ref = newId = shortId();
        }
      }
      const newID = op.id = newId;
      if (options.oldIdAsRef) {
        op.storage = op.storage || {};
        op.storage.ref = oldId;
      }
      for (const j in json.ops) {
        if (json.ops[j].portsIn)
          for (const k in json.ops[j].portsIn) {
            if (json.ops[j].portsIn[k].links) {
              let l = json.ops[j].portsIn[k].links.length;
              while (l--)
                if (json.ops[j].portsIn[k].links[l] === null)
                  json.ops[j].portsIn[k].links.splice(l, 1);
              for (l in json.ops[j].portsIn[k].links) {
                if (json.ops[j].portsIn[k].links[l].objIn === oldId)
                  json.ops[j].portsIn[k].links[l].objIn = newID;
                if (json.ops[j].portsIn[k].links[l].objOut === oldId)
                  json.ops[j].portsIn[k].links[l].objOut = newID;
              }
            }
          }
        if (json.ops[j].portsOut)
          for (const k in json.ops[j].portsOut) {
            if (json.ops[j].portsOut[k].links) {
              let l = json.ops[j].portsOut[k].links.length;
              while (l--)
                if (json.ops[j].portsOut[k].links[l] === null)
                  json.ops[j].portsOut[k].links.splice(l, 1);
              for (l in json.ops[j].portsOut[k].links) {
                if (json.ops[j].portsOut[k].links[l].objIn === oldId)
                  json.ops[j].portsOut[k].links[l].objIn = newID;
                if (json.ops[j].portsOut[k].links[l].objOut === oldId)
                  json.ops[j].portsOut[k].links[l].objOut = newID;
              }
            }
          }
      }
    }
    const subpatchIds = [];
    const fixedSubPatches = [];
    for (let i = 0;i < json.ops.length; i++) {
      if (json.ops[i].storage && json.ops[i].storage.subPatchVer) {
        for (let k = 0;k < json.ops[i].portsIn.length; k++) {
          if (json.ops[i].portsIn[k].name === "patchId") {
            let newId = shortId();
            if (options.prefixHash)
              newId = hashString(options.prefixHash + json.ops[i].portsIn[k].value);
            const oldSubPatchId = json.ops[i].portsIn[k].value;
            const newSubPatchId = json.ops[i].portsIn[k].value = newId;
            subpatchIds.push(newSubPatchId);
            for (let j = 0;j < json.ops.length; j++) {
              if (json.ops[j].uiAttribs) {
                if (json.ops[j].uiAttribs.subPatch === oldSubPatchId) {
                  json.ops[j].uiAttribs.subPatch = newSubPatchId;
                  fixedSubPatches.push(json.ops[j].id);
                }
              }
            }
          }
        }
      }
    }
    for (const kk in json.ops) {
      let found = false;
      for (let j = 0;j < fixedSubPatches.length; j++) {
        if (json.ops[kk].id === fixedSubPatches[j]) {
          found = true;
          break;
        }
      }
      if (!found && json.ops[kk].uiAttribs && options.parentSubPatchId != null)
        json.ops[kk].uiAttribs.subPatch = options.parentSubPatchId;
    }
    return json;
  }
  getOpsByArea(areaId) {
    const childs = [];
    for (let i = 0;i < this.ops.length; i++) {
      if (this.ops[i].attribs.area == areaId) {
        childs.push(this.ops[i]);
      }
    }
    return childs;
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_link.js
class Link extends Events {
  static EVENT_UNLINK = "onUnLink";
  #log = new Logger("link");
  constructor(p) {
    super();
    this.id = CABLES.simpleId();
    this.portIn = null;
    this.portOut = null;
    this._patch = p;
    this.activityCounter = 0;
    this.ignoreInSerialize = false;
  }
  setValue(v) {
    if (v === undefined)
      this._setValue();
    else
      this.portIn.set(v);
  }
  activity() {
    this.activityCounter++;
  }
  _setValue() {
    if (!this.portOut) {
      this.remove();
      return;
    }
    const v = this.portOut.get();
    if (v == v) {
      if (this.portIn.type != Port.TYPE_FUNCTION)
        this.activity();
      if (this.portIn.get() !== v) {
        this.portIn.set(v);
      } else {
        if (this.portIn.changeAlways)
          this.portIn.set(v);
        if (this.portOut.forceRefChange)
          this.portIn.forceChange();
      }
    }
  }
  setValueFromStackCopy(v, forceRefChange) {
    if (!this.portIn || v != v)
      return;
    if (this.portIn.type != Port.TYPE_FUNCTION)
      this.activity();
    if (this.portIn.get() !== v) {
      this.portIn.set(v);
    } else {
      if (this.portIn.changeAlways)
        this.portIn.set(v);
      if (forceRefChange)
        this.portIn.forceChange();
    }
  }
  getOtherPort(p) {
    if (p == this.portIn)
      return this.portOut;
    return this.portIn;
  }
  remove() {
    if (this.portIn)
      this.portIn.removeLink(this);
    if (this.portOut)
      this.portOut.removeLink(this);
    if (this._patch) {
      this._patch.emitEvent(Link.EVENT_UNLINK, this.portIn, this.portOut, this);
    }
    if (this.portIn && (this.portIn.type == Port.TYPE_OBJECT || this.portIn.type == Port.TYPE_ARRAY)) {
      this.portIn.set(null);
      if (this.portIn.links.length > 0)
        this.portIn.set(this.portIn.links[0].getOtherPort(this.portIn).get());
    }
    if (this.portIn)
      this.portIn.op._checkLinksNeededToWork();
    if (this.portOut)
      this.portOut.op._checkLinksNeededToWork();
    this.portIn = null;
    this.portOut = null;
    this._patch = null;
  }
  link(p1, p2) {
    if (!Link.canLink(p1, p2)) {
      this.#log.warn("[core_link] cannot link ports!", p1, p2);
      return false;
    }
    if (p1.direction == Port.DIR_IN) {
      this.portIn = p1;
      this.portOut = p2;
    } else {
      this.portIn = p2;
      this.portOut = p1;
    }
    p1.addLink(this);
    p2.addLink(this);
    this.setValue();
    p1.op._checkLinksNeededToWork();
    p2.op._checkLinksNeededToWork();
  }
  getSerialized() {
    const obj = {};
    obj.portIn = this.portIn.getName();
    obj.portOut = this.portOut.getName();
    obj.objIn = this.portIn.op.id;
    obj.objOut = this.portOut.op.id;
    return obj;
  }
  static canLinkText(p1, p2) {
    if (p1.direction == p2.direction) {
      let txt = "(out)";
      if (p2.direction == Port.DIR_IN)
        txt = "(in)";
      return "can not link: same direction " + txt;
    }
    if (p1.op == p2.op)
      return "can not link: same op";
    if (p1.type != Port.TYPE_DYNAMIC && p2.type != Port.TYPE_DYNAMIC) {
      if (p1.type != p2.type)
        return "can not link: different type";
    }
    if (CABLES.UI && p1.type == Port.TYPE_OBJECT && p2.type == Port.TYPE_OBJECT) {
      if (p1.uiAttribs.objType && p2.uiAttribs.objType) {
        if (p1.uiAttribs.objType != p2.uiAttribs.objType)
          return "incompatible objects";
      }
    }
    if (!p1)
      return "can not link: port 1 invalid";
    if (!p2)
      return "can not link: port 2 invalid";
    if (p1.direction == Port.DIR_IN && p1.isAnimated())
      return "can not link: is animated";
    if (p2.direction == Port.DIR_IN && p2.isAnimated())
      return "can not link: is animated";
    if (p1.isLinkedTo(p2))
      return "ports already linked";
    if (p1.canLink && !p1.canLink(p2) || p2.canLink && !p2.canLink(p1))
      return "Incompatible";
    return "can link";
  }
  static canLink(p1, p2) {
    if (!p1)
      return false;
    if (!p2)
      return false;
    if (p1.direction == Port.DIR_IN && p1.isAnimated())
      return false;
    if (p2.direction == Port.DIR_IN && p2.isAnimated())
      return false;
    if (p1.isHidden() || p2.isHidden())
      return false;
    if (p1.isLinkedTo(p2))
      return false;
    if (p1.direction == p2.direction)
      return false;
    if (CABLES.UI && p1.type == Port.TYPE_OBJECT && p2.type == Port.TYPE_OBJECT) {
      if (p1.uiAttribs.objType && p2.uiAttribs.objType) {
        if (p1.uiAttribs.objType.indexOf("sg_") == 0 && p2.uiAttribs.objType.indexOf("sg_") == 0)
          return true;
        if (p1.uiAttribs.objType != p2.uiAttribs.objType)
          return false;
      }
    }
    if (p1.type != p2.type && (p1.type != Port.TYPE_DYNAMIC && p2.type != Port.TYPE_DYNAMIC))
      return false;
    if (p1.type == Port.TYPE_DYNAMIC || p2.type == Port.TYPE_DYNAMIC)
      return true;
    if (p1.op == p2.op)
      return false;
    if (p1.canLink && !p1.canLink(p2))
      return false;
    if (p2.canLink && !p2.canLink(p1))
      return false;
    return true;
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/anim_key.js
class AnimKey {
  anim = null;
  id = CABLES.simpleId();
  time = 0;
  value = 0;
  onChange = null;
  _easing = 0;
  bezCp1 = null;
  bezCp2 = null;
  bezAn = null;
  cb = null;
  cbTriggered = false;
  temp = {};
  uiAttribs = {};
  clip = null;
  clipId = null;
  constructor(obj, an) {
    this.anim = obj.anim || an || null;
    this.setEasing(Anim.EASING_LINEAR);
    this.set(obj);
  }
  setClip(clipId, a) {
    this.clipId = clipId;
    this.clip = a;
    if (this.anim)
      this.anim.emitEvent(Anim.EVENT_CHANGE);
  }
  emitChange() {
    if (this.anim.batchMode)
      return;
    if (!this.anim)
      return;
    this.bezAn = null;
    if (this.onChange !== null)
      this.onChange();
    this.anim.forceChangeCallbackSoon();
    for (let i = 0;i < this.anim.keys.length; i++)
      this.anim.keys[i].bezAn = null;
  }
  delete() {
    if (this.anim)
      this.anim.remove(this);
    else
      console.log("animkey without anim...");
  }
  setUiAttribs(o) {
    for (const i in o) {
      this.uiAttribs[i] = o[i];
      if (o[i] === null)
        delete this.uiAttribs[i];
    }
    if (this.anim)
      this.anim.emitEvent(Anim.EVENT_CHANGE);
  }
  setEasing(e) {
    if (this.anim.uiAttribs.readOnly)
      return;
    if (this.anim.uiAttribs.muted)
      return;
    let changed = false;
    if (this._easing != e)
      changed = true;
    this._easing = e;
    if (this._easing != Anim.EASING_CLIP) {
      this.clipId = "";
      this.clip = null;
    }
    if (this._easing == Anim.EASING_LINEAR)
      this.ease = this.easeLinear;
    else if (this._easing == Anim.EASING_ABSOLUTE)
      this.ease = this.easeAbsolute;
    else if (this._easing == Anim.EASING_SMOOTHSTEP)
      this.ease = AnimKey.easeSmoothStep;
    else if (this._easing == Anim.EASING_SMOOTHERSTEP)
      this.ease = AnimKey.easeSmootherStep;
    else if (this._easing == Anim.EASING_CUBIC_IN)
      this.ease = AnimKey.easeCubicIn;
    else if (this._easing == Anim.EASING_CUBIC_OUT)
      this.ease = AnimKey.easeCubicOut;
    else if (this._easing == Anim.EASING_CUBIC_INOUT)
      this.ease = AnimKey.easeCubicInOut;
    else if (this._easing == Anim.EASING_EXPO_IN)
      this.ease = AnimKey.easeExpoIn;
    else if (this._easing == Anim.EASING_EXPO_OUT)
      this.ease = AnimKey.easeExpoOut;
    else if (this._easing == Anim.EASING_EXPO_INOUT)
      this.ease = AnimKey.easeExpoInOut;
    else if (this._easing == Anim.EASING_SIN_IN)
      this.ease = AnimKey.easeSinIn;
    else if (this._easing == Anim.EASING_SIN_OUT)
      this.ease = AnimKey.easeSinOut;
    else if (this._easing == Anim.EASING_SIN_INOUT)
      this.ease = AnimKey.easeSinInOut;
    else if (this._easing == Anim.EASING_BACK_OUT)
      this.ease = AnimKey.easeOutBack;
    else if (this._easing == Anim.EASING_BACK_IN)
      this.ease = AnimKey.easeInBack;
    else if (this._easing == Anim.EASING_BACK_INOUT)
      this.ease = AnimKey.easeInOutBack;
    else if (this._easing == Anim.EASING_ELASTIC_IN)
      this.ease = AnimKey.easeInElastic;
    else if (this._easing == Anim.EASING_ELASTIC_OUT)
      this.ease = AnimKey.easeOutElastic;
    else if (this._easing == Anim.EASING_BOUNCE_IN)
      this.ease = AnimKey.easeInBounce;
    else if (this._easing == Anim.EASING_BOUNCE_OUT)
      this.ease = AnimKey.easeOutBounce;
    else if (this._easing == Anim.EASING_QUART_OUT)
      this.ease = AnimKey.easeOutQuart;
    else if (this._easing == Anim.EASING_QUART_IN)
      this.ease = AnimKey.easeInQuart;
    else if (this._easing == Anim.EASING_QUART_INOUT)
      this.ease = AnimKey.easeInOutQuart;
    else if (this._easing == Anim.EASING_QUINT_OUT)
      this.ease = AnimKey.easeOutQuint;
    else if (this._easing == Anim.EASING_QUINT_IN)
      this.ease = AnimKey.easeInQuint;
    else if (this._easing == Anim.EASING_QUINT_INOUT)
      this.ease = AnimKey.easeInOutQuint;
    else if (this._easing == Anim.EASING_CLIP)
      this.ease = this.easeAbsolute;
    else if (this._easing == Anim.EASING_CUBICSPLINE) {
      if (this.ease != this.easeCubicSpline) {
        this.ease = this.easeCubicSpline;
        this.bezReset();
      }
      this.bezAn = null;
    } else {
      this._easing = Anim.EASING_LINEAR;
      this.ease = this.easeLinear;
    }
    if (changed)
      this.emitChange();
  }
  bezReset() {
    let xx = 0.5;
    const pk = this.anim.getPrevKey(this.time);
    if (pk)
      xx = (this.time - pk.time) / 2;
    let x2 = 0.5;
    const nk = this.anim.getNextKey(this.time);
    if (nk)
      x2 = (nk.time - this.time) / 2;
    this.bezCp1 = [-Math.min(xx, x2), 0];
    this.bezCp2 = [Math.min(xx, x2), 0];
    this.emitChange();
  }
  trigger() {
    this.cb();
    this.cbTriggered = true;
  }
  setValue(v) {
    this.value = v;
    this.emitChange();
  }
  setBezCp1(t, v) {
    this.bezCp1 = [t, v];
    this.emitChange();
  }
  setBezCp2(t, v) {
    this.bezCp2 = [t, v];
    this.emitChange();
  }
  set(obj) {
    if (obj) {
      if (obj.hasOwnProperty("e"))
        this.setEasing(obj.e);
      if (obj.cb) {
        this.cb = obj.cb;
        this.cbTriggered = false;
      }
      if (obj.hasOwnProperty("cp1")) {
        this.bezCp1 = obj.cp1;
        this.bezCp2 = obj.cp2;
      }
      if (obj.hasOwnProperty("t"))
        this.time = obj.t;
      if (obj.hasOwnProperty("time"))
        this.time = obj.time;
      if (obj.hasOwnProperty("v"))
        this.value = obj.v;
      else if (obj.hasOwnProperty("value"))
        this.value = obj.value;
      if (obj.hasOwnProperty("uiAttribs"))
        this.setUiAttribs(obj.uiAttribs);
      if (obj.clipId)
        this.clipId = obj.clipId;
    }
    this.emitChange();
  }
  getSerialized() {
    const obj = {};
    obj.t = this.time;
    obj.v = this.value;
    obj.e = this._easing;
    obj.uiAttribs = this.uiAttribs;
    if (this.clipId)
      obj.clipId = this.clipId;
    if (this._easing === Anim.EASING_CUBICSPLINE) {
      obj.cp1 = this.bezCp1;
      obj.cp2 = this.bezCp2;
    }
    return obj;
  }
  getEasing() {
    return this._easing;
  }
  easeCubicSpline(perc, key2) {
    if (!this.bezAn) {
      const samples = 30;
      this.bezAn = new Anim;
      for (let i = 0;i <= samples + 1; i++) {
        const c = AnimKey.cubicSpline(i / samples, this, key2);
        this.bezAn.setValue(c[0], c[1]);
      }
    }
    return this.bezAn.getValue(this.time + perc * (key2.time - this.time));
  }
  easeLinear(perc, key2) {
    return AnimKey.linear(perc, this, key2);
  }
  easeAbsolute() {
    return this.value;
  }
}
AnimKey.cubicSpline = function(t, key1, key2) {
  const tInv = 1 - t;
  const tInvSq = tInv * tInv;
  const tSq = t * t;
  const c0 = tInvSq * tInv;
  const c1 = 3 * tInvSq * t;
  const c2 = 3 * tInv * tSq;
  const c3 = tSq * t;
  key1.bezCp1 = key1.bezCp1 || [-0.5, 0];
  key1.bezCp2 = key1.bezCp2 || [0.5, 0];
  key2.bezCp1 = key2.bezCp1 || [-0.5, 0];
  key2.bezCp2 = key2.bezCp2 || [0.5, 0];
  const x1 = Math.min(key2.time, key1.bezCp2[0] + key1.time);
  const xp = Math.max(key1.time, key2.bezCp1[0] + key2.time);
  const x = c0 * key1.time + c1 * x1 + c2 * xp + c3 * key2.time;
  const y = c0 * key1.value + c1 * (key1.bezCp2[1] + key1.value) + c2 * (key2.bezCp1[1] + key2.value) + c3 * key2.value;
  return [x, y];
};
AnimKey.linear = function(perc, key1, key2) {
  return key1.value + (key2.value - key1.value) * perc;
};
var easeExpoIn = function(t) {
  return t = 2 ** (10 * (t - 1));
};
AnimKey.easeExpoIn = function(t, key2) {
  t = easeExpoIn(t);
  return AnimKey.linear(t, this, key2);
};
var easeExpoOut = function(t) {
  t = -(2 ** (-10 * t)) + 1;
  return t;
};
AnimKey.easeExpoOut = function(t, key2) {
  t = easeExpoOut(t);
  return AnimKey.linear(t, this, key2);
};
var easeExpoInOut = function(t) {
  t *= 2;
  if (t < 1) {
    t = 0.5 * 2 ** (10 * (t - 1));
  } else {
    t--;
    t = 0.5 * (-(2 ** (-10 * t)) + 2);
  }
  return t;
};
AnimKey.easeExpoInOut = function(t, key2) {
  t = easeExpoInOut(t);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeSinIn = function(t, key2) {
  t = -1 * Math.cos(t * Math.PI / 2) + 1;
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeSinOut = function(t, key2) {
  t = Math.sin(t * Math.PI / 2);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeSinInOut = function(t, key2) {
  t = -0.5 * (Math.cos(Math.PI * t) - 1);
  return AnimKey.linear(t, this, key2);
};
var easeCubicIn = function(t) {
  t = t * t * t;
  return t;
};
AnimKey.easeCubicIn = function(t, key2) {
  t = easeCubicIn(t);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeInQuint = function(t, key2) {
  t = t * t * t * t * t;
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeOutQuint = function(t, key2) {
  t = (t -= 1) * t * t * t * t + 1;
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeInOutQuint = function(t, key2) {
  if ((t /= 0.5) < 1)
    t = 0.5 * t * t * t * t * t;
  else
    t = 0.5 * ((t -= 2) * t * t * t * t + 2);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeInQuart = function(t, key2) {
  t = t * t * t * t;
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeOutQuart = function(t, key2) {
  t = -1 * ((t -= 1) * t * t * t - 1);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeInOutQuart = function(t, key2) {
  if ((t /= 0.5) < 1)
    t = 0.5 * t * t * t * t;
  else
    t = -0.5 * ((t -= 2) * t * t * t - 2);
  return AnimKey.linear(t, this, key2);
};
AnimKey.bounce = function(t) {
  if ((t /= 1) < 1 / 2.75)
    t = 7.5625 * t * t;
  else if (t < 2 / 2.75)
    t = 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  else if (t < 2.5 / 2.75)
    t = 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  else
    t = 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
  return t;
};
AnimKey.easeInBounce = function(t, key2) {
  return AnimKey.linear(AnimKey.bounce(t), this, key2);
};
AnimKey.easeOutBounce = function(t, key2) {
  return AnimKey.linear(AnimKey.bounce(t), this, key2);
};
AnimKey.easeInElastic = function(t, key2) {
  let s = 1.70158;
  let p = 0;
  let a = 1;
  const b = 0;
  const d = 1;
  const c = 1;
  if (t === 0)
    t = b;
  else if ((t /= d) == 1)
    t = b + c;
  else {
    if (!p)
      p = d * 0.3;
    if (a < Math.abs(c)) {
      a = c;
      s = p / 4;
    } else
      s = p / (2 * Math.PI) * Math.asin(c / a);
    t = -(a * 2 ** (10 * (t -= 1)) * Math.sin((t * d - s) * (2 * Math.PI) / p)) + b;
  }
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeOutElastic = function(t, key2) {
  let s = 1.70158;
  let p = 0;
  let a = 1;
  const b = 0;
  const d = 1;
  const c = 1;
  if (t === 0)
    t = b;
  else if ((t /= d) == 1)
    t = b + c;
  else {
    if (!p)
      p = d * 0.3;
    if (a < Math.abs(c)) {
      a = c;
      s = p / 4;
    } else
      s = p / (2 * Math.PI) * Math.asin(c / a);
    t = a * 2 ** (-10 * t) * Math.sin((t * d - s) * (2 * Math.PI) / p) + c + b;
  }
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeInBack = function(t, key2) {
  const s = 1.70158;
  t = t * t * ((s + 1) * t - s);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeOutBack = function(t, key2) {
  const s = 1.70158;
  t = (t = t / 1 - 1) * t * ((s + 1) * t + s) + 1;
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeInOutBack = function(t, key2) {
  let s = 1.70158;
  const c = 1 / 2;
  if ((t /= 1 / 2) < 1)
    t = c * (t * t * (((s *= 1.525) + 1) * t - s));
  else
    t = c * ((t -= 2) * t * (((s *= 1.525) + 1) * t + s) + 2);
  return AnimKey.linear(t, this, key2);
};
var easeCubicOut = function(t) {
  t--;
  t = t * t * t + 1;
  return t;
};
AnimKey.easeCubicOut = function(t, key2) {
  t = easeCubicOut(t);
  return AnimKey.linear(t, this, key2);
};
var easeCubicInOut = function(t) {
  t *= 2;
  if (t < 1)
    t = 0.5 * t * t * t;
  else {
    t -= 2;
    t = 0.5 * (t * t * t + 2);
  }
  return t;
};
AnimKey.easeCubicInOut = function(t, key2) {
  t = easeCubicInOut(t);
  return AnimKey.linear(t, this, key2);
};
AnimKey.easeSmoothStep = function(perc, key2) {
  const x = Math.max(0, Math.min(1, perc));
  perc = x * x * (3 - 2 * x);
  return AnimKey.linear(perc, this, key2);
};
AnimKey.easeSmootherStep = function(perc, key2) {
  const x = Math.max(0, Math.min(1, (perc - 0) / (1 - 0)));
  perc = x * x * x * (x * (x * 6 - 15) + 10);
  return AnimKey.linear(perc, this, key2);
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/anim.js
class Anim extends Events {
  static EVENT_KEY_DELETE = "keyDelete";
  static EVENT_CHANGE = "onChange";
  static EVENT_UIATTRIB_CHANGE = "uiattrchange";
  static LOOP_OFF = 0;
  static LOOP_REPEAT = 1;
  static LOOP_MIRROR = 2;
  static LOOP_OFFSET = 3;
  static EASING_LINEAR = 0;
  static EASING_ABSOLUTE = 1;
  static EASING_SMOOTHSTEP = 2;
  static EASING_SMOOTHERSTEP = 3;
  static EASING_CUBICSPLINE = 4;
  static EASING_CUBIC_IN = 5;
  static EASING_CUBIC_OUT = 6;
  static EASING_CUBIC_INOUT = 7;
  static EASING_EXPO_IN = 8;
  static EASING_EXPO_OUT = 9;
  static EASING_EXPO_INOUT = 10;
  static EASING_SIN_IN = 11;
  static EASING_SIN_OUT = 12;
  static EASING_SIN_INOUT = 13;
  static EASING_BACK_IN = 14;
  static EASING_BACK_OUT = 15;
  static EASING_BACK_INOUT = 16;
  static EASING_ELASTIC_IN = 17;
  static EASING_ELASTIC_OUT = 18;
  static EASING_BOUNCE_IN = 19;
  static EASING_BOUNCE_OUT = 21;
  static EASING_QUART_IN = 22;
  static EASING_QUART_OUT = 23;
  static EASING_QUART_INOUT = 24;
  static EASING_QUINT_IN = 25;
  static EASING_QUINT_OUT = 26;
  static EASING_QUINT_INOUT = 27;
  static EASING_CLIP = 28;
  static EASINGNAMES = ["linear", "absolute", "smoothstep", "smootherstep", "Cubic In", "Cubic Out", "Cubic In Out", "Expo In", "Expo Out", "Expo In Out", "Sin In", "Sin Out", "Sin In Out", "Quart In", "Quart Out", "Quart In Out", "Quint In", "Quint Out", "Quint In Out", "Back In", "Back Out", "Back In Out", "Elastic In", "Elastic Out", "Bounce In", "Bounce Out", "Clip"];
  #tlActive = true;
  uiAttribs = {};
  loop = 0;
  onLooped = null;
  _timesLooped = 0;
  #needsSort = false;
  _cachedIndex = 0;
  port = null;
  keys = [];
  onChange = null;
  stayInTimeline = false;
  batchMode = false;
  #log = new Logger("Anim");
  constructor(cfg = {}) {
    super();
    cfg = cfg || {};
    this.id = uuid();
    this.name = cfg.name || null;
    this.defaultEasing = cfg.defaultEasing || Anim.EASING_LINEAR;
  }
  forceChangeCallback() {
    if (this.onChange !== null)
      this.onChange();
    this.emitEvent(Anim.EVENT_CHANGE, this);
  }
  forceChangeCallbackSoon() {
    if (this.batchMode)
      return;
    if (!this.forcecbto)
      this.forcecbto = setTimeout(() => {
        this.forceChangeCallback();
        this.forcecbto = null;
      }, 50);
  }
  getLoop() {
    return this.loop;
  }
  setLoop(loopType) {
    if (loopType === false)
      loopType = 0;
    if (loopType === true)
      loopType = 1;
    this.loop = loopType;
    this.emitEvent(Anim.EVENT_CHANGE, this);
  }
  hasEnded(time) {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length === 0)
      return true;
    if (this.keys[this.keys.length - 1].time <= time)
      return true;
    return false;
  }
  hasStarted(time) {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length === 0)
      return false;
    if (time >= this.keys[0].time)
      return true;
    return false;
  }
  isRising(time) {
    if (this.#needsSort)
      this.sortKeys();
    if (this.hasEnded(time))
      return false;
    const ki = this.getKeyIndex(time);
    if (this.keys[ki].value < this.keys[ki + 1].value)
      return true;
    return false;
  }
  clearBefore(time) {
    if (this.#needsSort)
      this.sortKeys();
    const v = this.getValue(time);
    const ki = this.getKeyIndex(time);
    this.setValue(time, v);
    if (ki > 1) {
      this.keys.splice(0, ki);
      this.#needsSort = true;
    }
  }
  clear(time) {
    if (this.#needsSort)
      this.sortKeys();
    let v = 0;
    if (time)
      v = this.getValue(time);
    for (let i = 0;i < this.keys.length; i++)
      this.emitEvent(Anim.EVENT_KEY_DELETE, this.keys[i]);
    this.keys.length = 0;
    if (time)
      this.setValue(time, v);
    this.#needsSort = true;
    if (this.onChange !== null)
      this.onChange();
    this.emitEvent(Anim.EVENT_CHANGE, this);
  }
  checkIsSorted() {
    let isSorted = true;
    for (let i = 0;i < this.keys.length - 1; i++)
      if (this.keys[i].time > this.keys[i + 1].time) {
        isSorted = false;
        break;
      }
    return isSorted;
  }
  sortKeys() {
    if (this.batchMode)
      return;
    if (!this.checkIsSorted()) {
      this.keys.sort((a, b) => {
        return a.time - b.time;
      });
      this.#needsSort = false;
      this.emitEvent(Anim.EVENT_CHANGE);
    }
  }
  hasDuplicates() {
    const test = {};
    let count = 0;
    for (let i = 0;i < this.keys.length; i++) {
      test[this.keys[i].time] = 1;
      count++;
    }
    const keys = Object.keys(test);
    if (keys.length != count) {
      return true;
    }
    return false;
  }
  removeDuplicates() {
    if (this.hasDuplicates()) {
      if (this.#needsSort)
        this.sortKeys();
      let count = 0;
      while (this.hasDuplicates()) {
        for (let i = 0;i < this.keys.length - 1; i++) {
          if (this.keys[i].time == this.keys[i + 1].time) {
            const oldkey = this.keys[i];
            this.keys.splice(i, 1);
            this.emitEvent(Anim.EVENT_KEY_DELETE, oldkey);
          }
          count++;
        }
      }
      this.#needsSort = true;
    }
  }
  getLengthLoop() {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length < 2)
      return 0;
    return this.lastKey.time - this.firstKey.time;
  }
  getLength() {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length === 0)
      return 0;
    return this.lastKey.time;
  }
  getKeyIndex(time) {
    if (this.#needsSort)
      this.sortKeys();
    let index = 0;
    let start = 0;
    if (this._cachedIndex && this.keys.length > this._cachedIndex && time >= this.keys[this._cachedIndex].time)
      start = this._cachedIndex;
    for (let i = start;i < this.keys.length; i++) {
      if (time >= this.keys[i].time)
        index = i;
      if (this.keys[i].time > time) {
        if (time != 0)
          this._cachedIndex = index;
        return index;
      }
    }
    return index;
  }
  setValue(time, value, cb = null) {
    if (CABLES.UI && CABLES.UI.showDevInfos) {
      if (isNaN(value))
        CABLES.logStack();
    }
    if (this.#needsSort)
      this.sortKeys();
    let found = null;
    if (!this.batchMode) {
      if (this.keys.length == 0 || time <= this.lastKey.time) {
        for (let i = 0;i < this.keys.length; i++)
          if (this.keys[i].time == time) {
            found = this.keys[i];
            this.keys[i].setValue(value);
            this.keys[i].cb = cb;
            break;
          }
      }
    }
    if (!found) {
      found = new AnimKey({
        time,
        value,
        e: this.defaultEasing,
        cb,
        anim: this
      });
      this.keys.push(found);
    }
    if (!this.batchMode) {
      if (this.onChange)
        this.onChange();
      this.emitEvent(Anim.EVENT_CHANGE, this);
      this.#needsSort = true;
    }
    return found;
  }
  setKeyEasing(index, easing) {
    if (this.keys[index]) {
      this.keys[index].setEasing(easing);
      this.emitEvent(Anim.EVENT_CHANGE, this);
    }
  }
  deserialize(obj, clear, missingClipAnims) {
    if (obj.loop)
      this.loop = obj.loop;
    if (obj.tlActive)
      this.#tlActive = obj.tlActive;
    if (obj.height)
      this.uiAttribs.height = obj.height;
    if (clear) {
      while (this.keys.length)
        this.keys[0].delete();
      this.keys.length = 0;
    }
    for (const ani in obj.keys) {
      let newKey = new AnimKey(obj.keys[ani], this);
      this.keys.push(newKey);
      if (missingClipAnims) {
        if (obj.keys[ani].clipId) {
          missingClipAnims[obj.keys[ani].clipId] = missingClipAnims[obj.keys[ani].clipId] || [];
          if (missingClipAnims)
            missingClipAnims[obj.keys[ani].clipId].push(newKey);
        }
      }
    }
    this.sortKeys();
  }
  getSerialized() {
    const obj = {};
    obj.keys = [];
    obj.loop = this.loop;
    if (this.#tlActive)
      obj.tlActive = this.tlActive;
    if (this.uiAttribs.height)
      obj.height = this.uiAttribs.height;
    for (let i = 0;i < this.keys.length; i++)
      obj.keys.push(this.keys[i].getSerialized());
    return obj;
  }
  getKey(time) {
    if (this.#needsSort)
      this.sortKeys();
    const index = this.getKeyIndex(time);
    return this.keys[index];
  }
  getNextKey(time) {
    if (this.#needsSort)
      this.sortKeys();
    let index = this.getKeyIndex(time) + 1;
    if (index >= this.keys.length)
      return null;
    return this.keys[index];
  }
  getPrevKey(time) {
    if (this.#needsSort)
      this.sortKeys();
    let index = this.getKeyIndex(time) - 1;
    if (index < 0)
      return null;
    return this.keys[index];
  }
  isFinished(time) {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length <= 0)
      return true;
    return time > this.lastKey.time;
  }
  isStarted(time) {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length <= 0)
      return false;
    return time >= this.firstKey.time;
  }
  remove(k, events) {
    for (let i = 0;i < this.keys.length; i++) {
      if (this.keys[i] == k) {
        this.emitEvent(Anim.EVENT_KEY_DELETE, this.keys[i]);
        this.keys.splice(i, 1);
        this.#needsSort = true;
        if (events === undefined) {
          this.emitEvent(Anim.EVENT_CHANGE, this);
        }
        return;
      }
    }
  }
  get lastKey() {
    if (this.#needsSort)
      this.sortKeys();
    return this.keys[this.keys.length - 1];
  }
  get firstKey() {
    if (this.#needsSort)
      this.sortKeys();
    return this.keys[0];
  }
  getLoopIndex(time) {
    if (this.#needsSort)
      this.sortKeys();
    if (this.keys.length < 2)
      return 0;
    return (time - this.firstKey.time) / this.getLengthLoop();
  }
  getValue(time = 0) {
    let valAdd = 0;
    if (this.keys.length === 0)
      return 0;
    if (this.#needsSort)
      this.sortKeys();
    if (!this.loop && time > this.lastKey.time) {
      if (this.lastKey.cb && !this.lastKey.cbTriggered)
        this.lastKey.trigger();
      return this.lastKey.value;
    }
    if (time < this.firstKey.time)
      return this.keys[0].value;
    if (this.loop && this.keys.length > 1 && time > this.lastKey.time) {
      const currentLoop = this.getLoopIndex(time);
      if (currentLoop > this._timesLooped) {
        this._timesLooped++;
        if (this.onLooped)
          this.onLooped();
      }
      time = (time - this.firstKey.time) % this.getLengthLoop();
      if (this.loop == Anim.LOOP_REPEAT) {} else if (this.loop == Anim.LOOP_MIRROR) {
        if (Math.floor(currentLoop) % 2 == 1)
          time = this.getLengthLoop() - time;
      } else if (this.loop == Anim.LOOP_OFFSET) {
        valAdd = (this.lastKey.value - this.keys[0].value) * Math.floor(currentLoop);
      }
      time += this.firstKey.time;
    }
    const index = this.getKeyIndex(time);
    if (index >= this.keys.length - 1) {
      if (this.lastKey.cb && !this.lastKey.cbTriggered)
        this.lastKey.trigger();
      return this.lastKey.value;
    }
    const index2 = index + 1;
    const key1 = this.keys[index];
    const key2 = this.keys[index2];
    if (key1.cb && !key1.cbTriggered)
      key1.trigger();
    if (!key2)
      return -1;
    const perc = (time - key1.time) / (key2.time - key1.time);
    if (key1.getEasing() == Anim.EASING_CLIP) {
      if (!key1.clip && this.port) {
        const patch = this.port.op.patch;
        const clip = patch.getVar(key1.clipId)?.getValue();
        if (clip)
          key1.clip = clip;
      }
      if (key1.clip && key1.clip.getValue) {
        return key1.clip.getValue(perc * key1.clip.getLength());
      } else {
        this.#log.warn("no clip found");
      }
    }
    return key1.ease(perc, key2) + valAdd;
  }
  addKey(k) {
    if (k.time === undefined) {
      this.#log.warn("key time undefined, ignoring!");
    } else {
      this.keys.push(k);
      if (this.onChange !== null)
        this.onChange();
      this.emitEvent(Anim.EVENT_CHANGE, this);
      this.#needsSort = true;
    }
  }
  sortSoon() {
    this.#needsSort = true;
  }
  easingFromString(str) {
    if (str == "linear")
      return Anim.EASING_LINEAR;
    if (str == "absolute")
      return Anim.EASING_ABSOLUTE;
    if (str == "smoothstep")
      return Anim.EASING_SMOOTHSTEP;
    if (str == "smootherstep")
      return Anim.EASING_SMOOTHERSTEP;
    if (str == "Cubic In")
      return Anim.EASING_CUBIC_IN;
    if (str == "Cubic Out")
      return Anim.EASING_CUBIC_OUT;
    if (str == "Cubic In Out")
      return Anim.EASING_CUBIC_INOUT;
    if (str == "Expo In")
      return Anim.EASING_EXPO_IN;
    if (str == "Expo Out")
      return Anim.EASING_EXPO_OUT;
    if (str == "Expo In Out")
      return Anim.EASING_EXPO_INOUT;
    if (str == "Sin In")
      return Anim.EASING_SIN_IN;
    if (str == "Sin Out")
      return Anim.EASING_SIN_OUT;
    if (str == "Sin In Out")
      return Anim.EASING_SIN_INOUT;
    if (str == "Back In")
      return Anim.EASING_BACK_IN;
    if (str == "Back Out")
      return Anim.EASING_BACK_OUT;
    if (str == "Back In Out")
      return Anim.EASING_BACK_INOUT;
    if (str == "Elastic In")
      return Anim.EASING_ELASTIC_IN;
    if (str == "Elastic Out")
      return Anim.EASING_ELASTIC_OUT;
    if (str == "Bounce In")
      return Anim.EASING_BOUNCE_IN;
    if (str == "Bounce Out")
      return Anim.EASING_BOUNCE_OUT;
    if (str == "Quart Out")
      return Anim.EASING_QUART_OUT;
    if (str == "Quart In")
      return Anim.EASING_QUART_IN;
    if (str == "Quart In Out")
      return Anim.EASING_QUART_INOUT;
    if (str == "Quint Out")
      return Anim.EASING_QUINT_OUT;
    if (str == "Quint In")
      return Anim.EASING_QUINT_IN;
    if (str == "Quint In Out")
      return Anim.EASING_QUINT_INOUT;
    this.#log.warn("unknown anim easing?", str);
  }
  createPort(op, title, cb) {
    const port = op.inDropDown(title, Anim.EASINGNAMES, "linear");
    port.set("linear");
    port.defaultValue = 0;
    port.onChange = () => {
      this.defaultEasing = this.easingFromString(port.get());
      this.emitEvent("onChangeDefaultEasing", this);
      if (cb)
        cb();
    };
    return port;
  }
  get tlActive() {
    return this.#tlActive;
  }
  set tlActive(b) {
    if (CABLES.UI) {
      this.#tlActive = b;
      window.gui.emitEvent("tlActiveChanged", this);
      this.forceChangeCallbackSoon();
    }
  }
  setUiAttribs(o) {
    for (const i in o) {
      this.uiAttribs[i] = o[i];
      if (o[i] === null)
        delete this.uiAttribs[i];
    }
    this.emitEvent(Anim.EVENT_UIATTRIB_CHANGE);
  }
  hasKeyframesBetween(t, t2) {
    for (let i = 0;i < this.keys.length; i++)
      if (this.keys[i].time >= t && this.keys[i].time <= t2)
        return true;
    return false;
  }
  static initClipsFromVars(patch) {
    for (const i in patch.missingClipAnims) {
      const v = patch.getVar(i);
      for (let j = 0;j < patch.missingClipAnims[i].length; j++) {
        patch.missingClipAnims[i].clip = v.getValue();
        delete patch.missingClipAnims[i];
      }
    }
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_port.js
class Port extends Events {
  static DIR_IN = 0;
  static DIR_OUT = 1;
  static TYPE_VALUE = 0;
  static TYPE_NUMBER = 0;
  static TYPE_FUNCTION = 1;
  static TYPE_TRIGGER = 1;
  static TYPE_OBJECT = 2;
  static TYPE_TEXTURE = 2;
  static TYPE_ARRAY = 3;
  static TYPE_DYNAMIC = 4;
  static TYPE_STRING = 5;
  static EVENT_UIATTRCHANGE = "onUiAttrChange";
  static EVENT_VALUE_CHANGE = "change";
  static EVENT_LINK_CHANGED = "onLinkChanged";
  static EVENT_LINK_REMOVED = "onLinkRemoved";
  static EVENT_PORT_UNLINK = "onPortUnlink";
  static EVENT_TRIGGER = "trigger";
  static EVENT_SUBPATCH_EXPOSE = "subpatchExpose";
  static EVENT_EXCEPTION = "exception";
  static EVENT_ANIM_UPDATED = "portAnimUpdated";
  static EVENT_ANIM_TOGGLE = "portAnimToggle";
  static EVENT_SET_VARIABLE = "portSetVariable";
  #log = new Logger("core_port");
  #oldAnimVal = -5711;
  animMuted = false;
  lastAnimTime = 0;
  #uiActiveState = true;
  #valueBeforeLink = null;
  #animated = false;
  #useVariableName = null;
  #op = null;
  tempData = {};
  ports = null;
  constructor(___op, name, type, uiAttribs = {}, attribs = {}) {
    super();
    this.data = {};
    this.#log = new Logger("core_port", { onError: ___op.patch.config.onError });
    this.direction = Port.DIR_IN;
    this.id = String(simpleId());
    this.#op = ___op;
    this.links = [];
    this.value = 0;
    this.name = name;
    this.type = type || Port.TYPE_VALUE;
    this.uiAttribs = uiAttribs || {};
    this.attribs = attribs || {};
    this.anim = null;
    this.defaultValue = null;
    this.ignoreValueSerialize = false;
    this.onLinkChanged = null;
    this.crashed = false;
    this.onValueChanged = null;
    this.onTriggered = null;
    this.changeAlways = false;
    this.forceRefChange = false;
    this.activityCounter = 0;
    this.apf = 0;
    this.activityCounterStartFrame = 0;
    this.canLink = null;
    this.preserveLinks = null;
    this.indexPort = null;
    this.proxyPort = null;
  }
  get parent() {
    this.#log.stack("use port.op, not .parent");
    return this.op;
  }
  get title() {
    return this.uiAttribs.title || this.name;
  }
  get op() {
    return this.#op;
  }
  get val() {
    return this.get();
  }
  set val(v) {
    this.setValue(v);
  }
  copyLinkedUiAttrib(which, port) {
    if (!CABLES.UI)
      return;
    if (!this.isLinked())
      return;
    const attr = {};
    attr[which] = this.links[0].getOtherPort(this).getUiAttrib(which);
    port.setUiAttribs(attr);
  }
  getValueForDisplay() {
    let str = this.value;
    if (typeof this.value === "string" || this.value instanceof String) {
      if (str.length > 1000) {
        str = str.substring(0, 999);
        str += "...";
      }
      if (this.uiAttribs && this.uiAttribs.display == "boolnum") {
        str += " - ";
        if (!this.value)
          str += "false";
        else
          str += "true";
      }
      str = str.replace(/[\u00A0-\u9999<>&]/g, function(i) {
        return "&#" + i.charCodeAt(0) + ";";
      });
      if (str.length > 100)
        str = str.substring(0, 100);
    } else {
      str = String(this.value);
    }
    return str;
  }
  onAnimToggle() {}
  _onAnimToggle() {
    this.onAnimToggle();
  }
  remove() {
    this.removeLinks();
    this.#op.removePort(this);
  }
  setAttribs(newAttribs) {
    let changed = false;
    for (const p in newAttribs) {
      if (newAttribs[p] === undefined) {
        delete this.attribs[p];
        continue;
      }
      if (this.attribs[p] != newAttribs[p])
        changed = true;
      this.attribs[p] = newAttribs[p];
    }
  }
  setUiAttribs(newAttribs) {
    let changed = false;
    if (!this.uiAttribs)
      this.uiAttribs = {};
    for (const p in newAttribs) {
      if (newAttribs[p] === undefined) {
        delete this.uiAttribs[p];
        continue;
      }
      if (this.uiAttribs[p] != newAttribs[p])
        changed = true;
      this.uiAttribs[p] = newAttribs[p];
      if (p == "group" && this.indexPort)
        this.indexPort.setUiAttribs({ group: newAttribs[p] });
    }
    if (newAttribs.hasOwnProperty("expose"))
      this.#op.patch.emitEvent(Port.EVENT_SUBPATCH_EXPOSE, this.#op.uiAttribs.subPatch);
    if (changed)
      this.emitEvent(Port.EVENT_UIATTRCHANGE, newAttribs, this);
  }
  getUiAttribs() {
    return this.uiAttribs;
  }
  getUiAttrib(attribName) {
    if (!this.uiAttribs || !this.uiAttribs.hasOwnProperty(attribName))
      return null;
    return this.uiAttribs[attribName];
  }
  get() {
    if (this.#op.isStacked && this.direction == Port.DIR_IN && this.#op.patch.isInLoop() && !this.#op.patch.isHeadLoopKey()) {
      const p = this.#op.getStackCopyPort(this);
      if (p)
        return p.get();
    }
    if (!this.#animated)
      return this.value;
    if (CABLES.UI && this.lastAnimTime == this.#op.patch.timer.getTime() && !CABLES.UI.keyframeAutoCreate) {
      return this.value;
    }
    if (!this.animMuted && this.lastAnimFrame != this.#op.patch.getFrameNum()) {
      this.lastAnimTime = this.#op.patch.timer.getTime();
      this.lastAnimFrame = this.#op.patch.getFrameNum();
      let animval = this.anim.getValue(this.#op.patch.timer.getTime());
      if (this.value != animval) {
        this.value = animval;
        this.#oldAnimVal = this.value;
        this.forceChange();
      }
    }
    return this.value;
  }
  set(v) {
    this.setValue(v);
  }
  setRef(v) {
    this.forceRefChange = true;
    this.setValue(v);
  }
  setValue(v) {
    if (v === undefined)
      v = null;
    if (this.type == Port.TYPE_OBJECT && this.direction == Port.DIR_OUT && CABLES.UI && CABLES.UI.showDevInfos) {
      CABLES.UI.countSetWarns = CABLES.UI.countSetWarns || 0;
      if (CABLES.UI.countSetWarns < 20 && v && !this.forceRefChange) {
        this.#log.warn("object port [" + this.name + "] uses .set [" + this.op.objName + "]");
        CABLES.UI.countSetWarns++;
      }
    }
    if (this.#op.enabled && !this.crashed) {
      if (this.#op.isStacked && this.direction == Port.DIR_IN && this.#op.routeStackedValue(this, v))
        return;
      if (v !== this.value || this.changeAlways || this.type == Port.TYPE_TEXTURE || this.type == Port.TYPE_ARRAY || this.direction == Port.DIR_OUT && this.#op.patch.isInLoop()) {
        if (this.#animated && CABLES.UI) {
          CABLES.UI.PREVISKEYVAL = null;
          if (!CABLES.UI.keyframeAutoCreate)
            CABLES.UI.PREVISKEYVAL = v;
        }
        if (this.#animated && CABLES.UI && CABLES.UI.keyframeAutoCreate) {
          let t = this.#op.patch.timer.getTime();
          if (CABLES.UI && CABLES.Patch.getGui().glTimeline)
            CABLES.Patch.getGui().glTimeline.createKey(this.anim, t, v);
          else
            this.anim.setValue(t, v);
        } else {
          try {
            this.value = v;
            this.forceChange();
          } catch (ex) {
            this.crashed = true;
            this.setValue = function(_v) {};
            this.onTriggered = function() {};
            this.#log.error("exception in ", this.#op);
            this.#log.error(ex);
            this.#op.patch.emitEvent(Port.EVENT_EXCEPTION, ex, this.#op);
          }
          if (this.type == Port.TYPE_TEXTURE && this.#op && this.#op.patch && this.#op.patch.isEditorMode())
            CABLES.Patch.getGui().texturePreview().updateTexturePort(this);
        }
        if (this.direction == Port.DIR_OUT)
          for (let i = 0;i < this.links.length; ++i)
            this.links[i].setValue();
      }
      if (this.proxyPort)
        this.forwardToProxy();
    }
  }
  forwardToProxy() {
    const patch = this.#op.patch;
    const links = this.proxyPort.links;
    patch.pushLoopKey(this.#op.stackKeyIndices);
    for (let i = 0;i < links.length; i++)
      links[i].setValueFromStackCopy(this.value, this.forceRefChange);
    patch.popLoopKey();
  }
  setValueForced(v) {
    this.value = v;
    this.forceChange();
    if (this.direction == Port.DIR_OUT)
      for (let i = 0;i < this.links.length; ++i)
        this.links[i].setValue();
  }
  updateAnim() {
    if (!this.#animated || this.animMuted)
      return;
    this.value = this.get();
    if (this.#oldAnimVal != this.value || this.changeAlways) {
      this.#oldAnimVal = this.value;
      this.forceChange();
    }
    this.#oldAnimVal = this.value;
  }
  forceChange() {
    if (this.#op.isStacked && this.direction == Port.DIR_IN && this.type != Port.TYPE_FUNCTION && this.#op.patch.isInLoop() && !this.#op.patch.isHeadLoopKey()) {
      const p = this.#op.getStackCopyPort(this);
      if (p)
        p.forceChange();
      return;
    }
    if (this.onValueChanged || this.onChange) {}
    this._activity();
    this.emitEvent(Port.EVENT_VALUE_CHANGE, this.value, this);
    if (this.onChange)
      this.onChange(this, this.value);
    else if (this.onValueChanged)
      this.onValueChanged(this, this.value);
  }
  getTypeString() {
    return Port.getTypeString(this.type);
  }
  deSerializeSettings(objPort) {
    if (!objPort)
      return;
    if (objPort.animated)
      this.setAnimated(objPort.animated);
    if (objPort.useVariable)
      this.setVariableName(objPort.useVariable);
    if (objPort.attribs)
      this.attribs = objPort.attribs;
    if (objPort.title)
      this.setUiAttribs({ title: objPort.title });
    if (objPort.expose)
      this.setUiAttribs({ expose: true });
    if (objPort.order)
      this.setUiAttribs({ order: objPort.order });
    if (objPort.multiPortManual)
      this.setUiAttribs({ multiPortManual: objPort.multiPortManual });
    if (objPort.multiPortNum)
      this.setUiAttribs({ multiPortNum: objPort.multiPortNum });
    if (objPort.anim) {
      if (!this.anim)
        this.anim = new Anim({ name: "port " + this.name });
      this.#op.hasAnimPort = true;
      this.anim.port = this;
      this.anim.deserialize(objPort.anim, true, this.op.patch.clipAnims);
      this.#op.patch.emitEvent(Port.EVENT_ANIM_UPDATED, this.#op, this, this.anim);
      this.bindAnimListeners();
      this.anim.sortKeys();
    }
  }
  setInitialValue(v) {
    if (this.op.preservedPortLinks[this.name]) {
      for (let i = 0;i < this.op.preservedPortLinks[this.name].length; i++) {
        const lobj = this.op.preservedPortLinks[this.name][i];
        this.op.patch._addLink(lobj.objIn, lobj.objOut, lobj.portIn, lobj.portOut);
      }
    }
    if (this.op.preservedPortValues && this.op.preservedPortValues.hasOwnProperty(this.name) && this.op.preservedPortValues[this.name] !== undefined) {
      this.set(this.op.preservedPortValues[this.name]);
    } else if (v !== undefined)
      this.set(v);
    if (v !== undefined)
      this.defaultValue = v;
  }
  getSerialized() {
    if (CABLES.minimalSeralize && this.get() == this.defaultValue) {
      if (this.type != Port.TYPE_OBJECT && !this.isAnimated)
        return "";
    }
    let obj = { name: this.getName() };
    if (this.attribs && Object.keys(this.attribs).length > 0)
      obj.attribs = this.attribs;
    if (!this.ignoreValueSerialize && this.links.length === 0) {
      if (this.type == Port.TYPE_OBJECT && this.value && this.value.tex) {} else
        obj.value = this.value;
    }
    if (this.#useVariableName)
      obj.useVariable = this.#useVariableName;
    if (this.#animated)
      obj.animated = true;
    if (this.anim)
      obj.anim = this.anim.getSerialized();
    if (this.uiAttribs.multiPortNum)
      obj.multiPortNum = this.uiAttribs.multiPortNum;
    if (this.uiAttribs.multiPortManual)
      obj.multiPortManual = this.uiAttribs.multiPortManual;
    if (this.uiAttribs.display == "file")
      obj.display = this.uiAttribs.display;
    if (this.uiAttribs.expose) {
      obj.expose = true;
      if (this.uiAttribs.hasOwnProperty("order"))
        obj.order = this.uiAttribs.order;
    }
    if (this.uiAttribs.title)
      obj.title = this.uiAttribs.title;
    if ((this.preserveLinks || this.direction == Port.DIR_OUT) && this.links.length > 0) {
      obj.links = [];
      for (const i in this.links) {
        if (!this.links[i].ignoreInSerialize && (this.links[i].portIn && this.links[i].portOut))
          obj.links.push(this.links[i].getSerialized());
      }
    }
    if (this.direction == Port.DIR_IN && this.links.length > 0) {
      for (const i in this.links) {
        if (!this.links[i].portIn || !this.links[i].portOut)
          continue;
        const otherp = this.links[i].getOtherPort(this);
        if (otherp.op.isInSubpatchop && this.op.isInSubpatchop) {
          if (otherp.op.isInSubpatchop() && !this.op.isInSubpatchop()) {
            obj.links = obj.links || [];
            obj.links.push(this.links[i].getSerialized());
          }
        }
      }
    }
    if (obj.links && obj.links.length == 0)
      delete obj.links;
    if (this.type === Port.TYPE_FUNCTION)
      delete obj.value;
    if (this.type === Port.TYPE_FUNCTION && this.links.length == 0)
      obj = null;
    if (obj && Object.keys(obj).length == 1 && obj.name)
      obj = null;
    cleanJson(obj);
    return obj;
  }
  shouldLink(port1, port2) {
    return !!(port1 && port2);
  }
  removeLinks() {
    let count = 0;
    while (this.links.length > 0) {
      count++;
      if (count > 5000) {
        this.#log.warn("could not delete links... / infinite loop");
        this.links.length = 0;
        break;
      }
      this.links[0].remove();
      this.op.patch.emitEvent(Port.EVENT_PORT_UNLINK, this);
    }
  }
  removeLink(link) {
    for (let i = 0;i < this.links.length; i++)
      if (this.links[i] == link)
        this.links.splice(i, 1);
    if (this.direction == Port.DIR_IN) {
      if (this.type == Port.TYPE_VALUE)
        this.setValue(this.#valueBeforeLink || 0);
      else
        this.setValue(this.#valueBeforeLink || null);
    }
    if (CABLES.UI && this.#op.checkLinkTimeWarnings)
      this.#op.checkLinkTimeWarnings();
    try {
      if (this.onLinkChanged)
        this.onLinkChanged();
      this.emitEvent(Port.EVENT_LINK_CHANGED);
      this.emitEvent(Port.EVENT_LINK_REMOVED);
      this.#op.emitEvent(Port.EVENT_LINK_CHANGED);
      this.op.patch.emitEvent(Port.EVENT_PORT_UNLINK, this);
    } catch (e) {
      this.#log.error(e);
    }
  }
  getName() {
    return this.name;
  }
  getTitle() {
    if (this.uiAttribs.title)
      return this.uiAttribs.title;
    return this.name;
  }
  addLink(l) {
    this.#valueBeforeLink = this.value;
    this.links.push(l);
    if (CABLES.UI && this.#op.checkLinkTimeWarnings)
      this.#op.checkLinkTimeWarnings();
    try {
      if (this.onLinkChanged)
        this.onLinkChanged();
      this.emitEvent(Port.EVENT_LINK_CHANGED);
      this.#op.emitEvent(Port.EVENT_LINK_CHANGED);
    } catch (e) {
      this.#log.error(e);
    }
  }
  getLinkTo(p2) {
    for (const i in this.links)
      if (this.links[i].portIn == p2 || this.links[i].portOut == p2)
        return this.links[i];
  }
  removeLinkTo(p2) {
    for (const i in this.links) {
      if (this.links[i].portIn == p2 || this.links[i].portOut == p2) {
        this.links[i].remove();
        if (CABLES.UI && this.#op.checkLinkTimeWarnings)
          this.#op.checkLinkTimeWarnings();
        if (this.onLinkChanged)
          this.onLinkChanged();
        this.emitEvent(Port.EVENT_LINK_CHANGED);
        this.emitEvent(Port.EVENT_LINK_REMOVED);
        this.op.patch.emitEvent(Port.EVENT_PORT_UNLINK, this);
        return;
      }
    }
  }
  isLinkedTo(p2) {
    for (const i in this.links)
      if (this.links[i].portIn == p2 || this.links[i].portOut == p2)
        return true;
    return false;
  }
  _activity() {
    this.activityCounter++;
  }
  trigger() {
    if (this.direction == Port.DIR_OUT && this.#op.patch.isInLoop() && (this.#op.isStackCopy || this.#op.isStacked && this.#op.patch.isHeadLoopKey()))
      this.#op.resendStackOutputs();
    if (this.proxyPort) {
      const patch = this.#op.patch;
      patch.pushLoopKey(this.#op.stackKeyIndices);
      this.proxyPort.trigger();
      patch.popLoopKey();
      return;
    }
    const linksLength = this.links.length;
    this._activity();
    if (linksLength === 0)
      return;
    if (!this.#op.enabled)
      return;
    let portTriggered = null;
    try {
      for (let i = 0;i < linksLength; ++i) {
        if (this.links[i].portIn) {
          portTriggered = this.links[i].portIn;
          portTriggered.op.patch.pushTriggerStack(portTriggered);
          if (!portTriggered._onTriggered) {
            this.#log.log("no porttriggered?!", portTriggered, portTriggered._onTriggered);
          } else
            portTriggered._onTriggered();
          portTriggered.op.patch.popTriggerStack();
        }
        if (this.links[i])
          this.links[i].activity();
      }
    } catch (ex) {
      if (!portTriggered)
        return this.#log.error("unknown port error");
      portTriggered.op.enabled = false;
      portTriggered.op.setUiError("crash", "op crashed, port exception " + portTriggered.name, 3);
      if (this.#op.patch.isEditorMode()) {
        if (portTriggered.op.onError)
          portTriggered.op.onError(ex);
      }
      this.#log.error("exception in port: ", portTriggered.name, portTriggered.op.name, portTriggered.op.id);
      this.#log.error(ex);
    }
  }
  call() {
    this.#log.warn("call deprecated - use trigger() ");
    this.trigger();
  }
  execute() {}
  setVariableName(n) {
    this.#useVariableName = n;
    this.#op.patch.on("variableRename", (oldname, newname) => {
      if (oldname != this.#useVariableName)
        return;
      this.#useVariableName = newname;
    });
  }
  getVariableName() {
    return this.#useVariableName;
  }
  setVariable(varName) {
    this.setAnimated(false);
    const attr = { useVariable: false };
    if (this._variableIn && this._varChangeListenerId) {
      this._variableIn.off(this._varChangeListenerId);
      this._variableIn = null;
    }
    if (varName) {
      this._variableIn = this.#op.patch.getVar(varName);
      if (!this._variableIn) {} else {
        if (this.type == Port.TYPE_OBJECT) {
          this._varChangeListenerId = this._variableIn.on("change", () => {
            this.set(null);
            this.set(this._variableIn.getValue());
          });
        } else {
          this._varChangeListenerId = this._variableIn.on("change", this.set.bind(this));
        }
        this.set(this._variableIn.getValue());
        this.forceChange();
      }
      this.#useVariableName = varName;
      attr.useVariable = true;
      attr.variableName = this.#useVariableName;
    } else {
      attr.variableName = this.#useVariableName = null;
      attr.useVariable = false;
    }
    this.setUiAttribs(attr);
    this.#op.patch.emitEvent(Port.EVENT_SET_VARIABLE, this.#op, this, varName);
  }
  _handleNoTriggerOpAnimUpdates(a) {
    let hasTriggerPort = false;
    if (!hasTriggerPort) {
      if (a)
        this._notriggerAnimUpdate = this.#op.patch.on("onRenderFrame", () => {
          this.updateAnim();
        });
      else if (this._notriggerAnimUpdate)
        this._notriggerAnimUpdate = this.#op.patch.off(this._notriggerAnimUpdate);
    }
  }
  bindAnimListeners() {
    this.anim.on(Anim.EVENT_CHANGE, () => {
      this.#op.patch.emitEvent(Port.EVENT_ANIM_UPDATED, this.#op, this, this.anim);
      this.#op.patch.updateAnimMaxTimeSoon();
    });
    this.anim.on(Anim.EVENT_KEY_DELETE, () => {
      this.#op.patch.updateAnimMaxTimeSoon();
    });
  }
  setAnimated(a) {
    if (a && this.#op.isStacked) {
      this.#log.warn("stacked ops can not have animated ports", this.#op.objName, this.name);
      return;
    }
    let changed = false;
    if (this.#animated != a) {
      this.#animated = a;
      this.#op.hasAnimPort = true;
      changed = true;
    }
    if (this.#animated && !this.anim) {
      this.anim = new Anim({ name: "port " + this.name });
      this.bindAnimListeners();
    }
    if (this.#animated) {
      let time = 0;
      if (this.#op.patch.gui && this.#op.patch.gui.glTimeline)
        time = this.#op.patch.timer.getTime();
      if (this.anim.keys.length == 0)
        this.anim.setValue(time, this.value);
    } else {
      this.anim = null;
    }
    this._handleNoTriggerOpAnimUpdates(a);
    this.#op.patch.emitEvent(Port.EVENT_ANIM_TOGGLE, this.#op, this, this.anim);
    this.setUiAttribs({ isAnimated: this.#animated });
    if (changed)
      this._onAnimToggle();
  }
  toggleAnim() {
    this.setAnimated(!this.#animated);
    this.setUiAttribs({ isAnimated: this.#animated });
    this.#op.patch.emitEvent(Port.EVENT_ANIM_UPDATED, this.#op, this, this.anim);
    this.#op.patch.emitEvent(Port.EVENT_ANIM_TOGGLE, this.#op, this, this.anim);
  }
  getType() {
    return this.type;
  }
  isLinked() {
    return this.links.length > 0 || this.#animated || this.#useVariableName != null;
  }
  isBoundToVar() {
    const b = this.#useVariableName != null;
    this.uiAttribs.boundToVar = b;
    return b;
  }
  isAnimated() {
    return this.#animated;
  }
  isHidden() {
    return this.uiAttribs.hidePort;
  }
  _onTriggered(name) {
    this._activity();
    if (this.#op.hasAnimPort)
      this.#op.updateAnims();
    if (this.#op.isStacked && this.#op.enabled && this.#op.routeStackedTrigger(this, name))
      return;
    if (this.#op.enabled && this.onTriggered)
      this.onTriggered();
    if (this.#op.enabled)
      this.emitEvent(Port.EVENT_TRIGGER, name);
  }
  onValueChange(cb) {
    this.onChange = cb;
  }
  hidePort() {}
  static portTypeNumberToString(type) {
    if (type == Port.TYPE_VALUE)
      return "value";
    if (type == Port.TYPE_FUNCTION)
      return "function";
    if (type == Port.TYPE_OBJECT)
      return "object";
    if (type == Port.TYPE_ARRAY)
      return "array";
    if (type == Port.TYPE_STRING)
      return "string";
    if (type == Port.TYPE_DYNAMIC)
      return "dynamic";
    return "unknown";
  }
  static getTypeString(t) {
    if (t == Port.TYPE_VALUE)
      return "Number";
    if (t == Port.TYPE_FUNCTION)
      return "Trigger";
    if (t == Port.TYPE_OBJECT)
      return "Object";
    if (t == Port.TYPE_DYNAMIC)
      return "Dynamic";
    if (t == Port.TYPE_ARRAY)
      return "Array";
    if (t == Port.TYPE_STRING)
      return "String";
    return "Unknown";
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_port_switch.js
class SwitchPort extends Port {
  constructor(__parent, name, type, uiAttribs, indexPort) {
    super(__parent, name, type, uiAttribs);
    this.get = () => {
      let s = super.get();
      if (CABLES.UI) {
        if (s === "" || s === null || s === undefined || uiAttribs.values && uiAttribs.values.indexOf(String(s)) === -1) {
          this.op.setUiError("invalidswitch", "Invalid Value [" + this.name + ']: "' + s + '"', 1);
        } else
          this.op.setUiError("invalidswitch", null);
      }
      if (s === null || s === undefined)
        s = "";
      return s;
    };
    this.indexPort = indexPort;
    this.indexPort.set = (value) => {
      const values = uiAttribs.values;
      if (!values) {
        return;
      }
      let intValue = Math.floor(value);
      intValue = Math.min(intValue, values.length - 1);
      intValue = Math.max(intValue, 0);
      this.indexPort.setValue(intValue);
      this.set(values[intValue]);
      if (this.op.patch.isEditorMode() && performance.now() - (this.lastTime || 0) > 100 && Patch.getGui() && Patch.getGui().patchView.isCurrentOp(this.op)) {
        Patch.getGui().opParams.show(this.op);
        this.lastTime = performance.now();
      }
    };
  }
  setUiAttribs(attribs) {
    const hidePort = attribs.hidePort;
    attribs.hidePort = true;
    super.setUiAttribs(attribs);
    if (typeof hidePort !== "undefined")
      this.indexPort.setUiAttribs({ hidePort });
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_port_multi.js
var MIN_NUM_PORTS = 2;

class MultiPort extends Port {
  constructor(__parent, name, type, dir, uiAttribs, uiAttribsPorts) {
    super(__parent, name, Port.TYPE_ARRAY, uiAttribs);
    this._log = new Logger("multiport old");
    this.setUiAttribs({ multiPort: true, group: this.name, order: -1 });
    this.ports = [];
    this.direction = dir;
    this._uiAttribsPorts = uiAttribsPorts;
    const updateArray = () => {
      const arr = [];
      let ll = 1;
      if (this.uiAttribs.multiPortManual)
        ll = 0;
      for (let i = 0;i < this.ports.length - ll; i++)
        arr[i] = this.ports[i];
      this.setRef(arr);
    };
    const updateUi = () => {
      let grey = !this.uiAttribs.multiPortManual || false;
      if (this.direction == Port.DIR_OUT)
        grey = false;
      for (let i = 0;i < this.ports.length; i++) {
        let lp;
        let addPort = false;
        let title;
        let o = {};
        if (this.op.preservedPortTitles && this.op.preservedPortTitles[this.ports[i].name])
          title = this.op.preservedPortTitles[this.ports[i].name];
        if (i == 0)
          lp = this.ports.length;
        if (!this.uiAttribs.multiPortManual) {
          if (i == this.ports.length - 1) {
            title = "add port";
            addPort = true;
            grey = true;
          }
        }
        for (const attin in this._uiAttribsPorts) {
          o[attin] = this._uiAttribsPorts[attin];
        }
        o.addPort = addPort;
        o.longPort = lp;
        o.title = title;
        o.greyout = grey;
        o.group = this.name;
        this.ports[i].setUiAttribs(o);
      }
    };
    this.removeInvalidPorts = () => {
      for (let i = 0;i < this.ports.length; i++) {
        if (!this.ports[i])
          this.ports.splice(i, 1);
      }
      if (!this.uiAttribs.multiPortManual) {
        if (this.ports.length > MIN_NUM_PORTS)
          for (let i = this.ports.length - 1;i > 1; i--) {
            if (!this.ports[i].isLinked())
              this.uiAttribs.multiPortNum = i;
            else
              break;
          }
      }
      updateArray();
    };
    this.countPorts = () => {
      const gui = Patch.getGui();
      if (CABLES.UI && !gui.isRemoteClient && gui.patchView && gui.patchView.patchRenderer && gui.patchView.patchRenderer.isDraggingPort()) {
        clearTimeout(this.retryTo);
        this.retryTo = setTimeout(this.countPorts.bind(this));
        return;
      }
      this.retryTo = null;
      let redo = false;
      this.removeListeners();
      this.removeInvalidPorts();
      for (let i = 0;i < this.ports.length; i++) {
        if (this.ports[i] && this.ports[i].links.length > 1) {
          const po = this.ports[i + 1];
          const otherPort = this.ports[i].links[0].getOtherPort(this.ports[i]);
          if (!po || !otherPort) {
            this._log.warn("no port found?");
          } else {
            this.ports[i].links[0].remove();
            this.op.patch.link(this.op, po.name, otherPort.op, otherPort.name);
            redo = true;
          }
          break;
        }
      }
      if (!this.uiAttribs.multiPortManual) {
        let foundHole = true;
        while (foundHole) {
          foundHole = false;
          for (let i = this.ports.length - 1;i > 1; i--) {
            if (this.ports[i] && this.ports[i].links.length > 0 && this.ports[i - 1].links.length == 0) {
              const otherPort = this.ports[i].links[0].getOtherPort(this.ports[i]);
              this.ports[i].links[0].remove();
              const po = this.ports[i - 1];
              if (po && this.ports[i]) {
                this.op.patch.link(this.op, po.name, otherPort.op, otherPort.name);
                foundHole = true;
                redo = true;
                break;
              }
            }
          }
        }
      }
      if (!this.uiAttribs.multiPortManual) {
        while (this.ports.length > MIN_NUM_PORTS && !this.ports[this.ports.length - 1].isLinked() && !this.ports[this.ports.length - 2].isLinked()) {
          let i = this.ports.length - 1;
          if (!this.ports[i].isLinked() && this.ports[i - 1] && !this.ports[i - 1].isLinked()) {
            this.ports[i].setUiAttribs({ removed: true });
            this.ports[i].remove();
            this.ports.splice(i, 1);
          }
        }
      }
      this.removeInvalidPorts();
      if (!this.uiAttribs.multiPortManual && this.ports.length > 0 && this.ports[this.ports.length - 1].isLinked())
        this.newPort();
      updateArray();
      updateUi();
      if (redo)
        this.countPorts();
      else
        this.addListeners();
    };
    this.removeListeners = () => {
      for (let i = 0;i < this.ports.length; i++) {
        const po = this.ports[i];
        if (po.multiPortChangeListener)
          po.multiPortChangeListener = po.off(po.multiPortChangeListener);
        if (po.multiLinkChangeListener)
          po.multiLinkChangeListener = po.off(po.multiLinkChangeListener);
      }
    };
    this.addListeners = () => {
      for (let i = 0;i < this.ports.length; i++) {
        const po = this.ports[i];
        const idx = i;
        if (po.multiPortChangeListener)
          po.multiPortChangeListener = po.off(po.multiPortChangeListener);
        po.multiPortChangeListener = po.on("change", updateArray.bind(this));
        if (po.multiPortTriggerListener)
          po.multiPortTriggerListener = po.off(po.multiPortTriggerListener);
        po.multiPortTriggerListener = po.on("trigger", () => {
          this._onTriggered();
        });
        if (po.multiLinkChangeListener)
          po.multiLinkChangeListener = po.off(po.multiLinkChangeListener);
        po.multiLinkChangeListener = po.on(Port.EVENT_LINK_CHANGED, () => {
          this.countPorts();
          this.emitEvent(Port.EVENT_LINK_CHANGED);
        });
        if (po.multiLinkRemoveListener)
          po.multiLinkRemoveListener = po.off(po.multiLinkRemoveListener);
        po.multiLinkRemoveListener = po.on("onLinkRemoved", () => {
          updateUi();
          this.emitEvent(Port.EVENT_LINK_CHANGED);
        });
      }
    };
    this.newPort = () => {
      const attrs = {};
      attrs.type = type;
      const po = this.op.newPort(this.op, name + "_" + this.ports.length, type, attrs);
      po.direction = dir;
      if (this.direction == Port.DIR_OUT)
        this.op.addOutPort(po);
      else
        this.op.addInPort(po, this.ports[this.ports.length - 1]);
      this.ports.push(po);
      if (type == Port.TYPE_NUMBER)
        po.setInitialValue(0);
      else if (type == Port.TYPE_STRING)
        po.setInitialValue("");
      this.addListeners();
      updateUi();
      updateArray();
      this.emitEvent(Port.EVENT_LINK_CHANGED);
      if (this.op.preservedPortTitles && this.op.preservedPortTitles[po.name])
        po.setUiAttribs({ title: this.op.preservedPortTitles[po.name] });
      return po;
    };
    this.initPorts = () => {
      for (let i = 0;i < MIN_NUM_PORTS; i++)
        this.newPort();
      updateArray();
      updateUi();
    };
    this.checkNum = () => {
      this.uiAttribs.multiPortNum = Math.max(MIN_NUM_PORTS, this.uiAttribs.multiPortNum);
      while (this.ports.length < this.uiAttribs.multiPortNum)
        this.newPort();
      while (this.ports.length > this.uiAttribs.multiPortNum)
        if (this.ports[this.ports.length - 1])
          this.ports.pop().remove();
      this.removeInvalidPorts();
    };
    this.incDec = (incDir) => {
      this.uiAttribs.multiPortNum = this.uiAttribs.multiPortNum || MIN_NUM_PORTS;
      this.setUiAttribs({ multiPortNum: this.uiAttribs.multiPortNum + incDir });
      this.checkNum();
      updateUi();
    };
    this.toggleManual = () => {
      this.setUiAttribs({ multiPortManual: !this.uiAttribs.multiPortManual });
      this.op.refreshParams();
    };
    this.on(Port.EVENT_UIATTRCHANGE, (attribs) => {
      if (attribs.hasOwnProperty("multiPortManual")) {
        updateUi();
        this.removeInvalidPorts();
        this.checkNum();
        this.countPorts();
        updateUi();
      }
    });
    this.on(Port.EVENT_UIATTRCHANGE, this.checkNum.bind(this));
    this.checkNum();
    this.countPorts();
    this.removeInvalidPorts();
    updateUi();
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_port_multi2.js
class MultiPort2 extends Port {
  constructor(__parent, name, type, dir, uiAttribs, uiAttribsPorts, minNumPorts = 1) {
    super(__parent, name, Port.TYPE_ARRAY, uiAttribs);
    this._log = new Logger("multiport2");
    this.setUiAttribs({ multiPort2: true, multiPort: true, group: this.name, order: -1, multiPortManual: true });
    this.minNumPorts = minNumPorts;
    this.ports = [];
    this.direction = dir;
    this._uiAttribsPorts = uiAttribsPorts;
    const updateArray = () => {
      const arr = [];
      let ll = 1;
      for (let i = 0;i < this.ports.length - ll; i++)
        arr[i] = this.ports[i];
      this.setRef(arr);
    };
    const updateUi = () => {
      for (let i = 0;i < this.ports.length; i++) {
        let lp;
        let addPort = false;
        let title;
        let grey = false;
        let o = {};
        if (this.op.preservedPortTitles && this.op.preservedPortTitles[this.ports[i].name])
          title = this.op.preservedPortTitles[this.ports[i].name];
        if (i == 0)
          lp = this.ports.length;
        if (i == this.ports.length - 1) {
          title = "add port";
          addPort = true;
          grey = true;
        }
        for (const attin in this._uiAttribsPorts)
          o[attin] = this._uiAttribsPorts[attin];
        o.addPort = addPort;
        o.longPort = lp;
        o.title = title;
        o.greyout = grey;
        o.group = this.name;
        this.ports[i].setUiAttribs(o);
      }
    };
    this.removeInvalidPorts = () => {
      let changed = false;
      for (let i = 0;i < this.ports.length; i++)
        if (!this.ports[i]) {
          changed = true;
          this.ports.splice(i, 1);
        }
      if (changed)
        updateArray();
    };
    this.countPorts = () => {
      const gui = Patch.getGui();
      if (CABLES.UI && !gui.isRemoteClient && gui.patchView && gui.patchView.patchRenderer && gui.patchView.patchRenderer.isDraggingPort()) {
        clearTimeout(this.retryTo);
        this.retryTo = setTimeout(this.countPorts.bind(this));
        return;
      }
      this.retryTo = null;
      let redo = false;
      this.removeListeners();
      this.removeInvalidPorts();
      for (let i = 0;i < this.ports.length; i++) {
        if (this.ports[i] && this.ports[i].links.length > 1) {
          const po = this.ports[i + 1];
          const otherPort = this.ports[i].links[0].getOtherPort(this.ports[i]);
          if (!po || !otherPort) {
            this._log.warn("no port found?");
          } else {
            this.ports[i].links[0].remove();
            this.op.patch.link(this.op, po.name, otherPort.op, otherPort.name);
            redo = true;
          }
          break;
        }
      }
      const idxLastPort = this.ports.length - 1;
      if (this.ports.length >= 1 && this.ports[idxLastPort].uiAttribs.addPort && this.ports[idxLastPort].isLinked()) {
        this.newPort();
        this.setUiAttribs({ multiPortNum: this.ports.length });
      }
      this.removeInvalidPorts();
      updateArray();
      updateUi();
      if (redo)
        this.countPorts();
      else
        this.addListeners();
    };
    this.removeListeners = () => {
      for (let i = 0;i < this.ports.length; i++) {
        const po = this.ports[i];
        if (po.tempData.multiPortChangeListener)
          po.tempData.multiPortChangeListener = po.off(po.tempData.multiPortChangeListener);
        if (po.tempData.multiLinkChangeListener)
          po.tempData.multiLinkChangeListener = po.off(po.tempData.multiLinkChangeListener);
      }
    };
    this.addListeners = () => {
      for (let i = 0;i < this.ports.length; i++) {
        const po = this.ports[i];
        const idx = i;
        if (po.tempData.multiPortChangeListener)
          po.tempData.multiPortChangeListener = po.off(po.tempData.multiPortChangeListener);
        if (this.direction == Port.DIR_IN)
          po.tempData.multiPortChangeListener = po.on("change", updateArray.bind(this));
        if (po.tempData.multiPortTriggerListener)
          po.tempData.multiPortTriggerListener = po.off(po.tempData.multiPortTriggerListener);
        po.tempData.multiPortTriggerListener = po.on("trigger", () => {
          this._onTriggered(idx);
        });
        if (po.tempData.multiLinkChangeListener)
          po.tempData.multiLinkChangeListener = po.off(po.tempData.multiLinkChangeListener);
        po.tempData.multiLinkChangeListener = po.on(Port.EVENT_LINK_CHANGED, () => {
          this.countPorts();
          this.emitEvent(Port.EVENT_LINK_CHANGED);
        });
        if (po.tempData.multiLinkRemoveListener)
          po.tempData.multiLinkRemoveListener = po.off(po.tempData.multiLinkRemoveListener);
        po.tempData.multiLinkRemoveListener = po.on("onLinkRemoved", () => {
          updateUi();
          this.countPorts();
          this.emitEvent(Port.EVENT_LINK_CHANGED);
        });
      }
    };
    this.newPort = (reason) => {
      const attrs = {};
      attrs.type = Port.getTypeString(type).toLowerCase();
      let nname = name + "_";
      if (name.endsWith(" "))
        nname = name;
      const po = this.op.newPort(this.op, nname + this.ports.length, type, attrs);
      po.direction = dir;
      if (this.direction == Port.DIR_OUT)
        this.op.addOutPort(po);
      else
        this.op.addInPort(po, this.ports[this.ports.length - 1]);
      this.ports.push(po);
      if (type == Port.TYPE_NUMBER)
        po.setInitialValue(0);
      else if (type == Port.TYPE_STRING)
        po.setInitialValue("");
      this.addListeners();
      updateUi();
      updateArray();
      this.emitEvent(Port.EVENT_LINK_CHANGED);
      if (this.op.preservedPortTitles && this.op.preservedPortTitles[po.name])
        po.setUiAttribs({ title: this.op.preservedPortTitles[po.name] });
      return po;
    };
    this.initPorts = () => {
      while (this.ports.length < this.minNumPorts)
        this.newPort("init" + this.minNumPorts);
      updateArray();
      updateUi();
    };
    this.checkNum = () => {
      this.uiAttribs.multiPortNum ||= this.minNumPorts;
      this.uiAttribs.multiPortNum = Math.max(this.minNumPorts, this.uiAttribs.multiPortNum);
      while (this.ports.length < this.uiAttribs.multiPortNum)
        this.newPort("checknum");
      while (this.ports.length > this.uiAttribs.multiPortNum)
        if (this.ports[this.ports.length - 1])
          this.ports.pop().remove();
      this.removeInvalidPorts();
      if (this.ports.length > 1 && this.ports[this.ports.length - 1].uiAttribs.addPort && this.ports[this.ports.length - 1].isLinked()) {
        this.ports[this.ports.length - 1].removeLinks();
      }
    };
    this.incDec = (incDir) => {
      this.uiAttribs.multiPortNum = this.uiAttribs.multiPortNum || this.minNumPorts;
      this.setUiAttribs({ multiPortNum: this.uiAttribs.multiPortNum + incDir });
      this.checkNum();
      updateUi();
    };
    this.on(Port.EVENT_UIATTRCHANGE, this.checkNum.bind(this));
    this.checkNum();
    this.countPorts();
    this.removeInvalidPorts();
    updateUi();
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/uierrors.js
var simpleLogDiv = null;
var data = {};
var lastHtml = "";
function showUiErrors(op, id, txt, level, options) {
  console.log(txt);
  data[op.id + id] = { op, txt, id, options };
  let html = "";
  let found = false;
  for (const i in data) {
    if (data[i] && data[i].txt) {
      html += data[i].op.name + ": " + data[i].txt + " " + (data[i].options?.info || "") + "<br/>";
      found = true;
    }
  }
  if (simpleLogDiv && !found) {
    simpleLogDiv.remove();
    simpleLogDiv = null;
    return;
  }
  if (!found)
    return;
  if (!simpleLogDiv) {
    simpleLogDiv = document.createElement("div");
    simpleLogDiv.style.position = "absolute";
    simpleLogDiv.style.border = "1px solid red";
    simpleLogDiv.style.backgroundColor = "#222";
    simpleLogDiv.style.zIndex = "100000";
    simpleLogDiv.style.padding = "10px";
    simpleLogDiv.style.top = "0px";
    simpleLogDiv.classList.add("cablesErrorLog");
    document.body.appendChild(simpleLogDiv);
  }
  if (lastHtml != html) {
    simpleLogDiv.innerHTML = html;
    lastHtml = html;
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_op.js
class Op extends Events {
  static OP_VERSION_PREFIX = "_v";
  static EVENT_INIT = "init";
  static EVENT_UIATTR_CHANGE = "onUiAttribsChange";
  static EVENT_PORT_ADD = "onPortAdd";
  static EVENT_PORT_REMOVE = "onPortRemove";
  static EVENT_PORT_REMOVED = "onPortRemoved";
  static EVENT_PORT_ORDER_CHANGE = "portOrderChanged";
  static EVENT_STORAGE_CHANGE = "onStorageChange";
  static EVENT_LINK_CHANGED = "onLinkChanged";
  static EVENT_STACKED_CHANGED = "stackedChanged";
  static EVENT_STACK_COPIES_CHANGED = "stackCopiesChanged";
  static MAX_STACK_DEPTH = 8;
  static UI_ERRORLEVEL_HINT = 0;
  static UI_ERRORLEVEL_WARNING = 1;
  static UI_ERRORLEVEL_ERROR = 2;
  static UI_ERRORLEVEL_NOTWORKING = 2;
  #objName = "";
  #log = new Logger("core_op");
  #shortOpName = "";
  opId = "";
  id = "";
  portsOut = [];
  patch = null;
  tempData = {};
  storage = {};
  portsIn = [];
  portsInData = [];
  uiAttribs = {};
  attribs = {};
  enabled = true;
  onAnimFrame = null;
  onAnimFramePre = null;
  preservedPortTitles = {};
  preservedPortValues = {};
  preservedPortLinks = {};
  linkTimeRules = {
    needsLinkedToWork: [],
    needsStringToWork: [],
    needsParentOp: null,
    forbiddenParentType: null,
    forbiddenParent: null
  };
  inValueSlider = this.inFloatSlider;
  shouldWork = {};
  hasUiErrors = 0;
  uiErrors = {};
  hasAnimPort = false;
  isStacked = false;
  isStackCopy = false;
  stackKey = null;
  stackKeyIndices = null;
  stackCount = 0;
  #stackCopies = null;
  patchId = null;
  data = {};
  onLoadedValueSet = null;
  constructor(_patch, _objName, _id = null) {
    super();
    this.opId = _id;
    this.#objName = _objName;
    this.patch = _patch;
    this.#shortOpName = CABLES.getShortOpName(_objName);
    this.id = _id || shortId();
    this.onAddPort = null;
    this.onCreate = null;
    this.onResize = null;
    this.onLoaded = null;
    this.onDelete = null;
    this.onError = null;
    this.preRender = null;
    this.init = null;
  }
  getFirstPortIn() {
    return null;
  }
  getFirstPortOut() {
    return null;
  }
  isInBlueprint2() {
    return false;
  }
  isInSubpatchop() {
    return false;
  }
  getSubPatch() {
    return Patch.DEFAULT_SUBPATCHID;
  }
  get name() {
    return this.getTitle();
  }
  set name(n) {
    this.setTitle(n);
  }
  get tags() {
    return this.attribs.tags || [];
  }
  set tags(n) {
    this.attribs.tags = n || [];
  }
  set _objName(on) {
    this.#objName = on;
    this.#log = new Logger("op " + on);
    this.#log = new Logger("op " + on, { onError: this.patch.config.onError });
  }
  get objName() {
    return this.#objName;
  }
  get shortName() {
    return this.#shortOpName;
  }
  require(_name) {
    if (CABLES.platform && CABLES.StandaloneElectron && !CABLES.platform.frontendOptions.isElectron)
      this.setUiError("notstandalone", "This op will only work in cables standalone version", 3);
    return null;
  }
  checkMainloopExists() {
    if (!CABLES.UI)
      return;
    if (!this.patch.tempData.mainloopOp)
      this.setUiError("nomainloop", "patch should have a mainloop to use this op");
    else
      this.setUiError("nomainloop", null);
  }
  getTitle() {
    if (!this.uiAttribs)
      return "nouiattribs" + this.shortName;
    return this.uiAttribs.title || this.#shortOpName;
  }
  setTitle(title) {
    if (title != this.getTitle())
      this._setUiAttrib({ title });
  }
  setStorage(newAttribs) {
    if (!newAttribs)
      return;
    this.storage = this.storage || {};
    let changed = false;
    for (const p in newAttribs) {
      if (this.storage[p] != newAttribs[p])
        changed = true;
      this.storage[p] = newAttribs[p];
    }
    if (changed)
      this.emitEvent(Op.EVENT_STORAGE_CHANGE, newAttribs);
  }
  isSubPatchOp() {
    if (this.patchId && this.storage)
      return this.storage.subPatchVer || this.storage.blueprintVer || 0;
    return false;
  }
  setUiAttrib(newAttribs) {
    this._setUiAttrib(newAttribs);
  }
  setUiAttribs(a) {
    this._setUiAttrib(a);
  }
  uiAttr(a) {
    this._setUiAttrib(a);
  }
  inValueSelect(name, values, v, noindex) {
    return this.inDropDown(name, values, v, noindex);
  }
  inValueInt(name, v) {
    return this.inInt(name, v);
  }
  outFunction(name) {
    return this.outTrigger(name);
  }
  outValue(name, v) {
    return this.outNumber(name, v);
  }
  outValueBool(name, v) {
    return this.outBool(name, v);
  }
  outBool(name, v) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_VALUE, {
      display: "bool"
    }));
    if (v !== undefined)
      p.set(v);
    else
      p.set(0);
    return p;
  }
  outValueString(name, v) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_VALUE, {
      type: "string"
    }));
    if (v !== undefined)
      p.set(v);
    return p;
  }
  inDynamic(name, filter, options, v) {
    const p = this.newPort(this, name, Port.TYPE_DYNAMIC, options);
    p.shouldLink = () => {
      if (filter && Array.isArray(filter))
        return false;
      return true;
    };
    this.addInPort(p);
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  _setUiAttrib(newAttribs) {
    if (!newAttribs)
      return;
    if (typeof newAttribs != "object")
      this.#log.error("op.uiAttrib attribs are not of type object");
    if (!this.uiAttribs)
      this.uiAttribs = {};
    let changed = false;
    const translateChanged = newAttribs.hasOwnProperty("translate") && (!this.uiAttribs.translate || !newAttribs.translate || this.uiAttribs.translate.x != newAttribs.translate.x || this.uiAttribs.translate.y != newAttribs.translate.y);
    const emitMove = CABLES.UI && translateChanged;
    if (newAttribs.hasOwnProperty("title") && newAttribs.title != this.uiAttribs.title) {
      this.uiAttribs.title = newAttribs.title;
      changed = true;
    }
    if (newAttribs.hasOwnProperty("disabled")) {
      changed = true;
      this.setEnabled(!newAttribs.disabled);
    }
    for (const p in newAttribs) {
      if (p == "translate") {
        if (translateChanged)
          changed = true;
      } else if (this.uiAttribs[p] != newAttribs[p])
        changed = true;
      this.uiAttribs[p] = newAttribs[p];
    }
    if (this.uiAttribs.hasOwnProperty("vizLayerMaxZoom") && this.uiAttribs.vizLayerMaxZoom == false)
      delete this.uiAttribs.vizLayerMaxZoom;
    if (this.uiAttribs.hasOwnProperty("highlighted") && this.uiAttribs.highlighted == false)
      delete this.uiAttribs.highlighted;
    if (this.uiAttribs.hasOwnProperty("highlightedMore") && this.uiAttribs.highlightedMore == false)
      delete this.uiAttribs.highlightedMore;
    if (this.uiAttribs.hasOwnProperty("selected") && this.uiAttribs.selected == false)
      delete this.uiAttribs.selected;
    if (this.uiAttribs.hasOwnProperty("selected"))
      changed = true;
    if (changed) {
      this.emitEvent(Op.EVENT_UIATTR_CHANGE, newAttribs);
      this.patch.emitEvent("onUiAttribsChange", this, newAttribs);
    }
    if (emitMove)
      this.emitEvent("move");
  }
  getName() {
    return this.#shortOpName;
  }
  addOutPort(p) {
    p.direction = Port.DIR_OUT;
    if (p.op != this)
      this.#log.error("port op is not this...");
    this.portsOut.push(p);
    this.emitEvent(Op.EVENT_PORT_ADD, p);
    return p;
  }
  hasDynamicPort() {
    let i = 0;
    for (i = 0;i < this.portsIn.length; i++) {
      if (this.portsIn[i].type == Port.TYPE_DYNAMIC)
        return true;
      if (this.portsIn[i].getName() == "dyn")
        return true;
    }
    for (i = 0;i < this.portsOut.length; i++) {
      if (this.portsOut[i].type == Port.TYPE_DYNAMIC)
        return true;
      if (this.portsOut[i].getName() == "dyn")
        return true;
    }
    return false;
  }
  addInPort(p, afterPort) {
    p.direction = Port.DIR_IN;
    if (!afterPort) {
      this.portsIn.push(p);
    } else {
      const idx = this.portsIn.indexOf(afterPort);
      this.portsIn.splice(idx + 1, 0, p);
    }
    this.emitEvent(Op.EVENT_PORT_ADD, p);
    return p;
  }
  inFunction(name, v) {
    return this.inTrigger(name, v);
  }
  inTrigger(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_FUNCTION));
    if (v !== undefined) {
      console.log("why trigger setvalue?");
      p.set(v);
    }
    return p;
  }
  inTriggerButton(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_FUNCTION, {
      display: "button"
    }));
    if (v !== undefined)
      p.set(v);
    return p;
  }
  inUiTriggerButtons(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_FUNCTION, {
      display: "buttons"
    }));
    if (v !== undefined)
      p.set(v);
    return p;
  }
  inValueFloat(name, v) {
    return this.inFloat(name, v);
  }
  inValue(name, v) {
    return this.inFloat(name, v);
  }
  inValueBool(name, v) {
    return this.inBool(name, v);
  }
  inFloat(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_VALUE));
    p.setInitialValue(v);
    return p;
  }
  inBool(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_NUMBER, {
      display: "bool"
    }));
    if (v === true)
      v = 1;
    if (v === false)
      v = 0;
    p.setInitialValue(v);
    return p;
  }
  inMultiPort(name, type, uiAttrs) {
    const attrs = {
      addPort: true,
      hidePort: true
    };
    const p = new MultiPort(this, name, type, Port.DIR_IN, attrs, uiAttrs);
    p.ignoreValueSerialize = true;
    this.addInPort(p);
    p.initPorts();
    return p;
  }
  inMultiPort2(name, type, uiAttrs, minNum = 2) {
    const attrs = {
      addPort: true,
      hidePort: true
    };
    const p = new MultiPort2(this, name, type, Port.DIR_IN, attrs, uiAttrs, minNum);
    p.ignoreValueSerialize = true;
    this.addInPort(p);
    p.initPorts();
    return p;
  }
  outMultiPort(name, type, uiAttribsPort = {}) {
    const p = new MultiPort(this, name, type, Port.DIR_OUT, {
      display: "multiport",
      hidePort: true
    }, uiAttribsPort);
    p.ignoreValueSerialize = true;
    this.addOutPort(p);
    p.initPorts();
    return p;
  }
  outMultiPort2(name, type, uiAttribsPort = {}, minNum = 2) {
    const p = new MultiPort2(this, name, type, Port.DIR_OUT, {
      display: "multiport",
      hidePort: true
    }, uiAttribsPort, minNum);
    p.ignoreValueSerialize = true;
    this.addOutPort(p);
    p.initPorts();
    return p;
  }
  inValueString(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      type: "string"
    }));
    p.value = "";
    p.setInitialValue(v);
    return p;
  }
  inString(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      type: "string"
    }));
    v = v || "";
    p.setInitialValue(v);
    return p;
  }
  inTextarea(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      type: "string",
      display: "text"
    }));
    p.value = "";
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  inStringEditor(name, v, syntax, hideFormatButton = true) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      type: "string",
      display: "editor",
      editShortcut: true,
      editorSyntax: syntax,
      hideFormatButton
    }));
    p.value = "";
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  inValueEditor(name, v, syntax, hideFormatButton = true) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_NUMBER, {
      type: "string",
      display: "editor",
      editorSyntax: syntax,
      hideFormatButton
    }));
    p.value = "";
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  inDropDown(name, values, v, noindex) {
    let p = null;
    if (!noindex) {
      const indexPort = this.newPort(this, name + " index", Port.TYPE_NUMBER, {
        increment: "integer",
        hideParam: true
      });
      const n = this.addInPort(indexPort);
      if (values)
        for (let i = 0;i < values.length; i++)
          values[i] = String(values[i]);
      const valuePort = new SwitchPort(this, name, Port.TYPE_STRING, {
        display: "dropdown",
        hidePort: true,
        type: "string",
        values
      }, n);
      valuePort.indexPort = indexPort;
      valuePort.on("change", (val, thePort) => {
        if (!thePort.indexPort.isLinked() && thePort.uiAttribs.values) {
          const idx = thePort.uiAttribs.values.indexOf(val);
          if (idx > -1)
            thePort.indexPort.set(idx);
        }
      });
      indexPort.on(Port.EVENT_LINK_CHANGED, () => {
        valuePort.setUiAttribs({ greyout: indexPort.isLinked() });
        valuePort.forceChange();
      });
      p = this.addInPort(valuePort);
      if (v !== undefined) {
        p.set(v);
        const index = values.findIndex((item) => {
          return item == v;
        });
        n.setValue(index);
        p.defaultValue = v;
        n.defaultValue = index;
      }
    } else {
      const valuePort = this.newPort(this, name, Port.TYPE_STRING, {
        display: "dropdown",
        hidePort: true,
        type: "string",
        values
      });
      p = this.addInPort(valuePort);
    }
    return p;
  }
  inSwitch(name, values, v, noindex) {
    let p = null;
    if (!noindex) {
      if (!v)
        v = values[0];
      const indexPort = this.newPort(this, name + " index", Port.TYPE_VALUE, {
        increment: "integer",
        values,
        hideParam: true
      });
      const n = this.addInPort(indexPort);
      if (values)
        for (let i = 0;i < values.length; i++)
          values[i] = String(values[i]);
      const switchPort = new SwitchPort(this, name, Port.TYPE_STRING, {
        display: "switch",
        hidePort: true,
        type: "string",
        values
      }, n);
      switchPort.indexPort = indexPort;
      switchPort.on("change", (val, thePort) => {
        if (!thePort.indexPort.isLinked() && thePort.uiAttribs.values) {
          const idx = thePort.uiAttribs.values.indexOf(val);
          if (idx > -1)
            thePort.indexPort.set(idx);
        }
      });
      p = this.addInPort(switchPort);
      indexPort.on(Port.EVENT_LINK_CHANGED, () => {
        switchPort.setUiAttribs({ greyout: indexPort.isLinked() });
        switchPort.forceChange();
      });
      if (v !== undefined) {
        p.set(v);
        const index = values.findIndex((item) => {
          return item == v;
        });
        n.setValue(index);
        p.defaultValue = v;
        n.defaultValue = index;
      }
    } else {
      const switchPort = this.newPort(this, name, Port.TYPE_STRING, {
        display: "switch",
        hidePort: true,
        type: "string",
        values
      });
      p = this.addInPort(switchPort);
    }
    return p;
  }
  inInt(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_VALUE, { increment: "integer" }));
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  inFile(name, filter, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_VALUE, {
      display: "file",
      type: "string",
      filter
    }));
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  inUrl(name, filter, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      display: "file",
      type: "string",
      filter
    }));
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  inTexture(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_OBJECT, {
      display: "texture",
      objType: "texture",
      preview: true
    }));
    p.ignoreValueSerialize = true;
    if (v !== undefined)
      p.set(v);
    return p;
  }
  inObject(name, v, objType) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_OBJECT, { objType }));
    p.ignoreValueSerialize = true;
    if (v !== undefined)
      p.set(v);
    return p;
  }
  inGradient(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      display: "gradient"
    }));
    if (v !== undefined)
      p.set(v);
    return p;
  }
  inCurve(name, v) {
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_STRING, {
      display: "curve"
    }));
    if (v !== undefined)
      p.set(v);
    return p;
  }
  getPortVisibleIndex(p) {
    let ports = this.portsIn;
    if (p.direction == Port.DIR_OUT)
      ports = this.portsOut;
    let index = 0;
    for (let i = 0;i < ports.length; i++) {
      if (ports[i].uiAttribs.hidePort)
        continue;
      index++;
      if (ports[i] == p)
        return index;
    }
  }
  inArray(name, v = undefined, _stride = undefined) {
    let stride = _stride;
    if (!_stride && CABLES.isNumeric(v))
      stride = v;
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_ARRAY, { stride }));
    if (v !== undefined && (Array.isArray(v) || v == null))
      p.set(v);
    return p;
  }
  inFloatSlider(name, v, min, max) {
    const uiattribs = { display: "range" };
    if (min != null && max != null) {
      uiattribs.min = min;
      uiattribs.max = max;
    }
    const p = this.addInPort(this.newPort(this, name, Port.TYPE_VALUE, uiattribs));
    if (v !== undefined) {
      p.set(v);
      p.defaultValue = v;
    }
    return p;
  }
  outTrigger(name) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_FUNCTION));
    return p;
  }
  outNumber(name, v) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_VALUE));
    if (v !== undefined)
      p.set(v);
    return p;
  }
  outBoolNum(name, v) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_VALUE, {
      display: "boolnum"
    }));
    p.set = function(b) {
      this.setValue(b ? 1 : 0);
    }.bind(p);
    if (v !== undefined)
      p.set(v);
    else
      p.set(0);
    return p;
  }
  outString(name, v, syntax) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_STRING, {
      type: "string",
      editorSyntax: syntax
    }));
    if (v !== undefined)
      p.set(v);
    else
      p.set("");
    return p;
  }
  outObject(name, v, objType) {
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_OBJECT, { objType: objType || null }));
    p.set(v || null);
    p.ignoreValueSerialize = true;
    return p;
  }
  outArray(name, v, stride) {
    if (!stride && CABLES.isNumeric(v))
      stride = v;
    const p = this.addOutPort(this.newPort(this, name, Port.TYPE_ARRAY, { stride }));
    if (v !== undefined && (Array.isArray(v) || v == null))
      p.set(v);
    p.ignoreValueSerialize = true;
    return p;
  }
  outTexture(name, v) {
    return null;
  }
  outScopeArea() {
    this.setUiAttrib({ scopeArea: true });
    const outScope = this.outObject("areaScopeBegin", null, "areaScope");
    outScope.onLinkChanged = () => {
      this.tempData.scopeAreaEndOp = null;
      if (outScope.isLinked()) {
        const otherPort = outScope.links[0].getOtherPort(outScope);
        otherPort.op.getPortByName("areaScopeEnd");
        this.tempData.scopeAreaEndOp = otherPort.op;
        otherPort.op.tempData.scopeAreaStartOp = this;
        this.setUiError("noscopelink", null);
      } else {
        this.setUiError("noscopelink", "scope out should be linked");
      }
    };
    return outScope;
  }
  inScopeArea() {
    this.setUiAttribs({ moveableOnlyY: true });
    return this.inObject("areaScopeEnd", null, "areaScope");
  }
  removeLinks() {
    for (let i = 0;i < this.portsIn.length; i++)
      this.portsIn[i].removeLinks();
    for (let i = 0;i < this.portsOut.length; i++)
      this.portsOut[i].removeLinks();
  }
  getSerialized() {
    const opObj = {};
    if (this.opId)
      opObj.opId = this.opId;
    if (this.patch.storeObjNames)
      opObj.objName = this.objName;
    opObj.id = this.id;
    opObj.attribs = cloneObject(this.attribs) || {};
    opObj.uiAttribs = cloneObject(this.uiAttribs) || {};
    if (this.storage && Object.keys(this.storage).length > 0)
      opObj.storage = structuredClone(this.storage);
    if (this.uiAttribs.hasOwnProperty("working") && this.uiAttribs.working == true)
      delete this.uiAttribs.working;
    if (opObj.uiAttribs.hasOwnProperty("uierrors"))
      delete opObj.uiAttribs.uierrors;
    if (opObj.uiAttribs.hasOwnProperty("highlighted"))
      delete opObj.uiAttribs.highlighted;
    if (opObj.uiAttribs.hasOwnProperty("highlightedMore"))
      delete opObj.uiAttribs.highlightedMore;
    if (opObj.uiAttribs.hasOwnProperty("heatmapIntensity"))
      delete opObj.uiAttribs.heatmapIntensity;
    if (opObj.uiAttribs.title === "")
      delete opObj.uiAttribs.title;
    if (opObj.uiAttribs.color === null)
      delete opObj.uiAttribs.color;
    if (opObj.uiAttribs.comment === null)
      delete opObj.uiAttribs.comment;
    if (opObj.uiAttribs.title == this.#shortOpName || (this.uiAttribs.title || "").toLowerCase() == this.#shortOpName.toLowerCase())
      delete opObj.uiAttribs.title;
    opObj.portsIn = [];
    opObj.portsOut = [];
    for (let i = 0;i < this.portsIn.length; i++) {
      const s = this.portsIn[i].getSerialized();
      if (s)
        opObj.portsIn.push(s);
    }
    for (let i = 0;i < this.portsOut.length; i++) {
      const s = this.portsOut[i].getSerialized();
      if (s)
        opObj.portsOut.push(s);
    }
    if (opObj.portsIn.length == 0)
      delete opObj.portsIn;
    if (opObj.portsOut.length == 0)
      delete opObj.portsOut;
    cleanJson(opObj);
    return opObj;
  }
  getFirstOutPortByType(type) {
    for (let i = 0;i < this.portsOut.length; i++)
      if (this.portsOut[i].type == type)
        return this.portsOut[i];
  }
  getFirstInPortByType(type) {
    for (let i = 0;i < this.portsIn.length; i++)
      if (this.portsIn[i].type == type)
        return this.portsIn[i];
  }
  getPort(name, lowerCase = false) {
    return this.getPortByName(name, lowerCase);
  }
  getPortByName(name, lowerCase = false) {
    if (lowerCase) {
      for (let ipi = 0;ipi < this.portsIn.length; ipi++)
        if (this.portsIn[ipi].getName().toLowerCase() == name || this.portsIn[ipi].id.toLowerCase() == name)
          return this.portsIn[ipi];
      for (let ipo = 0;ipo < this.portsOut.length; ipo++)
        if (this.portsOut[ipo].getName().toLowerCase() == name || this.portsOut[ipo].id.toLowerCase() == name)
          return this.portsOut[ipo];
    } else {
      for (let ipi = 0;ipi < this.portsIn.length; ipi++)
        if (this.portsIn[ipi].getName() == name || this.portsIn[ipi].id == name)
          return this.portsIn[ipi];
      for (let ipo = 0;ipo < this.portsOut.length; ipo++)
        if (this.portsOut[ipo].getName() == name || this.portsOut[ipo].id == name)
          return this.portsOut[ipo];
    }
  }
  getPortById(id) {
    for (let ipi = 0;ipi < this.portsIn.length; ipi++)
      if (this.portsIn[ipi].id == id)
        return this.portsIn[ipi];
    for (let ipo = 0;ipo < this.portsOut.length; ipo++)
      if (this.portsOut[ipo].id == id)
        return this.portsOut[ipo];
  }
  updateAnims() {
    if (this.hasAnimPort)
      for (let i = 0;i < this.portsIn.length; i++)
        this.portsIn[i].updateAnim();
  }
  log() {
    this.#log.log(...arguments);
  }
  logError() {
    this.#log.error(...arguments);
  }
  logWarn() {
    this.#log.warn(...arguments);
  }
  logVerbose() {
    this.#log.verbose(...arguments);
  }
  error() {
    this.#log.error(...arguments);
  }
  warn() {
    this.#log.warn(...arguments);
  }
  verbose() {
    this.#log.verbose(...arguments);
  }
  cleanUp() {
    this.#disposeStackCopies();
    for (let i = 0;i < this.portsIn.length; i++)
      this.portsIn[i].setAnimated(false);
  }
  instanced(_triggerPort) {
    return false;
  }
  setStacked(stacked, updateCopies = true) {
    if (stacked == this.isStacked)
      return true;
    if (stacked) {
      if (this.hasAnimatedPorts() || !this.canHaveStackCopies())
        return false;
      this.attribs.stacked = true;
      this.#stackCopies = new Map;
      this.isStacked = true;
      if (updateCopies)
        this.updateStackCopies();
      if (!this.isStacked)
        return false;
    } else {
      delete this.attribs.stacked;
      this.#disposeStackCopies();
      this.isStacked = false;
    }
    this.emitEvent(Op.EVENT_STACKED_CHANGED, stacked);
    return true;
  }
  canHaveStackCopies() {
    if (!this.patchId)
      return true;
    return String(this.patchId.get()).indexOf("bp2sub_") == 0;
  }
  hasAnimatedPorts() {
    for (let i = 0;i < this.portsIn.length; i++)
      if (this.portsIn[i].isAnimated())
        return true;
    return false;
  }
  static isHeadStackKey(key) {
    return /^0(\/0)*$/.test(key);
  }
  updateStackCopies() {
    if (!this.isStacked)
      return;
    const keys = this.patch.getStackKeys(this);
    if (!keys || this.hasAnimatedPorts() || !this.canHaveStackCopies()) {
      this.setStacked(false);
      return;
    }
    const keep = new Set(keys);
    const remove = [];
    this.#stackCopies.forEach((copy, key) => {
      if (!keep.has(key))
        remove.push(key);
    });
    for (let i = 0;i < remove.length; i++)
      this.#disposeStackCopy(remove[i]);
    for (let i = 0;i < keys.length; i++)
      this.getStackCopy(keys[i]);
    this.emitEvent(Op.EVENT_STACK_COPIES_CHANGED, this.getNumStacks());
  }
  updateAreaStacks(depth = 0) {
    if (!this.attribs.areaId || depth > Op.MAX_STACK_DEPTH)
      return;
    const ops = this.patch.getOpsByArea(this.attribs.areaId);
    for (let i = 0;i < ops.length; i++) {
      if (ops[i] == this)
        continue;
      if (ops[i].isStacked)
        ops[i].updateStackCopies();
      if (ops[i].uiAttribs.allowStacking)
        ops[i].updateAreaStacks(depth + 1);
    }
  }
  findStackCopy(key) {
    if (!this.#stackCopies)
      return null;
    if (Op.isHeadStackKey(key))
      return this;
    return this.#stackCopies.get(key) || null;
  }
  getStackCopyKeys() {
    if (!this.#stackCopies)
      return [];
    return Array.from(this.#stackCopies.keys());
  }
  getNumStacks() {
    if (!this.#stackCopies)
      return 0;
    return this.#stackCopies.size + 1;
  }
  getStackCopy(key) {
    if (Op.isHeadStackKey(key))
      return this;
    let copy = this.#stackCopies.get(key);
    if (copy)
      return copy;
    copy = this.patch.createStackCopy(this);
    if (!copy)
      return null;
    copy.stackKey = key;
    copy.stackKeyIndices = key.split("/").map(Number);
    this.#stackCopies.set(key, copy);
    for (let i = 0;i < this.portsOut.length; i++) {
      const p = copy.getPortByName(this.portsOut[i].name);
      if (p)
        p.proxyPort = this.portsOut[i];
    }
    for (let i = 0;i < this.portsIn.length; i++) {
      const headPort = this.portsIn[i];
      if (headPort.type == Port.TYPE_FUNCTION)
        continue;
      const p = copy.getPortByName(headPort.name);
      if (p)
        p.set(this.#getStackInputValue(headPort, key, headPort.value));
    }
    if (copy.onLoaded)
      copy.onLoaded();
    for (let i = 0;i < copy.portsOut.length; i++) {
      const p = copy.portsOut[i];
      if (p.proxyPort && p.type != Port.TYPE_FUNCTION && p.value !== null && p.value !== undefined)
        p.forwardToProxy();
    }
    return copy;
  }
  #getStackInputValue(headPort, key, v) {
    if (headPort.links.length == 0)
      return v;
    const outPort = headPort.links[0].getOtherPort(headPort);
    if (!outPort || !outPort.op.isStacked)
      return v;
    const upstream = outPort.op.findStackCopy(key);
    if (!upstream)
      return v;
    const p = upstream.getPortByName(outPort.name);
    if (!p)
      return v;
    return p.value;
  }
  getStackCopyPort(headPort) {
    const copy = this.findStackCopy(this.patch.getLoopKey());
    if (!copy)
      return null;
    return copy.getPortByName(headPort.name);
  }
  routeStackedValue(headPort, v) {
    const patch = this.patch;
    if (!patch.isInLoop()) {
      this.#stackCopies.forEach((copy, key) => {
        const p = copy.getPortByName(headPort.name);
        if (p)
          p.set(this.#getStackInputValue(headPort, key, v));
      });
      return false;
    }
    if (patch.isHeadLoopKey())
      return false;
    const p = this.getStackCopyPort(headPort);
    if (p)
      p.set(v);
    return true;
  }
  routeStackedTrigger(headPort, name) {
    const patch = this.patch;
    if (!patch.isInLoop()) {
      this.#stackCopies.forEach((copy) => {
        const p = copy.getPortByName(headPort.name);
        if (p)
          p._onTriggered(name);
      });
      return false;
    }
    if (patch.isHeadLoopKey())
      return false;
    const p = this.getStackCopyPort(headPort);
    if (p)
      p._onTriggered(name);
    return true;
  }
  #disposeStackCopy(key) {
    const copy = this.#stackCopies.get(key);
    if (!copy)
      return;
    copy.emitEvent("delete", copy);
    if (copy.onDelete)
      copy.onDelete();
    copy.cleanUp();
    this.patch.removeOnAnimFrame(copy);
    this.#stackCopies.delete(key);
  }
  resendStackOutputs() {
    for (let i = 0;i < this.portsOut.length; i++) {
      const p = this.portsOut[i];
      if (p.type == Port.TYPE_FUNCTION || p.value === null || p.value === undefined)
        continue;
      if (p.proxyPort)
        p.forwardToProxy();
      else
        for (let j = 0;j < p.links.length; j++)
          p.links[j].setValue();
    }
  }
  #disposeStackCopies() {
    if (!this.#stackCopies)
      return;
    const keys = Array.from(this.#stackCopies.keys());
    for (let i = 0;i < keys.length; i++)
      this.#disposeStackCopy(keys[i]);
    this.emitEvent(Op.EVENT_STACK_COPIES_CHANGED, 0);
  }
  hasUiError(id) {
    return this.uiErrors.hasOwnProperty(id) && this.uiErrors[id];
  }
  setUiError(_id, _txt, _level = 2, _options = {}) {
    if (_level >= 3)
      showUiErrors(this, _id, _txt, _level, _options);
  }
  setEnabled(b) {
    this.enabled = b;
    this.emitEvent("onEnabledChange", b);
  }
  setPortGroup(name, ports) {
    for (let i = 0;i < ports.length; i++) {
      if (ports[i])
        if (ports[i].setUiAttribs)
          ports[i].setUiAttribs({ group: name });
        else
          this.#log.error("setPortGroup: invalid port!");
    }
  }
  setUiAxisPorts(px, py, pz) {
    if (px)
      px.setUiAttribs({ axis: "X" });
    if (py)
      py.setUiAttribs({ axis: "Y" });
    if (pz)
      pz.setUiAttribs({ axis: "Z" });
  }
  removePort(port) {
    for (let ipi = 0;ipi < this.portsIn.length; ipi++) {
      if (this.portsIn[ipi] == port) {
        this.portsIn.splice(ipi, 1);
        this.emitEvent(Op.EVENT_UIATTR_CHANGE, {});
        this.emitEvent(Op.EVENT_PORT_REMOVED, {});
        return;
      }
    }
    for (let ipi = 0;ipi < this.portsOut.length; ipi++) {
      if (this.portsOut[ipi] == port) {
        this.portsOut.splice(ipi, 1);
        this.emitEvent(Op.EVENT_UIATTR_CHANGE, {});
        this.emitEvent(Op.EVENT_PORT_REMOVED, {});
        return;
      }
    }
  }
  toWorkNeedsParent(parentOpName) {
    this.linkTimeRules.needsParentOp = parentOpName;
  }
  toWorkShouldNotBeChild(parentOpName, type) {
    if (!this.patch.isEditorMode())
      return;
    this.linkTimeRules.forbiddenParent = parentOpName;
    if (type != null)
      this.linkTimeRules.forbiddenParentType = type;
  }
  toWorkPortsNeedsString() {
    if (!this.patch.isEditorMode())
      return;
    for (let i = 0;i < arguments.length; i++)
      if (this.linkTimeRules.needsStringToWork.indexOf(arguments[i]) == -1)
        this.linkTimeRules.needsStringToWork.push(arguments[i]);
  }
  toWorkPortsNeedToBeLinked() {
    if (!this.patch.isEditorMode())
      return;
    for (let i = 0;i < arguments.length; i++)
      if (this.linkTimeRules.needsLinkedToWork.indexOf(arguments[i]) == -1)
        this.linkTimeRules.needsLinkedToWork.push(arguments[i]);
  }
  toWorkPortsNeedToBeLinkedReset() {
    if (!this.patch.isEditorMode())
      return;
    this.linkTimeRules.needsLinkedToWork.length = 0;
    if (this.checkLinkTimeWarnings)
      this.checkLinkTimeWarnings();
  }
  initVarPorts() {
    for (let i = 0;i < this.portsIn.length; i++)
      if (this.portsIn[i].getVariableName())
        this.portsIn[i].setVariable(this.portsIn[i].getVariableName());
  }
  checkLinkTimeWarnings() {}
  _checkLinksNeededToWork() {}
  refreshParams() {
    if (this.patch && this.patch.isEditorMode() && this.isCurrentUiOp())
      Patch.getGui().opParams.show(this);
  }
  isCurrentUiOp() {
    if (this.patch.isEditorMode())
      return Patch.getGui().patchView.isCurrentOp(this);
  }
  checkGraphicsApi(api = 1) {
    if (this.patch.isEditorMode()) {
      if (this.patch.cg && this.patch.cg.gApi != api)
        this.setUiError("wronggapi", "Wrong graphics API", 2);
    }
  }
  newPort(op, name, type, uiAttribs) {
    return new CABLES.Port(op, name, type, uiAttribs);
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/utils.js
extendJs();
function float32Concat(first, second) {
  if (!(first instanceof Float32Array))
    first = new Float32Array(first);
  if (!(second instanceof Float32Array))
    second = new Float32Array(second);
  const result = new Float32Array(first.length + second.length);
  result.set(first);
  result.set(second, first.length);
  return result;
}
var getShortOpName = function(fullname) {
  let name = fullname.split(".")[fullname.split(".").length - 1];
  if (name.includes(Op.OP_VERSION_PREFIX)) {
    const n = name.split(Op.OP_VERSION_PREFIX)[1];
    name = name.substring(0, name.length - (Op.OP_VERSION_PREFIX + n).length);
  }
  return name;
};
var shuffleArray = function(array) {
  for (let i = array.length - 1;i > 0; i--) {
    const j = Math.floor(Math.seededRandom() * (i + 1));
    const temp = array[i];
    array[i] = array[j];
    array[j] = temp;
  }
  return array;
};
var _shortIds = {};
var shortId = function() {
  let str = Math.random().toString(36).substr(2, 9);
  if (_shortIds.hasOwnProperty(str))
    str = shortId();
  _shortIds[str] = true;
  return str;
};
var uuid = helper_default.uuid;
var generateUUID = uuid;
var isNumeric = helper_default.isNumeric;
function cleanJson(obj) {
  for (const i in obj) {
    if (obj[i] && typeof obj[i] === "object" && obj[i].constructor === Object)
      obj[i] = cleanJson(obj[i]);
    if (obj[i] === null || obj[i] === undefined)
      delete obj[i];
    else if (Array.isArray(obj[i]) && obj[i].length == 0)
      delete obj[i];
  }
  return obj;
}
var hashString = function(str, prefix = "id") {
  let hash = 0;
  if (str.length > 0) {
    for (let i = 0;i < str.length; i++) {
      let character = str.charCodeAt(i);
      hash = (hash << 5) - hash + character;
      hash &= hash;
    }
  }
  return prefix + "" + hash;
};
var simpleIdCounter = 0;
var simpleId = function() {
  simpleIdCounter++;
  return simpleIdCounter;
};
var smoothStep = function(perc) {
  const x = Math.max(0, Math.min(1, (perc - 0) / (1 - 0)));
  perc = x * x * (3 - 2 * x);
  return perc;
};
var smootherStep = function(perc) {
  const x = Math.max(0, Math.min(1, (perc - 0) / (1 - 0)));
  perc = x * x * x * (x * (x * 6 - 15) + 10);
  return perc;
};
var clamp = function(value, min, max) {
  return Math.min(Math.max(value, min), max);
};
var map = function(x, _oldMin, _oldMax, _newMin, _newMax, _easing = 0, clampval = true) {
  if (clampval) {
    if (x >= _oldMax)
      return _newMax;
    if (x <= _oldMin)
      return _newMin;
  }
  let reverseInput = false;
  const oldMin = Math.min(_oldMin, _oldMax);
  const oldMax = Math.max(_oldMin, _oldMax);
  if (oldMin != _oldMin)
    reverseInput = true;
  let reverseOutput = false;
  const newMin = Math.min(_newMin, _newMax);
  const newMax = Math.max(_newMin, _newMax);
  if (newMin != _newMin)
    reverseOutput = true;
  let portion = 0;
  let r = 0;
  if (reverseInput)
    portion = (oldMax - x) * (newMax - newMin) / (oldMax - oldMin);
  else
    portion = (x - oldMin) * (newMax - newMin) / (oldMax - oldMin);
  if (reverseOutput)
    r = newMax - portion;
  else
    r = portion + newMin;
  if (!_easing)
    return r;
  if (_easing == 1) {
    x = Math.max(0, Math.min(1, (r - _newMin) / (_newMax - _newMin)));
    return _newMin + x * x * (3 - 2 * x) * (_newMax - _newMin);
  }
  if (_easing == 2) {
    x = Math.max(0, Math.min(1, (r - _newMin) / (_newMax - _newMin)));
    return _newMin + x * x * x * (x * (x * 6 - 15) + 10) * (_newMax - _newMin);
  }
  return r;
};
var cacheBust = function(url = "") {
  if (!url)
    return "";
  if (url.startsWith("data:") || url.startsWith("blob:"))
    return url;
  if (url.includes("?"))
    url += "&";
  else
    url += "?";
  return url + "cache=" + CABLES.uuid();
};
var copyArray = function(src, dst) {
  if (!src)
    return null;
  dst = dst || [];
  dst.length = src.length;
  for (let i = 0;i < src.length; i++)
    dst[i] = src[i];
  return dst;
};
var basename = function(url) {
  let name = CABLES.filename(url);
  const parts2 = name.split(".");
  name = parts2[0];
  return name;
};
var logStack = function() {
  console.log("logstack", new Error().stack);
};
var filename = function(url) {
  let name = "";
  if (!url)
    return "";
  if (url.startsWith("data:") && url.includes(":")) {
    const parts = url.split(",");
    return parts[0];
  }
  let parts = (url + "").split("/");
  if (parts.length > 0) {
    const str = parts[parts.length - 1];
    let parts2 = str.split("?");
    name = parts2[0];
  }
  return name || "";
};
function ajax(url, cb, method = "GET", post = null, contenttype = "application/x-www-form-urlencoded", jsonP = false, headers = {}, options = {}) {
  const requestOptions = {
    url,
    cb,
    method,
    data: post,
    contenttype,
    sync: false,
    jsonP,
    headers
  };
  if (options && options.credentials)
    requestOptions.credentials = options.credentials;
  request(requestOptions);
}
function request(options) {
  if (!options.hasOwnProperty("asynch"))
    options.asynch = true;
  let xhr;
  try {
    xhr = new XMLHttpRequest;
  } catch (e) {}
  xhr.onreadystatechange = function() {
    if (xhr.readyState != 4)
      return;
    if (options.cb) {
      if (xhr.status == 200 || xhr.status == 0)
        options.cb(false, xhr.responseText, xhr);
      else
        options.cb(true, xhr.responseText, xhr);
    }
  };
  try {
    xhr.open(options.method ? options.method.toUpperCase() : "GET", options.url, !options.sync);
  } catch (e) {
    if (options.cb && e)
      options.cb(true, e.msg, xhr);
  }
  if (typeof options.headers === "object") {
    if (options.headers) {
      const keys = Object.keys(options.headers);
      for (let i = 0;i < keys.length; i++) {
        const name = keys[i];
        const value = options.headers[name];
        xhr.setRequestHeader(name, value);
      }
    }
  }
  if (options.credentials && options.credentials !== "omit") {
    xhr.withCredentials = true;
  }
  try {
    if (!options.post && !options.data) {
      xhr.send();
    } else {
      xhr.setRequestHeader("Content-type", options.contenttype ? options.contenttype : "application/x-www-form-urlencoded");
      xhr.send(options.data || options.post);
    }
  } catch (e) {
    if (options.cb)
      options.cb(true, e.msg, xhr);
  }
}
var logErrorConsole = function(initiator) {
  CABLES.errorConsole = CABLES.errorConsole || { log: [] };
  CABLES.errorConsole.log.push({ initiator, arguments });
  if (!CABLES.errorConsole.ele) {
    const ele = document.createElement("div");
    ele.id = "cablesErrorConsole";
    ele.style.width = "90%";
    ele.style.height = "300px";
    ele.style.zIndex = "9999999";
    ele.style.display = "inline-block";
    ele.style.position = "absolute";
    ele.style.padding = "10px";
    ele.style.fontFamily = "monospace";
    ele.style.color = "red";
    ele.style.backgroundColor = "#200";
    CABLES.errorConsole.ele = ele;
    document.body.appendChild(ele);
  }
  let logHtml = "ERROR<br/>for more info, open your browsers dev tools console (Ctrl+Shift+I or Command+Alt+I)<br/>";
  for (let l = 0;l < CABLES.errorConsole.log.length; l++) {
    logHtml += CABLES.errorConsole.log[l].initiator + " ";
    for (let i = 1;i < CABLES.errorConsole.log[l].arguments.length; i++) {
      if (i > 2)
        logHtml += ", ";
      let arg = CABLES.errorConsole.log[l].arguments[i];
      if (arg.constructor.name.indexOf("Error") > -1 || arg.constructor.name.indexOf("error") > -1) {
        let txt = "Uncaught ErrorEvent ";
        if (arg.message)
          txt += " message: " + arg.message;
        logHtml += txt;
      } else if (typeof arg == "string")
        logHtml += arg;
      else if (typeof arg == "number")
        logHtml += String(arg) + " ";
    }
    logHtml += "<br/>";
  }
  CABLES.errorConsole.ele.innerHTML = logHtml;
};
function uniqueArray(arr) {
  const u = {}, a = [];
  for (let i = 0, l = arr.length;i < l; ++i) {
    if (!u.hasOwnProperty(arr[i])) {
      a.push(arr[i]);
      u[arr[i]] = 1;
    }
  }
  return a;
}
var htmlEscapes = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;"
};
var reUnescapedHtml = /[&<>"']/g;
var reHasUnescapedHtml = RegExp(reUnescapedHtml.source);
var escapeHTML = function(string) {
  return string && reHasUnescapedHtml.test(string) ? string.replace(reUnescapedHtml, function(chr) {
    return htmlEscapes[chr];
  }) : string || "";
};
function idleCallbackSoon(idleTo, cb) {
  if (idleTo)
    clearTimeout(idleTo);
  const idleToNew = setTimeout(() => {
    cb();
  }, 30);
  return idleToNew;
}
function idleCallback(cb) {
  const idleToNew = setTimeout(() => {
    cb();
  }, 30);
}
function cloneObject(o) {
  try {
    return structuredClone(o);
  } catch (e) {
    return JSON.parse(JSON.stringify(o));
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/embedding.js
var EMBED = {};
EMBED.addPatch = function(_element, options) {
  let el = _element;
  let id = generateUUID();
  if (typeof _element == "string") {
    id = _element;
    el = document.getElementById(id);
    if (!el) {
      console.error(id + " Container Element not found!");
      return;
    }
  }
  const canvEl = document.createElement("canvas");
  canvEl.id = "glcanvas_" + id;
  canvEl.width = el.clientWidth;
  canvEl.height = el.clientHeight;
  window.addEventListener("resize", function() {
    this.height = el.clientHeight;
    this.width = el.clientWidth;
  }.bind(canvEl));
  el.appendChild(canvEl);
  options = options || {};
  options.glCanvasId = canvEl.id;
  if (!options.onError) {
    options.onError = function(err) {
      console.error(err);
    };
  }
  CABLES.patch = new Patch(options);
  return canvEl;
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/core_op_profiler.js
class OpProfiler {
  constructor(patch) {
    this.startFrame = patch.getFrameNum();
    this.items = {};
    this.currentId = null;
    this.currentStart = 0;
    this._patch = patch;
  }
  getItems() {
    return this.items;
  }
  clear() {
    this.currentStart = performance.now();
    if (this.paused)
      return;
    this.items = {};
  }
  togglePause() {
    this.paused = !this.paused;
    if (!this.paused) {
      this.items = {};
      this.currentStart = performance.now();
    }
  }
  add(type, object) {
    if (this.paused)
      return;
    if (this.currentId !== null) {
      if (!object || object.id != this.currentId) {
        const item = this.items[this.currentId];
        if (item) {
          item.timeUsed += performance.now() - this.currentStart;
          item._timePsCount++;
          item._timePsMs += performance.now() - this.currentStart;
          if (item._timePsStart == 0 || performance.now() > item._timePsStart + 1000) {
            item.timePsMs = item._timePsMs;
            item.timePsMsAvg = item._timePsMs / item._timePsCount;
            item.timePsCount = item._timePsCount;
            item._timePsCount = 0;
            item._timePsMs = 0;
            item._timePsStart = performance.now();
          }
          if (!item.peakTime || now() - item.peakTime > 5000) {
            item.peak = 0;
            item.peakTime = now();
          }
          item.peak = Math.max(item.peak, performance.now() - this.currentStart);
        }
      }
    }
    if (object !== null) {
      if (!this.items[object.id]) {
        this.items[object.id] = {
          numTriggers: 0,
          timeUsed: 0,
          timeUsedFrame: 0,
          timePsMsAvg: 0,
          timePsMs: 0,
          _timePsCount: 0,
          _timePsMs: 0,
          _timePsStart: performance.now()
        };
      }
      if (this.items[object.id].lastFrame != this._patch.getFrameNum())
        this.items[object.id].numTriggers = 0;
      this.items[object.id].lastFrame = this._patch.getFrameNum();
      this.items[object.id].numTriggers++;
      this.items[object.id].opid = object.op.id;
      this.items[object.id].title = object.op.name + "." + object.name;
      this.items[object.id].subPatch = object.op.uiAttribs.subPatch;
      this.currentId = object.id;
      this.currentStart = performance.now();
    } else {
      this.currentId = null;
    }
  }
  print() {
    for (const i in this.items) {
      console.log(this.items[i].title + ": " + this.items[i].numTriggers + " / " + this.items[i].timeUsed);
    }
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/sessionvar.js
var Variable = function() {
  let value = null;
  const changedCallbacks = [];
  this.onChanged = function(f) {
    changedCallbacks.push(f);
  };
  this.getValue = function() {
    return value;
  };
  this.setValue = function(v) {
    value = v;
    this.emitChanged();
  };
  this.emitChanged = function() {
    for (let i = 0;i < changedCallbacks.length; i++) {
      changedCallbacks[i]();
    }
  };
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/constants.js
var CONSTANTS = {
  ANIM: {
    EASINGS: Anim.EASINGNAMES,
    EASING_LINEAR: 0,
    EASING_ABSOLUTE: 1,
    EASING_SMOOTHSTEP: 2,
    EASING_SMOOTHERSTEP: 3,
    EASING_CUBICSPLINE: 4,
    EASING_CUBIC_IN: 5,
    EASING_CUBIC_OUT: 6,
    EASING_CUBIC_INOUT: 7,
    EASING_EXPO_IN: 8,
    EASING_EXPO_OUT: 9,
    EASING_EXPO_INOUT: 10,
    EASING_SIN_IN: 11,
    EASING_SIN_OUT: 12,
    EASING_SIN_INOUT: 13,
    EASING_BACK_IN: 14,
    EASING_BACK_OUT: 15,
    EASING_BACK_INOUT: 16,
    EASING_ELASTIC_IN: 17,
    EASING_ELASTIC_OUT: 18,
    EASING_BOUNCE_IN: 19,
    EASING_BOUNCE_OUT: 21,
    EASING_QUART_IN: 22,
    EASING_QUART_OUT: 23,
    EASING_QUART_INOUT: 24,
    EASING_QUINT_IN: 25,
    EASING_QUINT_OUT: 26,
    EASING_QUINT_INOUT: 27,
    EASING_CLIP: 28
  },
  OP: {
    OP_PORT_TYPE_VALUE: 0,
    OP_PORT_TYPE_NUMBER: 0,
    OP_PORT_TYPE_FUNCTION: 1,
    OP_PORT_TYPE_TRIGGER: 1,
    OP_PORT_TYPE_OBJECT: 2,
    OP_PORT_TYPE_TEXTURE: 2,
    OP_PORT_TYPE_ARRAY: 3,
    OP_PORT_TYPE_DYNAMIC: 4,
    OP_PORT_TYPE_STRING: 5,
    OP_VERSION_PREFIX: "_v"
  },
  PORT: {
    PORT_DIR_IN: 0,
    PORT_DIR_OUT: 1
  }
};

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/stack.js
class Stack {
  #arr = [];
  constructor(name = "unknown", firstItem) {
    this.name = name;
    if (firstItem)
      this.push(firstItem);
  }
  push(a) {
    this.#arr.push(a);
  }
  pop() {
    return this.#arr.pop();
  }
  clear() {
    this.#arr.length = 0;
    return this;
  }
  current() {
    return this.#arr[this.#arr.length - 1];
  }
  array() {
    return this.#arr;
  }
  get length() {
    return this.#arr.length;
  }
  checkEmpty() {
    if (this.#arr.length != 0)
      console.warn(this.name + " should be empty but isnt!");
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/memprofiler.js
class MemProfiler {
  items = {};
  usageCpu = 0;
  usageGpu = 0;
  constructor() {
    if (CABLES.UI)
      setInterval(() => {
        let sum = 0;
        let sumGpu = 0;
        let count = 0;
        for (const i in this.items) {
          sumGpu += this.items[i].sizeGpu;
          sum += this.items[i].size;
          count++;
        }
        this.usageCpu = sum;
        this.usageGpu = sumGpu;
      }, 2000);
  }
  getUsage() {
    return this.usageCpu;
  }
  getUsageGpu() {
    return this.usageGpu;
  }
  add(item) {
    this.items[item.id] = item;
  }
  remove(item) {
    delete this.items[item.id];
  }
}

class MemProfilerItem {
  id = CABLES.uuid();
  name = "";
  type = "";
  size = 0;
  category = 0;
  data = {};
  constructor(name, type, size, data) {
    this.name = name, this.type = type;
    this.size = size || 0;
    this.sizeGpu = 0;
    this.data = data;
    CABLES.memProfiler.add(this);
  }
  dispose() {
    this.size = 0;
    CABLES.memProfiler.remove(this);
  }
  setSize(s) {
    this.size = s;
  }
  setSizeGpu(s) {
    this.sizeGpu = s;
  }
}

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables/src/core/index.js
CABLES = CABLES || {};
CABLES = {
  ...CABLES,
  ...CONSTANTS.OP,
  ...CONSTANTS.PACO,
  ...CONSTANTS.ANIM
};
CABLES.EMBED = EMBED;
CABLES.Link = Link;
CABLES.Port = Port;
CABLES.Op = Op;
CABLES.Profiler = OpProfiler;
CABLES.Patch = Patch;
CABLES.Timer = Timer;
CABLES.LoadingStatus = LoadingStatus;
CABLES.now = now;
CABLES.internalNow = internalNow;
CABLES.Anim = Anim;
CABLES.AnimKey = AnimKey;
CABLES.RenderLoop = RenderLoop;
CABLES.idleCallbackSoon = idleCallbackSoon;
CABLES.idleCallback = idleCallback;
CABLES.cloneObject = cloneObject;
CABLES.shortId = shortId;
CABLES.uuid = uuid;
CABLES.getShortOpName = getShortOpName;
CABLES.simpleId = simpleId;
CABLES.clamp = clamp;
CABLES.map = map;
CABLES.generateUUID = generateUUID;
CABLES.prefixedHash = hashString;
CABLES.smoothStep = smoothStep;
CABLES.smootherStep = smootherStep;
CABLES.copyArray = copyArray;
CABLES.basename = basename;
CABLES.logStack = logStack;
CABLES.filename = filename;
CABLES.ajax = ajax;
CABLES.cacheBust = cacheBust;
CABLES.shuffleArray = shuffleArray;
CABLES.Variable = Variable;
CABLES.logErrorConsole = logErrorConsole;
CABLES.isNumeric = isNumeric;
CABLES.uniqueArray = uniqueArray;
CABLES.Stack = Stack;
CABLES.OPS = [];
CABLES.utils = exports_utils;
CABLES.CONSTANTS = CONSTANTS;
CABLES.SHARED = {};
CABLES.SHARED.Events = Events;
CABLES.SHARED.Logger = Logger;
CABLES.showUiErrors = showUiErrors;
CABLES.memProfiler = new MemProfiler;
CABLES.MemProfilerItem = MemProfilerItem;
var core_default = CABLES;
if (!function() {
  return !this;
}())
  console.warn("not in strict mode: index core");

// ../../../.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/0f8468bd-11e7-470a-80bd-f7ea9b22bce9/scratch/cables-src/cables-bundle-entry.mjs
var g = globalThis;
if (!g.CABLES)
  g.CABLES = {};
if (!g.CABLES.OPS)
  g.CABLES.OPS = {};
if (!g.window)
  g.window = g;
if (!g.document) {
  g.document = {
    createElement: () => ({ style: {}, getContext: () => null, addEventListener: () => {}, removeEventListener: () => {} }),
    getElementById: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
    body: { appendChild: () => {} }
  };
}
if (typeof g.performance === "undefined") {
  g.performance = { now: () => Date.now() };
}
var CABLES2 = g.CABLES;
var cables_bundle_entry_default = core_default;
export {
  Anim,
  AnimKey,
  CABLES2 as CABLES,
  CONSTANTS,
  EMBED,
  Link,
  LoadingStatus,
  MemProfilerItem,
  Op,
  OpProfiler,
  Patch,
  PatchVariable,
  PerfProfiler,
  Port,
  RenderLoop,
  Stack,
  Timer,
  cables_bundle_entry_default as default,
  now,
  exports_utils as utils
};
