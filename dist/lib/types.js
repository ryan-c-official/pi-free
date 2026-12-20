/**
 * Shared types for pi-free-providers.
 * Interfaces duplicated across providers consolidated here.
 */
/**
 * Pi 1.x split ProviderModelConfig into a chat/image/classifier union.
 * pi-free manages chat models; use this guard wherever a catalog entry's
 * chat-only fields (reasoning, contextWindow, maxTokens, compat,
 * thinkingLevelMap) are read. Chat entries carry `type: "chat"` or omit
 * `type` entirely, so untagged entries count as chat.
 */
export function isChatModelConfig(model) {
    return model.type === undefined || model.type === "chat";
}
/**
 * Chat narrow for pi-ai runtime models (AnyModel union). Mirrors pi-ai's
 * own isModelType(model, "chat") without a static value import: eager
 * pi-ai/compat value imports cost ~1s of startup (#423), and this is one
 * line (untagged models are chat, per pi-ai's documented default).
 */
export function isChatModel(model) {
    return (model.type ?? "chat") === "chat";
}
//# sourceMappingURL=types.js.map