export interface SmartCartBuildIdentity {
  commit: string;
  buildTime: string;
  extensionVersion: string;
  buildMode: string;
}

declare const __SMARTCART_EXTENSION_BUILD_IDENTITY__: SmartCartBuildIdentity | undefined;

const fallbackBuildIdentity: SmartCartBuildIdentity = {
  commit: "unknown",
  buildTime: "unknown",
  extensionVersion: "unknown",
  buildMode: "unknown"
};

export const EXTENSION_BUILD_IDENTITY: SmartCartBuildIdentity =
  typeof __SMARTCART_EXTENSION_BUILD_IDENTITY__ === "undefined"
    ? fallbackBuildIdentity
    : __SMARTCART_EXTENSION_BUILD_IDENTITY__;
