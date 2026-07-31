export function normalizeWalmartUrl(rawUrl: string, base = "https://www.walmart.com"): string | null {
  try {
    const url = new URL(rawUrl, base);
    url.hash = "";
    if (url.protocol !== "https:" || (url.hostname !== "www.walmart.com" && url.hostname !== "walmart.com")) {
      return null;
    }
    if (["javascript:", "data:", "file:"].includes(url.protocol)) {
      return null;
    }
    url.hostname = "www.walmart.com";
    return url.toString();
  } catch {
    return null;
  }
}

export function canonicalizeWalmartProductUrl(rawUrl: string, base = "https://www.walmart.com"): string | null {
  const normalized = normalizeWalmartUrl(rawUrl, base);
  if (!normalized) {
    return null;
  }
  const url = new URL(normalized);
  if (!url.pathname.includes("/ip/")) {
    return null;
  }
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function validateWalmartUrl(rawUrl: string): string | null {
  try {
    return normalizeWalmartUrl(new URL(rawUrl).toString());
  } catch {
    return null;
  }
}

export function buildWalmartSearchUrl(query: string): string {
  const url = new URL("https://www.walmart.com/search");
  url.searchParams.set("q", query.trim().slice(0, 120));
  return url.toString();
}

export function deriveWalmartItemId(productUrl: string): string | null {
  const normalized = canonicalizeWalmartProductUrl(productUrl);
  if (!normalized) {
    return null;
  }
  const url = new URL(normalized);
  const pathId = url.pathname.match(/\/ip\/(?:[^/]+\/)?([0-9A-Za-z]+)/)?.[1];
  if (pathId) {
    return pathId.slice(0, 80);
  }
  const queryId = url.searchParams.get("athbdg") ?? url.searchParams.get("itemId");
  return queryId ? queryId.slice(0, 80) : null;
}

export function isWalmartProductUrl(productUrl: string): boolean {
  const normalized = normalizeWalmartUrl(productUrl);
  return Boolean(normalized && new URL(normalized).pathname.includes("/ip/"));
}
