import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getMistralVibeClientId } from "../../config.js";
import { PI_DATA_DIR } from "../../lib/paths.js";
import { withFileLock, writeFileAtomicSync } from "../../lib/atomic-file.js";
const AUTH_FILE = join(PI_DATA_DIR, "agent", "auth.json");
const AUTH_KEY = "freeloader-pi-mistral-vibe";
const REFRESH_LEAD_MS = (() => {
    const raw = process.env["PI_FREELOADER_REFRESH_LEAD_MS"];
    if (raw !== undefined) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 0)
            return parsed;
    }
    return 60_000;
})();
export async function readStoredToken() {
    try {
        const raw = readFileSync(AUTH_FILE, "utf8");
        const parsed = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null)
            return undefined;
        const entry = parsed[AUTH_KEY];
        if (!isValidTokens(entry))
            return undefined;
        return entry;
    }
    catch {
        return undefined;
    }
}
function isValidTokens(value) {
    return (typeof value === "object" &&
        value !== null &&
        typeof value["accessToken"] === "string" &&
        typeof value["refreshToken"] === "string" &&
        typeof value["expiresAt"] === "number");
}
export async function persistToken(tokens) {
    await withFileLock(AUTH_FILE, () => {
        let existing = {};
        try {
            const raw = readFileSync(AUTH_FILE, "utf8");
            const parsed = JSON.parse(raw);
            if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
                existing = parsed;
            }
        }
        catch {
            // start fresh
        }
        existing[AUTH_KEY] = tokens;
        writeFileAtomicSync(AUTH_FILE, JSON.stringify(existing, null, 2) + "\n", 0o600);
    });
}
let inflight = null;
async function doRefresh(t) {
    const clientId = getMistralVibeClientId();
    const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: t.refreshToken,
        client_id: clientId,
    });
    const res = await fetch("https://auth.mistral.ai/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
    });
    if (!res.ok) {
        throw new Error(`refresh token ${res.status}`);
    }
    const json = (await res.json());
    const newTokens = {
        accessToken: String(json["access_token"] ?? ""),
        refreshToken: String(json["refresh_token"] ?? t.refreshToken),
        expiresAt: Date.now() + Number(json["expires_in"] ?? 3600) * 1000,
    };
    await persistToken(newTokens);
    return newTokens;
}
export function ensureFresh(t) {
    if (t.expiresAt - REFRESH_LEAD_MS > Date.now()) {
        return Promise.resolve(t);
    }
    if (inflight !== null)
        return inflight;
    inflight = doRefresh(t).finally(() => {
        inflight = null;
    });
    return inflight;
}
//# sourceMappingURL=token-store.js.map