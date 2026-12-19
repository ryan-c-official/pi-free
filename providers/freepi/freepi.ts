/**
 * FreePI provider extension.
 *
 * FreePI serves a broad open-weight catalog with a genuinely anonymous free
 * tier (15 000 credits/day). Three upstream quirks are handled here:
 *
 *   1. Anonymous bearer — resolves to `anonymous` when no key is configured.
 *   2. Session pool — 4 rotating session ids stay inside the upstream's
 *      concurrent-session cap; see freepi-provider.ts.
 *   3. Ad gate — an impression is required before chat; issued fire-and-forget.
 *
 * Setup: nothing. FreePI works unauthenticated; set FREEPI_API_KEY for a key.
 */

import type {
	ExtensionAPI,
	ProviderModelConfig,
} from "@earendil-works/pi-coding-agent";
import { getFreepiKey, getFreepiShowPaid } from "../../config.ts";
import { BASE_URL_FREEPI, PROVIDER_FREEPI } from "../../constants.ts";
import {
	createNativeOpenAIProvider,
	registerNativeProvider,
	registerNativeProviderRefresh,
	registerNativeProviderToggle,
} from "../../lib/native-provider.ts";
import { fetchWithRetry, withSignal } from "../../lib/util.ts";
import type { ChatModelConfig } from "../../lib/types.ts";
import { freepiAuth } from "./freepi-auth.ts";
import { buildFreepiStreams } from "./freepi-provider.ts";

export interface FreePiModel {
	id: string;
	name?: string;
	context_length?: number;
	max_completion_tokens?: number;
	pricing?: { prompt?: number; completion?: number } | null;
}

/** Media generators are catalog rows we cannot chat with. */
export const MEDIA_ID_PATTERN = /image|diffusion|tts|video/i;

/**
 * Free means "no published per-token price". The upstream reports zero or omits
 * `pricing` entirely for models it does not meter.
 */
export function isFreeFreepiModel(model: FreePiModel): boolean {
	if (model.id.endsWith("-free")) return true;
	if (model.pricing === null || model.pricing === undefined) return true;
	const prompt = model.pricing.prompt ?? 0;
	const completion = model.pricing.completion ?? 0;
	return prompt === 0 && completion === 0;
}

export function toFreepiModel(model: FreePiModel): ChatModelConfig {
	return {
		id: model.id,
		name: model.name ?? model.id,
		contextWindow: model.context_length ?? 32_000,
		maxTokens: model.max_completion_tokens ?? 16_384,
		input: ["text"],
		reasoning: false,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
}

async function fetchFreepiModels(
	apiKey: string,
	signal?: AbortSignal,
): Promise<ProviderModelConfig[]> {
	const res = await fetchWithRetry(
		`${BASE_URL_FREEPI}/v1/models`,
		withSignal({ headers: { Authorization: `Bearer ${apiKey}` } }, signal),
	);
	if (!res.ok) {
		throw new Error(`freepi models ${res.status}`);
	}
	const json = (await res.json()) as { data?: FreePiModel[] };
	const showPaid = getFreepiShowPaid();
	const models: ProviderModelConfig[] = [];
	for (const raw of json.data ?? []) {
		if (MEDIA_ID_PATTERN.test(raw.id)) continue;
		if (!showPaid && !isFreeFreepiModel(raw)) continue;
		models.push(toFreepiModel(raw));
	}
	return models;
}

export default async function freepi(pi: ExtensionAPI): Promise<void> {
	const handle = createNativeOpenAIProvider({
		providerId: PROVIDER_FREEPI,
		name: "FreePI",
		baseUrl: BASE_URL_FREEPI,
		auth: freepiAuth,
		getApiKey: getFreepiKey,
		getShowPaid: getFreepiShowPaid,
		fetchModels: fetchFreepiModels,
		streams: buildFreepiStreams(),
	});

	registerNativeProvider(pi, handle.provider);
	const reRegister = () => {
		registerNativeProvider(pi, handle.provider);
	};
	registerNativeProviderToggle(pi, {
		providerId: PROVIDER_FREEPI,
		stored: handle.stored,
		setShowPaid: handle.setShowPaid,
		reRegister,
	});
	registerNativeProviderRefresh(pi, PROVIDER_FREEPI);
}
