/**
 * Openference native provider.
 *
 * Openference (https://openference.com) exposes an OpenAI-compatible
 * Inference API at `https://api.openference.com/v1` with a standard
 * `/v1/models` catalog carrying real pricing. The catalog mixes free
 * (`-Free` suffixed, zero-priced) and paid rows, so the free view publishes
 * only the zero-priced models and `/toggle-openference` shows the rest.
 * There is no anonymous tier: a key is required (401 without one).
 *
 * Setup:
 *   OPENFERENCE_API_KEY=...
 *   # or add openference_api_key to ~/.pi/free.json
 */
import { getOpenferenceApiKey, getOpenferenceShowPaid } from "../../config.js";
import { BASE_URL_OPENFERENCE, PROVIDER_OPENFERENCE, } from "../../constants.js";
import { registerNativeOpenAIProvider, } from "../../lib/native-provider.js";
import { openferenceAuth } from "./openference-auth.js";
import { fetchOpenferenceModels } from "./openference-models.js";
export const openferenceProviderOptions = {
    providerId: PROVIDER_OPENFERENCE,
    name: "Openference",
    baseUrl: BASE_URL_OPENFERENCE,
    auth: openferenceAuth,
    getApiKey: getOpenferenceApiKey,
    getShowPaid: getOpenferenceShowPaid,
    fetchModels: (apiKey, signal) => fetchOpenferenceModels(apiKey, signal),
};
export default function openferenceProvider(pi) {
    registerNativeOpenAIProvider(pi, openferenceProviderOptions);
    return Promise.resolve();
}
//# sourceMappingURL=openference.js.map