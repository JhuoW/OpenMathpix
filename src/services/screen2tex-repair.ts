import katex from 'katex';

// Repairs for model output that KaTeX rejects, the counterpart of s2t/runtime/katex_repair.py.
// The model card names the fixes: text-mode accents, `split` to `aligned`, unmatched `\left`
// and `\right`, and unclosed braces. UNVERIFIED: the steps below were written from that list
// and have not been compared with the Python reference or its test cases.

export type Screen2texRepair = 'accents' | 'split' | 'delimiters' | 'braces';

/**
 * True when the app's KaTeX renders the formula. Inline mode is the stricter of the two: it
 * also refuses the environments that are valid in display math only, and results are pasted
 * into both.
 */
export function rendersInKatex(latex: string): boolean {
  try {
    katex.renderToString(latex, {
      displayMode: false,
      throwOnError: true,
      strict: 'ignore',
      output: 'html',
    });
    return true;
  } catch {
    return false;
  }
}

const CONTROL_SEQUENCE = /\\(?:[A-Za-z]+|[\s\S])/y;

function controlSequenceAt(latex: string, index: number): string | undefined {
  if (latex[index] !== '\\') return undefined;
  CONTROL_SEQUENCE.lastIndex = index;
  return CONTROL_SEQUENCE.exec(latex)?.[0];
}

/** Index after the group that opens at `index`, or -1 if `index` is not `{` or it never closes. */
function groupEnd(latex: string, index: number): number {
  if (latex[index] !== '{') return -1;
  let depth = 0;
  for (let position = index; position < latex.length; position++) {
    const character = latex[position];
    if (character === '\\') position++;
    else if (character === '{') depth++;
    else if (character === '}' && --depth === 0) return position + 1;
  }
  return -1;
}

const skipSpaces = (latex: string, index: number) => {
  while (latex[index] === ' ') index++;
  return index;
};

// Text-mode accents and the math accents that draw the same mark.
const MATH_ACCENTS: Record<string, string> = {
  "\\'": '\\acute',
  '\\`': '\\grave',
  '\\^': '\\hat',
  '\\~': '\\tilde',
  '\\"': '\\ddot',
  '\\.': '\\dot',
  '\\=': '\\bar',
  '\\u': '\\breve',
  '\\v': '\\check',
  '\\r': '\\mathring',
  '\\b': '\\underline',
};
const TEXT_COMMANDS = new Set([
  '\\text',
  '\\textrm',
  '\\textbf',
  '\\textit',
  '\\textsf',
  '\\texttt',
  '\\textnormal',
  '\\textup',
  '\\textmd',
  '\\mbox',
  '\\hbox',
]);

/** Replace text-mode accents used in math with math accents; text arguments are left alone. */
export function replaceTextAccents(latex: string): string {
  let result = '';
  let index = 0;
  while (index < latex.length) {
    const name = controlSequenceAt(latex, index);
    if (!name) {
      result += latex[index++];
      continue;
    }
    index += name.length;
    if (TEXT_COMMANDS.has(name)) {
      const start = skipSpaces(latex, index);
      const end = groupEnd(latex, start);
      if (end > 0) {
        result += name + latex.slice(index, end);
        index = end;
        continue;
      }
    }
    const accent = MATH_ACCENTS[name];
    if (!accent) {
      result += name;
      continue;
    }
    index = skipSpaces(latex, index);
    const next = latex[index];
    // An accent needs something to sit on.
    if (next === undefined || '}&$'.includes(next) || latex.startsWith('\\\\', index)) {
      result += `${accent}{}`;
    } else {
      result += /[A-Za-z]/.test(next) ? `${accent} ` : accent;
    }
  }
  return result;
}

/** `split` is valid only inside an equation; `aligned` lays out the same way anywhere. */
export function replaceSplit(latex: string): string {
  return latex.replace(/\\(begin|end)\{split\}/g, '\\$1{aligned}');
}

const ARGUMENT_ENVIRONMENTS = new Set(['array', 'darray', 'subarray', 'alignedat', 'alignat']);
const ROW_SKIP = /\s*\[\s*-?(?:\d+\.?\d*|\.\d+)\s*(?:pt|em|ex|mu|cm|mm|in|bp|pc|dd|cc|sp)\s*\]/y;

interface Frame {
  kind: 'top' | 'brace' | 'environment' | 'left';
  /** Where the current group or table cell starts: an unmatched `\right` gets its `\left.` here. */
  start: number;
}

/**
 * Close what the formula leaves open, in nesting order. A `\left` gets `\right.` where its
 * group or table cell ends, which KaTeX requires to hold both; a `\right` without a `\left`
 * gets `\left.` where its group or cell starts; an open brace is closed where its environment
 * or the formula ends.
 */
