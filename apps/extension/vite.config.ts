import react from "@vitejs/plugin-react";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { build as viteBuild, defineConfig } from "vite";

function copyManifestPlugin() {
  return {
    name: "copy-smartcart-manifest",
    closeBundle() {
      mkdirSync(resolve(__dirname, "dist"), { recursive: true });
      copyFileSync(resolve(__dirname, "manifest.json"), resolve(__dirname, "dist/manifest.json"));
    },
  };
}

function classicContentScriptsPlugin(mode: string) {
  return {
    name: "build-smartcart-classic-content-scripts",
    async closeBundle() {
      const buildIdentity = loadBuildIdentity(mode);
      await buildClassicContentScript({
        input: resolve(__dirname, "src/content/bootstrapClassic.js"),
        outputFile: "content/bootstrap.js",
        buildIdentity,
      });
      await buildClassicContentScript({
        input: resolve(__dirname, "src/content/runtimeClassic.ts"),
        outputFile: "content/runtime.js",
        buildIdentity,
      });
      validateDistBuildIdentity(buildIdentity);
    },
  };
}

async function buildClassicContentScript(options: {
  input: string;
  outputFile: string;
  buildIdentity: Record<string, string>;
}) {
  await viteBuild({
    configFile: false,
    root: __dirname,
    define: {
      __SMARTCART_EXTENSION_BUILD_IDENTITY__: JSON.stringify(options.buildIdentity),
      __SMARTCART_BATCH_SEARCH_CONCURRENCY__: JSON.stringify(loadBatchSearchConcurrency()),
    },
    build: {
      outDir: "dist",
      emptyOutDir: false,
      minify: true,
      rollupOptions: {
        input: options.input,
        output: {
          format: "iife",
          entryFileNames: options.outputFile,
          inlineDynamicImports: true,
        },
      },
    },
  });
}

function loadBuildIdentity(mode: string): Record<string, string> {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "manifest.json"), "utf8")) as {
    version?: string;
  };
  try {
    return JSON.parse(
      readFileSync(resolve(__dirname, "../../.smartcart-build-metadata.json"), "utf8"),
    ) as Record<string, string>;
  } catch {
    return {
      commit: "unknown",
      buildTime: "unknown",
      extensionVersion: manifest.version ?? "unknown",
      buildMode: mode,
    };
  }
}

function loadBatchSearchConcurrency(): number {
  const parsed = Number(process.env.SMARTCART_BATCH_SEARCH_CONCURRENCY ?? 3);
  if (!Number.isFinite(parsed)) {
    return 3;
  }
  return Math.min(4, Math.max(1, Math.floor(parsed)));
}

function validateDistBuildIdentity(buildIdentity: Record<string, string>) {
  const distDir = resolve(__dirname, "dist");
  const requiredFiles = ["content/bootstrap.js", "content/runtime.js"];
  for (const file of requiredFiles) {
    const source = readFileSync(resolve(distDir, file), "utf8");
    assertContainsBuildIdentity(source, buildIdentity, file);
  }

  const jsFiles = listDistJavaScriptFiles(distDir);
  const allSource = jsFiles.map((file) => readFileSync(file, "utf8")).join("\n");
  assertContainsBuildIdentity(allSource, buildIdentity, "extension dist");
  const commitValues = new Set(
    Array.from(allSource.matchAll(/commit["']?\s*:\s*["']([0-9a-f]{7,40})["']/gi)).map(
      (match) => match[1],
    ),
  );
  commitValues.delete("unknown");
  if (commitValues.size !== 1 || !commitValues.has(buildIdentity.commit)) {
    throw new Error(
      `SmartCart extension build identity mismatch: expected only ${buildIdentity.commit}, found ${
        Array.from(commitValues).join(", ") || "none"
      }.`,
    );
  }
}

function assertContainsBuildIdentity(
  source: string,
  buildIdentity: Record<string, string>,
  label: string,
) {
  for (const field of ["commit", "buildTime", "extensionVersion", "buildMode"]) {
    if (!source.includes(String(buildIdentity[field]))) {
      throw new Error(
        `SmartCart ${label} is missing build identity field ${field}=${buildIdentity[field]}.`,
      );
    }
  }
}

function listDistJavaScriptFiles(rootDir: string): string[] {
  return readdirSync(rootDir).flatMap((entry) => {
    const absolute = resolve(rootDir, entry);
    const stats = statSync(absolute);
    if (stats.isDirectory()) {
      return listDistJavaScriptFiles(absolute);
    }
    return absolute.endsWith(".js") ? [absolute] : [];
  });
}

export default defineConfig(({ mode }) => ({
  define: {
    __SMARTCART_EXTENSION_BUILD_IDENTITY__: JSON.stringify(loadBuildIdentity(mode)),
    __SMARTCART_BATCH_SEARCH_CONCURRENCY__: JSON.stringify(loadBatchSearchConcurrency()),
  },
  plugins: [react(), copyManifestPlugin(), classicContentScriptsPlugin(mode)],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        "sidepanel/index": resolve(__dirname, "sidepanel/index.html"),
        "background/index": resolve(__dirname, "src/background/index.ts"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
}));
