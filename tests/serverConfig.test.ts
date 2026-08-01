import { basename, dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig, repositoryRoot, rootEnvPath } from "../apps/server/src/config.js";

describe("server environment resolution", () => {
  it("loads configuration from the repository root .env path", () => {
    expect(basename(rootEnvPath)).toBe(".env");
    expect(resolve(dirname(rootEnvPath))).toBe(resolve(repositoryRoot));
  });

  it("treats blank local environment values as intentionally missing", () => {
    const config = loadConfig({
      OPENAI_API_KEY: "",
      OPENAI_MODEL: "",
      SMARTCART_SERVER_PORT: "4317",
      SMARTCART_ALLOWED_ORIGIN: "",
      SMARTCART_APPROVAL_SECRET: "",
      SMARTCART_LIVE_WRITES_ENABLED: "",
      SMARTCART_BATCH_SEARCH_CONCURRENCY: "",
    });

    expect(config.openAiApiKey).toBeNull();
    expect(config.openAiModel).toBeTruthy();
    expect(config.allowedOrigin).toBeNull();
    expect(config.liveWritesEnabled).toBe(false);
    expect(config.batchSearchConcurrency).toBe(3);
    expect(config.usingDevelopmentApprovalSecret).toBe(true);
  });

  it("keeps batch search concurrency inside the controlled 1-4 range", () => {
    expect(
      loadConfig({
        SMARTCART_BATCH_SEARCH_CONCURRENCY: "4",
      }).batchSearchConcurrency,
    ).toBe(4);

    expect(() =>
      loadConfig({
        SMARTCART_BATCH_SEARCH_CONCURRENCY: "5",
      }),
    ).toThrow();
  });
});
