/**
 * DeepInfra Provider Extension
 *
 * DeepInfra is an AI inference cloud with an OpenAI-compatible API for
 * 100+ open-source models (Llama, DeepSeek, Mistral, Qwen, Mixtral, etc.).
 *
 * NOTE: DeepInfra's /v1/openai/models buries real model data in a "metadata"
 * field (context_length, max_tokens, pricing, tags). We extract it here.
 * Pricing is per-MILLION tokens.
 *
 * Free tier:
 *   - $5 one-time credit on signup (no credit card)
 *   - ~5M tokens, expires after 90 days
 *   - 60 RPM (varies by model)
 *
 * Paid: pay-per-token after credits exhaust
 *
 * Endpoint:
 *   Chat: https://api.deepinfra.com/v1/openai/chat/completions
 *
 * Setup:
 *   1. Sign up at https://deepinfra.com/ (GitHub or email)
 *   2. Get API key from https://deepinfra.com/dash/api_keys
 *   3. Set DEEPINFRA_TOKEN env var (or add to ~/.pi/free.json)
 *
 * Usage:
 *   pi install git:github.com/apmantza/pi-free
 *   # Set DEEPINFRA_TOKEN env var
 *   # Models appear in /model selector as "deepinfra/meta-llama/..."
 */
import { getDeepinfraApiKey, getDeepinfraShowPaid } from "../../config.js";
import { BASE_URL_DEEPINFRA, DEFAULT_FETCH_TIMEOUT_MS, PROVIDER_DEEPINFRA, } from "../../constants.js";
import { createLogger } from "../../lib/logger.js";
import { safeEnrichModelsWithModelsDev } from "../../lib/model-metadata.js";
import { getProxyModelCompat, isLikelyReasoningModel, } from "../../lib/provider-compat.js";
import { createOpenAIAvailabilityProbe } from "../../lib/provider-probe.js";
import { registerNativeAvailabilityProbe, registerNativeOpenAIProvider, } from "../../lib/native-provider.js";
import { fetchWithRetry, withSignal } from "../../lib/util.js";
import { deepinfraAuth } from "./deepinfra-auth.js";
const _logger = createLogger("deepinfra");
/**
 * DeepInfra marks every chat-completions model with the `chat` capability tag
 * in `metadata.tags`; embeddings (`embed`), image/video generators and
 * speech models carry their own tags instead. Admit only the chat tag: an
 * exclusion list (and id substrings) missed the ~20 embedding models whose
 * ids do not contain "embed" (BAAI/bge-m3, intfloat/e5-*, ...), and any tag
 * DeepInfra adds later would leak the same way (#676).
 */
function isChatTagged(tags) {
    return tags?.includes("chat") ?? false;
}
// =============================================================================
// Fetch
// =============================================================================
export async function fetchDeepinfraModels(apiKey, signal) {
    const response = await fetchWithRetry(`${BASE_URL_DEEPINFRA}/models`, withSignal({
        headers: {
            ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
            "Content-Type": "application/json",
        },
    }, signal), 3, 1000, DEFAULT_FETCH_TIMEOUT_MS);
    if (!response.ok) {
        throw new Error(`DeepInfra API error: ${response.status} ${response.statusText}`);
    }
    const json = (await response.json());
    const models = json.data ?? [];
    _logger.info(`[deepinfra] Fetched ${models.length} models`);
    const mapped = models
        .filter((m) => isChatTagged(m.metadata?.tags))
        .map((m) => {
        const meta = m.metadata;
        const name = m.id.split("/").pop() || m.id;
        // Reasoning: check tags first, fall back to name heuristic
        const reasoning = meta?.tags?.includes("reasoning") ??
            isLikelyReasoningModel({ id: m.id, name });
        // Pricing is USD per million tokens, the unit of `Model.cost`.
        const inputCost = meta?.pricing?.input_tokens ?? 0.3;
        const outputCost = meta?.pricing?.output_tokens ?? 0.9;
        return {
            id: m.id,
            name,
            reasoning,
            input: ["text"],
            cost: {
                input: inputCost,
                output: outputCost,
                cacheRead: 0,
                cacheWrite: 0,
            },
            contextWindow: meta?.context_length ?? 128_000,
            maxTokens: meta?.max_tokens ?? 16_384,
            compat: getProxyModelCompat({ id: m.id, name }),
            _pricingKnown: meta?.pricing !== undefined,
        };
    });
    return safeEnrichModelsWithModelsDev(mapped, {
        providerId: PROVIDER_DEEPINFRA,
    });
}
// =============================================================================
// Extension Entry Point
// =============================================================================
export default function deepinfraProvider(pi) {
    const handle = registerNativeOpenAIProvider(pi, {
        providerId: PROVIDER_DEEPINFRA,
        name: "DeepInfra",
        baseUrl: BASE_URL_DEEPINFRA,
        auth: deepinfraAuth,
        getApiKey: getDeepinfraApiKey,
        getShowPaid: getDeepinfraShowPaid,
        fetchModels: (apiKey, signal) => fetchDeepinfraModels(apiKey, signal),
        tosUrl: "https://deepinfra.com/pricing",
    });
    // Registered keyless too: the probe resolves the key when it runs, so a
    // /login during the session is honored (#690).
    registerNativeAvailabilityProbe(pi, {
        providerId: PROVIDER_DEEPINFRA,
        label: "DeepInfra",
        getApiKey: getDeepinfraApiKey,
        probe: createOpenAIAvailabilityProbe(PROVIDER_DEEPINFRA, BASE_URL_DEEPINFRA),
        handle,
    });
    return Promise.resolve();
}
//# sourceMappingURL=deepinfra.js.map