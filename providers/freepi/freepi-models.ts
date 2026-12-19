/**
 * FreePI model catalog.
 *
 * FreePI does NOT serve `/v1/models` — that path 404s. Its catalog is the
 * public `GET /client-version` document, which also carries the client
 * version the upstream's self-heal check needs. Verified live 2026-12-19:
 *
 *   {
 *     "min": "0.6.28", "latest": "0.6.41", "model": "DeepSeek V4 Flash",
 *     "default_model": "particle",
 *     "models": [{ id, name, display_name, free, access, vision,
 *                  prompt_cache: { supported } }]
 *   }
 *
 * Rows carry NO token limits and NO pricing, so free status comes from the
 * row's own `access` (`free` / `free_unlimited`) rather than a price column.
 * `premium_only` rows are the paid catalog.
 */

import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { applyHidden, getFreepiShowPaid } from "../../config.ts";
import { BASE_URL_FREEPI, PROVIDER_FREEPI } from "../../constants.ts";
import type { ChatModelConfig } from "../../lib/types.ts";
import { fetchWithRetry, withSignal } from "../../lib/util.ts";

/** One row of `/client-version`'s `models` array. */
export interface FreePiModel {
	id: string;
	name?: string;
	display_name?: string;
	free?: boolean;
	access?: string;
	vision?: boolean;
}

/** FreePI's client metadata document. */
export interface FreePiClientVersion {
	min?: string;
	latest?: string;
	default_model?: string;
	models?: FreePiModel[];
}

/** A row the upstream meters as free for the account. */
export function isFreeFreepiModel(model: FreePiModel): boolean {
	if (model.free === true) return true;
	const access = model.access ?? "";
	return access === "free" || access === "free_unlimited";
}

/**
 * Fetch FreePI's catalog through `/client-version`.
 *
 * Also returns the client version so the caller can send the
 * `x-client-version` header the upstream gates on: a client below
 * `min` answers with a fake "out of date" completion rather than an error.
 */
export async function fetchFreepiCatalog(
	signal?: AbortSignal,
): Promise<FreePiClientVersion> {
	const res = await fetchWithRetry(
		`${BASE_URL_FREEPI}/client-version`,
		withSignal({ headers: { Accept: "application/json" } }, signal),
	);
	if (!res.ok) {
		throw new Error(`freepi client-version ${res.status}`);
	}
	return (await res.json()) as FreePiClientVersion;
}

export async function fetchFreepiModels(
	_apiKey: string,
	signal?: AbortSignal,
): Promise<ProviderModelConfig[]> {
	const catalog = await fetchFreepiCatalog(signal);
	const showPaid = getFreepiShowPaid();
	const models: ChatModelConfig[] = [];

	for (const row of catalog.models ?? []) {
		const free = isFreeFreepiModel(row);
		if (!showPaid && !free) continue;

		const base: ChatModelConfig = {
			id: row.id,
			name: row.display_name ?? row.name ?? row.id,
			contextWindow: 128_000,
			maxTokens: 16_384,
			input: row.vision ? ["text", "image"] : ["text"],
			reasoning: false,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		};
		models.push(base);
	}

	return applyHidden(models as ProviderModelConfig[], PROVIDER_FREEPI);
}
