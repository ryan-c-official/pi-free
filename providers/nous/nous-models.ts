/**
 * Nous Portal catalog (`inference-api.nousresearch.com/v1/models`).
 *
 * Portal publishes an OpenRouter-shaped catalog: per-model `pricing.prompt` /
 * `pricing.completion` (USD per token), `context_length`,
 * `top_provider.max_completion_tokens`, `architecture.input_modalities` /
 * `output_modalities`, and `supported_parameters`. Pricing is real, so the
 * standard Route A classifier in `isFreeModel` decides the free view; no
 * curated table and no `:free`-only admission rule.
 *
 * The anonymous welcome host (`welcome-api.nousresearch.com`) is no longer
 * usable: it answers `403 welcome-api is only intended for fresh Hermes Agent
 * installs` to every non-Hermes install, and an anonymous portal JWT is
 * refused by the paid host with `400 Anonymous accounts must use …`. Only a
 * Portal API key reaches inference, so this provider is keyed like every
 * other paid/freemium gateway (#697).
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { applyHidden } from "../../config.ts";
import { BASE_URL_NOUS, PROVIDER_NOUS } from "../../constants.ts";
import type { OpenRouterCatalogRow } from "../../lib/model-map.ts";
import { fetchOpenRouterCompatibleModels } from "../model-fetcher.ts";

/** Fallback when the row publishes no usable context window. */
const FALLBACK_CONTEXT_WINDOW = 128_000;

/** Fallback when the row publishes no usable max output. */
const FALLBACK_MAX_TOKENS = 32_000;

/**
 * Portal rows that must not reach the chat picker: catalog placeholders
 * (`~`-prefixed aliases), `:batch` variants (asynchronous batch pricing, not
 * the interactive rate), and non-text outputs (embeddings, image and audio
 * generators). Portal does serve vision input, which stays.
 */
function isChatRow(row: OpenRouterCatalogRow): boolean {
	if (typeof row.id !== "string" || row.id.length === 0) return false;
	if (row.id.startsWith("~") || row.id.endsWith(":batch")) return false;
	const output = row.architecture?.output_modalities ?? [];
	const textOutput = output.length === 0 || output.includes("text");
	if (!textOutput) return false;
	// Generators can advertise text among their outputs; only a pure-text
	// output is the interactive chat surface.
	return output.length === 0 || output.every((mod) => mod === "text");
}

function positiveLimit(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value > 0
		? value
		: undefined;
}

/**
 * Fetch the Portal catalog. A key is required: `/v1/models` answers any key,
 * so the catalog itself is public, but Pi refreshes only once a key resolves
 * (#697).
 */
export async function fetchNousModels(
	apiKey: string,
	signal?: AbortSignal,
): Promise<ProviderModelConfig[]> {
	const models = await fetchOpenRouterCompatibleModels({
		providerId: PROVIDER_NOUS,
		baseUrl: BASE_URL_NOUS,
		apiKey,
		signal,
		adaptRow: (row: OpenRouterCatalogRow) => {
			if (!isChatRow(row)) return undefined;
			return {
				...row,
				context_length: positiveLimit(row.context_length) ?? FALLBACK_CONTEXT_WINDOW,
				max_completion_tokens:
					positiveLimit(row.max_completion_tokens) ??
					positiveLimit(row.top_provider?.max_completion_tokens) ??
					FALLBACK_MAX_TOKENS,
			};
		},
	});

	return applyHidden(models, PROVIDER_NOUS);
}
