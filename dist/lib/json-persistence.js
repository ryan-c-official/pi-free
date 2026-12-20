/**
 * Shared JSON persistence utilities.
 * Consolidated file I/O patterns from usage-store.ts and free-tier-limits.ts
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { withFileLock, writeFileAtomicSync } from "./atomic-file.js";
import { createLogger } from "./logger.js";
import { ensureDir } from "./paths.js";
const _logger = createLogger("json-persistence");
function safeJsonReviver(_key, value) {
    if (_key === "__proto__" || _key === "constructor") {
        return undefined;
    }
    return value;
}
/**
 * Read the current disk state, bypassing the in-memory memo. Update paths
 * must use this inside the file lock: `load()` serves the memoized parse,
 * which is stale when another process wrote since this process last read.
 * Corrupt-file warnings fire once per path per session (update paths read
 * on every call; a corrupt file must not spam the log on hot stores).
 */
const _readWarned = new Set();
function readFresh(filepath, defaultValue) {
    try {
        if (existsSync(filepath)) {
            return JSON.parse(readFileSync(filepath, "utf-8"), safeJsonReviver);
        }
    }
    catch (err) {
        if (!_readWarned.has(filepath)) {
            _readWarned.add(filepath);
            _logger.warn("Failed to load JSON store, using default", {
                filepath,
                error: err,
            });
        }
    }
    return defaultValue;
}
/**
 * Create a JSON file store with automatic directory creation and error handling.
 */
export function createJSONStore(filepath, defaultValue, options = {}) {
    let cached = null;
    const debounceMs = options.debounceMs ?? 0;
    let flushTimer;
    function load() {
        if (cached)
            return cached;
        cached = readFresh(filepath, defaultValue);
        return cached;
    }
    function writeDisk(data) {
        try {
            writeFileAtomicSync(filepath, `${JSON.stringify(data, null, 2)}\n`);
        }
        catch (err) {
            _logger.warn("Failed to save JSON store", { filepath, error: err });
        }
    }
    function save(data) {
        // The in-memory cache is always updated immediately so load() returns
        // fresh data right away. Only the disk flush is deferred when debouncing.
        cached = data;
        if (debounceMs <= 0) {
            writeDisk(data);
            return;
        }
        // Coalesce rapid successive updates: reset the pending timer so only
        // the final state is written once the burst settles.
        if (flushTimer !== undefined)
            clearTimeout(flushTimer);
        flushTimer = setTimeout(() => {
            flushTimer = undefined;
            if (cached !== null)
                writeDisk(cached);
        }, debounceMs);
    }
    async function flush() {
        if (flushTimer !== undefined) {
            clearTimeout(flushTimer);
            flushTimer = undefined;
        }
        if (cached !== null)
            writeDisk(cached);
    }
    async function update(updater) {
        // Fresh disk read inside the cross-process lock: building on the
        // memoized `load()` here replays a possibly stale base and loses
        // another process's updates even with the lock held (#611).
        // Exception: while a debounced flush is still pending, the memo
        // holds not-yet-flushed in-process updates that the disk does not
        // have — basing on disk would lose those instead. The pending
        // flush always wins over a concurrent external write (documented
        // debounce-window limitation); once quiescent, reads go to disk.
        return withFileLock(filepath, () => {
            const dirty = flushTimer !== undefined;
            const data = dirty && cached !== null ? cached : readFresh(filepath, defaultValue);
            const updated = updater(data);
            save(updated);
            return updated;
        });
    }
    return { load, save, update, flush };
}
/**
 * Create a JSONL (newline-delimited JSON) store for append-only logs.
 *
 * `append` and `clear` are async and serialised by an internal lock to
 * prevent interleaved writes (e.g. `clear` truncating the file while
 * `append` is mid-write).
 */
export function createJSONLStore(filepath) {
    function load() {
        try {
            if (existsSync(filepath)) {
                const content = readFileSync(filepath, "utf-8");
                const lines = content.split("\n").filter((line) => line.trim());
                const entries = [];
                for (const [index, line] of lines.entries()) {
                    try {
                        entries.push(JSON.parse(line, safeJsonReviver));
                    }
                    catch (err) {
                        _logger.warn("Malformed JSONL line skipped", {
                            filepath,
                            line: index + 1,
                            error: err,
                        });
                    }
                }
                return entries;
            }
        }
        catch (err) {
            _logger.warn("Failed to load JSONL store, using empty array", {
                filepath,
                error: err,
            });
        }
        return [];
    }
    async function append(entry) {
        return withFileLock(filepath, () => {
            try {
                ensureDir(dirname(filepath));
                const line = JSON.stringify(entry);
                writeFileSync(filepath, `${line}\n`, {
                    flag: "a",
                    encoding: "utf-8",
                });
            }
            catch (err) {
                _logger.warn("Failed to append to JSONL store", {
                    filepath,
                    error: err,
                });
            }
        });
    }
    async function clear() {
        return withFileLock(filepath, () => {
            try {
                writeFileAtomicSync(filepath, "");
            }
            catch (err) {
                _logger.warn("Failed to clear JSONL store", {
                    filepath,
                    error: err,
                });
            }
        });
    }
    return { load, append, clear };
}
//# sourceMappingURL=json-persistence.js.map