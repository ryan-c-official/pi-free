/**
 * Nous Portal authentication.
 *
 * Portal API keys are created at https://portal.nousresearch.com/api-keys and
 * billed against the account's plan/credits. `/v1/models` answers any key, but
 * chat needs a real one, so without a stored credential or
 * `NOUS_API_KEY` (or `nous_api_key` in `~/.pi/free.json`) resolve() returns
 * undefined and Pi hides the provider (#697). This replaces the retired
 * anonymous welcome tier, which upstream now refuses for every non-Hermes
 * install.
 */
import { getNousApiKey } from "../../config.js";
import { createNativeApiKeyAuth } from "../../lib/native-provider.js";
export const nousAuth = createNativeApiKeyAuth({
    name: "Nous Portal API key",
    prompt: "Nous Portal API key (from https://portal.nousresearch.com/api-keys)",
    source: "NOUS_API_KEY",
    getApiKey: getNousApiKey,
});
//# sourceMappingURL=nous-auth.js.map