// Durable source-search jobs: follow a job to its first results page and read further pages.
//
// One implementation for every searchcode.ai client: the library, the command line and the MCP
// server all follow jobs through it, and @searchcode/core ships this file unchanged. It imports
// nothing: each client passes its own route caller and error class to createSearchJobs().
//
// Customer searches are always durable jobs: `GET /search` answers 202 with a queued job, not
// rows. Every tier publishes page-first — the job completes once its first chunk is verified, and
// reading past that chunk with the page's `cursor` resumes the search: the results route answers
// 202 {code:"RESULTS_CONTINUING"} until the next chunk is published. Reading the results of a job
// that is still queued or running answers 409 RESULTS_NOT_READY. Status and results reads cost no
// credits and have their own rate allowance (at least 120/min), so following a job never uses up
// the plan's request rate.

export const SEARCH_TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled', 'expired']);

/** How long a command-line or library call follows a job before it gives up with an error. */
export const SEARCH_FOLLOW_TIMEOUT_MS = 11 * 60_000;

/**
 * How long an agent tool waits for rows before it returns the job id and cursor instead. MCP
 * clients cancel a tool call after 60 s by default, so the wait ends in time to answer.
 */
export const SEARCH_TOOL_WAIT_MS = 50_000;

export const SEARCH_POLL_FIRST_MS = 2_000;
export const SEARCH_POLL_MAX_MS = 10_000;

export function sleepFor(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason || new Error('aborted')); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason || new Error('aborted')); }, { once: true });
  });
}

/**
 * The handle a bounded wait returns when the job has no rows for it yet. Read on with the same
 * `search_id` and `cursor` (the results route, `searchResults`, or the `get_search_results` tool).
 */
export function pendingSearch(id, status, cursor) {
  const where = cursor ? ' with this cursor' : '';
  return {
    pending: true,
    search_id: id,
    status: status || 'running',
    cursor: cursor ?? null,
    message: `search ${id} is still ${status || 'running'}; read its results again${where} in a few seconds. ` +
      'Reading results costs no credits.',
  };
}

/**
 * Name the call that reads on, for an agent reading through tools: the same read again on a
 * pending handle, the read of the page's cursor on a page with more rows.
 */
export function withNextCall(out, tool) {
  const id = out?.search_id;
  if (!id || !(out.pending || (out.has_more && out.cursor))) return out;
  return { ...out, next_call: { tool, arguments: out.cursor ? { id, cursor: out.cursor } : { id } } };
}

/**
 * Build the job helpers over one client's transport.
 *
 * `callRoute(cfg, routeId, { pathParams, query, signal })` performs one request and throws
 * `ApiError` (with `.code`) on a non-2xx. Every helper takes `sleep` for tests and `signal` for
 * cancellation. A helper given `timeoutMs` throws SEARCH_FOLLOW_TIMEOUT at the deadline; one given
 * `waitMs` returns a pendingSearch() handle there instead.
 */
