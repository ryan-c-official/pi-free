import { getInferxApiKey } from "../../config.js";
import { createNativeApiKeyAuth } from "../../lib/native-provider.js";
export const inferxAuth = createNativeApiKeyAuth({
    name: "InferX API key",
    prompt: "InferX API key",
    source: "INFERX_API_KEY",
    getApiKey: getInferxApiKey,
});
//# sourceMappingURL=inferx-auth.js.map