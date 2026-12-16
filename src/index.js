// GENERATED from the searchcode.ai customer API contract. Do not edit by hand.
// Shared HTTP client for the searchcode.ai customer API.

// Every request targets the customer plane (`${baseUrl}/api/v1/*`), authenticated with a
// metered API key and gated per-key by tier, credits, and rate.
//
// Config:
//   SEARCHCODE_API_KEY — your API key, sent as the `x-api-key` header.
//   SEARCHCODE_API_URL — gateway base URL (default https://searchcode.ai).

import {
  CUSTOMER_API_PREFIX,
  CUSTOMER_API_ROUTES,
  coerceParam,
  customerApiPath,
  customerApiRoute,
} from './contract.js';
import { createSearchJobs } from './search-jobs.js';

export * from './contract.js';
export {
  SEARCH_FOLLOW_TIMEOUT_MS,
  SEARCH_TERMINAL_STATUSES,
  SEARCH_TOOL_WAIT_MS,
  pendingSearch,
  withNextCall,
} from './search-jobs.js';

export const DEFAULT_BASE_URL = 'https://searchcode.ai';

export function configFromEnv(env = process.env) {
  return {
    baseUrl: (env.SEARCHCODE_API_URL || DEFAULT_BASE_URL).replace(/\/$/, ''),
    apiKey: env.SEARCHCODE_API_KEY || '',
  };
}

/** Thrown for any non-2xx, carrying the gateway's {error, code} plus the HTTP status. */
export class ApiError extends Error {
  constructor(status, code, message, creditsRemaining) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.creditsRemaining = creditsRemaining;
  }
}

/** A human-readable hint for the gateway's error codes. */
export function hintFor(code) {
  switch (code) {
    case 'OUT_OF_CREDITS': return 'top up credits or upgrade your plan';
    case 'TIER_FORBIDDEN': return 'this endpoint requires a higher plan';
    case 'RATE_LIMITED': return 'slow down; per-key rate limit hit';
    case 'MISSING_API_KEY':
    case 'INVALID_API_KEY': return 'set SEARCHCODE_API_KEY';
    case 'INVALID_REQUEST': return 'check the arguments you passed';
    default: return '';
  }
}

