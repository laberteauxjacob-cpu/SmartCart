import {
  getSmartCartContentReadyStatus,
  getSmartCartPageType,
  handleSmartCartContentMessage,
  startSmartCartContentRuntime
} from "./runtime.js";
import { EXTENSION_BUILD_IDENTITY, type SmartCartBuildIdentity } from "../buildIdentity.js";

declare global {
  var __SMARTCART_CONTENT_RUNTIME__:
    | {
        startSmartCartContentRuntime: typeof startSmartCartContentRuntime;
        handleSmartCartContentMessage: typeof handleSmartCartContentMessage;
        getSmartCartContentReadyStatus: typeof getSmartCartContentReadyStatus;
        getSmartCartPageType: typeof getSmartCartPageType;
        buildIdentity: SmartCartBuildIdentity;
      }
    | undefined;
}

globalThis.__SMARTCART_CONTENT_RUNTIME__ = {
  startSmartCartContentRuntime,
  handleSmartCartContentMessage,
  getSmartCartContentReadyStatus,
  getSmartCartPageType,
  buildIdentity: EXTENSION_BUILD_IDENTITY
};
