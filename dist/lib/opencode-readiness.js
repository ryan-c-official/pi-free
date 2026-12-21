import { PROVIDER_OPENCODE, PROVIDER_OPENCODE_FREE } from "../constants.js";
import { prewarmOpenCodeRelay } from "../providers/opencode-session.js";
import { createLogger } from "./logger.js";
import { relayRemedy, retireOpenCodeRelay } from "./opencode-relay.js";
import { isFreeModel } from "./registry.js";
import { wrapSessionStartHandler } from "./session-start-metrics.js";
import { safeNotify } from "./stale-ctx.js";
const _logger = createLogger("opencode-readiness");
export function setupOpenCodeReadiness(pi) {
    let warnedRelay = false;
    let warnedBuiltIn = false;
    const prepare = async (model, ctx) => {
        if (model?.provider === PROVIDER_OPENCODE) {
            if (warnedBuiltIn || !isFreeModel(model))
                return;
            warnedBuiltIn = true;
            safeNotify(ctx, `${model.id} is a free model on Pi's built-in opencode provider, where OpenCode rejects free-tier requests with 429 or 403. Select it under opencode-free instead.`, "warning");
            return;
        }
        if (model?.provider !== PROVIDER_OPENCODE_FREE)
            return;
        const failure = await prewarmOpenCodeRelay();
        if (!failure || warnedRelay)
            return;
        warnedRelay = true;
        safeNotify(ctx, `opencode-free cannot use its Bun relay (${failure}), so requests will get 429 FreeUsageLimitError. ${relayRemedy(failure)}`, "warning");
    };
    pi.on("session_start", wrapSessionStartHandler("opencode-readiness", (_event, ctx) => prepare(ctx.model, ctx), { detached: true }));
    // The instance that started the child stops it: quit, /new, /resume, /fork
    // and /reload all end here, and a reload loads a fresh pi-free instance.
    pi.on("session_shutdown", () => {
        retireOpenCodeRelay();
    });
    pi.on("model_select", (event, ctx) => {
        prepare(event.model, ctx).catch((error) => {
            _logger.warn("opencode readiness check failed", {
                error: error instanceof Error ? error.message : String(error),
            });
        });
    });
}
//# sourceMappingURL=opencode-readiness.js.map