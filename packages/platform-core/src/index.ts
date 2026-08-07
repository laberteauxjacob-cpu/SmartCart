import { z } from "zod";
import {
  CatalogProposalStatusSchema,
  CatalogResolutionSummarySchema,
  type CatalogResolutionSummary,
} from "@smartcart/catalog-core";

export const PlatformSchemaVersion = "platform-core.v1";

export const DeviceCapabilitySchema = z.enum([
  "can_plan",
  "can_review_proposal",
  "can_claim_cart_job",
  "can_execute_walmart_web",
  "can_open_retailer_link",
]);
export const RetailerConnectionTypeSchema = z.enum([
  "chrome_walmart_web",
  "mobile_retailer_handoff",
  "walmart_partner_api",
  "unsupported",
]);
export const CartExecutionTargetTypeSchema = RetailerConnectionTypeSchema;
export const CartJobStatusSchema = z.enum([
  "created",
  "assigned",
  "permission_requested",
  "running",
  "completed",
  "failed",
  "canceled",
]);
export const CartExecutionEventTypeSchema = z.enum([
  "created",
  "assigned",
  "permission_requested",
  "permission_granted",
  "progress",
  "completed",
  "failed",
  "canceled",
]);
export const CartIntegrationTypeSchema = z.enum([
  "browser_extension",
  "retailer_handoff",
  "partner_api",
  "unsupported",
]);

export type DeviceCapability = z.infer<typeof DeviceCapabilitySchema>;
export type RetailerConnectionType = z.infer<typeof RetailerConnectionTypeSchema>;
export type CartJobStatus = z.infer<typeof CartJobStatusSchema>;
export type CartExecutionEventType = z.infer<typeof CartExecutionEventTypeSchema>;

