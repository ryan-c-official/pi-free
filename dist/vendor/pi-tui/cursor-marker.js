// @ts-nocheck
/**
 * Zero-width APC marker emitted before the fake cursor so terminals can place
 * their hardware cursor (IME positioning) at the right cell.
 *
 * Vendored from pi-tui 0.82.1 (dist/tui.js) so the Input component does not
 * need the full TUI implementation.
 */
export const CURSOR_MARKER = "\x1b_pi:c\x07";
//# sourceMappingURL=cursor-marker.js.map