/**
 * Interactive TUI settings menu for pi-free.
 *
 * Three pages share one workbench component:
 *   Providers — per-provider view override + API key entry
 *   Fallback  — auto-fallback behaviour
 *   Global    — free-only default and host compat flag
 *
 * Navigation is a small state machine: each page returns "back"/"close"
 * (or "fallback"/"global" from the providers page) and the main loop
 * re-enters the requested page.
 */
import { getAllApiKeyStatuses, getKiloApiKey, getClineApiKey, saveConfig, setModelViewOverride, loadConfigFile, PROVIDER_META, PROVIDER_CLINE, PROVIDER_KILO, } from "../config.js";
import { applyGlobalFilter, getGlobalFreeOnly, resolveModelView, } from "./registry.js";
import { showWorkbench, workbenchState } from "./ui/workbench.js";
/**
 * Re-apply the current global view to every registered provider.
 * ProviderEntry is not exported by registry.ts, so this is the only
 * safe "re-register all" equivalent.
 */
function reRegisterAll() {
    applyGlobalFilter(getGlobalFreeOnly());
}
function providerLabel(id) {
    return id
        .split("-")
        .map((w) => (w[0] ?? "").toUpperCase() + w.slice(1))
        .join(" ");
}
async function showProvidersPage(ctx) {
    const keyStatuses = getAllApiKeyStatuses();
    keyStatuses.set(PROVIDER_KILO, Boolean(getKiloApiKey()));
    keyStatuses.set(PROVIDER_CLINE, Boolean(getClineApiKey()));
    const buildItems = () => PROVIDER_META.map((m) => {
        const view = resolveModelView(m.id);
        const hasKey = keyStatuses.get(m.id) ?? false;
        const fields = [
            {
                label: "View",
                value: view,
                source: "config",
                action: "view",
                editor: {
                    kind: "choice",
                    value: view,
                    choices: [
                        { value: "free", label: "Free only" },
                        { value: "all", label: "All models" },
                    ],
                },
            },
        ];
        if (!m.keyless) {
            fields.push({
                label: "API Key",
                value: hasKey ? "set (masked)" : "not set",
                action: "api_key",
                editor: {
                    kind: "text",
                    value: "",
                    placeholder: "paste key — stored in ~/.pi/free.json",
                },
            });
        }
        return {
            value: m.id,
            label: providerLabel(m.id),
            suffix: view,
            tag: m.keyless ? "🆓" : hasKey ? "🔑" : "",
            details: [
                {
                    title: "Settings",
                    fields,
                },
            ],
        };
    });
    let items = buildItems();
    const state = workbenchState(items[0]?.value);
    while (true) {
        const result = await showWorkbench(ctx, {
            title: "pi-free — Providers",
            items,
            state,
            actions: () => [
                { id: "fallback", label: "Fallback settings", key: "f" },
                { id: "global", label: "Global settings", key: "g" },
                { id: "close", label: "Close" },
            ],
            onEdit: async (item, field, value) => {
                if (field.action === "view") {
                    await setModelViewOverride(item.value, value);
                    reRegisterAll();
                    items = buildItems();
                    return undefined;
                }
                if (field.action === "api_key") {
                    if (!value.trim())
                        return undefined;
                    // Look up the meta entry for this provider
                    const meta = PROVIDER_META.find((m2) => m2.id === item.value);
                    if (!meta)
                        return undefined;
                    const key = `${meta.prefix.toLowerCase()}_api_key`;
                    await saveConfig({
                        [key]: value.trim(),
                    });
                    keyStatuses.set(item.value, true);
                    items = buildItems();
                    return undefined;
                }
                return undefined;
            },
        });
        if (!result || result.action === "close")
            return "close";
        if (result.action === "fallback")
            return "fallback";
        if (result.action === "global")
            return "global";
        // "choose" or other actions — stay on page
    }
}
async function showFallbackPage(ctx) {
    while (true) {
        const cfg = loadConfigFile();
        const fields = [
            {
                label: "Enabled",
                value: cfg.auto_fallback ? "on" : "off",
                action: "auto_fallback",
                editor: {
                    kind: "choice",
                    value: cfg.auto_fallback ? "on" : "off",
                    choices: [
                        { value: "on", label: "On" },
                        { value: "off", label: "Off" },
                    ],
                },
            },
            {
                label: "Scope",
                value: cfg.auto_fallback_scope ?? "provider",
                action: "auto_fallback_scope",
                editor: {
                    kind: "choice",
                    value: cfg.auto_fallback_scope ?? "provider",
                    choices: [
                        {
                            value: "provider",
                            label: "Provider — stay within failing provider",
                        },
                        { value: "global", label: "Global — any free model" },
                        {
                            value: "whitelist",
                            label: "Whitelist — listed providers only",
                        },
                    ],
                },
            },
            {
                label: "Notify",
                value: cfg.fallback_notify ?? "toast",
                action: "fallback_notify",
                editor: {
                    kind: "choice",
                    value: cfg.fallback_notify ?? "toast",
                    choices: [
                        { value: "silent", label: "Silent" },
                        { value: "toast", label: "Toast" },
                        { value: "status_bar", label: "Status bar" },
                        { value: "both", label: "Toast + status bar" },
                    ],
                },
            },
            {
                label: "Restore",
                value: cfg.fallback_restore ?? "manual",
                action: "fallback_restore",
                editor: {
                    kind: "choice",
                    value: cfg.fallback_restore ?? "manual",
                    choices: [
                        { value: "manual", label: "Manual — stay on fallback model" },
                        { value: "auto_next_turn", label: "Auto next turn" },
                        { value: "auto_session_end", label: "Auto session end" },
                    ],
                },
            },
            {
                label: "Blacklist TTL (ms)",
                value: String(cfg.auto_fallback_blacklist_ttl_ms ?? 600000),
                action: "auto_fallback_blacklist_ttl_ms",
                editor: {
                    kind: "text",
                    value: String(cfg.auto_fallback_blacklist_ttl_ms ?? 600000),
                    placeholder: "600000",
                },
            },
            {
                label: "Max strikes",
                value: String(cfg.auto_fallback_blacklist_max ?? 3),
                action: "auto_fallback_blacklist_max",
                editor: {
                    kind: "text",
                    value: String(cfg.auto_fallback_blacklist_max ?? 3),
                    placeholder: "3",
                },
            },
        ];
        const items = [
            {
                value: "fallback",
                label: "Auto-fallback settings",
                details: [{ title: "Auto-fallback", fields }],
            },
        ];
        const state = workbenchState("fallback");
        const result = await showWorkbench(ctx, {
            title: "pi-free — Fallback",
            items,
            state,
            form: true,
            actions: () => [
                { id: "back", label: "← Providers", key: "b" },
                { id: "close", label: "Close" },
            ],
            onEdit: async (_item, field, value) => {
                const action = field.action;
                if (!action)
                    return undefined;
                const coerced = value === "on"
                    ? true
                    : value === "off"
                        ? false
                        : value.trim() !== "" && !isNaN(Number(value))
                            ? Number(value)
                            : value;
                await saveConfig({
                    [action]: coerced,
                });
                return undefined;
            },
        });
        if (!result || result.action === "close")
            return "close";
        if (result.action === "back")
            return "back";
    }
}
async function showGlobalPage(ctx) {
    while (true) {
        const cfg = loadConfigFile();
        const fields = [
            {
                label: "Free only",
                value: cfg.free_only ? "on" : "off",
                action: "free_only",
                editor: {
                    kind: "choice",
                    value: cfg.free_only ? "on" : "off",
                    choices: [
                        { value: "on", label: "On" },
                        { value: "off", label: "Off" },
                    ],
                },
            },
            {
                label: "Oh My Pi compat",
                value: cfg.oh_my_pi_compat ? "on" : "off",
                action: "oh_my_pi_compat",
                editor: {
                    kind: "choice",
                    value: cfg.oh_my_pi_compat ? "on" : "off",
                    choices: [
                        { value: "on", label: "On" },
                        { value: "off", label: "Off" },
                    ],
                },
            },
        ];
        const items = [
            {
                value: "global",
                label: "Global settings",
                details: [{ title: "Global", fields }],
            },
        ];
        const state = workbenchState("global");
        const result = await showWorkbench(ctx, {
            title: "pi-free — Global",
            items,
            state,
            form: true,
            actions: () => [
                { id: "back", label: "← Providers", key: "b" },
                { id: "close", label: "Close" },
            ],
            onEdit: async (_item, field, value) => {
                const action = field.action;
                if (!action)
                    return undefined;
                const bool = value === "on";
                if (action === "free_only") {
                    await saveConfig({ free_only: bool });
                    applyGlobalFilter(bool);
                }
                else {
                    await saveConfig({
                        [action]: bool,
                    });
                }
                return undefined;
            },
        });
        if (!result || result.action === "close")
            return "close";
        if (result.action === "back")
            return "back";
    }
}
/** Entry point registered as /pi-free-settings. */
export async function openSettingsMenu(ctx, _pi) {
    let page = "providers";
    while (true) {
        if (page === "providers") {
            const nav = await showProvidersPage(ctx);
            if (nav === "close")
                return;
            page = nav;
        }
        else if (page === "fallback") {
            const nav = await showFallbackPage(ctx);
            if (nav === "close")
                return;
            page = "providers";
        }
        else {
            const nav = await showGlobalPage(ctx);
            if (nav === "close")
                return;
            page = "providers";
        }
    }
}
//# sourceMappingURL=settings-menu.js.map