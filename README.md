<!--
  GENERATED. This repository is produced from the searchcode.ai customer API contract.
  Edits here are overwritten on the next contract change — open an issue instead.
-->

# @searchcode/core

[![npm](https://img.shields.io/npm/v/@searchcode/core.svg)](https://www.npmjs.com/package/@searchcode/core) [![license](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)

The shared HTTP client for the [searchcode.ai](https://searchcode.ai) customer API — search the HTML,
JavaScript and CSS of the public web, identify the technologies behind any domain, and find the
sites that share an operator.

This package is the engine behind [`@searchcode/cli`](https://github.com/searchcode-ai/searchcode-cli) and
[`@searchcode/mcp`](https://github.com/searchcode-ai/searchcode-mcp). Install it directly when you want the API from your
own code; install one of those when you want a command or an agent tool.

## Install

```bash
npm install @searchcode/core
```

## Use

```js
import { Api, configFromEnv } from '@searchcode/core';

const cfg = configFromEnv();            // reads SEARCHCODE_API_KEY

// A search runs as a job. searchSource waits for it and returns the first page of results.
let page = await Api.searchSource(cfg, { q: 'js.stripe.com/v3', country: ['DE', 'AT'] });
for (const row of page.results) console.log(row.domain);

// Read on with the page's cursor. Reading results costs no credits.
while (page.has_more && page.cursor) {
  page = await Api.searchResults(cfg, { id: page.search_id, cursor: page.cursor });
  for (const row of page.results) console.log(row.domain);
}
```

`searchSource` follows the job for up to 11 minutes. Pass `{ waitMs }` as its third argument to
wait less: when no page is ready by then it returns `{ pending: true, search_id, cursor }`, which
`searchResults` reads later.

Set `SEARCHCODE_API_KEY` to your key. `SEARCHCODE_API_URL` overrides the gateway, which
defaults to `https://searchcode.ai`. [Get a key](https://searchcode.ai/) — the free plan needs no card.

## Operations

Each one maps to a single API route, charges the credits shown, and needs the plan shown.
`searchSource` also follows the job it starts, through the job's status and results routes,
which cost no credits.

| Operation | Credits | Plan | What it does |
| --- | --- | --- | --- |
| `searchSource` | 5 | Free | Search the source code of the public web |
| `searchResults` | 0 | Free | Read the next page of a source search |
| `facetCount` | 1 | Free | Count the sites carrying one signal |
| `techQuery` | 3 | Free | List every site using a technology |
| `exportTechnology` | 5 | Enterprise | Export matching domains in bulk |
| `techLookup` | 3 | Pro | Show what one domain is built with |
| `siteList` | 1 | Pro | Page through one list of a domain profile |
| `readSource` | 5 | Pro | Read the retained source behind a search hit |
| `ownerGraph` | 5 | Pro | Find domains sharing a tracking identifier |
| `browseDomains` | 1 | Free | Browse the ranked domain index |
| `listShops` | 1 | Enterprise | Browse captured e-commerce storefronts |
| `shopStats` | 1 | Enterprise | Aggregate statistics over the shop catalog |
| `shopProducts` | 2 | Enterprise | Read captured product records |
| `discoverShops` | 1 | Enterprise | Discover storefronts with resumable paging |
| `shopCatalog` | 2 | Enterprise | Read a store catalog page by page |
| `shopCatalogDocument` | 2 | Enterprise | Fetch one catalog document |
| `placesV1FindPlace` | 0.4 | Free | Find a place from a name, address or phone number (Places Legacy-compatible). |
| `placesV1TextSearch` | 0.4 | Free | Search places by free-text query, up to 20 results per page (Places Legacy-compatible). |
| `placesV1NearbySearch` | 0.4 | Free | List places near a point, filtered by keyword or type (Places Legacy-compatible). |
| `placesV1Details` | 0.4 | Free | Get full details for one place by place_id (Places Legacy-compatible). |
| `placesV1Autocomplete` | 0.4 | Free | Place predictions for a partial input, for search-as-you-type (Places Legacy-compatible). |
| `placesV1QueryAutocomplete` | 0.4 | Free | Query predictions (places and search phrases) for a partial input (Places Legacy-compatible). |
| `placesV2SearchText` | 0.5 | Free | Search places by free-text query (Places New-compatible searchText). |
| `placesV2SearchNearby` | 0.5 | Free | List places inside a circle, filtered by type (Places New-compatible searchNearby). |
| `placesV2Autocomplete` | 0.5 | Free | Place and query predictions for a partial input (Places New-compatible autocomplete). |
| `placesV2Details` | 0.5 | Free | Get full details for one place by ID (Places New-compatible place details). |
| `socialSnapshotIndex` | 1 | Enterprise | The social snapshot manifest: collected date, window, per-platform accounts with item, transcript and transcript-source counts, plus TikTok keyword-search and hashtag discovery samples. |
| `socialSnapshotAccount` | 2 | Enterprise | One account's full social snapshot records: every item with engagement metrics and transcript text or a video source for external speech-to-text. |
| `socialSnapshotCsv` | 5 | Enterprise | Every item in the social snapshot as one CSV document (platform, account, engagement metrics, transcript, transcript source, URL). |

## Errors

Every non-2xx throws an `ApiError` carrying the HTTP status, the gateway's error code, and the
credits you have left.

```js
import { ApiError, hintFor } from '@searchcode/core';

try {
  await Api.searchSource(cfg, { q: 'needle' });
} catch (error) {
  if (error instanceof ApiError) {
    console.error(error.status, error.code, error.message, hintFor(error.code));
  }
}
```

## How this repository is produced

Every file here is generated from the searchcode.ai customer API contract. When the API changes,
the contract changes, these packages are regenerated, their tests run, and a new version is
published. That is why the commands, tools, credit costs and plan requirements documented here
can never drift from what the API actually does.

Found a problem? [Open an issue](https://github.com/searchcode-ai) — please don't send a pull request against generated
files, they are overwritten on the next contract change.

## Links

- [Documentation](https://searchcode.ai/docs/)
- [Free source search, no account needed](https://searchcode.ai/)
- [Plans and pricing](https://searchcode.ai/docs/plans/)
- Contact: hello@searchcode.ai

## License

MIT
