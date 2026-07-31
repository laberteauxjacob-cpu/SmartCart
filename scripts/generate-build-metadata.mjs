/* global console, process */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultRoot = resolve(scriptDir, "..");
const metadataFileName = ".smartcart-build-metadata.json";

export function getShortGitCommit(rootDir = defaultRoot) {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
  } catch {
    return "unknown";
  }
}

export function readExtensionVersion(rootDir = defaultRoot) {
  const manifestPath = resolve(rootDir, "apps/extension/manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  return typeof manifest.version === "string" && manifest.version ? manifest.version : "unknown";
}

export function createBuildMetadata(options = {}) {
  const rootDir = options.rootDir ?? defaultRoot;
  return {
    commit: options.commit ?? getShortGitCommit(rootDir),
    buildTime: options.buildTime ?? new Date().toISOString(),
    extensionVersion: options.extensionVersion ?? readExtensionVersion(rootDir),
    buildMode: options.buildMode ?? "production"
  };
}

export function writeBuildMetadata(rootDir, metadata) {
  const outputPath = resolve(rootDir, metadataFileName);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  return outputPath;
}

export function generateBuildMetadata(options = {}) {
  const rootDir = options.rootDir ?? defaultRoot;
  const metadata = createBuildMetadata({ ...options, rootDir });
  const outputPath = writeBuildMetadata(rootDir, metadata);
  return { metadata, outputPath };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const buildMode = process.argv[2] || process.env.SMARTCART_BUILD_MODE || "production";
  const { metadata, outputPath } = generateBuildMetadata({ buildMode });
  console.log(
    `Generated SmartCart build metadata ${metadata.extensionVersion} ${metadata.commit} ${metadata.buildTime} (${metadata.buildMode}) at ${outputPath}`
  );
}
