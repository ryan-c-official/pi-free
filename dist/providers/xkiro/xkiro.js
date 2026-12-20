/**
 * Xkiro provider extension.
 *
 * Xkiro (https://xkiro.com) is an OpenAI-compatible gateway. It exposes the
 * catalog at /v1/models and routes chat requests through
 * /v1/chat/completions.
 *
 * The catalog carries an authoritative `access_tier` per model ("free",
 * "paid", "premium") plus `capabilities` ({ vision, tools, reasoning }),
 * `context_length`, `max_output_tokens`, and per-model
 * `reasoning_efforts.levels`. Prices are quoted in USD per million tokens,
 * the unit of `Model.cost`, and publish unchanged. The catalog is public;
 * on 2026-11-15 it listed 26 free rows (Cohere, Mistral, SenseNova,
 * `stealth/big-pickle`), 22 of them with tool calling.
 *
 * Note: catalog pricing is not the whole access story — the gateway can
 * paywall individual models per key/plan server-side (observed with a trial
 * key on paid entries), so chat failures on paid models are expected
 * without a funded plan.
 *
 * Setup:
 *   XKIRO_API_KEY=sk-xt-...
 *   # or add xkiro_api_key to ~/.pi/free.json
 */
import { applyHidden, getXkiroApiKey, getXkiroShowPaid } from "../../config.js";
import { BASE_URL_XKIRO, DEFAULT_FETCH_TIMEOUT_MS, PROVIDER_XKIRO, } from "../../constants.js";
import { createLogger } from "../../lib/logger.js";
import { safeEnrichModelsWithModelsDev, thinkingLevelMapFromEfforts, } from "../../lib/model-metadata.js";
import { getProxyModelCompat, isLikelyReasoningModel, } from "../../lib/provider-compat.js";
import { cleanModelName, fetchWithRetry, withSignal } from "../../lib/util.js";
import { registerNativeOpenAIProvider, } from "../../lib/native-provider.js";
import { xkiroAuth } from "./xkiro-auth.js";
const _logger = createLogger("xkiro");
const XKIRO_METADATA_VERSION = 1;
function hasPricing(model) {
    const pricing = model.pricing;
    if (!pricing)
        return false;
    return ((pricing.input !== null && pricing.input !== undefined) ||
        (pricing.output !== null && pricing.output !== undefined) ||
        (pricing.cache_read !== null && pricing.cache_read !== undefined) ||
        (pricing.cache_write !== null && pricing.cache_write !== undefined));
}
/**
 * Detect Xkiro's free models. The catalog's `access_tier` is authoritative;
 * the `-free` label and zero pricing are fallbacks for entries that omit it.
 */
export function isXkiroFreeModel(model) {
    if (model.access_tier === "free")
        return true;
    if (model.access_tier === "paid" ||
        model.access_tier === "premium" ||
        model.access_tier === "enterprise") {
        return false;
    }
    const label = `${model.id} ${model.display_name ?? ""}`.toLowerCase();
    if (/\bfree\b/.test(label))
        return true;
    if (!hasPricing(model))
        return false;
    return (Number(model.pricing?.input ?? NaN) === 0 &&
        Number(model.pricing?.output ?? NaN) === 0);
}
/**
 * Admit only text chat rows that declare tool calling: pi-free feeds a coding
 * agent that sends tools on every turn, and the catalog marks the rows that
 * cannot take them (`capabilities.tools: false`, e.g. aya-vision-32b and
 * north-small-translate on 2026-11-15). A row without the flag is refused.
 */
function isTextChatModel(model) {
    if (!model.id)
        return false;
    if (model.capabilities?.tools !== true)
        return false;
    if (model.modality !== undefined &&
        model.modality !== null &&
        model.modality !== "chat") {
        return false;
    }
    return true;
}
export function mapXkiroModel(model) {
    const name = cleanModelName(model.display_name ?? model.id);
    const pricingKnown = hasPricing(model);
    const freeKnown = model.access_tier === "free" ||
        model.access_tier === "paid" ||
        model.access_tier === "premium" ||
        model.access_tier === "enterprise" ||
        /\bfree\b/i.test(`${model.id} ${model.display_name ?? ""}`) ||
        (pricingKnown && isXkiroFreeModel(model));
    const reasoning = model.capabilities?.reasoning === true ||
        isLikelyReasoningModel({ id: model.id, name });
    const vision = model.capabilities?.vision === true;
    return {
        id: model.id,
        name,
        reasoning,
        // Only levels the row declares are ever sent; a reasoning row that
        // declares none gets a map that sends no reasoning_effort at all.
        ...(reasoning && {
            thinkingLevelMap: thinkingLevelMapFromEfforts(model.reasoning_efforts?.levels ?? []),
        }),
        input: vision ? ["text", "image"] : ["text"],
        cost: {
            input: model.pricing?.input ?? 0,
            output: model.pricing?.output ?? 0,
            cacheRead: model.pricing?.cache_read ?? 0,
            cacheWrite: model.pricing?.cache_write ?? 0,
        },
        contextWindow: model.context_length ?? 4096,
        maxTokens: model.max_output_tokens ?? 4096,
        compat: getProxyModelCompat({ id: model.id, name }),
        _pricingKnown: pricingKnown,
        ...(freeKnown && {
            _freeKnown: true,
            _isFree: isXkiroFreeModel(model),
        }),
    };
}
async function fetchXkiroModels(apiKey, signal) {
    const response = await fetchWithRetry(`${BASE_URL_XKIRO}/models`, withSignal({
        headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
            "Content-Type": "application/json",
        },
    }, signal), 3, 1000, DEFAULT_FETCH_TIMEOUT_MS);
    if (!response.ok) {
        throw new Error(`Xkiro API error: ${response.status} ${response.statusText}`);
    }
    const json = (await response.json());
    const models = (json.data ?? []).flatMap((model) => {
        if (!isTextChatModel(model))
            return [];
        return [mapXkiroModel(model)];
    });
    _logger.info(`[xkiro] Fetched ${models.length} text models`);
    const enriched = await safeEnrichModelsWithModelsDev(models);
    return applyHidden(enriched.map((model) => ({
        ...model,
        _xkiroMetadataVersion: XKIRO_METADATA_VERSION,
    })), PROVIDER_XKIRO);
}
export const xkiroProviderOptions = {
    providerId: PROVIDER_XKIRO,
    name: "Xkiro",
    baseUrl: BASE_URL_XKIRO,
    auth: xkiroAuth,
    getApiKey: getXkiroApiKey,
    getShowPaid: getXkiroShowPaid,
    fetchModels: (apiKey, signal) => fetchXkiroModels(apiKey, signal),
    tosUrl: "https://xkiro.com/terms",
    suppressTosWhenKey: true,
};
export default function xkiroProvider(pi) {
    registerNativeOpenAIProvider(pi, xkiroProviderOptions);
    return Promise.resolve();
}
//# sourceMappingURL=xkiro.js.map