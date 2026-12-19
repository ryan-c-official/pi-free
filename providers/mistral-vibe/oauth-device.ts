import { getMistralVibeClientId } from "../../config.ts";

export interface DeviceGrant {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete?: string;
  expires_in: number;
  interval: number;
  startedAt: number; // Date.now() at grant creation
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // absolute epoch ms
}

const DEVICE_AUTH = "https://auth.mistral.ai/oauth2/device/auth";
const TOKEN = "https://auth.mistral.ai/oauth2/token";
const SCOPE = "openid offline_access email profile";
const AUDIENCE = "https://api.mistral.ai";

export function getClientId(): string {
  return getMistralVibeClientId();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason);
    });
  });
}

function normalizeTokens(json: Record<string, unknown>): Tokens {
  return {
    accessToken: String(json["access_token"] ?? ""),
    refreshToken: String(json["refresh_token"] ?? ""),
    expiresAt: Date.now() + Number(json["expires_in"] ?? 3600) * 1000,
  };
}

export async function startDeviceFlow(signal?: AbortSignal): Promise<DeviceGrant> {
  const clientId = getClientId();
  const body = new URLSearchParams({
    client_id: clientId,
    scope: SCOPE,
    audience: AUDIENCE,
  });
  const res = await fetch(DEVICE_AUTH, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!res.ok) {
    throw new Error(`device flow start ${res.status}`);
  }
  const json = (await res.json()) as Record<string, unknown>;
  const verificationUriComplete = json["verification_uri_complete"] !== undefined
    ? String(json["verification_uri_complete"])
    : undefined;
  const grant: DeviceGrant = {
    device_code: String(json["device_code"] ?? ""),
    user_code: String(json["user_code"] ?? ""),
    verification_uri: String(json["verification_uri"] ?? ""),
    expires_in: Number(json["expires_in"] ?? 300),
    interval: Number(json["interval"] ?? 5),
    startedAt: Date.now(),
  };
  if (verificationUriComplete !== undefined) {
    grant.verification_uri_complete = verificationUriComplete;
  }
  return grant;
}

export async function pollDeviceFlow(d: DeviceGrant, signal?: AbortSignal): Promise<Tokens> {
  const clientId = getClientId();
  let interval = (d.interval ?? 5) * 1000;

  for (;;) {
    if (Date.now() >= d.startedAt + d.expires_in * 1000) {
      throw new Error("device code expired");
    }

    await sleep(interval, signal);

    if (Date.now() >= d.startedAt + d.expires_in * 1000) {
      throw new Error("device code expired");
    }

    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: d.device_code,
      client_id: clientId,
    });

    const res = await fetch(TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      ...(signal !== undefined ? { signal } : {}),
    });

    if (res.ok) {
      return normalizeTokens((await res.json()) as Record<string, unknown>);
    }

    let errorCode = "";
    try {
      const errJson = (await res.json()) as Record<string, unknown>;
      errorCode = String(errJson["error"] ?? "");
    } catch {
      // ignore parse failure
    }

    if (errorCode === "authorization_pending") {
      continue;
    } else if (errorCode === "slow_down") {
      interval += 5000;
      continue;
    } else if (errorCode === "access_denied") {
      throw new Error("device flow denied");
    } else if (errorCode === "expired_token") {
      throw new Error("device code expired");
    } else {
      throw new Error(`token ${res.status}`);
    }
  }
}
