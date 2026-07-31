import {
  getSmartCartContentReadyStatus,
  getSmartCartPageType,
  handleSmartCartContentMessage,
  startSmartCartContentRuntime
} from "./runtime.js";

declare global {
  var __SMARTCART_CONTENT_RUNTIME__:
    | {
        startSmartCartContentRuntime: typeof startSmartCartContentRuntime;
        handleSmartCartContentMessage: typeof handleSmartCartContentMessage;
        getSmartCartContentReadyStatus: typeof getSmartCartContentReadyStatus;
        getSmartCartPageType: typeof getSmartCartPageType;
      }
    | undefined;
}

globalThis.__SMARTCART_CONTENT_RUNTIME__ = {
  startSmartCartContentRuntime,
  handleSmartCartContentMessage,
  getSmartCartContentReadyStatus,
  getSmartCartPageType
};
