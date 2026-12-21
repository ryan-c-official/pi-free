/**
 * FreePI provider extension.
 *
 * FreePI (api.freepi.ai) serves a free tier of open-weight models behind a
 * JWT minted by its own GitHub device flow. Three upstream facts shape this
 * file, all verified live 2026-12-19:
 *
 *   1. There is no anonymous tier — `/me` and chat both answer 401 without a
 *      bearer, so the provider stays hidden until login (freepi-auth.ts).
 *   2. The catalog is `GET /client-version`, not `/v1/models` (that 404s).
 *      Rows carry `access` (`free` / `free_unlimited` / `premium_only`) and no
 *      token limits or pricing (freepi-models.ts).
 *   3. Chat needs `x-client-version` at or above the advertised `min`, or the
 *      upstream answers with a fake "out of date" completion instead of an
 *      error (freepi-provider.ts).
 *
 * Setup: `/login freepi`, or set FREEPI_API_KEY to an existing JWT.
 */
import { getFreepiKey, getFreepiShowPaid } from "../../config.js";
import { BASE_URL_FREEPI, PROVIDER_FREEPI } from "../../constants.js";
import { createNativeOpenAIProvider, registerNativeProvider, registerNativeProviderRefresh, registerNativeProviderToggle, } from "../../lib/native-provider.js";
import { freepiAuth } from "./freepi-auth.js";
import { fetchFreepiModels } from "./freepi-models.js";
import { buildFreepiStreams } from "./freepi-provider.js";
export default async function freepi(pi) {
    const handle = createNativeOpenAIProvider({
        providerId: PROVIDER_FREEPI,
        name: "FreePI",
        baseUrl: BASE_URL_FREEPI,
        auth: freepiAuth,
        getApiKey: getFreepiKey,
        getShowPaid: getFreepiShowPaid,
        fetchModels: fetchFreepiModels,
        streams: buildFreepiStreams(),
    });
    registerNativeProvider(pi, handle.provider);
    const reRegister = () => {
        registerNativeProvider(pi, handle.provider);
    };
    registerNativeProviderToggle(pi, {
        providerId: PROVIDER_FREEPI,
        stored: handle.stored,
        setShowPaid: handle.setShowPaid,
        reRegister,
    });
    registerNativeProviderRefresh(pi, PROVIDER_FREEPI);
}
//# sourceMappingURL=freepi.js.map