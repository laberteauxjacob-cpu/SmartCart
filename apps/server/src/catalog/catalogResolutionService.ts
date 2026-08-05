import {
  InMemoryCatalogRepository,
  LocalDevelopmentCatalogRepository,
  defaultCandidateProviders,
  resolveCatalogRequirements,
  type CandidateProvider,
  type CatalogRepository,
  type ResolveCatalogRequirementsInput,
  type ResolveCatalogRequirementsOutput,
} from "@smartcart/catalog-core";

export interface CatalogResolutionServiceOptions {
  repository?: CatalogRepository;
  providers?: CandidateProvider[];
}

export interface CatalogResolutionService {
  readonly repository: CatalogRepository;
  resolveCatalogRequirements(
    input: ResolveCatalogRequirementsInput,
  ): Promise<ResolveCatalogRequirementsOutput>;
}

export function createCatalogResolutionService(
  options: CatalogResolutionServiceOptions = {},
): CatalogResolutionService {
  const repository = options.repository ?? new LocalDevelopmentCatalogRepository();
  const providers = options.providers ?? defaultCandidateProviders();
  return {
    repository,
    resolveCatalogRequirements: (input) =>
      resolveCatalogRequirements(input, repository, providers),
  };
}

export function createInMemoryCatalogResolutionService(
  options: Omit<CatalogResolutionServiceOptions, "repository"> = {},
): CatalogResolutionService {
  return createCatalogResolutionService({
    ...options,
    repository: new InMemoryCatalogRepository(),
  });
}
