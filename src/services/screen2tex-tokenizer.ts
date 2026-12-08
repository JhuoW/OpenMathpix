// Token ids to LaTeX for the screen2tex student, the counterpart of s2t/student/tokenizer.py.
// vocab.json lists the tokens in id order: five special tokens, printable ASCII, the bytes
// 0x80 to 0xFF for other UTF-8 text, then LaTeX control sequences and environment delimiters.

const SPECIAL = ['<pad>', '<bos>', '<eos>', '<unk>', '<sp>'] as const;
export const SCREEN2TEX_BOS = 1;
export const SCREEN2TEX_EOS = 2;
const SPACE = 4;

/**
 * Commands that only add space; a long run of them is the model stuck in a loop.
 * UNVERIFIED: the model card says "spacing commands" without listing them.
 */
const SPACING = [
  '~',
  '\\,',
  '\\:',
  '\\;',
  '\\!',
  '\\ ',
  '\\quad',
  '\\qquad',
  '\\enspace',
  '\\enskip',
  '\\thinspace',
  '\\medspace',
  '\\thickspace',
  '\\negthinspace',
  '\\negmedspace',
  '\\negthickspace',
  '\\space',
  '\\nobreakspace',
];

export interface Screen2texTokenizer {
  vocabularySize: number;
  decode(ids: readonly number[]): string;
  isSpacing(id: number): boolean;
}

export function createScreen2texTokenizer(vocabulary: unknown): Screen2texTokenizer {
  const tokens = (vocabulary as { tokens?: unknown } | null)?.tokens;
  if (
    !Array.isArray(tokens) ||
    tokens.length <= SPECIAL.length ||
    !tokens.every((token): token is string => typeof token === 'string' && token.length > 0) ||
    new Set(tokens).size !== tokens.length ||
    SPECIAL.some((token, id) => tokens[id] !== token)
  ) {
    throw new Error('The screen2tex vocabulary is not valid.');
  }
  // What each token contributes: text, one UTF-8 byte, or nothing for <pad>, <bos>, <eos>, <unk>.
  const bytes = tokens.map((token) => {
    const match = /^<0x([0-9A-F]{2})>$/.exec(token);
    return match ? Number.parseInt(match[1], 16) : -1;
  });
  const controlWord = tokens.map((token) => /^\\[A-Za-z]+$/.test(token));
  const startsWithLetter = tokens.map((token, id) => bytes[id] < 0 && /^[A-Za-z]/.test(token));
  const spacing = new Set(SPACING.map((token) => tokens.indexOf(token)).filter((id) => id >= 0));
  const utf8 = new TextDecoder('utf-8');

  return {
    vocabularySize: tokens.length,
    isSpacing: (id) => spacing.has(id),
    /**
     * Join the tokens: `<sp>` is a space, byte tokens are decoded together as UTF-8, and a space
     * separates a control word from a following token that starts with a letter, which would
     * otherwise extend its name.
     */
    decode(ids) {
      let text = '';
      let pending: number[] = [];
      let afterControlWord = false;
      const flush = () => {
        if (pending.length === 0) return;
        text += utf8.decode(Uint8Array.from(pending));
        pending = [];
        afterControlWord = false;
      };
      for (const id of ids) {
        if (!Number.isInteger(id) || id < 0 || id >= tokens.length) {
          throw new RangeError(`Token ${id} is not in the screen2tex vocabulary.`);
        }
        if (bytes[id] >= 0) {
          pending.push(bytes[id]);
          continue;
        }
        if (id < SPACE) continue;
        flush();
        if (id === SPACE) text += ' ';
        else text += afterControlWord && startsWithLetter[id] ? ` ${tokens[id]}` : tokens[id];
        afterControlWord = controlWord[id];
      }
      flush();
      return text;
    },
  };
}
