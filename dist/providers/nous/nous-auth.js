/**
 * Nous "Welcome" anonymous-tier auth.
 *
 * The free tier has no API key: POST /api/anonymous/create (User-Agent must
 * contain `hermes-agent`) mints an `anon_<32hex>` credential, then
 * POST /api/anonymous/token exchanges it for a 900 s JWT plus the
 * server-supplied inference base URL. There is no refresh token — the anon
 * string is the durable secret (14-day idle TTL), so it is persisted
 * immediately after minting at 0600 before the exchange is attempted.
 *
 * `apiKey.resolve` stays local and always returns a placeholder so Pi keeps
 * the provider available without network I/O at startup; the real JWT is
 * obtained lazily by the provider's stream wrapper and overrides the
 * request's apiKey. Multiple concurrent requests share one exchange.
 */
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../lib/atomic-file.js";
import { fetchWithTimeout, sleep, withSignal } from "../../lib/fetch.js";
import { createLogger } from "../../lib/logger.js";
import { openBrowser } from "../../lib/open-browser.js";
import { ensureDir, PI_DATA_DIR } from "../../lib/paths.js";
const _logger = createLogger("nous");
export const NOUS_PORTAL_BASE = "https://portal.nousresearch.com";
export const NOUS_DEFAULT_INFERENCE_BASE = "https://welcome-api.nousresearch.com/v1";
const NOUS_ANON_STATE_FILE = "nous-anon.json";
const NOUS_CLIENT_VERSION = "0.9.0";
// The portal's mint endpoint requires the literal substring `hermes-agent`
// in the User-Agent (case-insensitive); a generic curl/node UA is 403.
const NOUS_USER_AGENT = `hermes-agent/${NOUS_CLIENT_VERSION} (pi-free; ${process.platform}; ${process.arch})`;
const NOUS_DEFAULT_TTL_MS = 900_000;
const NOUS_REFRESH_RATIO = 0.8;
const NOUS_CHALLENGE_COOLDOWN_MS = 30_000;
export const NOUS_CHALLENGE_WAIT_MS = 120_000;
const NOUS_CHALLENGE_DEFAULT_EXPIRES_MS = 600_000;
const NOUS_CHALLENGE_MIN_EXPIRES_MS = 30_000;
const NOUS_CHALLENGE_MAX_EXPIRES_MS = 900_000;
const NOUS_CHALLENGE_DEFAULT_INTERVAL_MS = 2_000;
const NOUS_CHALLENGE_MIN_INTERVAL_MS = 1_000;
const NOUS_CHALLENGE_MAX_INTERVAL_MS = 5_000;
const NOUS_CHALLENGE_MESSAGE_MAX_CHARS = 300;
const NOUS_CHALLENGE_DEFAULT_MESSAGE = "Nous needs to run a quick check before starting your free session.";
const NOUS_CHALLENGE_WAITING_STATUSES = new Set(["pending", "needs_interaction"]);
const NOUS_ANON_PLACEHOLDER_KEY = "pi-free-nous-anon";
const ALLOWED_INFERENCE_HOSTS = {
    "welcome-api.nousresearch.com": true,
    "inference-api.nousresearch.com": true,
};
class NousDeadTokenError extends Error {
    constructor() {
        super("Nous anonymous token is no longer valid");
        this.name = "NousDeadTokenError";
    }
}
class NousChallengeRequiredError extends Error {
    challenge;
    constructor(challenge) {
        super(challenge
            ? "Nous Welcome requires a browser check"
            : "Nous Welcome requires a browser challenge (HTTP 428) on portal.nousresearch.com, but the response offered no usable browser URL");
        this.name = "NousChallengeRequiredError";
        this.challenge = challenge;
    }
}
let stateLoaded = false;
let anonToken;
let jwt;
let jwtRefreshAt = 0;
let inferenceBaseUrl = NOUS_DEFAULT_INFERENCE_BASE;
let inflight;
let mintInflight;
let challengeBlockedUntil = 0;
let pendingChallenge;
let challengePresenter;
let openedChallengeUrl;
function anonStatePath() {
    return join(PI_DATA_DIR, NOUS_ANON_STATE_FILE);
}
function loadPersistedToken() {
    if (stateLoaded)
        return;
    stateLoaded = true;
    try {
        const path = anonStatePath();
        if (!existsSync(path))
            return;
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        if (parsed !== null &&
            typeof parsed === "object" &&
            "token" in parsed &&
            typeof parsed.token === "string" &&
            parsed.token.startsWith("anon_")) {
            anonToken = parsed.token;
        }
    }
    catch (error) {
        _logger.warn("Could not read persisted Nous anonymous token", {
            error: error instanceof Error ? error.message : String(error),
        });
    }
}
function persistToken(token) {
    try {
        ensureDir(PI_DATA_DIR);
        writeFileAtomicSync(anonStatePath(), `${JSON.stringify({ token }, null, 2)}\n`, 0o600);
    }
    catch (error) {
        // Keep serving with the in-memory token even when disk persistence
        // fails; the next process simply mints a fresh anonymous identity.
        _logger.warn("Could not persist Nous anonymous token", {
            error: error instanceof Error ? error.message : String(error),
        });
    }
}
function clearPersistedToken() {
    anonToken = undefined;
    try {
        const path = anonStatePath();
        if (existsSync(path))
            unlinkSync(path);
    }
    catch (error) {
        _logger.warn("Could not clear persisted Nous anonymous token", {
            error: error instanceof Error ? error.message : String(error),
        });
    }
}
function abortError(signal) {
    const reason = signal.reason;
    if (reason instanceof Error)
        return reason;
    const error = new Error(typeof reason === "string" ? reason : "Nous request aborted");
    error.name = "AbortError";
    return error;
}
function raceAbort(promise, signal) {
    if (!signal)
        return promise;
    if (signal.aborted)
        return Promise.reject(abortError(signal));
    // Promise.withResolvers is ES2024; this package's lib is ES2022.
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(abortError(signal));
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then((value) => {
            signal.removeEventListener("abort", onAbort);
            resolve(value);
        }, (error) => {
            signal.removeEventListener("abort", onAbort);
            reject(error);
        });
    });
}
async function postPortal(path, body, signal, timeoutMs = 30_000) {
    const response = await fetchWithTimeout(`${NOUS_PORTAL_BASE}${path}`, withSignal({
        method: "POST",
        headers: {
            "content-type": "application/json",
            "user-agent": NOUS_USER_AGENT,
        },
        body: JSON.stringify(body),
    }, signal), timeoutMs);
    const text = await response.text();
    let json;
    try {
        json = JSON.parse(text);
    }
    catch {
        json = undefined;
    }
    return {
        status: response.status,
        text,
        json,
        retryAfter: response.headers.get("retry-after"),
    };
}
function bodySnippet(response) {
    return response.text.slice(0, 200);
}
function sanitizeChallengeMessage(value) {
    if (typeof value !== "string")
        return NOUS_CHALLENGE_DEFAULT_MESSAGE;
    // Server copy reaches the terminal; strip control characters first.
    const cleaned = value
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return cleaned.length > 0 && cleaned.length <= NOUS_CHALLENGE_MESSAGE_MAX_CHARS
        ? cleaned
        : NOUS_CHALLENGE_DEFAULT_MESSAGE;
}
function isPortalChallengeUrl(raw) {
    if (raw.length === 0 || raw.length > 2048)
        return false;
    // Challenge URLs reach a browser/terminal; reject control characters.
    if (/[\x00-\x1f\x7f]/.test(raw))
        return false;
    try {
        const target = new URL(raw);
        const portal = new URL(NOUS_PORTAL_BASE);
        return (target.protocol === portal.protocol &&
            target.hostname.toLowerCase() === portal.hostname.toLowerCase() &&
            target.port === portal.port &&
            target.username === "" &&
            target.password === "");
    }
    catch {
        return false;
    }
}
function boundedChallengeMs(value, fallbackMs, minMs, maxMs) {
    if (typeof value !== "number" || !Number.isFinite(value))
        return fallbackMs;
    return Math.min(maxMs, Math.max(minMs, value * 1000));
}
export function parseNousBrowserChallenge(payload) {
    if (payload === null || typeof payload !== "object")
        return undefined;
    const entries = Reflect.get(payload, "challenges");
    if (!Array.isArray(entries))
        return undefined;
    const message = sanitizeChallengeMessage(Reflect.get(payload, "message"));
    for (const entry of entries) {
        if (entry === null || typeof entry !== "object")
            continue;
        if (Reflect.get(entry, "type") !== "browser")
            continue;
        const url = Reflect.get(entry, "url");
        if (typeof url !== "string" || !isPortalChallengeUrl(url))
            continue;
        return {
            url,
            required: Reflect.get(entry, "required") !== false,
            expiresInMs: boundedChallengeMs(Reflect.get(entry, "expires_in"), NOUS_CHALLENGE_DEFAULT_EXPIRES_MS, NOUS_CHALLENGE_MIN_EXPIRES_MS, NOUS_CHALLENGE_MAX_EXPIRES_MS),
            intervalMs: boundedChallengeMs(Reflect.get(entry, "interval"), NOUS_CHALLENGE_DEFAULT_INTERVAL_MS, NOUS_CHALLENGE_MIN_INTERVAL_MS, NOUS_CHALLENGE_MAX_INTERVAL_MS),
            message,
        };
    }
    return undefined;
}
export function formatNousChallengeNotice(challenge) {
    const waitSeconds = Math.ceil(Math.min(NOUS_CHALLENGE_WAIT_MS, challenge.expiresInMs) / 1000);
    return `${challenge.message}\nOpen: ${challenge.url}\nWaiting up to ${waitSeconds}s for the check to clear...`;
}
export function setNousChallengePresenter(presenter) {
    challengePresenter = presenter;
}
function canOpenGraphicalBrowser() {
    if (process.env.SSH_CONNECTION || process.env.SSH_TTY)
        return false;
    if (process.platform === "win32" || process.platform === "darwin")
        return true;
    return Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}
