// @ts-nocheck
/**
 * Minimal self-contained pi-tui surface used by better-custom-provider.
 *
 * Copied from @earendil-works/pi-tui 0.82.1 (MIT) so the extension loads on any
 * omp version: newer omp ships a pi-tui whose root no longer exports these
 * names, and its text helpers depend on native packages that omp 18 lacks.
 * Every module here is relative-import only.
 */
export { Input } from "./input.js";
export { Key, matchesKey } from "./keys.js";
export { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "./utils.js";
//# sourceMappingURL=index.js.map