/**
 * FreePI request gate.
 *
 * FreePI's chat endpoint is not plain OpenAI: it needs three headers per
 * request, and it signals a stale client with a *fake completion* rather than
 * an HTTP error, so the version has to be right before the first turn.
 *
 *   x-client-version  at or above `/client-version`'s `min`, else the upstream
 *                     answers a plausible-looking "please update" answer
 *   x-session-id      one of the account's concurrent session slots (max 4)
 *   x-turn-id         a per-attempt id; a shared one cross-wires concurrent turns
 *
 * Streaming is delegated to pi-free's `lazyOpenAICompletionsApi`, which owns
 * the deferred `@earendil-works/pi-ai/compat` load and the synchronous stream
 * shell. `ProviderStreams.stream` must return the event stream synchronously —
 * never a promise — so the version lookup is primed by the catalog refresh and
 * the stream is built without awaiting.
 */

import type { ProviderStreams } from "@earendil-works/pi-ai/compat";
import { lazyOpenAICompletionsApi } from "../../lib/lazy-compat.ts";
import { BASE_URL_FREEPI } from "../../constants.ts";

/** Upstream allows 4 concurrent sessions per account. */
const POOL_SIZE = 4;

/** Cached client version; the upstream's `min` is the gate we must clear. */
let cachedVersion: string | undefined;

/** Reusable session ids, minted lazily and reset when the upstream complains. */
let sessions: string[] = [];

/** Session ids are opaque client-chosen tokens, not server-issued state. */
function nextSessionId(): string {
	if (sessions.length === 0) {
		sessions = Array.from({ length: POOL_SIZE }, () => crypto.randomUUID());
	}
	return sessions[Math.floor(Math.random() * sessions.length)] ?? crypto.randomUUID();
}

/**
 * Drop the session pool so the next request mints fresh ids.
 *
 * Called when the upstream reports the pool exhausted (`concurrent_session`):
 * the old ids are stuck server-side, and a fresh set is cheaper than waiting
 * for the upstream's own expiry.
 */
export function resetPool(): void {
	sessions = [];
}

/**
 * Read the upstream's advertised minimum client version and cache it.
 *
 * Called from the catalog path, which already runs off the request path, so
 * the synchronous stream builder below has a value without awaiting.
 */
export async function primeClientVersion(signal?: AbortSignal): Promise<string | undefined> {
	if (cachedVersion) return cachedVersion;
	try {
		const res = await fetch(
			`${BASE_URL_FREEPI}/client-version`,
			signal ? { signal } : {},
		);
		if (!res.ok) return undefined;
		const json = (await res.json()) as { min?: string; latest?: string };
		// `min` is the version the gate checks; `latest` is merely current.
		cachedVersion = json.min ?? json.latest;
		return cachedVersion;
	} catch {
		return undefined;
	}
}

/** Test seam: forget the cached version. */
export function clearClientVersion(): void {
	cachedVersion = undefined;
}

/**
 * Build the ProviderStreams FreePI needs: pi-free's lazy OpenAI bridge plus
 * per-request gate headers.
 */
export function buildFreepiStreams(): ProviderStreams {
	const base = lazyOpenAICompletionsApi();

	/**
	 * Clone the model with the gate headers merged in.
	 *
	 * The headers ride on the model rather than the Provider object because
	 * `x-session-id` and `x-turn-id` are per-request, while `Provider.headers`
	 * is a single static map.
	 */
	function withGateHeaders<M extends { headers?: Record<string, string> }>(model: M): M {
		return {
			...model,
			headers: {
				...model.headers,
				"x-session-id": nextSessionId(),
				"x-turn-id": crypto.randomUUID(),
				...(cachedVersion ? { "x-client-version": cachedVersion } : {}),
			},
		};
	}

	return {
		stream: (model, context, options) =>
			base.stream(withGateHeaders(model), context, options),
		streamSimple: (model, context, options) =>
			base.streamSimple(withGateHeaders(model), context, options),
	};
}
