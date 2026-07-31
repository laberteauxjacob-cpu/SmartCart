import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBackendBuildIdentity } from "../apps/server/src/buildIdentity.js";
import {
  buildIdentitiesMismatch,
  makeBuildDiagnosticsPayload
} from "../apps/extension/src/sidepanel/buildDiagnostics.js";
import type { SmartCartBuildIdentity } from "../apps/extension/src/buildIdentity.js";

const metadataScriptUrl = pathToFileURL(
  resolve("scripts/generate-build-metadata.mjs")
).href;

describe("SmartCart build identity", () => {
  it("generates non-secret build metadata from the extension manifest", async () => {
    const tempRoot = makeTempRoot();
    try {
      mkdirSync(resolve(tempRoot, "apps/extension"), { recursive: true });
      writeFileSync(
        resolve(tempRoot, "apps/extension/manifest.json"),
        JSON.stringify({ manifest_version: 3, name: "SmartCart", version: "0.1.1" }),
        "utf8"
      );
      const generator = (await import(metadataScriptUrl)) as {
        generateBuildMetadata: (options: Record<string, unknown>) => {
          metadata: Record<string, string>;
          outputPath: string;
        };
      };

      const result = generator.generateBuildMetadata({
        rootDir: tempRoot,
        commit: "2e569ee",
        buildTime: "2026-07-31T12:34:56.000Z",
        buildMode: "production"
      });

      expect(result.outputPath).toBe(resolve(tempRoot, ".smartcart-build-metadata.json"));
      expect(result.metadata).toEqual({
        commit: "2e569ee",
        buildTime: "2026-07-31T12:34:56.000Z",
        extensionVersion: "0.1.1",
        buildMode: "production"
      });
      expect(readFileSync(result.outputPath, "utf8")).not.toContain("OPENAI_API_KEY");
      expect(readFileSync(result.outputPath, "utf8")).not.toContain("cookie");
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("loads backend build identity from generated metadata", () => {
    const tempRoot = makeTempRoot();
    try {
      writeFileSync(
        resolve(tempRoot, ".smartcart-build-metadata.json"),
        JSON.stringify({
          commit: "2e569ee",
          buildTime: "2026-07-31T12:34:56.000Z",
          extensionVersion: "0.1.1",
          buildMode: "production"
        }),
        "utf8"
      );

      expect(loadBackendBuildIdentity(tempRoot)).toEqual({
        commit: "2e569ee",
        buildTime: "2026-07-31T12:34:56.000Z",
        extensionVersion: "0.1.1",
        buildMode: "production"
      });
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("detects extension/backend build mismatches and copies only build fields", () => {
    const extension = buildIdentity("2e569ee", "2026-07-31T12:34:56.000Z");
    const backend = buildIdentity("9abc123", "2026-07-31T13:00:00.000Z");

    expect(buildIdentitiesMismatch(extension, backend)).toBe(true);

    const payload = makeBuildDiagnosticsPayload(extension, backend);
    expect(payload).toEqual({
      extension,
      backend,
      buildMismatch: true
    });
    expect(JSON.stringify(payload)).not.toContain("walmart.com");
    expect(JSON.stringify(payload)).not.toContain("cookie");
    expect(JSON.stringify(payload)).not.toContain("sk-");
  });
});

function makeTempRoot(): string {
  return mkdtempSync(resolve(tmpdir(), "smartcart-build-"));
}

function buildIdentity(commit: string, buildTime: string): SmartCartBuildIdentity {
  return {
    commit,
    buildTime,
    extensionVersion: "0.1.1",
    buildMode: "production"
  };
}
