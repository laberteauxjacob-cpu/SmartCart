import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { repositoryRoot } from "./config.js";

export interface SmartCartBuildIdentity {
  commit: string;
  buildTime: string;
  extensionVersion: string;
  buildMode: string;
}

const fallbackBuildIdentity: SmartCartBuildIdentity = {
  commit: "unknown",
  buildTime: "unknown",
  extensionVersion: "unknown",
  buildMode: "unknown"
};

export function loadBackendBuildIdentity(rootDir = repositoryRoot): SmartCartBuildIdentity {
  try {
    const parsed = JSON.parse(
      readFileSync(resolve(rootDir, ".smartcart-build-metadata.json"), "utf8")
    ) as Partial<SmartCartBuildIdentity>;
    return {
      commit: sanitizeBuildField(parsed.commit),
      buildTime: sanitizeBuildField(parsed.buildTime),
      extensionVersion: sanitizeBuildField(parsed.extensionVersion),
      buildMode: sanitizeBuildField(parsed.buildMode)
    };
  } catch {
    return fallbackBuildIdentity;
  }
}

export const BACKEND_BUILD_IDENTITY = loadBackendBuildIdentity();

function sanitizeBuildField(value: unknown): string {
  if (typeof value !== "string") {
    return "unknown";
  }
  return value.replace(/[^A-Za-z0-9:_.+\-TZ]/g, "").slice(0, 80) || "unknown";
}
