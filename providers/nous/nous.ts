/**
 * Nous Portal native provider.
 *
 * Nous Portal (`https://inference-api.nousresearch.com/v1`, keyed at
 * https://portal.nousresearch.com/api-keys) is an OpenAI-compatible gateway
 * serving an OpenRouter-shaped catalog of ~420 chat models from many labs.
 * Pricing is published inline per token, so the standard Route A classifier
 * exposes the zero-cost rows (`upstage/solar-mini-4-5:free` at the time of
 * writing) in the default free view and `/toggle-nous` reveals the rest.
 *
 * The retired anonymous welcome tier is no longer reachable: `welcome-api`
 * answers `403 welcome-api is only intended for fresh Hermes Agent installs`
 * for every non-Hermes install, and an anonymous portal JWT is refused by the
 * paid host with `400 Anonymous accounts must use …`. A key is therefore
 * required, and auth resolves undefined without one so Pi hides the provider
 * (#697).
 *
 * Setup:
 *   NOUS_API_KEY=...
 *   # or add nous_api_key to ~/.pi/free.json
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getNousApiKey, getNousShowPaid } from "../../config.ts";
import { BASE_URL_NOUS, PROVIDER_NOUS } from "../../constants.ts";
import {
	type NativeOpenAIProviderOptions,
	registerNativeOpenAIProvider,
} from "../../lib/native-provider.ts";
import { nousAuth } from "./nous-auth.ts";
import { fetchNousModels } from "./nous-models.ts";

/** Everything Pi registers for Nous Portal; tests drive the same object. */
export const nousProviderOptions: NativeOpenAIProviderOptions = {
	providerId: PROVIDER_NOUS,
	name: "Nous Portal",
	baseUrl: BASE_URL_NOUS,
	auth: nousAuth,
	getApiKey: getNousApiKey,
	getShowPaid: getNousShowPaid,
	fetchModels: (apiKey, signal) => fetchNousModels(apiKey, signal),
};

export default function nousProvider(pi: ExtensionAPI): Promise<void> {
	registerNativeOpenAIProvider(pi, nousProviderOptions);
	return Promise.resolve();
}
