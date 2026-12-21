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
import { BASE_URL_NOUS, PROVIDER_NOUS } from "../../constants.js";
import { lazyOpenAICompletionsApi } from "../../lib/lazy-compat.js";
import { filterNativeModels, refreshNativeProviderModels, } from "../../lib/native-provider.js";
import { isFreeModel } from "../../lib/registry.js";
import { enhanceWithCI } from "../../provider-helper.js";
import { nousAuth } from "./nous-auth.js";
import { fetchNousCatalog, toNousModels } from "./nous-models.js";
import { createNousStreams } from "./nous-streams.js";
export function createNousProvider() {
    const streams = createNousStreams(lazyOpenAICompletionsApi());
    const stored = { free: [], all: [] };
    function ingest(all, free) {
        stored.all = toNousModels(enhanceWithCI(all));
        stored.free = toNousModels(enhanceWithCI(free));
    }
    // Seed the static catalog immediately so the model is visible before the
    // first refresh completes (same pattern as the other static providers).
    {
        const seed = fetchNousCatalog();
        ingest(seed.all, seed.free);
    }
    async function refreshModels(context) {
        let fetchedFree = [];
        await refreshNativeProviderModels(PROVIDER_NOUS, context, (storedModels) => {
            stored.all = storedModels;
            stored.free = storedModels.filter((model) => isFreeModel({ ...model, provider: PROVIDER_NOUS }, storedModels));
        }, async () => {
            // Purely local static catalog: no fetch, no credential needed.
            const { all, free } = fetchNousCatalog();
            const nextAll = toNousModels(enhanceWithCI(all));
            fetchedFree = toNousModels(enhanceWithCI(free));
            return nextAll;
        }, (next) => {
            stored.all = next;
            stored.free = fetchedFree;
        }, stored);
    }
    const provider = {
        id: PROVIDER_NOUS,
        name: "Nous Welcome",
        baseUrl: BASE_URL_NOUS,
        headers: {
            "User-Agent": "pi-free-providers",
        },
        auth: nousAuth,
        getModels: () => (stored.all.length > 0 ? stored.all : stored.free),
        filterModels: (models) => filterNativeModels(PROVIDER_NOUS, models, {
            freeModels: stored.free,
        }),
        refreshModels,
        stream: (model, context, options) => streams.stream(model, context, options),
        streamSimple: (model, context, options) => streams.streamSimple(model, context, options),
    };
    // Opt in to the legacy OMP bridge carrying a custom stream API: the
    // placeholder apiKey OMP receives is swapped for the anonymous JWT inside
    // the stream wrapper on the stock Pi path too.
    Object.assign(provider, { piFreeCustomStream: true });
    return { provider, stored, ingest };
}
//# sourceMappingURL=nous-provider.js.map