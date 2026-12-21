/**
 * Openference model catalog (`api.openference.com/v1/models`).
 *
 * Openference exposes a standard OpenAI `/v1/models` response whose rows
 * carry real per-token pricing (`pricing.prompt` / `pricing.completion`, the
 * OpenRouter-style schema the shared mapper already parses) and a context /
 * output limit. Of the 71 catalog rows 4 are zero-priced, each with a
 * capital-F `-Free` id suffix that is part of the actual id:
 *
 *   DeepSeek-V4.1-Flash-1214-Free
 *   DeepSeek-V4.1-Flash-1017-Free
 *   Inkling-2-Mini-Uncensored-Free
 *   Qwen4-35B-A3B-Uncensored-Free
 *
 * Because pricing is real (some rows are non-zero), the standard Route A
 * classifier in `isFreeModel` is authoritative: no curated table, no
 * `:free`-only admission rule. The default view publishes only the free
 * rows; `/toggle-openference` shows the whole catalog.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { applyHidden, getOpenferenceShowPaid } from "../../config.ts";
import { BASE_URL_OPENFERENCE, PROVIDER_OPENFERENCE } from "../../constants.ts";
import { withGatewayCompat } from "../../lib/native-provider.ts";
import { isFreeModel } from "../../lib/registry.ts";
import { fetchOpenAICompatibleModels } from "../../lib/util.ts";

/**
 * Fetch Openference's `/v1/models` catalog, apply the openai-compatible
 * gateway compat shim, keep free rows unless paid models are requested, and
 * drop hidden entries.
 */
export async function fetchOpenferenceModels(
	apiKey: string,
	signal?: AbortSignal,
): Promise<ProviderModelConfig[]> {
	const all = (
		await fetchOpenAICompatibleModels(
			PROVIDER_OPENFERENCE,
			BASE_URL_OPENFERENCE,
			apiKey,
			{
				contextWindow: 32_000,
				maxTokens: 16_384,
			},
			undefined,
			signal,
		)
	).map((model) => withGatewayCompat(model));

	if (!getOpenferenceShowPaid()) {
		const freeIds = new Set(
			all
				.filter((m) =>
					isFreeModel({ ...m, provider: PROVIDER_OPENFERENCE }, all),
				)
				.map((m) => m.id),
		);
		return applyHidden(
			all.filter((m) => freeIds.has(m.id)),
			PROVIDER_OPENFERENCE,
		);
	}

	return applyHidden(all, PROVIDER_OPENFERENCE);
}
