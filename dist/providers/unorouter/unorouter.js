/**
 * UnoRouter native provider.
 *
 * UnoRouter (https://unorouter.com) is an aggregating AI gateway exposing an
 * OpenAI-compatible Inference API at `https://api.unorouter.com/v1`. Models
 * with a `:free` suffix are free; all others are billed. Pi owns
 * authentication, model-store persistence, refresh scheduling, and request
 * streaming through the native provider lifecycle.
 *
 * Setup:
 *   UNOROUTER_API_KEY=...
 *   # or add unorouter_api_key to ~/.pi/free.json
 */
import { getUnoRouterApiKey, getUnoRouterShowPaid } from "../../config.js";
import { BASE_URL_UNOROUTER, PROVIDER_UNOROUTER } from "../../constants.js";
import { registerNativeOpenAIProvider, } from "../../lib/native-provider.js";
import { unoRouterAuth } from "./unorouter-auth.js";
import { fetchUnoRouterModels } from "./unorouter-models.js";
export const unoRouterProviderOptions = {
    providerId: PROVIDER_UNOROUTER,
    name: "UnoRouter",
    baseUrl: BASE_URL_UNOROUTER,
    auth: unoRouterAuth,
    getApiKey: getUnoRouterApiKey,
    getShowPaid: getUnoRouterShowPaid,
    fetchModels: (apiKey, signal) => fetchUnoRouterModels(apiKey, signal),
};
export default function unoRouterProvider(pi) {
    registerNativeOpenAIProvider(pi, unoRouterProviderOptions);
    return Promise.resolve();
}
//# sourceMappingURL=unorouter.js.map