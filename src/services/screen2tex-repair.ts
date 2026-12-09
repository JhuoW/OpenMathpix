import katex from 'katex';

// Repairs for model output that KaTeX rejects: a port of s2t/runtime/katex_repair.py. They run
// only when the KaTeX check fails, so a valid output is never touched, and each step targets
// one failure seen in the student's outputs and leaves the rest of the string as it is.

export type Screen2texRepair =
  | 'text_accents'
  | 'split_to_aligned'
  | 'balance_left_right'
  | 'close_open';

/**
 * The reference's KaTeX check, with the app's bundled KaTeX: display mode, strict "ignore", no
 * trust, at most 1,000 macro expansions.
 */
export function rendersInKatex(latex: string): boolean {
  try {
    katex.renderToString(latex, {
      displayMode: true,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      maxExpand: 1000,
    });
    return true;
  } catch {
    return false;
  }
}

// A control word (starred or not), a control symbol, a brace or `&`, or the text between them.
// As in Python's findall, what matches none of these (a lone backslash at the end) is dropped.
const TOKEN = /\\[A-Za-z]+\*?|\\.|[{}&]|[^\\{}&]+/gsu;

function tokenize(latex: string): string[] {
  return latex.match(TOKEN) ?? [];
}

// Math accents and the text-mode accents that draw the same mark.
const TEXT_ACCENTS = new Map([
  ['dot', '.'],
  ['acute', "'"],
  ['grave', '`'],
  ['hat', '^'],
  ['tilde', '~'],
  ['bar', '='],
  ['ddot', '"'],
  ['breve', 'u'],
  ['check', 'v'],
]);
const TEXT_COMMANDS = new Set([
  '\\text',
  '\\textrm',
  '\\textit',
  '\\textbf',
  '\\textsf',
  '\\texttt',
  '\\mbox',
]);

/**
 * `text_accents`: a math accent inside a text-mode group (`\text{pro\dot{e}t}`) becomes the
 * text accent (`\.{e}`); KaTeX refuses math accents in text mode.
 */
export function textAccents(latex: string): string {
  const tokens = tokenize(latex);
  const out: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    out.push(token);
    if (TEXT_COMMANDS.has(token) && tokens[index + 1] === '{') {
      let depth = 0;
      let inner = index + 1;
      while (inner < tokens.length) {
        const current = tokens[inner];
        depth += Number(current === '{') - Number(current === '}');
        const accent = current.startsWith('\\') ? TEXT_ACCENTS.get(current.slice(1)) : undefined;
        out.push(accent === undefined ? current : `\\${accent}`);
        inner++;
        if (depth === 0) break;
      }
      index = inner;
      continue;
    }
    index++;
  }
  return out.join('');
}

/** `split_to_aligned`: `split` with more than one `&` per row becomes `aligned`. */
export function splitToAligned(latex: string): string {
  return latex
    .replaceAll('\\begin{split}', '\\begin{aligned}')
    .replaceAll('\\end{split}', '\\end{aligned}');
}

// Environments whose `\begin{name}` is followed by a column specification.
const SPEC_ENVIRONMENTS = new Set([
  'array',
  'darray',
  'subarray',
  'alignat',
  'alignat*',
  'alignedat',
  'tabular',
]);

/** Index after the brace group that starts at `tokens[start] === '{'`. */
function groupEnd(tokens: readonly string[], start: number): number {
  let depth = 0;
  for (let index = start; index < tokens.length; index++) {
    depth += Number(tokens[index] === '{') - Number(tokens[index] === '}');
    if (depth === 0) return index + 1;
  }
  return tokens.length;
}

interface Frame {
  /** Index in the output where the group or cell starts. */
  start: number;
  /** `\left`s still open in it. */
  open: number;
  kind: 'top' | 'environment' | 'brace';
}

/**
 * `balance_left_right`: within each brace group, environment and array cell (`&` and `\\` end a
 * cell), an unmatched `\left` is closed with `\right.` and an unmatched `\right` is opened with
 * `\left.`; KaTeX requires both in one group.
 */
