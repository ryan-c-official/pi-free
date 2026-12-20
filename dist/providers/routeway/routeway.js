/**
 * Routeway AI Provider Extension
 *
 * Routeway exposes an OpenAI-compatible chat completions API with a model
 * catalog that includes free models marked by a `:free` suffix and zero token
 * pricing.
 *
 * API: https://api.routeway.ai/v1
 * Models: /v1/models
 * Docs: https://docs.routeway.ai
 *
 * Setup:
 *   ROUTEWAY_API_KEY=sk-...
 *   # or add routeway_api_key to ~/.pi/free.json
 */
import { applyHidden, getRoutewayApiKey, getRoutewayShowPaid, } from "../../config.js";
import { BASE_URL_ROUTEWAY, DEFAULT_FETCH_TIMEOUT_MS, PROVIDER_ROUTEWAY, } from "../../constants.js";
import { createLogger } from "../../lib/logger.js";
import { keepToolCallingModels, perMillionFromPerToken, } from "../../lib/model-map.js";
import { safeEnrichModelsWithModelsDev } from "../../lib/model-metadata.js";
import { getProxyModelCompat, isLikelyReasoningModel, } from "../../lib/provider-compat.js";
import { createOpenAIAvailabilityProbe } from "../../lib/provider-probe.js";
import { registerNativeAvailabilityProbe, registerNativeOpenAIProvider, } from "../../lib/native-provider.js";
import { cleanModelName, fetchWithRetry, withSignal } from "../../lib/util.js";
import { routewayAuth } from "./routeway-auth.js";
const _logger = createLogger("routeway");
/** Routeway quotes per-token or per-million; `Model.cost` is per million. */
function parsePricePerMillion(price) {
    if (!price)
        return 0;
    if (typeof price.price_per_token_usd === "string") {
        const parsed = Number.parseFloat(price.price_per_token_usd);
        if (!Number.isNaN(parsed))
            return perMillionFromPerToken(parsed);
    }
    if (typeof price.price_per_million_t === "number") {
        return price.price_per_million_t;
    }
    return 0;
}
function isChatModel(model) {
    return (model.available !== false &&
        (model.type === "chat.completions" ||
            (model.endpoints ?? []).includes("/v1/chat/completions")));
}
function mapRoutewayModel(model) {
    const rawName = model.short_name || model.name || model.id;
    const name = cleanModelName(rawName);
    const inputCost = parsePricePerMillion(model.pricing?.input);
    const outputCost = parsePricePerMillion(model.pricing?.output);
    const cacheRead = parsePricePerMillion(model.pricing?.caching?.read);
    // The default (5-minute) write tier; pi-ai prices 1-hour writes itself
    // (2x input). A row listing only "1h" is billed at that tier.
    const writeTiers = model.pricing?.caching?.write;
    const cacheWrite = parsePricePerMillion(writeTiers?.["5m"] ?? writeTiers?.["1h"]);
    const hasPricing = Boolean(model.pricing?.input || model.pricing?.output);
    const reasoning = model.capabilities?.reasoning === true ||
        (model.supported_parameters ?? []).includes("reasoning_effort") ||
        isLikelyReasoningModel({ id: model.id, name });
    const free = inputCost === 0 && outputCost === 0;
    return {
        id: model.id,
        name: `${name} (Routeway)${free ? "" : " 💰"}`,
        reasoning,
        input: model.capabilities?.vision ? ["text", "image"] : ["text"],
        cost: {
            input: inputCost,
            output: outputCost,
            cacheRead,
            cacheWrite,
        },
        contextWindow: model.context_length ?? 128_000,
        maxTokens: 16_384,
        compat: getProxyModelCompat({ id: model.id, name }),
        _pricingKnown: hasPricing,
    };
}
export async function fetchRoutewayModels(apiKey, signal) {
    _logger.info("[routeway] Fetching models from Routeway API...");
    try {
        const response = await fetchWithRetry(`${BASE_URL_ROUTEWAY}/models`, withSignal({
            headers: {
                ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
                Accept: "application/json",
                "Content-Type": "application/json",
            },
        }, signal), 3, 1000, DEFAULT_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            throw new Error(`Routeway API error: ${response.status}`);
        }
        const json = (await response.json());
        const models = keepToolCallingModels(PROVIDER_ROUTEWAY, (json.data ?? []).filter(isChatModel), (model) => model.capabilities?.function_call === true);
        _logger.info(`[routeway] Fetched ${models.length} chat models`);
        const enriched = await safeEnrichModelsWithModelsDev(models.map(mapRoutewayModel), {
            providerId: PROVIDER_ROUTEWAY,
        });
        return applyHidden(enriched, PROVIDER_ROUTEWAY);
    }
    catch (error) {
        // Pi may abort a superseded refresh; cancellation is not a provider error.
        if (signal?.aborted)
            return [];
        _logger.error("[routeway] Failed to fetch models", {
            error: error instanceof Error ? error.message : String(error),
        });
        return [];
    }
}
// =============================================================================
// Extension Entry Point
// =============================================================================
export default function routewayProvider(pi) {
    const handle = registerNativeOpenAIProvider(pi, {
        providerId: PROVIDER_ROUTEWAY,
        name: "Routeway",
        baseUrl: BASE_URL_ROUTEWAY,
        auth: routewayAuth,
        getApiKey: getRoutewayApiKey,
        getShowPaid: getRoutewayShowPaid,
        fetchModels: (apiKey, signal) => fetchRoutewayModels(apiKey, signal),
        tosUrl: "https://routeway.ai/terms",
    });
    // Registered keyless too: the probe resolves the key when it runs, so a
    // /login during the session is honored (#690).
    registerNativeAvailabilityProbe(pi, {
        providerId: PROVIDER_ROUTEWAY,
        label: "Routeway",
        getApiKey: getRoutewayApiKey,
        probe: createOpenAIAvailabilityProbe(PROVIDER_ROUTEWAY, BASE_URL_ROUTEWAY),
        handle,
    });
    return Promise.resolve();
}
//# sourceMappingURL=routeway.js.map