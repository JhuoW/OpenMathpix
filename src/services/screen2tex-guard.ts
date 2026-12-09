// The loop guard of the screen2tex student: a port of `check` in s2t/runtime/guard.py, with the
// spacing commands of s2t/latex/spacing.py and the metric tokens of s2t/latex/tokenize.py. It
// stops an output that has started to loop and cuts it where the loop began.
//
// Python and JavaScript regular expressions differ in three ways that matter here, so the
// patterns spell them out: Python's `\s` (and `str.rstrip`) has U+001C to U+001F and U+0085 and
// lacks U+FEFF; its `\d` is any Unicode decimal digit; and its `$` also matches before a final
// newline. Characters are code points in Python, hence the `u` flag and `tailStart`.

const MAX_SPACING_RUN = 16;
const MAX_UNIT = 32;
const MIN_REPEATS = 4;
/** The repeat must span this many metric tokens. */
export const SCREEN2TEX_GUARD_MIN_SPAN = 256;
const TAIL_CHARS = 4000; // the guard looks at most this far back
const SPACING_TAIL_CHARS = 600; // a run trips at 16 commands, well inside this window

const SPACE =
  '\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const SPACING =
  `\\\\(?:hspace|mspace|hskip|mskip|kern|mkern)\\*?[${SPACE}]*` +
  `(?:\\{[^{}]*\\}|[-+]?[\\p{Nd}.]+[${SPACE}]*[a-z]{2})` +
  '|\\\\(?:qquad|quad|enspace|thinspace|medspace|thickspace|negthinspace|negmedspace' +
  '|negthickspace|enskip|space)(?![A-Za-z])' +
  '|\\\\[,;:!> ]|~';
// A run of spacing commands at the end, allowing one trailing partial command ("\", "\qu").
const SPACING_RUN_AT_END = new RegExp(
  `(?:(?:${SPACING})[${SPACE}]*)+(?:\\\\[A-Za-z]*)?(?=\\n?$)`,
  'gu',
);
const SPACING_COMMAND = new RegExp(SPACING, 'gu');
// Metric tokens: an environment delimiter with its name, a control word (starred or not), a
// control symbol, or any other single character that is not a space.
const TOKEN = new RegExp(
  `\\\\(?:begin|end)[${SPACE}]*\\{[${SPACE}]*[A-Za-z]+\\*?[${SPACE}]*\\}` +
    `|\\\\[A-Za-z]+\\*?|\\\\.|[^${SPACE}]`,
  'gsu',
);
const SPACES = new RegExp(`[${SPACE}]+`, 'gu');
const TRAILING_SPACES = new RegExp(`[${SPACE}]+$`, 'u');

export interface Screen2texGuardTrip {
  reason: 'spacing_run' | 'repeat';
  /** The output cut where the loop started. */
  text: string;
  detail: string;
}

const rstrip = (text: string) => text.replace(TRAILING_SPACES, '');

/** Where the last `count` characters (code points) of `text` start. */
function tailStart(text: string, count: number): number {
  let index = text.length;
  for (let taken = 0; taken < count && index > 0; taken++) {
    index--;
    const unit = text.charCodeAt(index);
    if (index > 0 && unit >= 0xdc00 && unit <= 0xdfff) {
      const before = text.charCodeAt(index - 1);
      if (before >= 0xd800 && before <= 0xdbff) index--;
    }
  }
  return index;
}

/**
 * `spacing_run_at_end`: the number of spacing commands in the run that ends the text and where
 * that run starts, looking back at most 600 characters.
 */
export function spacingRunAtEnd(text: string): [count: number, start: number] {
  SPACING_RUN_AT_END.lastIndex = tailStart(text, SPACING_TAIL_CHARS);
  const match = SPACING_RUN_AT_END.exec(text);
  if (!match) return [0, text.length];
  return [match[0].match(SPACING_COMMAND)?.length ?? 0, match.index];
}

/** `latex_tokens`, with the offset after each token (`_char_offset_after_tokens`). */
export function latexTokens(text: string): { tokens: string[]; ends: number[] } {
  const tokens: string[] = [];
  const ends: number[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const token = match[0];
    // "\begin { array }" and "\begin{array}" are the same token.
    tokens.push(
      token.startsWith('\\begin') || token.startsWith('\\end') ? token.replace(SPACES, '') : token,
    );
    ends.push(match.index + token.length);
  }
  return { tokens, ends };
}

/**
 * `repeat_at_end` over the first `length` tokens: the unit length and the number of copies of
 * the longest back-to-back repeat, by span, that ends them. Of two units with the same span
 * the shorter one wins.
 */
export function repeatAtEnd(
  tokens: readonly string[],
  length: number,
  maxUnit: number = MAX_UNIT,
): [unit: number, copies: number] {
  let bestSpan = 0;
  let bestUnit = 0;
  let bestCopies = 0;
  if (length < 2) return [0, 0];
  for (let unit = 1; unit <= Math.min(maxUnit, Math.floor(length / 2)); unit++) {
    // How far back each token equals the one a unit after it.
    let run = 0;
    while (run < length - unit && tokens[length - 1 - run] === tokens[length - 1 - run - unit]) {
      run++;
    }
    if (run === 0) continue;
    const copies = Math.floor((run + unit) / unit);
    const span = copies * unit;
    if (copies >= 2 && span > bestSpan) {
      bestSpan = span;
      bestUnit = unit;
      bestCopies = copies;
    }
  }
  return [bestUnit, bestCopies];
}

/**
 * `check`: undefined, or the trip with the output cut where the loop started. Two triggers: a
 * run of 16 or more spacing commands at the end, which is cut off whole; and a unit of at most
 * 32 tokens repeated back to back at least 4 times over at least 256 tokens at the end, of
 * which one copy is kept.
 */
export function checkScreen2texGuard(text: string): Screen2texGuardTrip | undefined {
  const [count, start] = spacingRunAtEnd(text);
  if (count >= MAX_SPACING_RUN) {
    return {
      reason: 'spacing_run',
      text: rstrip(text.slice(0, start)),
      detail: `${count} spacing commands`,
    };
  }
  const offset = tailStart(text, TAIL_CHARS);
  const tail = text.slice(offset);
  const { tokens, ends } = latexTokens(tail);
  // The last token may be a partial one (the output can stop inside "\quad"): try without it.
  for (const end of [tokens.length, tokens.length - 1]) {
    const [unit, copies] = repeatAtEnd(tokens, Math.max(0, end));
    if (unit > 0 && copies >= MIN_REPEATS && unit * copies >= SCREEN2TEX_GUARD_MIN_SPAN) {
      // Keep everything before the repeat plus one copy of the unit.
      const kept = end - (copies - 1) * unit;
      const cut = kept > 0 ? ends[kept - 1] : 0;
      return {
        reason: 'repeat',
        text: rstrip(text.slice(0, offset + cut)),
        detail: `${copies} x ${unit} tokens`,
      };
    }
  }
  return undefined;
}
