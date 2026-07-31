import react from "@vitejs/plugin-react";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

function copyManifestPlugin() {
  return {
    name: "copy-smartcart-manifest",
    closeBundle() {
      mkdirSync(resolve(__dirname, "dist"), { recursive: true });
      copyFileSync(resolve(__dirname, "manifest.json"), resolve(__dirname, "dist/manifest.json"));
    }
  };
}

function loadBuildIdentity(mode: string): Record<string, string> {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "manifest.json"), "utf8")) as {
    version?: string;
  };
  try {
    return JSON.parse(
      readFileSync(resolve(__dirname, "../../.smartcart-build-metadata.json"), "utf8")
    ) as Record<string, string>;
  } catch {
    return {
      commit: "unknown",
      buildTime: "unknown",
      extensionVersion: manifest.version ?? "unknown",
      buildMode: mode
    };
  }
}

export default defineConfig(({ mode }) => ({
  define: {
    __SMARTCART_EXTENSION_BUILD_IDENTITY__: JSON.stringify(loadBuildIdentity(mode))
  },
  plugins: [react(), copyManifestPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        "sidepanel/index": resolve(__dirname, "sidepanel/index.html"),
        "background/index": resolve(__dirname, "src/background/index.ts"),
        "content/index": resolve(__dirname, "src/content/index.ts")
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
}));
