import { createHmac } from "node:crypto";
import {
  ApprovedCartPlanSchema,
  CartProposalSchema,
  type CartProposal,
  type ProductCandidate,
  type ToolCall,
} from "@smartcart/contracts";
import { describe, expect, it } from "vitest";
import { SmartCartAgent } from "../apps/server/src/agent/smartCartAgent.js";
import type {
  ResponsesStepResult,
  ValidatedToolOutputForOpenAI,
} from "../apps/server/src/openai/openaiResponsesClient.js";
import { buildServer } from "../apps/server/src/api/server.js";
import type { SmartCartConfig } from "../apps/server/src/config.js";
import {
  createApprovedCartPlan,
  hashApprovedPlanPayload,
  validateApprovedCartPlan,
} from "../apps/server/src/security/approval.js";

const secret = "current-writer-eligibility-test-secret-with-more-than-thirty-two-characters";

const config: SmartCartConfig = {
  openAiApiKey: "test-key",
  openAiModel: "gpt-test",
  port: 4317,
  allowedOrigin: "chrome-extension://test",
  approvalSecret: secret,
  liveWritesEnabled: false,
  batchSearchConcurrency: 3,
  usingDevelopmentApprovalSecret: false,
};

class ProposalClient {
  public constructor(private readonly quantity: number) {}

  public async runUserMessage(
    turnId: string,
    _message: string,
    _previousResponseId: string | null,
  ): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-candidates",
      outputItems: [],
      assistantText: null,
      toolCalls: [
        {
          callId: "call-candidates",
          toolName: "get_visible_product_candidates",
          arguments: { requestedItem: "white bread", maximumResults: 3 },
          turnId,
          openAIResponseId: "resp-candidates",
        },
      ],
      cartProposal: null,
    };
  }

  public async runToolOutputs(
    _turnId: string,
    _previousResponseId: string,
    _outputs: ValidatedToolOutputForOpenAI[],
  ): Promise<ResponsesStepResult> {
    return {
      responseId: "resp-proposal",
      outputItems: [],
      assistantText: "Review this proposal.",
      toolCalls: [],
      cartProposal: {
        summary: "Bread for review.",
        budget: null,
        items: [
          {
            requestId: "bread",
            requestedItem: "white bread",
            candidateId: breadCandidate().candidateId,
            quantity: this.quantity,
            reason: "Selected from observed candidates.",
            confidence: "high",
            alternativeCandidateIds: [],
          },
        ],
        estimatedSavingsNotes: [],
        warnings: [],
      },
    };
  }
}

describe("current writer approval eligibility", () => {
  it("returns approvedPlan:null for direct quantity-two proposals and still signs quantity-one proposals", async () => {
    const quantityTwoAgent = new SmartCartAgent(config, {
      responsesClientFactory: () => new ProposalClient(2),
    });
    const first = await quantityTwoAgent.chat({ message: "Add two loaves.", toolOutputs: [] });
    const unsupported = await quantityTwoAgent.chat({
      conversationId: first.conversationId,
      toolOutputs: [candidateToolOutput(first.toolCalls[0]!)],
    });

    expect(unsupported.status).toBe("proposal_ready");
    expect(unsupported.cartProposal?.items[0]?.quantity).toBe(2);
    expect(unsupported.approvedPlan).toBeNull();

    const quantityOneAgent = new SmartCartAgent(config, {
      responsesClientFactory: () => new ProposalClient(1),
    });
    const second = await quantityOneAgent.chat({ message: "Add one loaf.", toolOutputs: [] });
    const supported = await quantityOneAgent.chat({
      conversationId: second.conversationId,
      toolOutputs: [candidateToolOutput(second.toolCalls[0]!)],
    });

    expect(supported.status).toBe("proposal_ready");
    expect(supported.cartProposal?.items[0]?.quantity).toBe(1);
    expect(supported.approvedPlan?.items[0]?.quantity).toBe(1);
  });

  it("refuses to create, approve, or validate unsupported signed plans", async () => {
    const unsupported = directProposal(2);
    expect(() => createApprovedCartPlan(unsupported, secret)).toThrow(
      /CURRENT_WRITER_QUANTITY_UNSUPPORTED/,
    );

    const app = await buildServer(config);
    try {
      const approveResponse = await app.inject({
        method: "POST",
        url: "/api/proposals/approve",
        payload: {
          conversationId: "00000000-0000-4000-8000-000000000001",
          proposal: unsupported,
        },
      });
      expect(approveResponse.statusCode).toBe(400);
      expect(approveResponse.json().error).toMatch(/CURRENT_WRITER_QUANTITY_UNSUPPORTED/);

      const legacyPlan = signLegacyPlan(unsupported);
      expect(() => validateApprovedCartPlan(legacyPlan, secret)).toThrow(
        /CURRENT_WRITER_QUANTITY_UNSUPPORTED/,
      );
      const validateResponse = await app.inject({
        method: "POST",
        url: "/api/plans/validate",
        payload: legacyPlan,
      });
      expect(validateResponse.statusCode).toBe(400);
      expect(validateResponse.json()).toMatchObject({ valid: false });
      expect(validateResponse.json().error).toMatch(/CURRENT_WRITER_QUANTITY_UNSUPPORTED/);
    } finally {
      await app.close();
    }
  });
});

