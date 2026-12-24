/**
 * Interactive TUI settings menu for pi-free.
 *
 * Three pages share one workbench component:
 *   Providers — per-provider view, API key, key clearing and visibility
 *   Fallback  — auto-fallback behaviour
 *   Global    — free-only default, host compat flag and config location
 *
 * Navigation is a small state machine: each page returns "back"/"close"
 * (or "fallback"/"global" from the providers page) and the main loop
 * re-enters the requested page.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	clearModelViewOverrides,
	getAllApiKeyStatuses,
	getKiloApiKey,
	getClineApiKey,
	isProviderHidden,
	saveConfig,
	setModelViewOverride,
	setProvidersHidden,
	setProviderHidden,
	loadConfigFile,
	PROVIDER_META,
	PROVIDER_CLINE,
	PROVIDER_KILO,
} from "../config.ts";
import {
	PROVIDER_OPENCODE,
	PROVIDER_OPENCODE_FREE,
	PROVIDER_OPENROUTER,
} from "../constants.ts";
import {
	applyGlobalFilter,
	getGlobalFreeOnly,
	resolveModelView,
} from "./registry.ts";
import { createLogger } from "./logger.ts";
import { applyOpenRouterView } from "./openrouter-free-view.ts";
import type { CommandContext, SelectItem, DetailField } from "./ui/types.ts";
import { panelConfirm } from "./ui/panel.ts";
import { showWorkbench, workbenchState } from "./ui/workbench.ts";

const _logger = createLogger("settings-menu");

/**
 * Re-apply the current global view to every registered provider, and to
 * Pi's OpenRouter overlay: it is outside the provider registry, so skipping
 * it made a saved OpenRouter view look applied when it was not.
 * ProviderEntry is not exported by registry.ts, so this is the only
 * safe "re-register all" equivalent.
 */
