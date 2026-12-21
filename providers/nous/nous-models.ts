/**
 * Nous Welcome model catalog (static — no network fetch).
 *
 * The anonymous tier serves exactly one model, `nous/welcome` (1M context,
 * 65,536 max output, $0 cost), with reasoning efforts low/high/max mapped
 * through pi-ai's OpenRouter thinking shape. The catalog is stamped
 * authoritatively free (`_freeKnown`/`_isFree`) so the single $0 model does
 * not fall into the "all costs are zero => name-based detection" Route B
 * trap.
 */

import type { Model } from "@earendil-works/pi-ai/compat";
import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { applyHidden } from "../../config.ts";
import { BASE_URL_NOUS, PROVIDER_NOUS } from "../../constants.ts";
import { thinkingLevelMapFromEfforts } from "../../lib/model-metadata.ts";
import { withGatewayCompat } from "../../lib/native-provider.ts";
import { isFreeModel } from "../../lib/registry.ts";

type NousModelConfig = ProviderModelConfig & {
	_freeKnown?: boolean;
	_isFree?: boolean;
};

const NOUS_MODELS: NousModelConfig[] = [
	{
		id: "nous/welcome",
		name: "Nous: Welcome",
		reasoning: true,
		input: ["text"],
		cost: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
		},
		contextWindow: 1_000_000,
		maxTokens: 65_536,
		thinkingLevelMap: thinkingLevelMapFromEfforts(["low", "high", "max"]),
		_freeKnown: true,
		_isFree: true,
	},
];

/** Build the Nous catalog split into `{ all, free }` (local, never throws). */
export function fetchNousCatalog(): {
	all: ProviderModelConfig[];
	free: ProviderModelConfig[];
} {
	const all = applyHidden(NOUS_MODELS, PROVIDER_NOUS);
	const free = all.filter((model) =>
		isFreeModel({ ...model, provider: PROVIDER_NOUS }, all),
	);
	return { all, free };
}

/** Convert a ProviderModelConfig into the concrete pi-ai Model shape. */
function toNousModel(model: ProviderModelConfig): Model<"openai-completions"> {
	return withGatewayCompat({
		...model,
		api: "openai-completions",
		provider: PROVIDER_NOUS,
		baseUrl: model.baseUrl ?? BASE_URL_NOUS,
		compat: {
			supportsStore: false,
			supportsReasoningEffort: false,
			maxTokensField: "max_tokens",
			thinkingFormat: "openrouter",
		},
	} as Model<"openai-completions">);
}

/** Convert a batch of model configs to native Model objects. */
export function toNousModels(
	models: ProviderModelConfig[],
): Model<"openai-completions">[] {
	return models.map(toNousModel);
}