export function createSearchJobs({ callRoute, ApiError }) {
  function failure(job) {
    const code = job?.failure?.code || `SEARCH_${String(job?.status || 'FAILED').toUpperCase()}`;
    const message = job?.failure?.message || `search ${job?.status || 'failed'}`;
    return new ApiError(0, code, message);
  }

  const terminal = (state) => SEARCH_TERMINAL_STATUSES.includes(String(state?.status || ''));
  const nextDelay = (delay) => Math.min(Math.round(delay * 1.5), SEARCH_POLL_MAX_MS);

  function budget({ timeoutMs, waitMs }) {
    const bounded = waitMs !== undefined;
    return { bounded, deadline: Date.now() + (bounded ? waitMs : timeoutMs ?? SEARCH_FOLLOW_TIMEOUT_MS) };
  }

  // Sleep toward the next poll. A bounded wait sleeps up to its deadline and polls once more
  // there, so a job that finishes in the last seconds is still read; past it, report false.
  // A followed job gives up before a sleep would cross its deadline, as it always has.
  async function pause(delay, { bounded, deadline }, sleep, signal) {
    const remaining = deadline - Date.now();
    if (bounded ? remaining <= 0 : delay > remaining) return false;
    await sleep(Math.min(delay, remaining), signal);
    return true;
  }

  function timedOut(id, status, cursor, { bounded }) {
    if (bounded) return pendingSearch(id, status, cursor);
    const next = cursor ? 'read the cursor again later' : `poll /searches/${id} later`;
    throw new ApiError(0, 'SEARCH_FOLLOW_TIMEOUT', `search ${id} is still ${status}; ${next}`);
  }

  // Poll the job's status until it is terminal: {state} once completed, {waiting} at the deadline.
  async function settle(cfg, id, state, clock, { signal, sleep }) {
    let delay = SEARCH_POLL_FIRST_MS;
    while (!terminal(state)) {
      if (!(await pause(delay, clock, sleep, signal))) return { waiting: state };
      delay = nextDelay(delay);
      state = await callRoute(cfg, 'source_search_status', { pathParams: { id }, signal });
    }
    if (state.status !== 'completed') throw failure(state);
    return { state };
  }

  // Read one page, waiting while a page-first job searches for the chunk the cursor points into.
  // A job that is not finished yet (409 RESULTS_NOT_READY) is waited for through its status.
  async function page(cfg, id, { cursor, limit }, clock, { signal, sleep }) {
    let delay = SEARCH_POLL_FIRST_MS;
    for (;;) {
      try {
        const served = await callRoute(cfg, 'source_search_results', {
          pathParams: { id }, query: { cursor, limit }, signal,
        });
        if (served?.code !== 'RESULTS_CONTINUING') return served;
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'RESULTS_NOT_READY') throw error;
        const state = await callRoute(cfg, 'source_search_status', { pathParams: { id }, signal });
        const settled = await settle(cfg, id, state, clock, { signal, sleep });
        if (settled.waiting) return timedOut(id, settled.waiting.status, cursor, clock);
        // Having waited for the job to finish, read at once. A job that was already complete yet
        // not readable waits a poll interval below, so the reads never spin.
        if (!terminal(state)) continue;
      }
      if (!(await pause(delay, clock, sleep, signal))) return timedOut(id, 'continuing', cursor, clock);
      delay = nextDelay(delay);
    }
  }

  /**
   * Read one results page of a search job. Pass `cursor` from the previous page to read on.
   * Returns the served page (`has_more`, and `cursor` for the next page), or with `waitMs` a
   * pendingSearch() handle when no page arrived in time.
   */
  async function readSearchResults(cfg, id, { cursor, limit, signal, sleep = sleepFor, timeoutMs, waitMs } = {}) {
    return page(cfg, id, { cursor, limit }, budget({ timeoutMs, waitMs }), { signal, sleep });
  }

  /**
   * Follow a job returned by `GET /search` or `POST /searches` to its first results page. A body
   * that is already a results page (no pending job) is returned unchanged. Failed, cancelled and
   * expired jobs throw an ApiError carrying the job's failure code. With `waitMs`, a job that has
   * no rows by then comes back as a pendingSearch() handle instead of an error.
   */
  async function followSearch(cfg, job, { signal, sleep = sleepFor, timeoutMs, waitMs } = {}) {
    if (!job || typeof job.search_id !== 'string' || Array.isArray(job.results)) return job;
    const clock = budget({ timeoutMs, waitMs });
    const settled = await settle(cfg, job.search_id, job, clock, { signal, sleep });
    if (settled.waiting) return carryCredits(job, timedOut(job.search_id, settled.waiting.status, null, clock));
    // The first page is read at the job's own page size, not `limit`: the gateway may set a smaller
    // first page than asked (a Free job publishes 10 rows, then continues), and reading `limit` rows
    // would wait for rows the job has not published yet.
    return carryCredits(job, await page(cfg, job.search_id, {}, clock, { signal, sleep }));
  }

  // The create call is the one that charged; its balance belongs on what the caller sees.
  function carryCredits(job, out) {
    if (out && job._creditsRemaining !== undefined && out._creditsRemaining === undefined) {
      out._creditsRemaining = job._creditsRemaining;
    }
    return out;
  }

  return { followSearch, readSearchResults };
}
