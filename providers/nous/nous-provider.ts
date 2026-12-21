/**
 * Nous "Welcome" native provider.
 *
 * One keyless model, `nous/welcome`, on the anonymous tier (1M context,
 * 65,536 max output, $0 cost). The catalog is static and stamped
 * authoritatively free; `refreshModels` restores from Pi's store and
 * republishes the static seed with no network I/O. The real anonymous JWT
 * is minted/exchanged lazily by the stream wrapper (`nous-streams.ts`) on
 * first request, so startup and availability checks stay network-free.
 */

import type {
	Model,
	Provider,
	RefreshModelsContext,
} from "@earendil-works/pi-ai/compat";
import type { ProviderModelConfig } from "@earendil-works/pi-coding-agent";
import { BASE_URL_NOUS, PROVIDER_NOUS } from "../../constants.ts";
import { lazyOpenAICompletionsApi } from "../../lib/lazy-compat.ts";
import {
	filterNativeModels,
	refreshNativeProviderModels,
} from "../../lib/native-provider.ts";
import { isFreeModel } from "../../lib/registry.ts";
import { enhanceWithCI, type StoredModels } from "../../provider-helper.ts";
import { nousAuth } from "./nous-auth.ts";
import { fetchNousCatalog, toNousModels } from "./nous-models.ts";
import { createNousStreams } from "./nous-streams.ts";

type NousModel = Model<"openai-completions">;

/** Handle returned to the extension factory for toggle wiring. */
export interface NousNativeProvider {
	provider: Provider<"openai-completions">;
	stored: StoredModels;
	ingest: (all: ProviderModelConfig[], free: ProviderModelConfig[]) => void;
}

export function createNousProvider(): NousNativeProvider {
	const streams = createNousStreams(lazyOpenAICompletionsApi());
	const stored: StoredModels = { free: [], all: [] };

	function ingest(
		all: ProviderModelConfig[],
		free: ProviderModelConfig[],
	): void {
		stored.all = toNousModels(enhanceWithCI(all));
		stored.free = toNousModels(enhanceWithCI(free));
	}

	// Seed the static catalog immediately so the model is visible before the
	// first refresh completes (same pattern as the other static providers).
	{
		const seed = fetchNousCatalog();
		ingest(seed.all, seed.free);
	}

	async function refreshModels(context: RefreshModelsContext): Promise<void> {
		let fetchedFree: NousModel[] = [];
		await refreshNativeProviderModels(
			PROVIDER_NOUS,
			context,
			(storedModels: NousModel[]) => {
				stored.all = storedModels;
				stored.free = storedModels.filter((model) =>
					isFreeModel({ ...model, provider: PROVIDER_NOUS }, storedModels),
				);
			},
			async () => {
				// Purely local static catalog: no fetch, no credential needed.
				const { all, free } = fetchNousCatalog();
				const nextAll = toNousModels(enhanceWithCI(all));
				fetchedFree = toNousModels(enhanceWithCI(free));
				return nextAll;
			},
			(next) => {
				stored.all = next;
				stored.free = fetchedFree;
			},
			stored,
		);
	}

	const provider: Provider<"openai-completions"> = {
		id: PROVIDER_NOUS,
		name: "Nous Welcome",
		baseUrl: BASE_URL_NOUS,
		headers: {
			"User-Agent": "pi-free-providers",
		},
		auth: nousAuth,
		getModels: () =>
			(stored.all.length > 0 ? stored.all : stored.free) as NousModel[],
		filterModels: (models) =>
			filterNativeModels(PROVIDER_NOUS, models, {
				freeModels: stored.free,
			}),
		refreshModels,
		stream: (model, context, options) =>
			streams.stream(model, context, options),
		streamSimple: (model, context, options) =>
			streams.streamSimple(model, context, options),
	};

	// Opt in to the legacy OMP bridge carrying a custom stream API: the
	// placeholder apiKey OMP receives is swapped for the anonymous JWT inside
	// the stream wrapper on the stock Pi path too.
	Object.assign(provider, { piFreeCustomStream: true });

	return { provider, stored, ingest };
}
