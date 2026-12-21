/**
 * Mistral Vibe Provider Extension
 *
 * Mistral's Vibe plan grants free access to a rotating set of models over an
 * OpenAI-compatible API. Auth is OAuth 2.0 device flow — no static key, so the
 * provider stays hidden until `/login mistral-vibe` succeeds (pi-free #530).
 *
 * Setup:
 *   1. `pi` → `/login mistral-vibe`
 *   2. Open the printed URL, enter the code
 *   3. Models appear in /model
 */
import { getMistralVibeFreeModels, getMistralVibeShowPaid, } from "../../config.js";
import { BASE_URL_MISTRAL_VIBE, PROVIDER_MISTRAL_VIBE } from "../../constants.js";
import { registerNativeProvider } from "../../lib/native-provider.js";
import { createNativeOpenAIProvider } from "../../lib/native-provider.js";
import { registerNativeProviderToggle } from "../../lib/native-provider.js";
import { registerNativeProviderRefresh } from "../../lib/native-provider.js";
import { fetchWithRetry, withSignal } from "../../lib/util.js";
import { mistralVibeAuth } from "./mistral-vibe-auth.js";
/**
 * Vibe-plan models included at no cost. Upstream changes this set without
 * notice, so `MISTRAL_VIBE_FREE_MODELS` (or `mistral_vibe_free_models` in
 * ~/.pi/free.json) overrides it.
 */
const KNOWN_FREE_MODELS = {
    "mistral-small-latest": true,
    "mistral-small-2503": true,
    "codestral-latest": true,
    "codestral-2501": true,
    "mistral-nemo-latest": true,
};
/** Classification: `null` means "no opinion" (the allowlist omitted it). */
export function isFreeMistralModel(modelId) {
    const explicit = getMistralVibeFreeModels();
    if (explicit !== null) {
        return explicit.includes(modelId) ? true : null;
    }
    return KNOWN_FREE_MODELS[modelId] === true ? true : false;
}
export function toMistralModel(model) {
    const free = isFreeMistralModel(model.id) !== false;
    const base = {
        id: model.id,
        name: model.name ?? model.id,
        contextWindow: model.max_context_length ?? 32_000,
        maxTokens: model.max_output_tokens ?? 16_384,
        input: model.capabilities?.vision ? ["text", "image"] : ["text"],
        reasoning: false,
        // A free model reports zero cost so pi-free's classifier agrees; a paid
        // one leaves cost at zero too, because Mistral publishes no per-token
        // price on /v1/models and inventing one would be worse than omitting it.
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    return base;
}
async function fetchMistralVibeModels(apiKey, signal) {
    const res = await fetchWithRetry(`${BASE_URL_MISTRAL_VIBE}/v1/models`, withSignal({ headers: { Authorization: `Bearer ${apiKey}` } }, signal));
    if (!res.ok) {
        throw new Error(`mistral-vibe models ${res.status}`);
    }
    const json = (await res.json());
    const showPaid = getMistralVibeShowPaid();
    const models = [];
    for (const raw of json.data ?? []) {
        // Non-chat models (embeddings, moderation) are not usable here.
        if (raw.capabilities?.completion_chat === false)
            continue;
        if (!showPaid && isFreeMistralModel(raw.id) === false)
            continue;
        models.push(toMistralModel(raw));
    }
    return models;
}
export default async function mistralVibe(pi) {
    const handle = createNativeOpenAIProvider({
        providerId: PROVIDER_MISTRAL_VIBE,
        name: "Mistral (Vibe)",
        baseUrl: BASE_URL_MISTRAL_VIBE,
        auth: mistralVibeAuth,
        // OAuth only: no ambient key exists, so a missing token hides the
        // provider rather than present an unauthenticated catalog.
        getApiKey: () => undefined,
        getShowPaid: getMistralVibeShowPaid,
        fetchModels: fetchMistralVibeModels,
    });
    registerNativeProvider(pi, handle.provider);
    const reRegister = () => {
        registerNativeProvider(pi, handle.provider);
    };
    registerNativeProviderToggle(pi, {
        providerId: PROVIDER_MISTRAL_VIBE,
        stored: handle.stored,
        setShowPaid: handle.setShowPaid,
        reRegister,
    });
    registerNativeProviderRefresh(pi, PROVIDER_MISTRAL_VIBE);
}
//# sourceMappingURL=mistral-vibe.js.map