export function balanceLeftRight(latex: string): string {
  const tokens = tokenize(latex);
  const out: string[] = [];
  const frames: Frame[] = [{ start: 0, open: 0, kind: 'top' }];
  const closeFrame = () => {
    const frame = frames[frames.length - 1];
    for (; frame.open > 0; frame.open--) out.push('\\right.');
  };
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    if ((token === '\\begin' || token === '\\end') && tokens[index + 1] === '{') {
      let end = groupEnd(tokens, index + 1);
      const name = tokens.slice(index + 2, end - 1).join('');
      if (token === '\\begin') {
        if (SPEC_ENVIRONMENTS.has(name) && tokens[end] === '{') end = groupEnd(tokens, end);
        out.push(...tokens.slice(index, end));
        frames.push({ start: out.length, open: 0, kind: 'environment' });
      } else {
        if (frames[frames.length - 1].kind === 'environment') {
          closeFrame();
          frames.pop();
        }
        out.push(...tokens.slice(index, end));
      }
      index = end;
      continue;
    }
    const frame = frames[frames.length - 1];
    if (token === '{') {
      out.push(token);
      frames.push({ start: out.length, open: 0, kind: 'brace' });
    } else if (token === '}') {
      if (frame.kind === 'brace') {
        closeFrame();
        frames.pop();
      }
      out.push(token);
    } else if (token === '&' || token === '\\\\') {
      closeFrame();
      out.push(token);
      frame.start = out.length;
    } else if (token === '\\left') {
      frame.open++;
      out.push(token);
    } else if (token === '\\right') {
      if (frame.open > 0) frame.open--;
      // Unmatched: open it at the start of its group or cell.
      else out.splice(frame.start, 0, '\\left.');
      out.push(token);
    } else {
      out.push(token);
    }
    index++;
  }
  while (frames.length > 0) {
    closeFrame();
    frames.pop();
  }
  return out.join('');
}

/**
 * `close_open`: braces and environments left open at the end are closed, innermost first (an
 * output cut by the loop guard or the token limit).
 */
export function closeOpen(latex: string): string {
  const tokens = tokenize(latex);
  const stack: string[] = [];
  tokens.forEach((token, index) => {
    if (token === '{') {
      stack.push('}');
    } else if (token === '}') {
      if (stack[stack.length - 1] === '}') stack.pop();
    } else if (token === '\\begin' && index + 2 < tokens.length && tokens[index + 1] === '{') {
      stack.push(`\\end{${tokens[index + 2]}}`);
    } else if (token === '\\end' && index + 2 < tokens.length && tokens[index + 1] === '{') {
      const wanted = `\\end{${tokens[index + 2]}}`;
      // Whatever was opened inside the environment and left open goes with it.
      if (stack.includes(wanted)) stack.length = stack.lastIndexOf(wanted);
    }
  });
  return latex + stack.reverse().join('');
}

const STEPS: readonly (readonly [Screen2texRepair, (latex: string) => string])[] = [
  ['text_accents', textAccents],
  ['split_to_aligned', splitToAligned],
  ['balance_left_right', balanceLeftRight],
  ['close_open', closeOpen],
];

/**
 * `repair`, after the check it is meant to follow: a formula KaTeX renders is returned as it
 * is. Otherwise the steps are applied one after the other, each on the result of the last, and
 * the first result that renders is returned with the steps that changed it. A formula no step
 * rescues is returned unchanged, so the user sees what the model wrote.
 */
export function repairScreen2texLatex(
  latex: string,
  renders: (latex: string) => boolean = rendersInKatex,
): { latex: string; repairs: Screen2texRepair[] } {
  if (renders(latex)) return { latex, repairs: [] };
  let current = latex;
  const repairs: Screen2texRepair[] = [];
  for (const [name, step] of STEPS) {
    const next = step(current);
    if (next === current) continue;
    current = next;
    repairs.push(name);
    if (renders(current)) return { latex: current, repairs };
  }
  return { latex, repairs: [] };
}