function presentChallenge(challenge) {
    if (challengePresenter) {
        try {
            challengePresenter(challenge);
        }
        catch (error) {
            _logger.debug("Nous challenge presenter failed", {
                error: error instanceof Error ? error.message : String(error),
            });
            writeChallengeToStderr(challenge);
        }
    }
    else {
        writeChallengeToStderr(challenge);
    }
    if (challenge.required &&
        openedChallengeUrl !== challenge.url &&
        canOpenGraphicalBrowser()) {
        openedChallengeUrl = challenge.url;
        openBrowser(challenge.url);
    }
}
function writeChallengeToStderr(challenge) {
    try {
        process.stderr.write(`\n${formatNousChallengeNotice(challenge)}\n`);
    }
    catch {
        // No stderr sink; the retryable error still carries the URL on failure.
    }
}
function extractChallengeStatus(json) {
    if (json === null || typeof json !== "object")
        return undefined;
    const status = Reflect.get(json, "status");
    return typeof status === "string" ? status : undefined;
}
async function pollChallengeStatus(token) {
    let response;
    try {
        response = await postPortal("/api/anonymous/challenge/status", { token }, undefined, 10_000);
    }
    catch {
        // A transport blip is not a verdict; the bounded wait retries.
        return "pending";
    }
    if (response.status === 200) {
        return extractChallengeStatus(response.json) ?? "pending";
    }
    if (response.status >= 400 &&
        response.status < 500 &&
        response.status !== 429) {
        // Credential reaped or surface off: stop waiting; the retry is authoritative.
        return "none";
    }
    return "pending";
}
async function waitForChallenge(challenge, token) {
    if (!NOUS_CHALLENGE_WAITING_STATUSES.has(await pollChallengeStatus(token))) {
        return;
    }
    presentChallenge(challenge);
    const deadline = Date.now() + Math.min(NOUS_CHALLENGE_WAIT_MS, challenge.expiresInMs);
    while (Date.now() < deadline) {
        const remaining = deadline - Date.now();
        await sleep(Math.max(1, Math.min(challenge.intervalMs, remaining)));
        const status = await pollChallengeStatus(token);
        if (!NOUS_CHALLENGE_WAITING_STATUSES.has(status))
            return;
    }
}
function extractString(json, field) {
    if (json === null || typeof json !== "object" || !(field in json)) {
        return undefined;
    }
    const value = Reflect.get(json, field);
    return typeof value === "string" ? value : undefined;
}
function extractNumber(json, field) {
    if (json === null || typeof json !== "object" || !(field in json)) {
        return undefined;
    }
    const value = Reflect.get(json, field);
    return typeof value === "number" && Number.isFinite(value)
        ? value
        : undefined;
}
function normalizeInferenceBaseUrl(raw) {
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new Error(`Nous returned an invalid inference_base_url: ${raw.slice(0, 80)}`);
    }
    if (url.protocol !== "https:" ||
        ALLOWED_INFERENCE_HOSTS[url.hostname.toLowerCase()] !== true) {
        throw new Error(`Nous returned a non-allowlisted inference_base_url host: ${url.hostname}`);
    }
    return raw.replace(/\/+$/, "");
}
async function mintOnce() {
    const response = await postPortal("/api/anonymous/create", {});
    if (response.status !== 201) {
        const reason = response.status === 403
            ? " (the portal requires a hermes-agent User-Agent)"
            : "";
        throw new Error(`Nous anonymous mint failed: HTTP ${response.status}${reason}${response.retryAfter ? ` (retry after ${response.retryAfter}s)` : ""}: ${bodySnippet(response)}`);
    }
    const token = extractString(response.json, "token");
    if (!token || !token.startsWith("anon_")) {
        throw new Error("Nous anonymous mint returned no token");
    }
    anonToken = token;
    // Persist before the exchange: a failed exchange must not lose a
    // credential the server already honours.
    persistToken(token);
    return token;
}
async function mintToken() {
    if (mintInflight)
        return mintInflight;
    const pending = mintOnce().finally(() => {
        mintInflight = undefined;
    });
    mintInflight = pending;
    return pending;
}
async function exchangeToken(token) {
    const response = await postPortal("/api/anonymous/token", {
        token,
        purpose: "inference",
        client: {
            name: "hermes-agent",
            version: NOUS_CLIENT_VERSION,
            surface: "pi-free",
            platform: process.platform,
            capabilities: ["browser-v1"],
        },
    });
    if (response.status === 200) {
        const accessToken = extractString(response.json, "access_token");
        const rawBaseUrl = extractString(response.json, "inference_base_url");
        if (!accessToken || !rawBaseUrl) {
            throw new Error("Nous anonymous exchange returned no access_token or inference_base_url");
        }
        const baseUrl = normalizeInferenceBaseUrl(rawBaseUrl);
        const ttlMs = (extractNumber(response.json, "expires_in") ?? 900) * 1000 ||
            NOUS_DEFAULT_TTL_MS;
        jwt = accessToken;
        inferenceBaseUrl = baseUrl;
        jwtRefreshAt = Date.now() + ttlMs * NOUS_REFRESH_RATIO;
        pendingChallenge = undefined;
        challengeBlockedUntil = 0;
        return { jwt: accessToken, inferenceBaseUrl: baseUrl };
    }
    if (response.status === 428) {
        const challenge = parseNousBrowserChallenge(response.json);
        if (challenge)
            throw new NousChallengeRequiredError(challenge);
        challengeBlockedUntil = Date.now() + NOUS_CHALLENGE_COOLDOWN_MS;
        throw new NousChallengeRequiredError(undefined);
    }
    if (response.status === 400 ||
        response.status === 401 ||
        response.status === 404) {
        throw new NousDeadTokenError();
    }
    throw new Error(`Nous anonymous exchange failed: HTTP ${response.status}${response.retryAfter ? ` (retry after ${response.retryAfter}s)` : ""}: ${bodySnippet(response)}`);
}
async function exchangeWithChallenge(token) {
    try {
        return await exchangeToken(token);
    }
    catch (error) {
        if (!(error instanceof NousChallengeRequiredError) || !error.challenge) {
            throw error;
        }
        const challenge = error.challenge;
        pendingChallenge = challenge;
        // Present the portal link, poll out-of-band, then let the mint decide
        // whether the check actually cleared (never trust the poll as clearance).
        await waitForChallenge(challenge, token);
        try {
            return await exchangeToken(token);
        }
        catch (again) {
            if (again instanceof NousChallengeRequiredError) {
                const latest = again.challenge ?? challenge;
                pendingChallenge = latest;
                challengeBlockedUntil = Date.now() + NOUS_CHALLENGE_COOLDOWN_MS;
                throw new Error(`Nous Welcome requires a browser check. Open ${latest.url} in a browser, then try again.`);
            }
            throw again;
        }
    }
}
async function refreshSession() {
    loadPersistedToken();
    let token = anonToken;
    if (!token)
        token = await mintToken();
    try {
        return await exchangeWithChallenge(token);
    }
    catch (error) {
        if (!(error instanceof NousDeadTokenError))
            throw error;
        // The anonymous credential was reaped or claimed: drop it and mint a
        // fresh identity once.
        clearPersistedToken();
        jwt = undefined;
        const fresh = await mintToken();
        return exchangeWithChallenge(fresh);
    }
}
/**
 * Return a live anonymous-tier JWT and the server-supplied inference base
 * URL. Concurrent callers share one mint/exchange; per-caller aborts reject
 * only that caller. Network work runs only when the JWT is near expiry or a
 * request actually needs it.
 */
