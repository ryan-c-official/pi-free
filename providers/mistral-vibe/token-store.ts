import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Tokens } from "./oauth-device.ts";
import { getMistralVibeClientId } from "../../config.ts";
import { PI_DATA_DIR } from "../../lib/paths.ts";
import { withFileLock, writeFileAtomicSync } from "../../lib/atomic-file.ts";

const AUTH_FILE = join(PI_DATA_DIR, "agent", "auth.json");
const AUTH_KEY = "freeloader-pi-mistral-vibe";

const REFRESH_LEAD_MS = (() => {
  const raw = process.env["PI_FREELOADER_REFRESH_LEAD_MS"];
  if (raw !== undefined) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 60_000;
})();

export async function readStoredToken(): Promise<Tokens | undefined> {
  try {
    const raw = readFileSync(AUTH_FILE, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const entry = (parsed as Record<string, unknown>)[AUTH_KEY];
    if (!isValidTokens(entry)) return undefined;
    return entry;
  } catch {
    return undefined;
  }
}

function isValidTokens(value: unknown): value is Tokens {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>)["accessToken"] === "string" &&
    typeof (value as Record<string, unknown>)["refreshToken"] === "string" &&
    typeof (value as Record<string, unknown>)["expiresAt"] === "number"
  );
}

export async function persistToken(tokens: Tokens): Promise<void> {
  await withFileLock(AUTH_FILE, () => {
    let existing: Record<string, unknown> = {};
    try {
      const raw = readFileSync(AUTH_FILE, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>;
      }
    } catch {
      // start fresh
    }
    existing[AUTH_KEY] = tokens;
    writeFileAtomicSync(AUTH_FILE, JSON.stringify(existing, null, 2) + "\n", 0o600);
  });
}

let inflight: Promise<Tokens> | null = null;

async function doRefresh(t: Tokens): Promise<Tokens> {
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
  const json = (await res.json()) as Record<string, unknown>;
  const newTokens: Tokens = {
    accessToken: String(json["access_token"] ?? ""),
    refreshToken: String(json["refresh_token"] ?? t.refreshToken),
    expiresAt: Date.now() + Number(json["expires_in"] ?? 3600) * 1000,
  };
  await persistToken(newTokens);
  return newTokens;
}

export function ensureFresh(t: Tokens): Promise<Tokens> {
  if (t.expiresAt - REFRESH_LEAD_MS > Date.now()) {
    return Promise.resolve(t);
  }
  if (inflight !== null) return inflight;
  inflight = doRefresh(t).finally(() => {
    inflight = null;
  });
  return inflight;
}
