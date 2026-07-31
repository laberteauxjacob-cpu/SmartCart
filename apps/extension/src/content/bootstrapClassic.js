/* global chrome, __SMARTCART_EXTENSION_BUILD_IDENTITY__, location, URL */

(function smartCartContentBootstrap() {
  var BUILD_IDENTITY =
    typeof __SMARTCART_EXTENSION_BUILD_IDENTITY__ === "undefined"
      ? {
          commit: "unknown",
          buildTime: "unknown",
          extensionVersion: "unknown",
          buildMode: "unknown"
        }
      : __SMARTCART_EXTENSION_BUILD_IDENTITY__;

  var GLOBAL_KEY = "__SMARTCART_CONTENT_SCRIPT__";
  var RUNTIME_KEY = "__SMARTCART_CONTENT_RUNTIME__";
  var runtimeGlobal = globalThis;
  var state = runtimeGlobal[GLOBAL_KEY];

  if (!state) {
    state = {
      initialized: false,
      listenerRegistered: false,
      buildIdentity: sanitizeBuildIdentity(BUILD_IDENTITY),
      documentId: makeDocumentId(),
      currentUrl: sanitizeWalmartUrl(location.href),
      pageType: inferPageType(location.href),
      bootstrapStatus: "ready",
      bootstrapErrorCode: null,
      runtimeStatus: "not_loaded",
      runtimeErrorCode: null,
      initializedAt: new Date().toISOString(),
      listener: null
    };
    runtimeGlobal[GLOBAL_KEY] = state;
  } else {
    state.buildIdentity = sanitizeBuildIdentity(BUILD_IDENTITY);
    updateLocationFields(state);
  }

  if (
    !state.listenerRegistered &&
    typeof chrome !== "undefined" &&
    chrome.runtime &&
    chrome.runtime.onMessage
  ) {
    state.listener = function smartCartContentMessageListener(message, sender, sendResponse) {
      void sender;
      Promise.resolve()
        .then(function () {
          return handleMessage(message);
        })
        .then(function (response) {
          sendResponse(response);
        })
        .catch(function (error) {
          sendResponse({
            error: "SmartCart content connector failed.",
            code: "CONTENT_SCRIPT_RUNTIME_ERROR",
            diagnostic: sanitizeErrorMessage(error)
          });
        });
      return true;
    };
    chrome.runtime.onMessage.addListener(state.listener);
    state.listenerRegistered = true;
    state.initialized = true;
    state.bootstrapStatus = "ready";
  }

  function handleMessage(message) {
    updateLocationFields(state);
    if (message && message.type === "SMARTCART_PING") {
      return makePingResponse();
    }
    if (message && message.type === "SMARTCART_INITIALIZE_RUNTIME") {
      return initializeRuntime();
    }
    if (!isRuntimeReady()) {
      return {
        error: "SmartCart connected to Walmart, but its page reader could not start.",
        code: "RUNTIME_INITIALIZATION_FAILED",
        bootstrapStatus: state.bootstrapStatus,
        runtimeStatus: state.runtimeStatus,
        runtimeErrorCode: state.runtimeErrorCode
      };
    }
    return runtimeGlobal[RUNTIME_KEY].handleSmartCartContentMessage(message, state.documentId);
  }

  function initializeRuntime() {
    if (!runtimeGlobal[RUNTIME_KEY]) {
      state.runtimeStatus = "failed";
      state.runtimeErrorCode = "RUNTIME_SCRIPT_MISSING";
      return {
        error: "SmartCart connected to Walmart, but its page reader could not start.",
        code: "RUNTIME_INITIALIZATION_FAILED",
        runtimeStatus: state.runtimeStatus,
        runtimeErrorCode: state.runtimeErrorCode
      };
    }
    if (isRuntimeReady()) {
      updateRuntimeBuildIdentity();
      return { ok: true, runtimeStatus: "ready", documentId: state.documentId };
    }
    state.runtimeStatus = "loading";
    state.runtimeErrorCode = null;
    return Promise.resolve()
      .then(function () {
        return runtimeGlobal[RUNTIME_KEY].startSmartCartContentRuntime(state.documentId);
      })
      .then(function () {
        state.runtimeStatus = "ready";
        state.runtimeErrorCode = null;
        updateRuntimeBuildIdentity();
        return { ok: true, runtimeStatus: "ready", documentId: state.documentId };
      })
      .catch(function (error) {
        state.runtimeStatus = "failed";
        state.runtimeErrorCode = "RUNTIME_INITIALIZATION_FAILED";
        return {
          error: "SmartCart connected to Walmart, but its page reader could not start.",
          code: "RUNTIME_INITIALIZATION_FAILED",
          runtimeStatus: state.runtimeStatus,
          runtimeErrorCode: state.runtimeErrorCode,
          diagnostic: sanitizeErrorMessage(error)
        };
      });
  }

  function makePingResponse() {
    updateLocationFields(state);
    updateRuntimeBuildIdentity();
    return {
      type: "SMARTCART_PING_RESPONSE",
      ready: isRuntimeReady(),
      extensionCommit: sanitizeBuildField(state.buildIdentity.commit),
      extensionVersion: sanitizeBuildField(state.buildIdentity.extensionVersion),
      buildIdentity: sanitizeBuildIdentity(state.buildIdentity),
      bootstrapBuildIdentity: sanitizeBuildIdentity(BUILD_IDENTITY),
      runtimeBuildIdentity: state.runtimeBuildIdentity ? sanitizeBuildIdentity(state.runtimeBuildIdentity) : null,
      documentId: state.documentId,
      currentUrl: state.currentUrl,
      pageType: getPageType(),
      bootstrapStatus: state.bootstrapStatus,
      bootstrapErrorCode: state.bootstrapErrorCode,
      runtimeStatus: state.runtimeStatus,
      runtimeErrorCode: state.runtimeErrorCode,
      initialized: state.initialized,
      listenerRegistered: state.listenerRegistered,
      initializedAt: state.initializedAt
    };
  }

  function isRuntimeReady() {
    return Boolean(
      runtimeGlobal[RUNTIME_KEY] &&
        state.runtimeStatus === "ready" &&
        typeof runtimeGlobal[RUNTIME_KEY].handleSmartCartContentMessage === "function"
    );
  }

  function updateRuntimeBuildIdentity() {
    if (runtimeGlobal[RUNTIME_KEY] && runtimeGlobal[RUNTIME_KEY].buildIdentity) {
      state.runtimeBuildIdentity = sanitizeBuildIdentity(runtimeGlobal[RUNTIME_KEY].buildIdentity);
    }
  }

  function getPageType() {
    if (isRuntimeReady() && typeof runtimeGlobal[RUNTIME_KEY].getSmartCartPageType === "function") {
      try {
        return runtimeGlobal[RUNTIME_KEY].getSmartCartPageType();
      } catch {
        return state.pageType;
      }
    }
    return state.pageType;
  }

  function updateLocationFields(targetState) {
    targetState.currentUrl = sanitizeWalmartUrl(location.href);
    targetState.pageType = inferPageType(location.href);
  }

  function sanitizeWalmartUrl(rawUrl) {
    try {
      var url = new URL(rawUrl);
      if (url.protocol !== "https:" || !isWalmartHostname(url.hostname)) {
        return null;
      }
      url.hostname = "www.walmart.com";
      url.search = "";
      url.hash = "";
      return url.toString();
    } catch {
      return null;
    }
  }

  function inferPageType(rawUrl) {
    try {
      var url = new URL(rawUrl);
      if (url.protocol !== "https:" || !isWalmartHostname(url.hostname)) {
        return "unknown";
      }
      if (url.pathname.indexOf("/account/login") >= 0) {
        return "login";
      }
      if (url.pathname.indexOf("/cart") === 0) {
        return "cart";
      }
      if (url.pathname.indexOf("/search") >= 0) {
        return "search";
      }
      if (url.pathname.indexOf("/ip/") >= 0) {
        return "product";
      }
      if (url.pathname === "/") {
        return "home";
      }
    } catch {
      return "unknown";
    }
    return "unknown";
  }

  function isWalmartHostname(hostname) {
    return hostname === "www.walmart.com" || hostname === "walmart.com";
  }

  function makeDocumentId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  function sanitizeBuildIdentity(identity) {
    return {
      commit: sanitizeBuildField(identity && identity.commit),
      buildTime: sanitizeBuildField(identity && identity.buildTime),
      extensionVersion: sanitizeBuildField(identity && identity.extensionVersion),
      buildMode: sanitizeBuildField(identity && identity.buildMode)
    };
  }

  function sanitizeBuildField(value) {
    if (typeof value !== "string") {
      return "unknown";
    }
    return value.replace(/[^A-Za-z0-9:_.+\-TZ]/g, "").slice(0, 80) || "unknown";
  }

  function sanitizeErrorMessage(error) {
    return error && typeof error.message === "string" ? sanitizeBuildField(error.message) : "unknown";
  }
})();
