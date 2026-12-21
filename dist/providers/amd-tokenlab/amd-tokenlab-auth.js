import { getAmdTokenlabApiKey } from "../../config.js";
import { createNativeApiKeyAuth } from "../../lib/native-provider.js";
export const amdTokenlabAuth = createNativeApiKeyAuth({
    name: "AMD Token Lab API key",
    prompt: "AMD Token Lab API key",
    source: "AMD_TOKENLAB_API_KEY",
    getApiKey: getAmdTokenlabApiKey,
});
//# sourceMappingURL=amd-tokenlab-auth.js.map