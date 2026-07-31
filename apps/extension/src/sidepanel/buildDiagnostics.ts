import type { SmartCartBuildIdentity } from "../buildIdentity.js";

export interface BuildDiagnosticsPayload {
  extension: SmartCartBuildIdentity;
  backend: SmartCartBuildIdentity | null;
  buildMismatch: boolean;
}

export function buildIdentitiesMismatch(
  extension: SmartCartBuildIdentity,
  backend: SmartCartBuildIdentity | null | undefined
): boolean {
  if (!backend) {
    return false;
  }
  return extension.commit !== backend.commit || extension.buildTime !== backend.buildTime;
}

export function makeBuildDiagnosticsPayload(
  extension: SmartCartBuildIdentity,
  backend: SmartCartBuildIdentity | null | undefined
): BuildDiagnosticsPayload {
  const sanitizedExtension = sanitizeBuildIdentity(extension);
  const sanitizedBackend = backend ? sanitizeBuildIdentity(backend) : null;
  return {
    extension: sanitizedExtension,
    backend: sanitizedBackend,
    buildMismatch: buildIdentitiesMismatch(sanitizedExtension, sanitizedBackend)
  };
}

export function formatBuildLabel(identity: SmartCartBuildIdentity): string {
  return `dev ${sanitizeBuildField(identity.extensionVersion)} · ${sanitizeBuildField(identity.commit)}`;
}

function sanitizeBuildIdentity(identity: SmartCartBuildIdentity): SmartCartBuildIdentity {
  return {
    commit: sanitizeBuildField(identity.commit),
    buildTime: sanitizeBuildField(identity.buildTime),
    extensionVersion: sanitizeBuildField(identity.extensionVersion),
    buildMode: sanitizeBuildField(identity.buildMode)
  };
}

function sanitizeBuildField(value: unknown): string {
  if (typeof value !== "string") {
    return "unknown";
  }
  return value.replace(/[^A-Za-z0-9:_.+\-TZ]/g, "").slice(0, 80) || "unknown";
}
