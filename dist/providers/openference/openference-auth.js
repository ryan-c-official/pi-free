import { getOpenferenceApiKey } from "../../config.js";
import { createNativeApiKeyAuth } from "../../lib/native-provider.js";
/** Openference API-key authentication for both catalog refresh and chat requests. */
export const openferenceAuth = createNativeApiKeyAuth({
    name: "Openference API key",
    prompt: "Openference API key (from https://openference.com)",
    source: "OPENFERENCE_API_KEY",
    getApiKey: getOpenferenceApiKey,
});
//# sourceMappingURL=openference-auth.js.map