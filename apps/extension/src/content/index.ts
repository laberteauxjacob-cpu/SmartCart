import { EXTENSION_BUILD_IDENTITY } from "../buildIdentity.js";
import { registerSmartCartContentScript } from "./contentBootstrap.js";

registerSmartCartContentScript({
  buildIdentity: EXTENSION_BUILD_IDENTITY,
  loadRuntime: () => import("./runtime.js")
});
