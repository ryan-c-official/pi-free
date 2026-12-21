/**
 * SSE chunk note-stripper.
 *
 * Strips U+2063 INVISIBLE SEPARATOR and U+2060 WORD JOINER from streaming
 * content deltas. These codepoints are BMP single-char codepoints in JS;
 * since pi delivers SSE frames as already-decoded JS strings, no byte-split
 * across frame boundaries is possible. The carry buffer is retained for
 * interface consistency.
 */
/**
 * Strip U+2063 and U+2060 from a string.
 */
function stripNotes(s) {
    // U+2063 INVISIBLE SEPARATOR, U+2060 WORD JOINER
    return s.replace(/\u2063|\u2060/g, "");
}
/**
 * Returns the number of trailing chars to hold for the next chunk.
 * SSE frames arrive as decoded JS strings; no byte-split possible.
 * Carry buffer retained for future raw-byte mode.
 */
function trailingIncomplete(_s) {
    return 0;
}
/**
 * Returns a stateful stripper function. Each call processes one SSE chunk.
 */
export function createNoteStripper() {
    let carry = "";
    return (chunk) => {
        const buf = carry + chunk;
        const holdBack = trailingIncomplete(buf);
        if (holdBack > 0) {
            carry = buf.slice(buf.length - holdBack);
            return stripNotes(buf.slice(0, buf.length - holdBack));
        }
        carry = "";
        return stripNotes(buf);
    };
}
//# sourceMappingURL=sse-split-strip.js.map