async function request(cfg, path, params = {}, { method = 'GET', body, signal, responseMaxBytes } = {}) {
  const url = new URL(cfg.baseUrl + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers = { accept: 'application/json' };
  if (cfg.apiKey) headers['x-api-key'] = cfg.apiKey;
  if (body !== undefined) headers['content-type'] = 'application/json';

  let resp;
  try {
    resp = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw signal.reason || e;
    throw new ApiError(0, 'NETWORK', `cannot reach ${cfg.baseUrl}: ${e.message}`);
  }

  const creditsRemaining = resp.headers.get('x-credits-remaining');
  const text = responseMaxBytes
    ? await boundedText(resp, responseMaxBytes, signal)
    : await resp.text();

  let payload;
  try { payload = text ? JSON.parse(text) : {}; } catch { payload = { raw: text }; }

  if (!resp.ok) {
    // The gateway speaks two error envelopes: the canonical `api-error.v1`
    // ({error: {code, message, retryable}, schema_version}) that its middleware applies, and a
    // flat {error, code} from a few hand-written handlers. Read both, or a coded error arrives
    // as a bare HTTP status with an unreadable message.
    const nested = payload.error && typeof payload.error === 'object' ? payload.error : null;
    const code = nested?.code ?? payload.code ?? `HTTP_${resp.status}`;
    const message = nested?.message
      ?? (typeof payload.error === 'string' ? payload.error : null)
      ?? text
      ?? resp.statusText;
    const error = new ApiError(resp.status, code, message, creditsRemaining);
    if (nested && typeof nested.retryable === 'boolean') error.retryable = nested.retryable;
    throw error;
  }
  if (creditsRemaining !== null) payload._creditsRemaining = Number(creditsRemaining);
  return payload;
}

async function boundedText(response, limit, signal) {
  const tooBig = () => new ApiError(0, 'RESPONSE_SIZE_LIMIT', 'response exceeds its byte limit');
  const declared = response.headers.get('content-length');
  if (declared && /^\d+$/.test(declared) && BigInt(declared) > BigInt(limit)) {
    await response.body?.cancel();
    throw tooBig();
  }
  if (!response.body?.getReader) throw new ApiError(0, 'INVALID_RESPONSE', 'response has no readable body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let text = '', bytes = 0, complete = false;
  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason || new Error('request aborted');
      const { value, done } = await reader.read();
      if (done) { text += decoder.decode(); complete = true; return text; }
      bytes += value.byteLength;
      if (bytes > limit) throw tooBig();
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Call any customer route by its contract id. */
export function callRoute(cfg, routeId, { pathParams = {}, query = {}, body, signal, responseMaxBytes } = {}) {
  const route = customerApiRoute(routeId);
  if (route.auth !== 'api_key') {
    throw new Error(`${routeId} is not a customer API-key route`);
  }
  return request(
    cfg,
    `${CUSTOMER_API_PREFIX}${customerApiPath(routeId, pathParams)}`,
    query,
    { method: route.method, body, signal, responseMaxBytes },
  );
}

/**
 * Call any customer route with one flat argument object: each declared param goes to the path,
 * the query string or the JSON body by its `in`, coerced to its declared type first.
 */
export function callOperation(cfg, routeId, args = {}, { signal } = {}) {
  const route = customerApiRoute(routeId);
  const declared = new Set((route.params ?? []).map((param) => param.name));
  for (const name of Object.keys(args)) {
    if (!declared.has(name)) throw new Error(`${routeId} has no parameter ${name}`);
  }
  const pathParams = {};
  const query = {};
  let body;
  for (const param of route.params ?? []) {
    const value = coerceParam(param, args[param.name]);
    if (value === undefined || value === null || value === '') {
      if (param.required) throw new Error(`${routeId} needs ${param.name}`);
      continue;
    }
    if (param.in === 'path') pathParams[param.name] = value;
    else if (param.in === 'body') (body ??= {})[param.name] = value;
    else if (Array.isArray(value)) query[param.name] = value.join(',');
    else query[param.name] = typeof value === 'object' ? JSON.stringify(value) : value;
  }
  if (route.method === 'POST') body ??= {};
  return callRoute(cfg, routeId, { pathParams, query, body, signal });
}

/**
 * A source search is a durable job: `GET /search` answers 202 with a queued job, not rows.
 * `followSearch(cfg, job)` waits for the job and returns its first results page;
 * `readSearchResults(cfg, id, { cursor })` reads a page (pass the previous page's cursor to read
 * on). Both follow for up to 11 minutes and then throw SEARCH_FOLLOW_TIMEOUT, or with `waitMs`
 * return `{ pending: true, search_id, cursor }` at that deadline instead, to read again later.
 */
export const { followSearch, readSearchResults } = createSearchJobs({ callRoute, ApiError });

/** Credits the contract charges for a route. */
export function creditsFor(routeId) {
  return customerApiRoute(routeId).meter?.credits ?? 1;
}

/** Minimum plan a route requires. */
export function minTierFor(routeId) {
  return customerApiRoute(routeId).minTier ?? 'free';
}

// ── named operations, one per contract npmOperation ──
export const Api = {
  /** search_source — 5 credits ($0.05), Free+. Follows the job to its first results page. */
  searchSource: async (cfg, args = {}, { signal, follow = true, sleep, timeoutMs, waitMs } = {}) => {
    const job = await callOperation(cfg, 'source_search_sync', args, { signal });
    return follow ? followSearch(cfg, job, { signal, sleep, timeoutMs, waitMs }) : job;
  },
  /** search_poll — 0 credits ($0.00), Free+. Waits while the job is still searching. */
  searchResults: (cfg, { id, cursor, limit } = {}, { signal, sleep, timeoutMs, waitMs } = {}) =>
    readSearchResults(cfg, id, {
      cursor,
      limit: coerceParam({ name: 'limit', type: 'integer' }, limit),
      signal, sleep, timeoutMs, waitMs,
    }),
  /** facet_count — 1 credit ($0.01), Free+. */
  facetCount: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'facet_count', { query, signal }),
  /** tech_query — 3 credits ($0.03), Free+. */
  techQuery: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'tech_query', args, { signal }),
  /** domain_export — 5 credits ($0.05), Enterprise+. */
  exportTechnology: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'domain_export', { query, signal }),
  /** tech_lookup — 3 credits ($0.03), Pro+. */
  techLookup: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'site_profile', { query, signal }),
  /** site_list — 1 credit ($0.01), Pro+. */
  siteList: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'site_list', args, { signal }),
  /** source_read — 5 credits ($0.05), Pro+. */
  readSource: (cfg, { blob_hash, ...query } = {}, { signal } = {}) =>
    callRoute(cfg, 'source_read', { pathParams: { blob_hash }, query, signal }),
  /** owner_graph — 5 credits ($0.05), Pro+. */
  ownerGraph: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'owner_graph', args, { signal }),
  /** domain_browse — 1 credit ($0.01), Free+. */
  browseDomains: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'domain_browse', args, { signal }),
  /** shop_browse — 1 credit ($0.01), Enterprise+. */
  listShops: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'shop_browse', args, { signal }),
  /** shop_stats — 1 credit ($0.01), Enterprise+. */
  shopStats: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'shop_stats', { query, signal }),
  /** shop_products — 2 credits ($0.02), Enterprise+. */
  shopProducts: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'shop_products', args, { signal }),
  /** shop_browse — 1 credit ($0.01), Enterprise+. */
  discoverShops: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'shop_discovery', args, { signal }),
  /** shop_products — 2 credits ($0.02), Enterprise+. */
  shopCatalog: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'shop_catalog_v2', args, { signal }),
  /** shop_products — 2 credits ($0.02), Enterprise+. */
  shopCatalogDocument: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'shop_catalog_document', args, { signal }),
  /** places_v1 — 0.4 credits ($0.004), Free+. */
  placesV1FindPlace: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'places_v1_find_place', { query, signal }),
  /** places_v1 — 0.4 credits ($0.004), Free+. */
  placesV1TextSearch: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v1_text_search', args, { signal }),
  /** places_v1 — 0.4 credits ($0.004), Free+. */
  placesV1NearbySearch: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v1_nearby_search', args, { signal }),
  /** places_v1 — 0.4 credits ($0.004), Free+. */
  placesV1Details: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'places_v1_details', { query, signal }),
  /** places_v1 — 0.4 credits ($0.004), Free+. */
  placesV1Autocomplete: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v1_autocomplete', args, { signal }),
  /** places_v1 — 0.4 credits ($0.004), Free+. */
  placesV1QueryAutocomplete: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v1_query_autocomplete', args, { signal }),
  /** places_v2 — 0.5 credits ($0.005), Free+. */
  placesV2SearchText: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v2_search_text', args, { signal }),
  /** places_v2 — 0.5 credits ($0.005), Free+. */
  placesV2SearchNearby: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v2_search_nearby', args, { signal }),
  /** places_v2 — 0.5 credits ($0.005), Free+. */
  placesV2Autocomplete: (cfg, args = {}, { signal } = {}) =>
    callOperation(cfg, 'places_v2_autocomplete', args, { signal }),
  /** places_v2 — 0.5 credits ($0.005), Free+. */
  placesV2Details: (cfg, { place_id, ...query } = {}, { signal } = {}) =>
    callRoute(cfg, 'places_v2_details', { pathParams: { place_id }, query, signal }),
  /** social_snapshot — 1 credit ($0.01), Enterprise+. */
  socialSnapshotIndex: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'social_snapshot', { query, signal }),
  /** social_snapshot_account — 2 credits ($0.02), Enterprise+. */
  socialSnapshotAccount: (cfg, { platform, account, ...query } = {}, { signal } = {}) =>
    callRoute(cfg, 'social_snapshot_account', { pathParams: { platform, account }, query, signal }),
  /** social_snapshot_csv — 5 credits ($0.05), Enterprise+. */
  socialSnapshotCsv: (cfg, query = {}, { signal } = {}) =>
    callRoute(cfg, 'social_snapshot_csv', { query, signal }),
};

/** Every operation name this client exposes, from the contract. */
export const OPERATIONS = Object.freeze(["searchSource","searchResults","facetCount","techQuery","exportTechnology","techLookup","siteList","readSource","ownerGraph","browseDomains","listShops","shopStats","shopProducts","discoverShops","shopCatalog","shopCatalogDocument","placesV1FindPlace","placesV1TextSearch","placesV1NearbySearch","placesV1Details","placesV1Autocomplete","placesV1QueryAutocomplete","placesV2SearchText","placesV2SearchNearby","placesV2Autocomplete","placesV2Details","socialSnapshotIndex","socialSnapshotAccount","socialSnapshotCsv"]);
