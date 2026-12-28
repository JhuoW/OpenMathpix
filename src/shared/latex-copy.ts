import type { LatexCopyStyle, OCRResult, OutputFormat } from './types';

/** Markdown for a single recognized formula. */
export function formulaMarkdown(latex: string): string {
  return `$$\n${latex}\n$$`;
}

/**
 * The LaTeX without the spaces around it. A control space at the end (`x\ `) goes as a whole:
 * the backslash alone is an error, and in `$x\$` it would even escape the closing dollar sign.
 */
export function trimLatex(latex: string): string {
  return latex.replace(/(?<!\\)((?:\\\\)*)\\\s+$/, '$1').trim();
}

/** The formula for inline math: `split` works in displays only, `aligned` draws the same rows. */
export function inlineLatex(formula: string): string {
  return formula.replace(/\\(begin|end)\{split\}/g, '\\$1{aligned}');
}

/** Cloud results join formulas as `$$…$$` blocks; a local result is one bare formula. */
export function latexFormulas(latex: string): string[] {
  const blocks = Array.from(latex.matchAll(/\$\$([\s\S]*?)\$\$/g), (match) => trimLatex(match[1]));
  const formulas = blocks.length ? blocks : [trimLatex(latex)];
  return formulas.filter(Boolean);
}

export const LATEX_COPY_STYLES: readonly LatexCopyStyle[] = [
  'plain',
  'inline',
  'display',
  'bracket',
  'equation',
  'mathml',
];

export const LATEX_COPY_LABELS: Record<LatexCopyStyle, string> = {
  plain: 'LaTeX',
  inline: '$ … $',
  display: '$$ … $$',
  bracket: '\\[ … \\]',
  equation: 'equation',
  mathml: 'MathML',
};

function wrap(formula: string, style: Exclude<LatexCopyStyle, 'mathml'>): string {
  switch (style) {
    case 'inline':
      return `$${inlineLatex(formula)}$`;
    case 'display':
      return `$$\n${formula}\n$$`;
    case 'bracket':
      return `\\[\n${formula}\n\\]`;
    case 'equation':
      return `\\begin{equation}\n${formula}\n\\end{equation}`;
    default:
      return formula;
  }
}

const MATH_OPEN = /^\s*<math\b[^>]*>/;
const MATH_CLOSE = /<\/math>\s*$/;

/**
 * Word converts a pasted `<math>` element into an editable equation, but pastes two or
 * more elements as literal XML. Several formulas therefore become one table, one per row.
 */
export function combineMathML(elements: string[]): string {
  if (elements.length === 1) return elements[0];
  const rows = elements.map((element) => {
    if (!MATH_OPEN.test(element) || !MATH_CLOSE.test(element)) {
      throw new Error('Could not convert the formula to MathML.');
    }
    const content = element.replace(MATH_OPEN, '').replace(MATH_CLOSE, '');
    return `<mtr><mtd>${content}</mtd></mtr>`;
  });
  return (
    '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">' +
    `<mtable columnalign="left">${rows.join('')}</mtable></math>`
  );
}

/**
 * Text placed on the clipboard for LaTeX. MathML conversion is injected because it
 * needs KaTeX, which only the renderer loads.
 */
export function formatLatexForCopy(
  latex: string,
  style: LatexCopyStyle,
  toMathML: (formula: string) => string,
): string {
  const formulas = latexFormulas(latex);
  if (!formulas.length) return '';
  if (style === 'mathml') return combineMathML(formulas.map(toMathML));
  if (style === 'plain' && formulas.length === 1) return formulas[0];
  // Several bare formulas cannot be pasted meaningfully; keep them separated as blocks.
  const blockStyle = style === 'plain' ? 'display' : style;
  return formulas.map((formula) => wrap(formula, blockStyle)).join('\n\n');
}

/** The clipboard text for an output tab, honoring the LaTeX copy style. */
export function copyTextFor(
  result: Pick<OCRResult, 'latex' | 'markdown' | 'text'>,
  format: OutputFormat,
  style: LatexCopyStyle,
  toMathML: (formula: string) => string,
): string {
  if (format === 'latex') return formatLatexForCopy(result.latex, style, toMathML);
  return format === 'markdown' ? result.markdown : result.text;
}
