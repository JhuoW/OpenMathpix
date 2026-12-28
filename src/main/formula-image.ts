import sharp from 'sharp';
import { latexFormulas } from '../shared/latex-copy';

/** Pixels per em in the image: a little larger than body text, sharp at 2× for slides. */
const EM_PX = 20;
/** Margin around the formula, in MathJax units (thousandths of an em). */
const MARGIN = 200;
export const MAX_IMAGE_LATEX = 20_000;
export const RENDER_ERROR =
  'This LaTeX cannot be turned into an image. Check the source for errors.';

/**
 * Commands that the preview (KaTeX) knows and MathJax does not, defined as KaTeX draws them.
 * Without these, a correct formula with e.g. bold symbols (\bm) could not become a picture.
 */
const MACROS: Record<string, string | [string, number]> = {
  bm: ['\\boldsymbol{#1}', 1],
  bold: ['\\mathbf{#1}', 1],
  textmd: ['\\text{#1}', 1],
  underbar: ['\\underline{\\text{#1}}', 1],
  widecheck: ['\\check{#1}', 1],
  overrightharpoon: ['\\overset{\\rightharpoonup}{#1}', 1],
  operatornamewithlimits: ['\\operatorname*{#1}', 1],
  argmin: '\\operatorname*{arg\\,min}',
  argmax: '\\operatorname*{arg\\,max}',
  ch: '\\operatorname{ch}',
  th: '\\operatorname{th}',
  R: '\\mathbb{R}',
  N: '\\mathbb{N}',
  Z: '\\mathbb{Z}',
  reals: '\\mathbb{R}',
  Reals: '\\mathbb{R}',
  real: '\\Re',
  Alpha: '\\mathrm{A}',
  Beta: '\\mathrm{B}',
  Epsilon: '\\mathrm{E}',
  Zeta: '\\mathrm{Z}',
  Eta: '\\mathrm{H}',
  Iota: '\\mathrm{I}',
  Kappa: '\\mathrm{K}',
  Mu: '\\mathrm{M}',
  Nu: '\\mathrm{N}',
  Omicron: '\\mathrm{O}',
  Rho: '\\mathrm{P}',
  Tau: '\\mathrm{T}',
  Chi: '\\mathrm{X}',
  llbracket: '\\mathopen{[\\mkern-3.2mu[}',
  rrbracket: '\\mathclose{]\\mkern-3.2mu]}',
  lang: '\\langle',
  rang: '\\rangle',
  dag: '\\dagger',
  ddag: '\\ddagger',
  empty: '\\emptyset',
  colonequals: '\\coloneqq',
  vcentcolon: '\\mathrel{:}',
  oiint: '\\mathop{\\unicode{x222F}}\\nolimits',
  AA: '\\mathring{\\mathrm{A}}',
  P: '\\unicode{xB6}',
  pounds: '\\unicode{xA3}',
  copyright: '\\unicode{xA9}',
  enskip: '\\enspace',
  medspace: '\\:',
  thickspace: '\\;',
  footnotesize: '\\small',
  allowbreak: '',
  nobreak: '',
  relax: '',
};

let convert: Promise<(latex: string) => string> | undefined;

// MathJax (about 2.5 MB of code) is loaded on first use, not at every start.
function converter(): Promise<(latex: string) => string> {
  convert ??= createConverter().catch((error: unknown) => {
    convert = undefined;
    throw error;
  });
  return convert;
}

async function createConverter(): Promise<(latex: string) => string> {
  const [{ mathjax }, { TeX }, { SVG }, { liteAdaptor }, { RegisterHTMLHandler }, { AllPackages }] =
    await Promise.all([
      import('mathjax-full/js/mathjax.js'),
      import('mathjax-full/js/input/tex.js'),
      import('mathjax-full/js/output/svg.js'),
      import('mathjax-full/js/adaptors/liteAdaptor.js'),
      import('mathjax-full/js/handlers/html.js'),
      import('mathjax-full/js/input/tex/AllPackages.js'),
    ]);
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({
    // No packages that load code on demand, and unknown commands are errors, not red text.
    packages: AllPackages.filter((name) => !['autoload', 'require', 'noundefined'].includes(name)),
    macros: MACROS,
    formatError: (_jax: unknown, error: Error) => {
      throw error;
    },
  });
  // Glyphs as paths, so the file looks the same without MathJax fonts installed.
  const document = mathjax.document('', {
    InputJax: tex,
    OutputJax: new SVG({ fontCache: 'none' }),
  });
  return (latex) => adaptor.innerHTML(document.convert(latex, { display: true }));
}

/** A standalone SVG of the formula(s): black glyphs, pixel size, small margin. */
export async function formulaSvg(latex: string): Promise<string> {
  if (typeof latex !== 'string' || latex.length > MAX_IMAGE_LATEX) throw new Error(RENDER_ERROR);
  const formulas = latexFormulas(latex);
  if (!formulas.length) throw new Error(RENDER_ERROR);
  const source =
    formulas.length === 1
      ? formulas[0]
      : `\\begin{gathered}${formulas.join('\\\\')}\\end{gathered}`;
  const render = await converter();
  let svg: string;
  try {
    svg = render(source);
  } catch {
    throw new Error(RENDER_ERROR);
  }
  const box = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/\s+/).map(Number);
  if (!box || box.length !== 4 || box.some((value) => !Number.isFinite(value))) {
    throw new Error(RENDER_ERROR);
  }
  const [x, y, width, height] = [
    box[0] - MARGIN,
    box[1] - MARGIN,
    box[2] + 2 * MARGIN,
    box[3] + 2 * MARGIN,
  ];
  const px = (units: number) => `${((units / 1000) * EM_PX).toFixed(2)}px`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${svg
    .replace(/ style="[^"]*"/, '')
    .replace(/ width="[^"]*"/, ` width="${px(width)}"`)
    .replace(/ height="[^"]*"/, ` height="${px(height)}"`)
    .replace(/viewBox="[^"]*"/, `viewBox="${x} ${y} ${width} ${height}"`)
    .replace(/currentColor/g, '#000000')}\n`;
}

/** A PNG on white (readable in dark chat themes too), rendered at `scale`× pixel density. */
export async function formulaPng(latex: string, scale = 2): Promise<Buffer> {
  return sharp(Buffer.from(await formulaSvg(latex)), { density: 96 * scale })
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer();
}
