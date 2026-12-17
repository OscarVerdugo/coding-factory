import { Change, diff } from '@codemirror/merge';

/** Time budget for the line pass; past it CodeMirror falls back to coarser chunks. */
const LINE_TIMEOUT_MS = 500;
/** Inside one changed block, word-level detail is only worth it for small blocks. */
const CHUNK_SCAN_LIMIT = 5000;
/** Two private-use characters per line: room for 6144 × 65280 distinct lines. */
const LOW = 0xe000;
const LOW_SPAN = 0x1800;
const HIGH = 0x100;

/**
 * Diffs by lines first, then by characters inside each changed block, like git does.
 *
 * CodeMirror's own diff works on characters. Its default `scanLimit` (500) gives up on
 * large files and marks the whole file changed (a lockfile with 42 new lines out of
 * 11 000), and without the limit it takes seconds. Mapping each distinct line to one
 * symbol makes the input a few thousand symbols, and the result is the same kind of
 * `Change` list, so the merge views use it through `diffConfig.override`.
 */
export function lineDiff(a: string, b: string): readonly Change[] {
  const ids = new Map<string, number>();
  const encode = (lines: readonly string[]): string => {
    let out = '';
    lines.forEach((line, i) => {
      // The last line has no newline after it: "x" at the end differs from "x\n".
      const key = i === lines.length - 1 ? `\0${line}` : line;
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
      }
      out += String.fromCharCode(LOW + (id % LOW_SPAN), HIGH + Math.floor(id / LOW_SPAN));
    });
    return out;
  };
  const linesA = a.split('\n');
  const linesB = b.split('\n');
  const startsA = lineStarts(linesA, a.length);
  const startsB = lineStarts(linesB, b.length);

  const changes: Change[] = [];
  for (const block of diff(encode(linesA), encode(linesB), {
    scanLimit: 1e9,
    timeout: LINE_TIMEOUT_MS,
  })) {
    // Each line is two symbols; round outwards to whole lines.
    const fromA = startsA[Math.floor(block.fromA / 2)]!;
    const toA = startsA[Math.ceil(block.toA / 2)]!;
    const fromB = startsB[Math.floor(block.fromB / 2)]!;
    const toB = startsB[Math.ceil(block.toB / 2)]!;
    for (const c of diff(a.slice(fromA, toA), b.slice(fromB, toB), {
      scanLimit: CHUNK_SCAN_LIMIT,
    })) {
      changes.push(new Change(fromA + c.fromA, fromA + c.toA, fromB + c.fromB, fromB + c.toB));
    }
  }
  return changes;
}

/** Offset where each line starts, plus the document length at the end. */
function lineStarts(lines: readonly string[], length: number): number[] {
  const starts = [0];
  for (const line of lines)
    starts.push(Math.min(length, starts[starts.length - 1]! + line.length + 1));
  return starts;
}