export function balanceGroups(latex: string): {
  latex: string;
  delimiters: boolean;
  braces: boolean;
} {
  const insertions: { index: number; text: string }[] = [];
  const stack: Frame[] = [{ kind: 'top', start: 0 }];
  let delimiters = false;
  let braces = false;
  /** Close every frame above `keep`, inserting the closers before `index`. */
  const closeTo = (keep: number, index: number) => {
    while (stack.length - 1 > keep) {
      const frame = stack.pop()!;
      if (frame.kind === 'left') {
        insertions.push({ index, text: '\\right.' });
        delimiters = true;
      } else if (frame.kind === 'brace') {
        insertions.push({ index, text: '}' });
        braces = true;
      }
    }
  };
  /** The innermost frame that is not a `\left`, where rows and cells are counted. */
  const container = () => {
    let depth = stack.length - 1;
    while (stack[depth].kind === 'left') depth--;
    return depth;
  };
  const findLast = (kind: Frame['kind']) => {
    let depth = stack.length - 1;
    while (depth >= 0 && stack[depth].kind !== kind) depth--;
    return depth;
  };

  let index = 0;
  while (index < latex.length) {
    const character = latex[index];
    if (character === '{') {
      stack.push({ kind: 'brace', start: index + 1 });
      index++;
    } else if (character === '}') {
      const depth = container();
      // A stray closing brace is not ours to repair.
      if (stack[depth].kind === 'brace') {
        closeTo(depth, index);
        stack.pop();
      }
      index++;
    } else if (character === '&') {
      const depth = container();
      if (stack[depth].kind === 'environment') {
        closeTo(depth, index);
        stack[depth].start = index + 1;
      }
      index++;
    } else if (character === '\\') {
      const name = controlSequenceAt(latex, index) ?? '\\';
      const after = index + name.length;
      if (name === '\\left') {
        stack.push({ kind: 'left', start: after });
      } else if (name === '\\right') {
        const top = stack[stack.length - 1];
        if (top.kind === 'left') stack.pop();
        else {
          insertions.push({ index: top.start, text: '\\left.' });
          delimiters = true;
        }
      } else if (name === '\\\\') {
        const depth = container();
        closeTo(depth, index);
        ROW_SKIP.lastIndex = after;
        stack[depth].start = ROW_SKIP.exec(latex) ? ROW_SKIP.lastIndex : after;
      } else if (name === '\\begin' || name === '\\end') {
        const environment = /^\{([A-Za-z]+\*?)\}/.exec(latex.slice(after));
        if (environment) {
          let end = after + environment[0].length;
          if (name === '\\begin') {
            if (ARGUMENT_ENVIRONMENTS.has(environment[1])) {
              const argument = groupEnd(latex, skipSpaces(latex, end));
              if (argument > 0) end = argument;
            }
            stack.push({ kind: 'environment', start: end });
          } else {
            const depth = findLast('environment');
            if (depth >= 0) {
              closeTo(depth, index);
              stack.pop();
            }
          }
          index = end;
          continue;
        }
      }
      index = after;
    } else {
      index++;
    }
  }
  closeTo(0, latex.length);
  if (insertions.length === 0) return { latex, delimiters, braces };
  // Insert from the end so earlier positions stay valid; ties keep the order they were made in.
  const ordered = insertions
    .map((insertion, order) => ({ ...insertion, order }))
    .sort((a, b) => a.index - b.index || a.order - b.order);
  let result = '';
  let position = 0;
  for (const insertion of ordered) {
    result += latex.slice(position, insertion.index) + insertion.text;
    position = insertion.index;
  }
  return { latex: result + latex.slice(position), delimiters, braces };
}

/**
 * Return the formula as it is when KaTeX renders it. Otherwise apply the fixes one after the
 * other and return the first result that renders. A formula no fix rescues is returned
 * unchanged, so the user sees what the model wrote.
 */
export function repairScreen2texLatex(
  latex: string,
  renders: (latex: string) => boolean = rendersInKatex,
): { latex: string; repairs: Screen2texRepair[] } {
  if (!latex.trim() || renders(latex)) return { latex, repairs: [] };
  const repairs: Screen2texRepair[] = [];
  let current = latex;
  const steps: (() => [string, Screen2texRepair[]])[] = [
    () => [replaceTextAccents(current), ['accents']],
    () => [replaceSplit(current), ['split']],
    () => {
      const balanced = balanceGroups(current);
      return [
        balanced.latex,
        [
          ...(balanced.delimiters ? (['delimiters'] as const) : []),
          ...(balanced.braces ? (['braces'] as const) : []),
        ],
      ];
    },
  ];
  for (const step of steps) {
    const [next, names] = step();
    if (next === current) continue;
    current = next;
    repairs.push(...names);
    if (renders(current)) return { latex: current, repairs };
  }
  return { latex, repairs: [] };
}