function reRegisterAll(ctx: CommandContext, pi: ExtensionAPI): void {
	applyGlobalFilter(getGlobalFreeOnly());
	try {
		applyOpenRouterView(pi, ctx.modelRegistry);
	} catch (error) {
		// Best-effort like every other menu side effect: a dead session must
		// not reject the edit that already persisted.
		_logger.warn("settings: OpenRouter view not re-applied", {
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

/**
 * Providers the Hide/Show bulk actions may touch. Host-managed ids never read
 * the `id/*` marker, so writing it there was dead config.
 */
function piFreeProviderIds(): string[] {
	return PROVIDER_META.map((m) => m.id).filter(
		(id) => !HOST_MANAGED_PROVIDERS.has(id),
	);
}

function providerLabel(id: string): string {
	return id
		.split("-")
		.map((w) => (w[0] ?? "").toUpperCase() + w.slice(1))
		.join(" ");
}

/** Config key holding a provider's API key, e.g. "ollama" → ollama_api_key. */
function apiKeyConfigKey(id: string): string {
	const meta = PROVIDER_META.find((m) => m.id === id);
	if (!meta) return `${id}_api_key`;
	return (meta.configKey ?? `${meta.prefix.toLowerCase()}_api_key`) as string;
}

/**
 * Fresh key status per provider. Kilo and Cline resolve through OAuth
 * (auth.json) on top of the plain config/env lookup, so they are overridden
 * here; every other provider follows getAllApiKeyStatuses().
 */
function apiKeyStatuses(): Map<string, boolean> {
	const statuses = getAllApiKeyStatuses();
	statuses.set(PROVIDER_KILO, Boolean(getKiloApiKey()));
	statuses.set(PROVIDER_CLINE, Boolean(getClineApiKey()));
	return statuses;
}

const HOST_MANAGED_PROVIDERS = new Set([
	PROVIDER_OPENCODE,
	PROVIDER_OPENCODE_FREE,
	PROVIDER_OPENROUTER,
]);

export async function showProvidersPage(
	ctx: CommandContext,
	pi: ExtensionAPI,
): Promise<"fallback" | "global" | "close"> {
	const buildItems = (): SelectItem[] => {
		const statuses = apiKeyStatuses();
		return PROVIDER_META.map((m) => {
			const view = resolveModelView(m.id);
			const hasKey = statuses.get(m.id) ?? false;
			const hidden = isProviderHidden(m.id);
			const fields: DetailField[] = [
				{
					label: "View",
					value: view,
					source: "config",
					action: "view",
					editor: {
						kind: "choice" as const,
						value: view,
						choices: [
							{ value: "free", label: "Free only" },
							{ value: "all", label: "All models" },
						],
					},
				} satisfies DetailField,
				...(!HOST_MANAGED_PROVIDERS.has(m.id)
					? [
							{
								label: "API Key",
								value: hasKey ? "set (masked)" : "not set",
								source: "config" as const,
								action: "api_key",
								editor: {
									kind: "text" as const,
									value: "",
									placeholder: "paste key — stored in ~/.pi/free.json",
								},
							} satisfies DetailField,
						]
					: [
							{
								label: "API Key",
								value: "managed by host (/login)",
								source: "info" as const,
							} satisfies DetailField,
						]),
			];
			if (hasKey && !HOST_MANAGED_PROVIDERS.has(m.id)) {
				fields.push({
					label: "Clear Key",
					value: "keeps the stored key",
					action: "clear_key",
					editor: {
						kind: "choice" as const,
						value: "keep",
						choices: [
							{ value: "keep", label: "Keep" },
							{ value: "yes", label: "Clear" },
						],
					},
				} satisfies DetailField);
			}
			if (!HOST_MANAGED_PROVIDERS.has(m.id)) {
				fields.push({
					label: "Hidden",
					value: hidden ? "hidden" : "visible",
					source: "config",
					action: "hidden",
					editor: {
						kind: "choice" as const,
						value: hidden ? "hide" : "show",
						choices: [
							{ value: "show", label: "Show" },
							{ value: "hide", label: "Hide" },
						],
					},
				} satisfies DetailField);
			}
			return {
				value: m.id,
				label: providerLabel(m.id),
				suffix: hidden ? "hidden" : view,
				tag: hasKey ? "🔑" : "🆓",
				details: [
					{
						title: "Settings",
						fields,
					},
				],
			} satisfies SelectItem;
		});
	};

	const state = workbenchState(buildItems()[0]?.value);

	while (true) {
		const result = await showWorkbench(ctx, {
			title: "pi-free — Providers",
			items: buildItems,
			state,
			actions: () => [
				{ id: "fallback", label: "Fallback settings", key: "f" },
				{ id: "global", label: "Global settings", key: "g" },
				{
					id: "toggle_hidden",
					label: "Toggle hidden",
					key: "t",
					disabled: HOST_MANAGED_PROVIDERS.has(state.value ?? ""),
				},
				{ id: "hide_all", label: "Hide all", key: "h" },
				{ id: "show_all", label: "Show all", key: "s" },
				{ id: "close", label: "Close" },
			],
			onEdit: async (item, field, value) => {
				if (field.action === "view") {
					await setModelViewOverride(item.value, value as "free" | "all");
					reRegisterAll(ctx, pi);
					return undefined;
				}
				if (field.action === "api_key") {
					// Empty submission keeps the stored key: the editor never
					// displays it, so a blank field is not a delete.
					if (!value.trim()) return undefined;
					const key = apiKeyConfigKey(item.value);
					await saveConfig({
						[key]: value.trim(),
					} as Parameters<typeof saveConfig>[0]);
					reRegisterAll(ctx, pi);
					return undefined;
				}
				if (field.action === "clear_key") {
					if (value !== "yes") return undefined;
					const key = apiKeyConfigKey(item.value);
					await saveConfig({
						[key]: "",
					} as Parameters<typeof saveConfig>[0]);
					reRegisterAll(ctx, pi);
					return undefined;
				}
				if (field.action === "hidden") {
					if (value !== "hide" && value !== "show") return undefined;
					await setProviderHidden(item.value, value === "hide");
					reRegisterAll(ctx, pi);
					return undefined;
				}
				return undefined;
			},
		});

		if (!result || result.action === "close") return "close";
		if (result.action === "fallback") return "fallback";
		if (result.action === "global") return "global";
		if (
			result.action === "toggle_hidden" &&
			result.value &&
			!HOST_MANAGED_PROVIDERS.has(result.value)
		) {
			await setProviderHidden(result.value, !isProviderHidden(result.value));
			reRegisterAll(ctx, pi);
			continue;
		}
		if (result.action === "hide_all") {
			const ok = await panelConfirm(
				ctx,
				"Hide all providers",
				"Hide every model of every pi-free provider? /model will show none of them until you show them again.",
			);
			if (ok) {
				await setProvidersHidden(piFreeProviderIds(), true);
				reRegisterAll(ctx, pi);
			}
			continue;
		}
		if (result.action === "show_all") {
			const ok = await panelConfirm(
				ctx,
				"Show all providers",
				"Show every model of every pi-free provider again?",
			);
			if (ok) {
				await setProvidersHidden(piFreeProviderIds(), false);
				reRegisterAll(ctx, pi);
			}
			continue;
		}
		// "choose" or other actions — stay on page
	}
}

async function showFallbackPage(
	ctx: CommandContext,
): Promise<"back" | "close"> {
	while (true) {
		const cfg = loadConfigFile();
		const fields: DetailField[] = [
			{
				label: "Enabled",
				value: cfg.auto_fallback ? "on" : "off",
				action: "auto_fallback",
				editor: {
					kind: "choice" as const,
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
					kind: "choice" as const,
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
					kind: "choice" as const,
					value: cfg.fallback_notify ?? "toast",
					choices: [
						{ value: "silent", label: "Silent" },
						{ value: "toast", label: "Toast" },
						{ value: "status_bar", label: "Status bar" },
						{
							value: "both",
							label: "Toast + status bar",
						},
					],
				},
			},
			{
				label: "Restore",
				value: cfg.fallback_restore ?? "manual",
				action: "fallback_restore",
				editor: {
					kind: "choice" as const,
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
					kind: "text" as const,
					value: String(cfg.auto_fallback_blacklist_ttl_ms ?? 600000),
					placeholder: "600000",
				},
			},
			{
				label: "Max strikes",
				value: String(cfg.auto_fallback_blacklist_max ?? 3),
				action: "auto_fallback_blacklist_max",
				editor: {
					kind: "text" as const,
					value: String(cfg.auto_fallback_blacklist_max ?? 3),
					placeholder: "3",
				},
			},
		];

		const items: SelectItem[] = [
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
				if (!action) return undefined;
				const coerced: boolean | number | string =
					value === "on"
						? true
						: value === "off"
							? false
							: value.trim() !== "" && !isNaN(Number(value))
								? Number(value)
								: value;
				await saveConfig({
					[action]: coerced,
				} as Parameters<typeof saveConfig>[0]);
				return undefined;
			},
		});

		if (!result || result.action === "close") return "close";
		if (result.action === "back") return "back";
	}
}

async function showGlobalPage(ctx: CommandContext): Promise<"back" | "close"> {
	while (true) {
		const cfg = loadConfigFile();
		const fields: DetailField[] = [
			{
				label: "Free only",
				value: cfg.free_only ? "on" : "off",
				action: "free_only",
				editor: {
					kind: "choice" as const,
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
					kind: "choice" as const,
					value: cfg.oh_my_pi_compat ? "on" : "off",
					choices: [
						{ value: "on", label: "On" },
						{ value: "off", label: "Off" },
					],
				},
			},
			{
				label: "Config file",
				value: "~/.pi/free.json",
				source: "info",
			},
		];

		const items: SelectItem[] = [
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
				if (!action) return undefined;
				const bool = value === "on";
				if (action === "free_only") {
					// Same rule as /toggle-free: explicit per-provider choices
					// must not keep fighting the new global default (#510).
					await clearModelViewOverrides();
					await saveConfig({ free_only: bool });
					applyGlobalFilter(bool);
				} else {
					await saveConfig({
						[action]: bool,
					} as Parameters<typeof saveConfig>[0]);
				}
				return undefined;
			},
		});

		if (!result || result.action === "close") return "close";
		if (result.action === "back") return "back";
	}
}

/** Entry point registered as /pi-free-settings. */
export async function openSettingsMenu(
	ctx: CommandContext,
	pi: ExtensionAPI,
): Promise<void> {
	let page: "providers" | "fallback" | "global" = "providers";
	while (true) {
		if (page === "providers") {
			const nav = await showProvidersPage(ctx, pi);
			if (nav === "close") return;
			page = nav;
		} else if (page === "fallback") {
			const nav = await showFallbackPage(ctx);
			if (nav === "close") return;
			page = "providers";
		} else {
			const nav = await showGlobalPage(ctx);
			if (nav === "close") return;
			page = "providers";
		}
	}
}