const VersionedFieldsSchema = z
  .object({
    schemaVersion: z.string().min(1).default(PlatformSchemaVersion),
    revision: z.number().int().nonnegative().default(0),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const DietaryPreferencesSchema = z
  .object({
    tags: z.array(z.string().min(1)).default([]),
    allergens: z.array(z.string().min(1)).default([]),
  })
  .strict();
export type DietaryPreferences = z.infer<typeof DietaryPreferencesSchema>;

export const BrandPreferencesSchema = z
  .object({
    preferredBrands: z.array(z.string().min(1)).default([]),
    avoidedBrands: z.array(z.string().min(1)).default([]),
  })
  .strict();
export type BrandPreferences = z.infer<typeof BrandPreferencesSchema>;

export const StorePreferenceSchema = z
  .object({
    retailer: z.string().min(1),
    storeKey: z.string().min(1),
    label: z.string().nullable().default(null),
  })
  .strict();
export type StorePreference = z.infer<typeof StorePreferenceSchema>;

export const FulfillmentPreferenceSchema = z
  .object({
    mode: z.enum(["pickup", "delivery", "shipping"]),
    notes: z.string().max(200).default(""),
  })
  .strict();
export type FulfillmentPreference = z.infer<typeof FulfillmentPreferenceSchema>;

export const PantryDefaultsSchema = z
  .object({
    pantryItemIds: z.array(z.string().min(1)).default([]),
    updatedByUser: z.boolean().default(false),
  })
  .strict();
export type PantryDefaults = z.infer<typeof PantryDefaultsSchema>;

export const SmartCartAccountSchema = VersionedFieldsSchema.extend({
  accountId: z.string().min(1),
  emailHash: z.string().min(1).nullable().default(null),
  displayName: z.string().min(1).nullable().default(null),
}).strict();
export type SmartCartAccount = z.infer<typeof SmartCartAccountSchema>;

export const HouseholdMemberSchema = VersionedFieldsSchema.extend({
  memberId: z.string().min(1),
  accountId: z.string().min(1),
  role: z.enum(["owner", "adult", "viewer"]),
}).strict();
export type HouseholdMember = z.infer<typeof HouseholdMemberSchema>;

export const HouseholdSettingsSchema = VersionedFieldsSchema.extend({
  settingsId: z.string().min(1),
  dietaryPreferences: DietaryPreferencesSchema,
  brandPreferences: BrandPreferencesSchema,
  storePreference: StorePreferenceSchema.nullable().default(null),
  fulfillmentPreference: FulfillmentPreferenceSchema.nullable().default(null),
  pantryDefaults: PantryDefaultsSchema,
}).strict();
export type HouseholdSettings = z.infer<typeof HouseholdSettingsSchema>;

export const HouseholdSchema = VersionedFieldsSchema.extend({
  householdId: z.string().min(1),
  name: z.string().min(1),
  memberIds: z.array(z.string().min(1)).default([]),
  settingsId: z.string().min(1),
}).strict();
export type Household = z.infer<typeof HouseholdSchema>;

export const SavedRecipeSchema = VersionedFieldsSchema.extend({
  savedRecipeId: z.string().min(1),
  householdId: z.string().min(1),
  title: z.string().min(1),
  manifestSourceHash: z.string().min(1),
}).strict();
export type SavedRecipe = z.infer<typeof SavedRecipeSchema>;

export const ConversationSchema = VersionedFieldsSchema.extend({
  conversationId: z.string().min(1),
  householdId: z.string().min(1),
  latestManifestId: z.string().nullable().default(null),
  latestProposalId: z.string().nullable().default(null),
}).strict();
export type Conversation = z.infer<typeof ConversationSchema>;

export const ProposalSchema = VersionedFieldsSchema.extend({
  proposalId: z.string().min(1),
  conversationId: z.string().min(1),
  manifestId: z.string().nullable().default(null),
  status: CatalogProposalStatusSchema,
  approvalEligible: z.boolean(),
  quantityAwareWriteRequired: z.boolean().default(false),
}).strict();
export type Proposal = z.infer<typeof ProposalSchema>;

export const DeviceRegistrationSchema = VersionedFieldsSchema.extend({
  deviceId: z.string().min(1),
  householdId: z.string().min(1),
  label: z.string().min(1),
  platform: z.enum(["chrome_extension", "ios", "android", "web"]),
  capabilities: z.array(DeviceCapabilitySchema),
  online: z.boolean(),
}).strict();
export type DeviceRegistration = z.infer<typeof DeviceRegistrationSchema>;

export const RetailerConnectionSchema = VersionedFieldsSchema.extend({
  connectionId: z.string().min(1),
  householdId: z.string().min(1),
  retailer: z.string().min(1),
  connectionType: RetailerConnectionTypeSchema,
  displayLabel: z.string().min(1),
  available: z.boolean(),
  unsupportedReason: z.string().nullable().default(null),
}).strict();
export type RetailerConnection = z.infer<typeof RetailerConnectionSchema>;

export const CartExecutionTargetSchema = z
  .object({
    targetType: CartExecutionTargetTypeSchema,
    retailer: z.string().min(1),
    deviceId: z.string().nullable().default(null),
    connectionId: z.string().nullable().default(null),
    unsupportedReason: z.string().nullable().default(null),
  })
  .strict();
export type CartExecutionTarget = z.infer<typeof CartExecutionTargetSchema>;

export const CartJobSchema = VersionedFieldsSchema.extend({
  cartJobId: z.string().min(1),
  proposalId: z.string().min(1),
  householdId: z.string().min(1),
  conversationId: z.string().min(1),
  status: CartJobStatusSchema,
  approvedPlanHash: z.string().min(1),
  target: CartExecutionTargetSchema,
  assignedDeviceId: z.string().nullable().default(null),
  zeroWriteActions: z.boolean().default(true),
  checkoutInvoked: z.boolean().default(false),
}).strict();
export type CartJob = z.infer<typeof CartJobSchema>;

export const CartExecutionEventSchema = z
  .object({
    eventId: z.string().min(1),
    cartJobId: z.string().min(1),
    type: CartExecutionEventTypeSchema,
    createdAt: z.string().datetime(),
    message: z.string().min(1),
    completedCount: z.number().int().nonnegative().default(0),
    totalCount: z.number().int().nonnegative().default(0),
    zeroWriteActions: z.boolean().default(true),
    checkoutInvoked: z.boolean().default(false),
  })
  .strict();
export type CartExecutionEvent = z.infer<typeof CartExecutionEventSchema>;

export interface CartExecutorCapabilities {
  platform: "chrome_extension" | "mobile" | "server";
  retailer: string;
  canSearch: boolean;
  canRevalidate: boolean;
  canAddItems: boolean;
  canSetQuantity: boolean;
  canRemoveItems: boolean;
  canOpenRetailerApp: boolean;
  requiresUserPresence: boolean;
  supportsBackgroundExecution: boolean;
  integrationType: z.infer<typeof CartIntegrationTypeSchema>;
}

export interface CartExecutor {
  readonly targetType: RetailerConnectionType;
  capabilities(): CartExecutorCapabilities;
  canExecute(target: CartExecutionTarget): boolean;
}

export const ChromeWalmartWebExecutor: CartExecutor = {
  targetType: "chrome_walmart_web",
  capabilities: () => ({
    platform: "chrome_extension",
    retailer: "walmart",
    canSearch: true,
    canRevalidate: true,
    canAddItems: true,
    canSetQuantity: false,
    canRemoveItems: false,
    canOpenRetailerApp: false,
    requiresUserPresence: true,
    supportsBackgroundExecution: false,
    integrationType: "browser_extension",
  }),
  canExecute: (target) => target.targetType === "chrome_walmart_web" && target.retailer === "walmart",
};

export const MobileRetailerHandoffExecutor: CartExecutor = {
  targetType: "mobile_retailer_handoff",
  capabilities: () => ({
    platform: "mobile",
    retailer: "walmart",
    canSearch: false,
    canRevalidate: false,
    canAddItems: false,
    canSetQuantity: false,
    canRemoveItems: false,
    canOpenRetailerApp: true,
    requiresUserPresence: true,
    supportsBackgroundExecution: false,
    integrationType: "retailer_handoff",
  }),
  canExecute: (target) => target.targetType === "mobile_retailer_handoff",
};

export const WalmartPartnerApiExecutor: CartExecutor = {
  targetType: "walmart_partner_api",
  capabilities: () => ({
    platform: "server",
    retailer: "walmart",
    canSearch: false,
    canRevalidate: false,
    canAddItems: false,
    canSetQuantity: false,
    canRemoveItems: false,
    canOpenRetailerApp: false,
    requiresUserPresence: true,
    supportsBackgroundExecution: false,
    integrationType: "partner_api",
  }),
  canExecute: () => false,
};

export const UnsupportedCartExecutor: CartExecutor = {
  targetType: "unsupported",
  capabilities: () => ({
    platform: "server",
    retailer: "unknown",
    canSearch: false,
    canRevalidate: false,
    canAddItems: false,
    canSetQuantity: false,
    canRemoveItems: false,
    canOpenRetailerApp: false,
    requiresUserPresence: true,
    supportsBackgroundExecution: false,
    integrationType: "unsupported",
  }),
  canExecute: () => false,
};

export interface PlatformRepository {
  registerDevice(device: DeviceRegistration): Promise<DeviceRegistration>;
  updateDeviceOnline(deviceId: string, online: boolean): Promise<DeviceRegistration | null>;
  createCartJob(job: CartJob): Promise<CartJob>;
  claimCartJob(cartJobId: string, deviceId: string): Promise<CartJob | null>;
  appendCartExecutionEvent(event: CartExecutionEvent): Promise<void>;
  getCartJob(cartJobId: string): Promise<CartJob | null>;
  getEvents(cartJobId: string): Promise<CartExecutionEvent[]>;
}

export class InMemoryPlatformRepository implements PlatformRepository {
  private readonly devices = new Map<string, DeviceRegistration>();
  private readonly jobs = new Map<string, CartJob>();
  private readonly events = new Map<string, CartExecutionEvent[]>();

  async registerDevice(device: DeviceRegistration): Promise<DeviceRegistration> {
    const parsed = DeviceRegistrationSchema.parse(device);
    this.devices.set(parsed.deviceId, parsed);
    return parsed;
  }

  async updateDeviceOnline(deviceId: string, online: boolean): Promise<DeviceRegistration | null> {
    const existing = this.devices.get(deviceId);
    if (!existing) {
      return null;
    }
    const updated = { ...existing, online, revision: existing.revision + 1 };
    this.devices.set(deviceId, updated);
    return updated;
  }

  async createCartJob(job: CartJob): Promise<CartJob> {
    const parsed = CartJobSchema.parse(job);
    this.jobs.set(parsed.cartJobId, parsed);
    await this.appendCartExecutionEvent(makeCartExecutionEvent(parsed, "created", "Cart job created."));
    return parsed;
  }

  async claimCartJob(cartJobId: string, deviceId: string): Promise<CartJob | null> {
    const job = this.jobs.get(cartJobId);
    const device = this.devices.get(deviceId);
    if (!job || !device?.online || !device.capabilities.includes("can_claim_cart_job")) {
      return null;
    }
    if (job.status === "canceled" || job.status === "completed") {
      return null;
    }
    const updated: CartJob = {
      ...job,
      status: "assigned",
      assignedDeviceId: deviceId,
      revision: job.revision + 1,
      updatedAt: new Date(0).toISOString(),
    };
    this.jobs.set(cartJobId, updated);
    await this.appendCartExecutionEvent(makeCartExecutionEvent(updated, "assigned", "Cart job assigned to paired extension."));
    return updated;
  }

  async appendCartExecutionEvent(event: CartExecutionEvent): Promise<void> {
    const parsed = CartExecutionEventSchema.parse(event);
    const existing = this.events.get(parsed.cartJobId) ?? [];
    this.events.set(parsed.cartJobId, [...existing, parsed]);
    const job = this.jobs.get(parsed.cartJobId);
    if (job) {
      const nextStatus = statusForEvent(job.status, parsed.type);
      this.jobs.set(parsed.cartJobId, {
        ...job,
        status: nextStatus,
        zeroWriteActions: parsed.zeroWriteActions,
        checkoutInvoked: parsed.checkoutInvoked,
        revision: job.revision + 1,
      });
    }
  }

  async getCartJob(cartJobId: string): Promise<CartJob | null> {
    return this.jobs.get(cartJobId) ?? null;
  }

  async getEvents(cartJobId: string): Promise<CartExecutionEvent[]> {
    return [...(this.events.get(cartJobId) ?? [])];
  }
}

export async function simulatePairedExtensionCartJobFlow(
  repository: PlatformRepository = new InMemoryPlatformRepository(),
): Promise<{
  device: DeviceRegistration;
  job: CartJob;
  claimed: CartJob | null;
  completed: CartJob | null;
  events: CartExecutionEvent[];
  approvalPreserved: boolean;
  cancellationPreserved: boolean;
  zeroWriteActions: true;
  checkoutInvoked: false;
}> {
  const now = new Date(0).toISOString();
  const device = await repository.registerDevice({
    schemaVersion: PlatformSchemaVersion,
    revision: 0,
    updatedAt: now,
    deviceId: "device-extension-1",
    householdId: "household-1",
    label: "Kitchen Chrome extension",
    platform: "chrome_extension",
    capabilities: ["can_claim_cart_job", "can_execute_walmart_web"],
    online: true,
  });
  const job = await repository.createCartJob({
    schemaVersion: PlatformSchemaVersion,
    revision: 0,
    updatedAt: now,
    cartJobId: "cart-job-1",
    proposalId: "proposal-1",
    householdId: "household-1",
    conversationId: "conversation-1",
    status: "created",
    approvedPlanHash: "approved-plan-hash",
    target: {
      targetType: "chrome_walmart_web",
      retailer: "walmart",
      deviceId: device.deviceId,
      connectionId: null,
      unsupportedReason: null,
    },
    assignedDeviceId: null,
    zeroWriteActions: true,
    checkoutInvoked: false,
  });
  const claimed = await repository.claimCartJob(job.cartJobId, device.deviceId);
  if (claimed) {
    await repository.appendCartExecutionEvent(
      makeCartExecutionEvent(claimed, "permission_requested", "Extension requested user permission."),
    );
    await repository.appendCartExecutionEvent(
      makeCartExecutionEvent(claimed, "progress", "Extension reported safe progress.", 1, 3),
    );
    await repository.appendCartExecutionEvent(
      makeCartExecutionEvent(claimed, "completed", "Cart job completed for review.", 3, 3),
    );
  }
  const completed = await repository.getCartJob(job.cartJobId);
  return {
    device,
    job,
    claimed,
    completed,
    events: await repository.getEvents(job.cartJobId),
    approvalPreserved: completed?.approvedPlanHash === job.approvedPlanHash,
    cancellationPreserved: completed?.status !== "canceled",
    zeroWriteActions: true,
    checkoutInvoked: false,
  };
}

export const SessionReportInputSchema = z
  .object({
    buildIdentity: z
      .object({
        commit: z.string().min(1),
        buildTime: z.string().min(1),
        extensionVersion: z.string().min(1),
        buildMode: z.string().min(1),
      })
      .strict(),
    backendBuildIdentity: z
      .object({
        commit: z.string().min(1),
        buildTime: z.string().min(1),
        extensionVersion: z.string().min(1),
        buildMode: z.string().min(1),
      })
      .strict()
      .nullable()
      .default(null),
    mode: z.string().min(1),
    generatedAt: z.string().datetime().optional(),
    requestSummary: z.string().max(240).nullable().default(null),
    conversationId: z.string().nullable().default(null),
    manifestId: z.string().nullable().default(null),
    manifestSummary: z
      .object({
        title: z.string().max(180).nullable(),
        requirementCount: z.number().int().nonnegative(),
        dishCount: z.number().int().nonnegative(),
        recipeCount: z.number().int().nonnegative(),
        internalBatchSizes: z.array(z.number().int().nonnegative()).max(20),
        unresolvedRequirementIds: z.array(z.string().max(120)).max(200),
      })
      .strict()
      .nullable()
      .default(null),
    catalogSummary: CatalogResolutionSummarySchema.nullable().default(null),
    catalogBudget: z
      .object({
        manifestGeneration: z.number().int().nonnegative(),
        catalogGeneration: z.number().int().nonnegative(),
        totalBroadSearchBudget: z.number().int().nonnegative(),
        cumulativeBroadSearchAttempted: z.number().int().nonnegative(),
        remainingBroadSearchBudget: z.number().int().nonnegative(),
        attemptedBroadSearchRequirementLabels: z.array(z.string().max(160)).max(200),
        targetedRevalidationRequirementLabels: z.array(z.string().max(160)).max(200),
        revalidationSuccessLabels: z.array(z.string().max(160)).max(200),
        revalidationFailureLabels: z.array(z.string().max(160)).max(200),
        catalogResolutionRerunCount: z.number().int().nonnegative(),
        repeatedResolutionDidNotResetBudget: z.boolean(),
      })
      .strict()
      .nullable()
      .default(null),
    browserTelemetry: z
      .object({
        overallRequirements: z.number().int().nonnegative(),
        completedRequirements: z.number().int().nonnegative(),
        terminalFailures: z.number().int().nonnegative(),
        totalAttempts: z.number().int().nonnegative(),
        poisonedAttempts: z.number().int().nonnegative(),
        retryCount: z.number().int().nonnegative(),
        challengeCount: z.number().int().nonnegative(),
        cooldownCount: z.number().int().nonnegative(),
        pauseCount: z.number().int().nonnegative(),
        attemptedRequirements: z
          .array(
            z
              .object({
                requestId: z.string().max(80),
                label: z.string().max(160),
                status: z.string().max(80),
                attemptCount: z.number().int().nonnegative(),
                diagnostic: z.string().max(160).nullable(),
                timingMs: z.number().nonnegative().nullable(),
              })
              .strict(),
          )
          .max(200),
        failedRequirements: z
          .array(
            z
              .object({
                requestId: z.string().max(80),
                label: z.string().max(160),
                attemptCount: z.number().int().nonnegative(),
                diagnostics: z.array(z.string().max(160)).max(12),
              })
              .strict(),
          )
          .max(100),
        progressTimeline: z.array(z.string().max(200)).max(80),
      })
      .strict()
      .nullable()
      .default(null),
    terminalOutputAcceptance: z
      .object({
        attempts: z.number().int().nonnegative(),
        ingestedObservationCount: z.number().int().nonnegative(),
        terminalOutputDelivered: z.boolean(),
        terminalOutputRetryable: z.boolean(),
        lastError: z.string().max(300).nullable(),
      })
      .strict()
      .nullable()
      .default(null),
    timing: z.record(z.string(), z.number()).default({}),
    catalogResolutionStatus: CatalogProposalStatusSchema.nullable().default(null),
    proposalLifecycleStatus: z
      .enum([
        "not_ready",
        "ready_to_finalize",
        "finalizing",
        "proposal_created",
        "proposal_response_returned",
        "proposal_ui_acknowledged",
        "proposal_replaced",
        "proposal_update_failed",
        "retryable_failure",
      ])
      .nullable()
      .default(null),
    activeProposalOrigin: z
      .enum(["model_present_cart_proposal", "deterministic_catalog_backed"])
      .nullable()
      .default(null),
    activeProposalHashSuffix: z.string().max(16).nullable().default(null),
    activeProposalLifecycle: z.string().max(80).nullable().default(null),
    proposalRevisionStatus: z
      .enum(["idle", "updating", "replacement_ready", "update_failed"])
      .default("idle"),
    priorProposalPreserved: z.boolean().default(false),
    priorManifestId: z.string().max(120).nullable().default(null),
    revisedManifestId: z.string().max(120).nullable().default(null),
    manifestRevisionAttempted: z.boolean().default(false),
    manifestRevisionSucceeded: z.boolean().default(false),
    reusedRequirementCount: z.number().int().nonnegative().default(0),
    addedRequirementLabels: z.array(z.string().max(160)).max(200).default([]),
    removedRequirementLabels: z.array(z.string().max(160)).max(200).default([]),
    terminalProposalCallIdSuffix: z.string().max(16).nullable().default(null),
    terminalProposalLineageDetached: z.boolean().default(false),
    followUpPreviousResponseIdUsed: z.boolean().default(false),
    followUpErrorStage: z.string().max(120).nullable().default(null),
    followUpErrorCode: z.string().max(120).nullable().default(null),
    proposalCreated: z.boolean().default(false),
    proposalResponseReturned: z.boolean().default(false),
    proposalUiAcknowledged: z.boolean().default(false),
    proposalDelivered: z.boolean().default(false),
    mealPlanStatus: z
      .enum(["none", "draft", "revising", "approved", "superseded"])
      .default("none"),
    mealPlanVersion: z.number().int().nonnegative().nullable().default(null),
    proposedMealCount: z.number().int().nonnegative().default(0),
    keptMealCount: z.number().int().nonnegative().default(0),
    regeneratedMealCount: z.number().int().nonnegative().default(0),
    mealPlanApproved: z.boolean().default(false),
    approvalHashSuffix: z.string().max(16).nullable().default(null),
    activeMealPlanHashSuffix: z.string().max(16).nullable().default(null),
    mealPlanRevisionStatus: z
      .enum([
        "idle",
        "updating_selections",
        "regenerating",
        "replacement_ready",
        "update_failed",
        "approved",
        "canceled",
      ])
      .default("idle"),
    priorMealPlanVersion: z.number().int().nonnegative().nullable().default(null),
    currentMealPlanVersion: z.number().int().nonnegative().nullable().default(null),
    selectedKeepMealIds: z.array(z.string().max(100)).max(80).default([]),
    selectedReplaceMealIds: z.array(z.string().max(100)).max(80).default([]),
    selectedRemoveMealIds: z.array(z.string().max(100)).max(80).default([]),
    mealSelectionSyncSucceeded: z.boolean().default(false),
    mealPlanRevisionAttempted: z.boolean().default(false),
    mealPlanRevisionSucceeded: z.boolean().default(false),
    preservedMealCount: z.number().int().nonnegative().default(0),
    replacedMealCount: z.number().int().nonnegative().default(0),
    removedMealCount: z.number().int().nonnegative().default(0),
    mealPlanCanceled: z.boolean().default(false),
    approvalBlockedReason: z.string().max(120).nullable().default(null),
    approvedMealIds: z.array(z.string().max(100)).max(80).default([]),
    manifestMealIds: z.array(z.string().max(100)).max(80).default([]),
    approvedMealsMatchManifest: z.boolean().nullable().default(null),
    lastSuccessfulMealPlanRevisionVersion: z.number().int().nonnegative().nullable().default(null),
    lastSuccessfulMealPlanRegeneratedCount: z.number().int().nonnegative().default(0),
    WalmartWorkStartedBeforeMealApproval: z.boolean().default(false),
    workflowPhase: z.string().max(120).default("unknown"),
    mixedPhaseStepDetected: z.boolean().default(false),
    mixedPhaseRecoveryAttempts: z.number().int().nonnegative().default(0),
    mixedPhaseRecoverySucceeded: z.boolean().default(false),
    deferredToolNames: z.array(z.string().max(120)).max(20).default([]),
    manifestBuildAttempts: z.number().int().nonnegative().default(0),
    manifestRepairAttempts: z.number().int().nonnegative().default(0),
    manifestBuildSucceeded: z.boolean().default(false),
    manifestLifecycleStatus: z.string().max(80).default("not_started"),
    manifestObjectCreated: z.boolean().default(false),
    manifestSchemaValid: z.boolean().default(false),
    manifestAuditPassed: z.boolean().default(false),
    approvedPlanSemanticsPassed: z.boolean().default(false),
    pantryReconciliationPassed: z.boolean().default(false),
    manifestShoppingReady: z.boolean().default(false),
    blockingAuditIssueCodes: z.array(z.string().max(120)).max(80).default([]),
    blockingAuditIssuePaths: z.array(z.string().max(220)).max(80).default([]),
    blockingRecipeIds: z.array(z.string().max(120)).max(80).default([]),
    blockingIngredientIds: z.array(z.string().max(120)).max(80).default([]),
    approvedMealIdMatch: z.boolean().nullable().default(null),
    approvedMealSemanticMatch: z.boolean().nullable().default(null),
    missingApprovedIngredientLabels: z.array(z.string().max(180)).max(80).default([]),
    transformedApprovedIngredientMappings: z.array(z.string().max(220)).max(80).default([]),
    unexpectedManifestIngredientLabels: z.array(z.string().max(180)).max(80).default([]),
    pantryInputLabels: z.array(z.string().max(120)).max(80).default([]),
    pantryCanonicalMappings: z.array(z.string().max(180)).max(120).default([]),
    pantryExcludedRequirementLabels: z.array(z.string().max(180)).max(120).default([]),
    pantryUnmatchedLabels: z.array(z.string().max(120)).max(80).default([]),
    pantryConflicts: z.array(z.string().max(180)).max(80).default([]),
    broadSearchRequiredCount: z.number().int().nonnegative().default(0),
    broadSearchTrancheSizes: z.array(z.number().int().nonnegative()).max(20).default([]),
    broadSearchRemainingCount: z.number().int().nonnegative().default(0),
    shoppingPhaseRecoveryAttempts: z.number().int().nonnegative().default(0),
    shoppingPhaseRecoverySucceeded: z.boolean().default(false),
    manifestRepairSucceeded: z.boolean().default(false),
    selectionSyncSource: z
      .enum(["explicit_selection_update", "approval_confirmation", "restored_authoritative_state"])
      .nullable()
      .default(null),
    finalizationDiagnostics: z
      .object({
        postToolOutputAccepted: z.boolean(),
        revalidationOutputAccepted: z.boolean(),
        revalidationIngestedCount: z.number().int().nonnegative(),
        storeContextConfirmedCount: z.number().int().nonnegative(),
        contextUnconfirmedCount: z.number().int().nonnegative(),
        expectedStoreKey: z.string().max(160).nullable(),
        observedStoreKey: z.string().max(160).nullable(),
        expectedFulfillmentMode: z.string().max(40).nullable(),
        observedFulfillmentMode: z.string().max(40).nullable(),
        exactContextConfirmedCount: z.number().int().nonnegative(),
        contextUnconfirmedRequirementLabels: z.array(z.string().max(160)).max(200),
        contextRetryCount: z.number().int().nonnegative(),
        manifestCandidatesLinkedCount: z.number().int().nonnegative(),
        catalogResolutionStatus: z.string().max(80).nullable(),
        catalogRequiredLiveVerificationCount: z.number().int().nonnegative(),
        modelContinuationAttempted: z.boolean(),
        modelContinuationSucceeded: z.boolean(),
        openAiRequestAttempted: z.boolean().default(false),
        openAiRequestSucceeded: z.boolean().default(false),
        openAiResponseParsed: z.boolean().default(false),
        localWorkflowTransitionAttempted: z.boolean().default(false),
        localWorkflowTransitionSucceeded: z.boolean().default(false),
        localWorkflowErrorStage: z.string().max(120).nullable().default(null),
        localWorkflowErrorCode: z.string().max(120).nullable().default(null),
        modelLineageStatus: z
          .enum([
            "attached",
            "detached_after_deterministic_finalization",
            "detached_after_terminal_proposal",
            "detached_after_terminal_meal_plan",
          ])
          .nullable(),
        detachedResponseIdSuffix: z.string().max(16).nullable(),
        continuationContextCreated: z.boolean(),
        proposalOrigin: z
          .enum(["model_present_cart_proposal", "deterministic_catalog_backed"])
          .nullable(),
        supersededProposalHashSuffix: z.string().max(16).nullable(),
        proposalRevisionStatus: z
          .enum(["idle", "updating", "replacement_ready", "update_failed"]),
        priorProposalPreserved: z.boolean(),
        priorManifestId: z.string().max(120).nullable(),
        revisedManifestId: z.string().max(120).nullable(),
        manifestRevisionAttempted: z.boolean(),
        manifestRevisionSucceeded: z.boolean(),
        reusedRequirementCount: z.number().int().nonnegative(),
        quantityChangedCount: z.number().int().nonnegative(),
        addedRequirementLabels: z.array(z.string().max(160)).max(200),
        removedRequirementLabels: z.array(z.string().max(160)).max(200),
        catalogWorkRequirementLabels: z.array(z.string().max(160)).max(200),
        terminalProposalCallIdSuffix: z.string().max(16).nullable(),
        terminalProposalResponseIdSuffix: z.string().max(16).nullable(),
        terminalProposalLineageDetached: z.boolean(),
        followUpPreviousResponseIdUsed: z.boolean(),
        followUpErrorStage: z.string().max(120).nullable(),
        followUpErrorCode: z.string().max(120).nullable(),
        deterministicFinalizationAttempted: z.boolean(),
        deterministicFinalizationSucceeded: z.boolean(),
        proposalCreated: z.boolean(),
        proposalResponseReturned: z.boolean(),
        proposalUiAcknowledged: z.boolean(),
        proposalPersisted: z.boolean(),
        proposalDelivered: z.boolean(),
        finalizationStage: z.string().max(120).nullable(),
        finalizationErrorCode: z.string().max(120).nullable(),
        sanitizedTechnicalMessage: z.string().max(300).nullable(),
        responseIdSuffix: z.string().max(16).nullable(),
      })
      .strict()
      .nullable()
      .default(null),
    proposalStatus: CatalogProposalStatusSchema.nullable().default(null),
    executionStatus: CartJobStatusSchema.nullable().default(null),
    zeroWriteActions: z.boolean(),
    checkoutInvoked: z.boolean(),
  })
  .strict();
type ParsedSessionReportInput = z.output<typeof SessionReportInputSchema>;
export type SessionReportInput = z.input<typeof SessionReportInputSchema>;

export interface SanitizedSessionReport {
  readableSummary: string;
  json: {
    buildIdentity: ParsedSessionReportInput["buildIdentity"];
    backendBuildIdentity: ParsedSessionReportInput["backendBuildIdentity"];
    mode: string;
    generatedAt: string;
    requestSummary: string | null;
    conversationId: string | null;
    manifestId: string | null;
    manifestSummary: ParsedSessionReportInput["manifestSummary"];
    catalogResolution: CatalogResolutionSummary | null;
    catalogBudget: ParsedSessionReportInput["catalogBudget"];
    browserTelemetry: ParsedSessionReportInput["browserTelemetry"];
    providerSourceCounts: Record<string, number>;
    liveSearchBudget: number | null;
    cacheCatalogHits: number | null;
    revalidations: number | null;
    liveSearches: number | null;
    unresolvedRequirements: number | null;
    browserBroadSearchAttempts: number | null;
    catalogBackedRequirements: number | null;
    estimatedRequirements: number | null;
    manifestOutstandingRequirements: number | null;
    catalogUnresolvedRequirements: number | null;
    catalogResolutionRerunCount: number | null;
    catalogIngestedObservationCount: number | null;
    terminalOutputDelivered: boolean | null;
    terminalOutputAcceptanceAttempts: number;
    terminalOutputLastError: string | null;
    timing: Record<string, number>;
    catalogResolutionStatus: string | null;
    proposalLifecycleStatus: string | null;
    activeProposalOrigin: string | null;
    activeProposalHashSuffix: string | null;
    activeProposalLifecycle: string | null;
    proposalRevisionStatus: string;
    priorProposalPreserved: boolean;
    priorManifestId: string | null;
    revisedManifestId: string | null;
    manifestRevisionAttempted: boolean;
    manifestRevisionSucceeded: boolean;
    reusedRequirementCount: number;
    addedRequirementLabels: string[];
    removedRequirementLabels: string[];
    terminalProposalCallIdSuffix: string | null;
    terminalProposalLineageDetached: boolean;
    followUpPreviousResponseIdUsed: boolean;
    followUpErrorStage: string | null;
    followUpErrorCode: string | null;
    proposalCreated: boolean;
    proposalResponseReturned: boolean;
    proposalUiAcknowledged: boolean;
    proposalDelivered: boolean;
    mealPlanStatus: string;
    mealPlanVersion: number | null;
    proposedMealCount: number;
    keptMealCount: number;
    regeneratedMealCount: number;
    mealPlanApproved: boolean;
    approvalHashSuffix: string | null;
    activeMealPlanHashSuffix: string | null;
    mealPlanRevisionStatus: string;
    priorMealPlanVersion: number | null;
    currentMealPlanVersion: number | null;
    selectedKeepMealIds: string[];
    selectedReplaceMealIds: string[];
    selectedRemoveMealIds: string[];
    mealSelectionSyncSucceeded: boolean;
    mealPlanRevisionAttempted: boolean;
    mealPlanRevisionSucceeded: boolean;
    preservedMealCount: number;
    replacedMealCount: number;
    removedMealCount: number;
    mealPlanCanceled: boolean;
  approvalBlockedReason: string | null;
  approvedMealIds: string[];
  manifestMealIds: string[];
  approvedMealsMatchManifest: boolean | null;
  lastSuccessfulMealPlanRevisionVersion: number | null;
  lastSuccessfulMealPlanRegeneratedCount: number;
  WalmartWorkStartedBeforeMealApproval: boolean;
  workflowPhase: string;
  mixedPhaseStepDetected: boolean;
  mixedPhaseRecoveryAttempts: number;
  mixedPhaseRecoverySucceeded: boolean;
  deferredToolNames: string[];
  manifestBuildAttempts: number;
  manifestRepairAttempts: number;
  manifestBuildSucceeded: boolean;
  manifestLifecycleStatus: string;
  manifestObjectCreated: boolean;
  manifestSchemaValid: boolean;
  manifestAuditStatus: string;
  manifestAuditPassed: boolean;
  approvedPlanSemanticsPassed: boolean;
  pantryReconciliationPassed: boolean;
  manifestShoppingReady: boolean;
  blockingAuditIssueCodes: string[];
  blockingAuditIssuePaths: string[];
  blockingRecipeIds: string[];
  blockingIngredientIds: string[];
  approvedMealIdMatch: boolean | null;
  approvedMealSemanticMatch: boolean | null;
  missingApprovedIngredientLabels: string[];
  transformedApprovedIngredientMappings: string[];
  unexpectedManifestIngredientLabels: string[];
  pantryInputLabels: string[];
  pantryCanonicalMappings: string[];
  pantryExcludedRequirementLabels: string[];
  pantryUnmatchedLabels: string[];
  pantryConflicts: string[];
  broadSearchRequiredCount: number;
  broadSearchTrancheSizes: number[];
  broadSearchRemainingCount: number;
  shoppingPhaseRecoveryAttempts: number;
  shoppingPhaseRecoverySucceeded: boolean;
  manifestRepairSucceeded: boolean;
  selectionSyncSource: string | null;
    finalizationDiagnostics: ParsedSessionReportInput["finalizationDiagnostics"];
    proposalStatus: string | null;
    executionStatus: string | null;
    zeroWriteActions: boolean;
    checkoutInvoked: boolean;
  };
}

export function createSanitizedSessionReport(input: SessionReportInput): SanitizedSessionReport {
  const parsed = SessionReportInputSchema.parse(input);
  const summary = parsed.catalogSummary;
  const browser = parsed.browserTelemetry;
  const terminalAcceptance = parsed.terminalOutputAcceptance;
  const browserBroadSearchAttempts = browser?.totalAttempts ?? null;
  const catalogBackedRequirements = summary?.catalogHits ?? null;
  const estimatedRequirements =
    summary?.proposalConfidenceDistribution.estimated_catalog_match ?? null;
  const manifestOutstandingRequirements =
    parsed.manifestSummary?.unresolvedRequirementIds.length ?? null;
  const catalogUnresolvedRequirements = summary?.unresolved ?? null;
  const catalogResolutionRerunCount = parsed.catalogBudget?.catalogResolutionRerunCount ?? null;
  const catalogIngestedObservationCount =
    terminalAcceptance?.ingestedObservationCount ?? null;
  const terminalOutputDelivered = terminalAcceptance?.terminalOutputDelivered ?? null;
  const terminalOutputAcceptanceAttempts = terminalAcceptance?.attempts ?? 0;
  const terminalOutputLastError = terminalAcceptance?.lastError ?? null;
  const report: SanitizedSessionReport = {
    readableSummary: [
      `SmartCart ${parsed.mode} session`,
      `extension build ${parsed.buildIdentity.extensionVersion} ${parsed.buildIdentity.commit}`,
      parsed.backendBuildIdentity
        ? `backend build ${parsed.backendBuildIdentity.extensionVersion} ${parsed.backendBuildIdentity.commit}`
        : "backend build not available",
      parsed.manifestSummary
        ? `${parsed.manifestSummary.requirementCount} manifest requirements, ${parsed.manifestSummary.internalBatchSizes.length} internal batch(es) with sizes ${parsed.manifestSummary.internalBatchSizes.join(", ")}`
        : "manifest not available",
      summary
        ? `${summary.totalRequirements} requirements, ${summary.catalogHits} catalog-backed, ${summary.liveSearches} catalog-live-source, ${summary.unresolved} catalog unresolved`
        : "catalog resolution not available",
      parsed.catalogBudget
        ? `broad-search budget ${parsed.catalogBudget.cumulativeBroadSearchAttempted}/${parsed.catalogBudget.totalBroadSearchBudget}, ${parsed.catalogBudget.remainingBroadSearchBudget} remaining, ${parsed.catalogBudget.catalogResolutionRerunCount} catalog resolutions`
        : "catalog budget not available",
      browser
        ? `${browser.completedRequirements}/${browser.overallRequirements} browser-work requirements complete, ${browser.terminalFailures} terminal failures, ${browser.totalAttempts} browser broad-search attempts`
        : "browser-work telemetry not available",
      terminalAcceptance
        ? `terminal output accepted: ${String(terminalAcceptance.terminalOutputDelivered)}, ingested observations ${terminalAcceptance.ingestedObservationCount}, attempts ${terminalAcceptance.attempts}`
        : "terminal output acceptance not available",
      `catalog resolution: ${parsed.catalogResolutionStatus ?? "unknown"}`,
      `proposal lifecycle: ${parsed.proposalLifecycleStatus ?? "not_created"}`,
      `active proposal: ${parsed.activeProposalOrigin ?? "none"} ${parsed.activeProposalHashSuffix ?? ""}`.trim(),
      `proposal revision: ${parsed.proposalRevisionStatus}, prior kept: ${String(parsed.priorProposalPreserved)}`,
      parsed.terminalProposalCallIdSuffix
        ? `terminal proposal call ${parsed.terminalProposalCallIdSuffix}, lineage detached: ${String(parsed.terminalProposalLineageDetached)}`
        : `terminal proposal lineage detached: ${String(parsed.terminalProposalLineageDetached)}`,
      `follow-up previous response id used: ${String(parsed.followUpPreviousResponseIdUsed)}`,
      parsed.manifestRevisionAttempted
        ? `manifest revision ${parsed.priorManifestId ?? "unknown"} -> ${parsed.revisedManifestId ?? "unknown"}, reused ${parsed.reusedRequirementCount}, added ${parsed.addedRequirementLabels.join(", ") || "none"}, removed ${parsed.removedRequirementLabels.join(", ") || "none"}`
        : "manifest revision not attempted",
      `proposal created: ${String(parsed.proposalCreated)}, response returned: ${String(parsed.proposalResponseReturned)}, UI acknowledged: ${String(parsed.proposalUiAcknowledged)}`,
      `meal plan: ${parsed.mealPlanStatus}, version ${parsed.mealPlanVersion ?? "none"}, approved: ${String(parsed.mealPlanApproved)}, Walmart before approval: ${String(parsed.WalmartWorkStartedBeforeMealApproval)}`,
      `meal-plan revision: ${parsed.mealPlanRevisionStatus}, selections synced: ${String(parsed.mealSelectionSyncSucceeded)} via ${parsed.selectionSyncSource ?? "unknown"}, kept ${parsed.selectedKeepMealIds.length}, replace ${parsed.selectedReplaceMealIds.length}, remove ${parsed.selectedRemoveMealIds.length}, approval blocker: ${parsed.approvalBlockedReason ?? "none"}`,
      `last successful meal-plan regeneration: version ${parsed.lastSuccessfulMealPlanRevisionVersion ?? "none"}, replaced ${parsed.lastSuccessfulMealPlanRegeneratedCount}`,
      `approved meals match manifest: ${String(parsed.approvedMealsMatchManifest)}`,
      `manifest lifecycle: ${parsed.manifestLifecycleStatus}, shopping ready: ${String(parsed.manifestShoppingReady)}, audit passed: ${String(parsed.manifestAuditPassed)}, semantic match: ${String(parsed.approvedMealSemanticMatch)}, pantry passed: ${String(parsed.pantryReconciliationPassed)}`,
      parsed.missingApprovedIngredientLabels.length > 0
        ? `missing approved ingredients: ${parsed.missingApprovedIngredientLabels.join(", ")}`
        : "missing approved ingredients: none",
      parsed.pantryExcludedRequirementLabels.length > 0
        ? `pantry excluded: ${parsed.pantryExcludedRequirementLabels.join(", ")}`
        : "pantry excluded: none",
      parsed.broadSearchTrancheSizes.length > 0
        ? `broad-search tranches: ${parsed.broadSearchTrancheSizes.join(", ")}, remaining ${parsed.broadSearchRemainingCount}`
        : "broad-search tranches: none",
      `workflow phase: ${parsed.workflowPhase}, manifest build attempts ${parsed.manifestBuildAttempts}, repair attempts ${parsed.manifestRepairAttempts}, mixed recovery ${String(parsed.mixedPhaseRecoverySucceeded)} (${parsed.mixedPhaseRecoveryAttempts}), shopping recovery ${String(parsed.shoppingPhaseRecoverySucceeded)} (${parsed.shoppingPhaseRecoveryAttempts})`,
      `execution: ${parsed.executionStatus ?? "not_started"}`,
      `zero writes: ${String(parsed.zeroWriteActions)}, checkout: ${String(parsed.checkoutInvoked)}`,
    ].join("\n"),
    json: {
      buildIdentity: parsed.buildIdentity,
      backendBuildIdentity: parsed.backendBuildIdentity,
      mode: parsed.mode,
      generatedAt: parsed.generatedAt ?? new Date(0).toISOString(),
      requestSummary: parsed.requestSummary,
      conversationId: parsed.conversationId,
      manifestId: parsed.manifestId,
      manifestSummary: parsed.manifestSummary,
      catalogResolution: summary,
      catalogBudget: parsed.catalogBudget,
      browserTelemetry: browser,
      providerSourceCounts: summary?.sourceCounts ?? {},
      liveSearchBudget: summary?.liveSearchBudget ?? null,
      cacheCatalogHits: summary?.catalogHits ?? null,
      revalidations: summary?.revalidations ?? null,
      liveSearches: summary?.liveSearches ?? null,
      unresolvedRequirements: summary?.unresolved ?? null,
      browserBroadSearchAttempts,
      catalogBackedRequirements,
      estimatedRequirements,
      manifestOutstandingRequirements,
      catalogUnresolvedRequirements,
      catalogResolutionRerunCount,
      catalogIngestedObservationCount,
      terminalOutputDelivered,
      terminalOutputAcceptanceAttempts,
      terminalOutputLastError,
      timing: parsed.timing,
      catalogResolutionStatus: parsed.catalogResolutionStatus,
      proposalLifecycleStatus: parsed.proposalLifecycleStatus,
      activeProposalOrigin: parsed.activeProposalOrigin,
      activeProposalHashSuffix: parsed.activeProposalHashSuffix,
      activeProposalLifecycle: parsed.activeProposalLifecycle,
      proposalRevisionStatus: parsed.proposalRevisionStatus,
      priorProposalPreserved: parsed.priorProposalPreserved,
      priorManifestId: parsed.priorManifestId,
      revisedManifestId: parsed.revisedManifestId,
      manifestRevisionAttempted: parsed.manifestRevisionAttempted,
      manifestRevisionSucceeded: parsed.manifestRevisionSucceeded,
      reusedRequirementCount: parsed.reusedRequirementCount,
      addedRequirementLabels: parsed.addedRequirementLabels,
      removedRequirementLabels: parsed.removedRequirementLabels,
      terminalProposalCallIdSuffix: parsed.terminalProposalCallIdSuffix,
      terminalProposalLineageDetached: parsed.terminalProposalLineageDetached,
      followUpPreviousResponseIdUsed: parsed.followUpPreviousResponseIdUsed,
      followUpErrorStage: parsed.followUpErrorStage,
      followUpErrorCode: parsed.followUpErrorCode,
      proposalCreated: parsed.proposalCreated,
      proposalResponseReturned: parsed.proposalResponseReturned,
      proposalUiAcknowledged: parsed.proposalUiAcknowledged,
      proposalDelivered: parsed.proposalDelivered,
      mealPlanStatus: parsed.mealPlanStatus,
      mealPlanVersion: parsed.mealPlanVersion,
      proposedMealCount: parsed.proposedMealCount,
      keptMealCount: parsed.keptMealCount,
      regeneratedMealCount: parsed.regeneratedMealCount,
      mealPlanApproved: parsed.mealPlanApproved,
      approvalHashSuffix: parsed.approvalHashSuffix,
      activeMealPlanHashSuffix: parsed.activeMealPlanHashSuffix,
      mealPlanRevisionStatus: parsed.mealPlanRevisionStatus,
      priorMealPlanVersion: parsed.priorMealPlanVersion,
      currentMealPlanVersion: parsed.currentMealPlanVersion,
      selectedKeepMealIds: parsed.selectedKeepMealIds,
      selectedReplaceMealIds: parsed.selectedReplaceMealIds,
      selectedRemoveMealIds: parsed.selectedRemoveMealIds,
      mealSelectionSyncSucceeded: parsed.mealSelectionSyncSucceeded,
      mealPlanRevisionAttempted: parsed.mealPlanRevisionAttempted,
      mealPlanRevisionSucceeded: parsed.mealPlanRevisionSucceeded,
      preservedMealCount: parsed.preservedMealCount,
      replacedMealCount: parsed.replacedMealCount,
      removedMealCount: parsed.removedMealCount,
      mealPlanCanceled: parsed.mealPlanCanceled,
      approvalBlockedReason: parsed.approvalBlockedReason,
      approvedMealIds: parsed.approvedMealIds,
      manifestMealIds: parsed.manifestMealIds,
      approvedMealsMatchManifest: parsed.approvedMealsMatchManifest,
      lastSuccessfulMealPlanRevisionVersion: parsed.lastSuccessfulMealPlanRevisionVersion,
      lastSuccessfulMealPlanRegeneratedCount: parsed.lastSuccessfulMealPlanRegeneratedCount,
      WalmartWorkStartedBeforeMealApproval: parsed.WalmartWorkStartedBeforeMealApproval,
      workflowPhase: parsed.workflowPhase,
      mixedPhaseStepDetected: parsed.mixedPhaseStepDetected,
      mixedPhaseRecoveryAttempts: parsed.mixedPhaseRecoveryAttempts,
      mixedPhaseRecoverySucceeded: parsed.mixedPhaseRecoverySucceeded,
      deferredToolNames: parsed.deferredToolNames,
      manifestBuildAttempts: parsed.manifestBuildAttempts,
      manifestRepairAttempts: parsed.manifestRepairAttempts,
      manifestBuildSucceeded: parsed.manifestBuildSucceeded,
      manifestLifecycleStatus: parsed.manifestLifecycleStatus,
      manifestObjectCreated: parsed.manifestObjectCreated,
      manifestSchemaValid: parsed.manifestSchemaValid,
      manifestAuditStatus: parsed.manifestAuditPassed ? "passed" : "blocked_or_review",
      manifestAuditPassed: parsed.manifestAuditPassed,
      approvedPlanSemanticsPassed: parsed.approvedPlanSemanticsPassed,
      manifestShoppingReady: parsed.manifestShoppingReady,
      blockingAuditIssueCodes: parsed.blockingAuditIssueCodes,
      blockingAuditIssuePaths: parsed.blockingAuditIssuePaths,
      blockingRecipeIds: parsed.blockingRecipeIds,
      blockingIngredientIds: parsed.blockingIngredientIds,
      approvedMealIdMatch: parsed.approvedMealIdMatch,
      approvedMealSemanticMatch: parsed.approvedMealSemanticMatch,
      missingApprovedIngredientLabels: parsed.missingApprovedIngredientLabels,
      transformedApprovedIngredientMappings: parsed.transformedApprovedIngredientMappings,
      unexpectedManifestIngredientLabels: parsed.unexpectedManifestIngredientLabels,
      pantryReconciliationPassed: parsed.pantryReconciliationPassed,
      pantryInputLabels: parsed.pantryInputLabels,
      pantryCanonicalMappings: parsed.pantryCanonicalMappings,
      pantryExcludedRequirementLabels: parsed.pantryExcludedRequirementLabels,
      pantryUnmatchedLabels: parsed.pantryUnmatchedLabels,
      pantryConflicts: parsed.pantryConflicts,
      broadSearchRequiredCount: parsed.broadSearchRequiredCount,
      broadSearchTrancheSizes: parsed.broadSearchTrancheSizes,
      broadSearchRemainingCount: parsed.broadSearchRemainingCount,
      shoppingPhaseRecoveryAttempts: parsed.shoppingPhaseRecoveryAttempts,
      shoppingPhaseRecoverySucceeded: parsed.shoppingPhaseRecoverySucceeded,
      manifestRepairSucceeded: parsed.manifestRepairSucceeded,
      selectionSyncSource: parsed.selectionSyncSource,
      finalizationDiagnostics: parsed.finalizationDiagnostics,
      proposalStatus: parsed.proposalStatus,
      executionStatus: parsed.executionStatus,
      zeroWriteActions: parsed.zeroWriteActions,
      checkoutInvoked: parsed.checkoutInvoked,
    },
  };
  return sanitizeSessionReport(report);
}

export function sessionReportContainsProhibitedData(report: SanitizedSessionReport): boolean {
  const text = JSON.stringify(report);
  return /(cookie|set-cookie|payment|address|credential|password|token|rawHtml|<html|walmart session)/i.test(text);
}

export function mobileMilestones(): string[] {
  return [
    "account/profile/settings",
    "SmartCart conversation",
    "recipe and proposal review",
    "paired extension status",
    "remote CartJob launch",
    "live execution progress",
    "retailer handoff",
    "official retailer adapter when available",
  ];
}

function makeCartExecutionEvent(
  job: CartJob,
  type: CartExecutionEventType,
  message: string,
  completedCount = 0,
  totalCount = 0,
): CartExecutionEvent {
  return {
    eventId: `${job.cartJobId}:${type}:${completedCount}:${totalCount}`,
    cartJobId: job.cartJobId,
    type,
    createdAt: new Date(0).toISOString(),
    message,
    completedCount,
    totalCount,
    zeroWriteActions: job.zeroWriteActions,
    checkoutInvoked: job.checkoutInvoked,
  };
}

function statusForEvent(current: CartJobStatus, event: CartExecutionEventType): CartJobStatus {
  if (current === "canceled") {
    return "canceled";
  }
  switch (event) {
    case "assigned":
      return "assigned";
    case "permission_requested":
    case "permission_granted":
      return "permission_requested";
    case "progress":
      return "running";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "canceled":
      return "canceled";
    default:
      return current;
  }
}

function sanitizeSessionReport(report: SanitizedSessionReport): SanitizedSessionReport {
  const raw = JSON.stringify(report);
  const sanitized = raw
    .replace(/cookie/gi, "redacted")
    .replace(/token/gi, "redacted")
    .replace(/credential/gi, "redacted")
    .replace(/payment/gi, "redacted")
    .replace(/address/gi, "redacted")
    .replace(/rawHtml/gi, "redacted");
  return JSON.parse(sanitized) as SanitizedSessionReport;
}