export function ensureNousSession(signal) {
    if (signal?.aborted)
        return Promise.reject(abortError(signal));
    if (jwt && Date.now() < jwtRefreshAt) {
        return Promise.resolve({ jwt, inferenceBaseUrl });
    }
    if (Date.now() < challengeBlockedUntil) {
        const hint = pendingChallenge
            ? ` Open ${pendingChallenge.url} in a browser, then try again.`
            : "";
        return Promise.reject(new Error(`Nous Welcome browser check is still pending on portal.nousresearch.com.${hint}`));
    }
    if (!inflight) {
        const pending = refreshSession().finally(() => {
            inflight = undefined;
        });
        inflight = pending;
    }
    return raceAbort(inflight, signal);
}
/** Drop the cached JWT so the next request re-exchanges the anon token. */
export function invalidateNousJwt() {
    jwt = undefined;
    jwtRefreshAt = 0;
}
/** Test seam: reset in-memory auth state and persisted-file cache. */
export function __resetNousAuthForTests() {
    stateLoaded = false;
    anonToken = undefined;
    jwt = undefined;
    jwtRefreshAt = 0;
    inferenceBaseUrl = NOUS_DEFAULT_INFERENCE_BASE;
    inflight = undefined;
    mintInflight = undefined;
    challengeBlockedUntil = 0;
    pendingChallenge = undefined;
    challengePresenter = undefined;
    openedChallengeUrl = undefined;
}
/**
 * Keyless auth: always resolves with an inert placeholder so Pi keeps the
 * public welcome model visible without a credential. The provider's stream
 * wrapper swaps in the real anonymous JWT per request.
 */
async function resolveNousApiKey(_input) {
    return {
        auth: { apiKey: NOUS_ANON_PLACEHOLDER_KEY },
        source: "Nous anonymous free tier",
    };
}
const nousApiKeyAuth = {
    name: "Nous Welcome (anonymous)",
    resolve: resolveNousApiKey,
};
export const nousAuth = {
    apiKey: nousApiKeyAuth,
};
//# sourceMappingURL=nous-auth.js.map