export function normalizeWalmartUrl(rawUrl: string, base = window.location.href): string | null {
  try {
    const url = new URL(rawUrl, base);
    url.hash = "";
    if (url.protocol !== "https:" || (url.hostname !== "www.walmart.com" && url.hostname !== "walmart.com")) {
      return null;
    }
    url.hostname = "www.walmart.com";
    return url.toString();
  } catch {
    return null;
  }
}

export function canonicalizeWalmartProductUrl(rawUrl: string, base = window.location.href): string | null {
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

export function buildWalmartSearchUrl(query: string): string {
  const url = new URL("https://www.walmart.com/search");
  url.searchParams.set("q", query.trim().slice(0, 120));
  return url.toString();
}

export function deriveWalmartItemId(productUrl: string): string | null {
  const normalized = canonicalizeWalmartProductUrl(productUrl, "https://www.walmart.com");
  if (!normalized) {
    return null;
  }
  const pathId = new URL(normalized).pathname.match(/\/ip\/(?:[^/]+\/)?([0-9A-Za-z]+)/)?.[1];
  return pathId ? pathId.slice(0, 80) : null;
}

export function isSafeWalmartProductUrl(productUrl: string): boolean {
  const normalized = normalizeWalmartUrl(productUrl, "https://www.walmart.com");
  return Boolean(normalized && new URL(normalized).pathname.includes("/ip/"));
}
