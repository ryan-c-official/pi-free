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

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getUnoRouterApiKey, getUnoRouterShowPaid } from "../../config.ts";
import { BASE_URL_UNOROUTER, PROVIDER_UNOROUTER } from "../../constants.ts";
import {
	registerNativeOpenAIProvider,
	type NativeOpenAIProviderOptions,
} from "../../lib/native-provider.ts";
import { unoRouterAuth } from "./unorouter-auth.ts";
import { fetchUnoRouterModels } from "./unorouter-models.ts";

export const unoRouterProviderOptions: NativeOpenAIProviderOptions = {
	providerId: PROVIDER_UNOROUTER,
	name: "UnoRouter",
	baseUrl: BASE_URL_UNOROUTER,
	auth: unoRouterAuth,
	getApiKey: getUnoRouterApiKey,
	getShowPaid: getUnoRouterShowPaid,
	fetchModels: (apiKey, signal) => fetchUnoRouterModels(apiKey, signal),
};

export default function unoRouterProvider(pi: ExtensionAPI): Promise<void> {
	registerNativeOpenAIProvider(pi, unoRouterProviderOptions);
	return Promise.resolve();
}
