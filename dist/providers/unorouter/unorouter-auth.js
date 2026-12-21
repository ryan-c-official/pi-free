import { getUnoRouterApiKey } from "../../config.js";
import { createNativeApiKeyAuth } from "../../lib/native-provider.js";
export const unoRouterAuth = createNativeApiKeyAuth({
    name: "UnoRouter API key",
    prompt: "UnoRouter API key (from https://unorouter.com/en/token)",
    source: "UNOROUTER_API_KEY",
    getApiKey: getUnoRouterApiKey,
});
//# sourceMappingURL=unorouter-auth.js.map