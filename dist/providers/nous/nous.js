/**
 * Nous "Welcome" provider extension.
 *
 * Keyless anonymous tier: mints a temporary anonymous credential and serves
 * exactly one free model, `nous/welcome` (1M context, 65,536 max output).
 * No user API key or config is required; the anonymous token is persisted
 * under ~/.pi/nous-anon.json (0600) after minting.
 */
import { PROVIDER_NOUS } from "../../constants.js";
import { registerNativeProvider, registerNativeProviderRefresh, registerNativeProviderToggle, } from "../../lib/native-provider.js";
import { registerWithGlobalToggle } from "../../lib/registry.js";
import { safeNotify } from "../../lib/stale-ctx.js";
import { formatNousChallengeNotice, setNousChallengePresenter, } from "./nous-auth.js";
import { createNousProvider } from "./nous-provider.js";
export default async function nousProvider(pi) {
    const { provider, stored } = createNousProvider();
    pi.on("session_start", (_event, ctx) => {
        setNousChallengePresenter((challenge) => {
            safeNotify(ctx, formatNousChallengeNotice(challenge), "warning");
        });
    });
    registerNativeProvider(pi, provider);
    const reRegister = () => {
        registerNativeProvider(pi, provider);
    };
    registerWithGlobalToggle(PROVIDER_NOUS, stored, reRegister, false, {
        native: true,
        invalidate: reRegister,
    });
    registerNativeProviderToggle(pi, {
        providerId: PROVIDER_NOUS,
        stored,
        reRegister,
    });
    registerNativeProviderRefresh(pi, PROVIDER_NOUS);
}
//# sourceMappingURL=nous.js.map