function candidateToolOutput(toolCall: ToolCall) {
  return {
    callId: toolCall.callId,
    toolName: toolCall.toolName,
    turnId: toolCall.turnId,
    openAIResponseId: toolCall.openAIResponseId,
    output: {
      requestedItem: "white bread",
      candidates: [breadCandidate()],
      challengeDetected: false,
    },
  };
}

function breadCandidate(): ProductCandidate {
  return {
    candidateId: "cand-bread1",
    itemId: "10315752",
    title: "Great Value White Sandwich Bread, 20 oz",
    brand: "Great Value",
    sizeText: "20 oz",
    currentPrice: 1.62,
    unitPriceText: null,
    rating: null,
    reviewCount: null,
    sponsored: false,
    inStock: true,
    fulfillmentText: "Pickup today",
    productUrl: "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752",
    addButtonVisible: true,
  };
}

function directProposal(quantity: number): CartProposal {
  const lineTotal = Number((1.62 * quantity).toFixed(2));
  return CartProposalSchema.parse({
    proposalMode: "direct",
    summary: "Direct bread proposal.",
    budget: null,
    estimatedSubtotal: lineTotal,
    items: [
      {
        requestId: "bread",
        requestedItem: "white bread",
        candidateId: "cand-bread1",
        itemId: "10315752",
        title: "Great Value White Sandwich Bread, 20 oz",
        brand: "Great Value",
        sizeText: "20 oz",
        productUrl: "https://www.walmart.com/ip/Great-Value-White-Sandwich-Bread-20-oz/10315752",
        quantity,
        unitPrice: 1.62,
        estimatedLineTotal: lineTotal,
        reason: "Matches the requested bread.",
        confidence: "high",
        availability: "Pickup today",
        alternatives: [],
        approvalEligible: true,
        currentWriterSupported: quantity === 1,
        quantityAwareWriteRequired: quantity > 1,
      },
    ],
    estimatedSavingsNotes: [],
    warnings: [],
    approvalEligible: true,
    quantityAwareWriteRequired: quantity > 1,
    approvalBlockingIssues: [],
  });
}

function signLegacyPlan(proposal: CartProposal) {
  const planBase = {
    summary: proposal.summary,
    budget: proposal.budget,
    estimatedSubtotal: proposal.estimatedSubtotal,
    expectedStore: null,
    items: proposal.items.map((item) => ({
      requestId: item.requestId,
      requestedItem: item.requestedItem,
      candidateId: item.candidateId,
      itemId: item.itemId,
      title: item.title,
      sizeText: item.sizeText ?? null,
      productUrl: item.productUrl,
      canonicalProductUrl: item.productUrl,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      estimatedLineTotal: item.estimatedLineTotal,
    })),
  };
  const planId = "00000000-0000-4000-8000-000000000002";
  const sourceHash = hashApprovedPlanPayload(planBase);
  const approvalToken = createHmac("sha256", secret).update(`${planId}.${sourceHash}`).digest("base64url");
  return ApprovedCartPlanSchema.parse({
    planId,
    ...planBase,
    sourceHash,
    approvalToken,
  });
}
