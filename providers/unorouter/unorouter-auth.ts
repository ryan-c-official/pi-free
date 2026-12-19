import { getUnoRouterApiKey } from "../../config.ts";
import { createNativeApiKeyAuth } from "../../lib/native-provider.ts";

export const unoRouterAuth = createNativeApiKeyAuth({
	name: "UnoRouter API key",
	prompt: "UnoRouter API key (from https://unorouter.com/en/token)",
	source: "UNOROUTER_API_KEY",
	getApiKey: getUnoRouterApiKey,
});
