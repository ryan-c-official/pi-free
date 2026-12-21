/** FastRouter's public OpenRouter-compatible model catalog. */
import { applyHidden } from "../../config.js";
import { BASE_URL_FASTROUTER, PROVIDER_FASTROUTER } from "../../constants.js";
import { fetchOpenRouterCompatibleModels } from "../model-fetcher.js";
/**
 * Admit text-in, text-only-out chat models and refuse everything else.
 * Output-only filtering let speech-to-text models through: deepgram/nova-3,
 * openai/gpt-transcribe, whisper-* and sarvam/saaras take ["audio"] in and
 * give ["text"] out, and the $0 ones classified free (#676). Media-output
 * hybrids (gemini-*-image, prompt-to-audio) are refused by the same rule.
 */
function isTextChatRow(row) {
    const output = row.architecture?.output_modalities ?? [];
    const input = row.architecture?.input_modalities ?? [];
    return (output.length > 0 &&
        output.every((mod) => mod === "text") &&
        input.includes("text"));
}
/**
 * Free classification uses FastRouter's own flag,
 * `models_extra_params.free_slug_enabled`: list price 0 is not a free signal
 * here, because fastrouter/auto lists $0 while billing at the routed model's
 * rate (#676).
 */
function adaptFastrouterRow(row) {
    if (!isTextChatRow(row))
        return undefined;
    return {
        ...row,
        isFree: row.models_extra_params?.free_slug_enabled === true,
    };
}
/**
 * Fetch the complete public catalog. /models itself accepts no key, but Pi
 * refreshes FastRouter only once a key resolves (#697), so it is always sent.
 */
export async function fetchFastrouterModels(apiKey, signal) {
    const models = await fetchOpenRouterCompatibleModels({
        providerId: PROVIDER_FASTROUTER,
        baseUrl: BASE_URL_FASTROUTER,
        apiKey,
        signal,
        adaptRow: adaptFastrouterRow,
    });
    return applyHidden(models, PROVIDER_FASTROUTER);
}
//# sourceMappingURL=fastrouter-models.js.map