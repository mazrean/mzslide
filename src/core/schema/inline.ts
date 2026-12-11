// インラインテキスト記法（SPEC §6.2）: **強調** / `code` / {red:テキスト}

export type InlineSpan = {
  text: string;
  bold?: boolean;
  code?: boolean;
  red?: boolean;
};

export type InlineParse = { spans: InlineSpan[]; errors: string[] };

export function parseInline(src: string): InlineParse {
  const spans: InlineSpan[] = [];
  const errors: string[] = [];
  let i = 0;
  let buf = "";
  const flush = (extra: Omit<InlineSpan, "text"> = {}) => {
    if (buf) spans.push({ text: buf, ...extra });
    buf = "";
  };
  while (i < src.length) {
    if (src.startsWith("**", i)) {
      const end = src.indexOf("**", i + 2);
      if (end < 0) {
        errors.push(`閉じていない ** (位置 ${i})`);
        buf += src.slice(i);
        break;
      }
      flush();
      const inner = parseInline(src.slice(i + 2, end));
      errors.push(...inner.errors);
      for (const s of inner.spans) spans.push({ ...s, bold: true });
      i = end + 2;
      continue;
    }
    if (src[i] === "`") {
      const end = src.indexOf("`", i + 1);
      if (end < 0) {
        errors.push(`閉じていない \` (位置 ${i})`);
        buf += src.slice(i);
        break;
      }
      flush();
      spans.push({ text: src.slice(i + 1, end), code: true });
      i = end + 1;
      continue;
    }
    if (src.startsWith("{red:", i)) {
      const end = src.indexOf("}", i);
      if (end < 0) {
        errors.push(`閉じていない {red: (位置 ${i})`);
        buf += src.slice(i);
        break;
      }
      flush();
      const inner = parseInline(src.slice(i + 5, end));
      errors.push(...inner.errors);
      for (const s of inner.spans) spans.push({ ...s, red: true });
      i = end + 1;
      continue;
    }
    buf += src[i];
    i++;
  }
  flush();
  return { spans: mergeAdjacent(spans), errors };
}

function mergeAdjacent(spans: InlineSpan[]): InlineSpan[] {
  const out: InlineSpan[] = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (last && !!last.bold === !!s.bold && !!last.code === !!s.code && !!last.red === !!s.red) {
      last.text += s.text;
    } else out.push({ ...s });
  }
  return out;
}

export function plainText(src: string): string {
  return parseInline(src)
    .spans.map((s) => s.text)
    .join("");
}

/** 強調（**）の個数 */
export function countEmphasis(src: string): number {
  return (src.match(/\*\*/g)?.length ?? 0) / 2;
}
