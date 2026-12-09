// Token ids to LaTeX for the screen2tex student: a port of Vocab.decode and detokenize in
// s2t/student/tokenizer.py. vocab.json lists the tokens in id order: five special tokens,
// printable ASCII, the bytes 0x80 to 0xFF for other UTF-8 text, then LaTeX control sequences,
// environment delimiters and a few non-ASCII characters.

const SPECIAL = ['<pad>', '<bos>', '<eos>', '<unk>', '<sp>'] as const;
const PAD = 0;
export const SCREEN2TEX_BOS = 1;
export const SCREEN2TEX_EOS = 2;
const SPACE = 4;

export interface Screen2texTokenizer {
  vocabularySize: number;
  decode(ids: readonly number[]): string;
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
  // A byte token is one byte of a UTF-8 character.
  const bytes = tokens.map((token) => {
    const match = /^<0x([0-9A-F]{2})>$/.exec(token);
    return match ? Number.parseInt(match[1], 16) : -1;
  });
  const controlWord = tokens.map((token) => /^\\[A-Za-z]+$/.test(token));
  const startsWithLetter = tokens.map((token) => /^[A-Za-z]/.test(token));
  // Python's "utf-8" codec keeps a byte order mark and replaces what it cannot decode.
  const utf8 = new TextDecoder('utf-8', { ignoreBOM: true });

  return {
    vocabularySize: tokens.length,
    /**
     * The text of the ids up to the first `<eos>`. Tokens are joined: `<sp>` is a space, byte
     * tokens are decoded together as UTF-8, and one space goes after a control word when the
     * next token starts with a letter, or TeX would read a longer control word. `<pad>` and
     * `<bos>` add nothing; `<unk>` is written as it is.
     */
    decode(ids) {
      let text = '';
      let pending: number[] = [];
      let afterControlWord = false;
      for (const id of ids) {
        if (!Number.isInteger(id) || id < 0 || id >= tokens.length) {
          throw new RangeError(`Token ${id} is not in the screen2tex vocabulary.`);
        }
        if (id === SCREEN2TEX_EOS) break;
        if (bytes[id] >= 0) {
          pending.push(bytes[id]);
          continue;
        }
        if (pending.length > 0) {
          text += utf8.decode(Uint8Array.from(pending));
          pending = [];
          afterControlWord = false;
        }
        if (id === PAD || id === SCREEN2TEX_BOS) continue;
        if (id === SPACE) {
          text += ' ';
          afterControlWord = false;
          continue;
        }
        if (afterControlWord && startsWithLetter[id]) text += ' ';
        text += tokens[id];
        afterControlWord = controlWord[id];
      }
      if (pending.length > 0) text += utf8.decode(Uint8Array.from(pending));
      return text;
    },
  };
}
