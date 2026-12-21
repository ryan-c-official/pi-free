/**
 * UnoRouter model catalog (`api.unorouter.com/v1/models`).
 *
 * UnoRouter is an aggregating gateway with 225+ rows. Key catalog facts
 * (verified live, 2026-12-19):
 *
 * - Row shape: { id, object, owned_by:"custom", created:1626777600 (placeholder!),
 *   context_length, max_output_tokens }
 * - NO pricing field — free status determined solely by id.endsWith(":free")
 * - NO capabilities field — image/non-chat models filtered by id substring
 *
 * Two admission rules:
 * 1. Free-only by default: keep id.endsWith(":free") unless showPaid=true
 * 2. Media/non-chat by name (no capabilities field): drop rows matching NON_CHAT
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { applyHidden, getUnoRouterShowPaid } from "../../config.ts";
import { PROVIDER_UNOROUTER, BASE_URL_UNOROUTER } from "../../constants.ts";
import { withGatewayCompat } from "../../lib/native-provider.ts";
import { getProxyModelCompat, isLikelyReasoningModel } from "../../lib/provider-compat.ts";
import type { ChatModelConfig } from "../../lib/types.ts";
import { fetchWithRetry, withSignal } from "../../lib/util.ts";

/** Drop image generators, embeddings, speech, and other non-chat rows. */
export const NON_CHAT =
	/pony|dreamshaper|anything-v|icbinp|diffusion|sdxl|flux|realistic|illustration|anime|embedding|voyage-|jina-embedding|whisper|tts/i;

export interface UnoRouterModel {
	id: string;
	context_length?: number;
	max_output_tokens?: number;
}

/** Fallback context window when context_length is absent. */
const FALLBACK_CONTEXT_WINDOW = 128_000;
/** Fallback max output tokens when max_output_tokens is absent. */
const FALLBACK_MAX_TOKENS = 16_384;
/** ChatModelConfig extended with UnoRouter's authoritative free/paid flag. */
export type UnoRouterEntry = ChatModelConfig & { _freeKnown: true; _isFree: boolean };


/**
 * Map a single UnoRouter catalog row to a ChatModelConfig.
 * Returns undefined if the row should be dropped (non-chat or paid when showPaid=false).
 */
export function mapUnoRouterRow(
	row: UnoRouterModel,
	showPaid: boolean,
): UnoRouterEntry | undefined {
	// Drop non-chat rows (image generators, embeddings, speech, etc.)
	if (NON_CHAT.test(row.id)) return undefined;

	// Free-only filter: keep only :free suffix unless showPaid
	const isFree = row.id.endsWith(":free");
	if (!showPaid && !isFree) return undefined;

	const contextWindow = row.context_length ?? FALLBACK_CONTEXT_WINDOW;
	const maxTokens = row.max_output_tokens ?? FALLBACK_MAX_TOKENS;
	const reasoning = isLikelyReasoningModel({ id: row.id });
	const compat = getProxyModelCompat({ id: row.id });

	return withGatewayCompat({
		id: row.id,
		name: row.id,
		reasoning,
		input: ["text"] as ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow,
		maxTokens,
		_freeKnown: true,
		_isFree: isFree,
		...(compat ? { compat } : {}),
	} as UnoRouterEntry);
}

/**
 * Map an array of UnoRouter catalog rows.
 * Pure — no HTTP, no config reads. Accepts showPaid as an explicit arg.
 */
export function mapUnoRouterRows(
	rows: UnoRouterModel[],
	showPaid: boolean,
): ProviderModelConfig[] {
	return rows.flatMap((row) => {
		const model = mapUnoRouterRow(row, showPaid);
		return model ? [model] : [];
	});
}

/**
 * Fetch and filter UnoRouter's `/v1/models` catalog.
 *
 * Does NOT use fetchOpenAICompatibleModels (which expects pricing fields).
 * Applies:
 *   - NON_CHAT regex to drop media/embedding rows
 *   - free-only filter (id.endsWith(":free")) unless showPaid=true
 *   - withGatewayCompat on every model
 *   - applyHidden at the end
 */
export async function fetchUnoRouterModels(
	apiKey: string,
	signal?: AbortSignal,
): Promise<ProviderModelConfig[]> {
	const response = await fetchWithRetry(
		`${BASE_URL_UNOROUTER}/models`,
		{
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			...withSignal({}, signal),
		},
	);

	if (!response.ok) {
		throw new Error(
			`UnoRouter catalog fetch failed: ${response.status} ${response.statusText}`,
		);
	}

	const raw: unknown = await response.json();
	let rows: UnoRouterModel[];
	if (Array.isArray(raw)) {
		rows = raw as UnoRouterModel[];
	} else if (raw && typeof raw === "object" && "data" in raw && Array.isArray(raw.data)) {
		rows = raw.data as UnoRouterModel[];
	} else {
		rows = [];
	}

	const showPaid = getUnoRouterShowPaid();
	const models = mapUnoRouterRows(rows, showPaid);

	return applyHidden(models, PROVIDER_UNOROUTER);
}
