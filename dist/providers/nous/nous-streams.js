/**
 * Stream wrapper for the Nous Welcome anonymous tier.
 *
 * Pi resolves the provider's auth to an inert placeholder (keyless catalog);
 * this wrapper exchanges/mints the real anonymous JWT lazily right before
 * the request, applies the server-supplied inference base URL, and delegates
 * to the shared lazy OpenAI-completions bridge. A terminal "invalid jwt"
 * error clears the cached JWT so the next request re-exchanges.
 */
import { createAssistantMessageEventStream } from "../../lib/assistant-message-event-stream.js";
import { ensureNousSession, invalidateNousJwt } from "./nous-auth.js";
function authErrorMessage(model, options, error) {
    return {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: options?.signal?.aborted ? "aborted" : "error",
        errorMessage: error instanceof Error ? error.message : String(error),
        timestamp: Date.now(),
    };
}
function withNousSession(model, options, start) {
    const outer = createAssistantMessageEventStream();
    void (async () => {
        try {
            const session = await ensureNousSession(options?.signal);
            options?.signal?.throwIfAborted();
            const requestModel = {
                ...model,
                baseUrl: session.inferenceBaseUrl,
            };
            const requestOptions = {
                ...options,
                apiKey: session.jwt,
            };
            const inner = start(requestModel, requestOptions);
            let invalidJwt = false;
            for await (const event of inner) {
                if (event.type === "error" &&
                    /invalid jwt/i.test(event.error.errorMessage ?? "")) {
                    invalidJwt = true;
                }
                outer.push(event);
            }
            if (invalidJwt)
                invalidateNousJwt();
            if (typeof inner.result === "function") {
                outer.end(await inner.result());
            }
            else {
                outer.end();
            }
        }
        catch (error) {
            const message = authErrorMessage(model, options, error);
            outer.push({
                type: "error",
                reason: message.stopReason,
                error: message,
            });
        }
    })();
    // SAFETY: outer is the compat-free local shell from
    // createAssistantMessageEventStream(); it forwards every inner event and
    // always settles, matching the AssistantMessageEventStream protocol.
    return outer;
}
export function createNousStreams(base) {
    return {
        stream: (model, context, options) => withNousSession(model, options, (requestModel, requestOptions) => base.stream(requestModel, context, requestOptions)),
        streamSimple: (model, context, options) => withNousSession(model, options, (requestModel, requestOptions) => base.streamSimple(requestModel, context, requestOptions)),
    };
}
//# sourceMappingURL=nous-streams.js.map