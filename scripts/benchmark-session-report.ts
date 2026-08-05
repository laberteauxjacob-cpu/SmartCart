import { sessionReportContainsProhibitedData } from "@smartcart/platform-core";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";

const now = "2026-08-05T00:00:00.000Z";
const config: SmartCartConfig = {
  openAiApiKey: "benchmark-key",
  openAiModel: "benchmark-model",
  port: 4317,
  allowedOrigin: "chrome-extension://benchmark",
  approvalSecret: "benchmark-session-report-secret-with-more-than-thirty-two-characters",
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

const startedAt = performance.now();
const agent = new SmartCartAgent(config);
const report = agent.createSessionReport({
  conversationId: null,
  extensionBuildIdentity: {
    commit: "1814eee",
    buildTime: now,
    extensionVersion: "0.1.1",
    buildMode: "production",
  },
  backendBuildIdentity: {
    commit: "1814eee",
    buildTime: now,
    extensionVersion: "0.1.1",
    buildMode: "production",
  },
  batchJob: makeOwnerDiagnosticBatchSnapshot(),
  proposalStatus: "incomplete_review_required",
  executionStatus: null,
  zeroWriteActions: true,
  checkoutInvoked: false,
});

console.log(
  JSON.stringify(
    {
      benchmark: "session-report",
      readableSummary: report.readableSummary,
      report: report.json,
      checks: {
        includes61Requirements: report.json.browserTelemetry?.overallRequirements === 61,
        includes22Completed: report.json.browserTelemetry?.completedRequirements === 22,
        includes3TerminalFailures: report.json.browserTelemetry?.terminalFailures === 3,
        includes31Attempts: report.json.browserTelemetry?.totalAttempts === 31,
        includes9PoisonedAttempts: report.json.browserTelemetry?.poisonedAttempts === 9,
        includes6Retries: report.json.browserTelemetry?.retryCount === 6,
        failedLabels: report.json.browserTelemetry?.failedRequirements.map((entry) => entry.label) ?? [],
        prohibitedDataExcluded: !sessionReportContainsProhibitedData(report),
        zeroWriteActions: report.json.zeroWriteActions,
        checkoutInvoked: report.json.checkoutInvoked,
      },
      elapsedCalculationTimeMs: Math.round((performance.now() - startedAt) * 100) / 100,
    },
    null,
    2,
  ),
);

function makeOwnerDiagnosticBatchSnapshot() {
  const requests = Array.from({ length: 25 }, (_entry, index) => ({
    requestId: `req-${String(index).padStart(2, "0")}`,
    query: `Ingredient ${index}`,
    ingredient:
      index === 22
        ? "Fresh basil"
        : index === 23
          ? "Vegetarian gravy"
          : index === 24
            ? "Mini dessert cups"
            : `Ingredient ${index}`,
  }));
  const requestAttempts = Object.fromEntries(
    requests.map((request, index) => [
      request.requestId,
      {
        totalAttempts: index >= 22 ? 3 : 1,
        lastDiagnosticCode: index >= 22 ? "SEARCH_NAVIGATION_FAILED" : null,
        terminal: index >= 22,
      },
    ]),
  );
  return {
    ok: true,
    status: "partial",
    elapsedMs: 28 * 60 * 1000,
    startedAt: now,
    updatedAt: now,
    overallTotalRequirements: 61,
    overallCompletedRequirements: 22,
    total: 25,
    completed: 22,
    failed: 3,
    internalSearchCount: 31,
    poisonedWorkerTabCount: 9,
    retryCount: 6,
    challengedRequestCount: 0,
    automaticCooldownCount: 0,
    manualResumeCount: 0,
    customerMessage: "No challenge detected. Three ingredients failed after retries.",
    diagnosticCode: "PARTIAL_TERMINAL_FAILURES",
    toolCall: {
      arguments: { requests },
    },
    terminalOutput: {
      results: requests.slice(22).map((request) => ({
        requestId: request.requestId,
        status: "failed",
        diagnosticCode: "SEARCH_NAVIGATION_FAILED",
      })),
    },
    requestAttempts,
    attemptTimings: requests.map((request) => ({
      requestId: request.requestId,
      totalMs: request.requestId >= "req-22" ? 45000 : 12000,
    })),
  };
}
