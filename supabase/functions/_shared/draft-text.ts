type Codec = 'utf-8' | 'utf-16le' | 'utf-16be';
export type DraftText = { source: string; encoding: Codec; bom: boolean };

export function draftText(bytes: Uint8Array<ArrayBuffer>): DraftText | null {
  const starts = (left: number, right: number) => bytes[0] === left && bytes[1] === right;
  const encoding: Codec = starts(0xff, 0xfe) ? 'utf-16le' : starts(0xfe, 0xff) ? 'utf-16be' : 'utf-8';
  const bom = encoding !== 'utf-8' || (starts(0xef, 0xbb) && bytes[2] === 0xbf);
  try {
    const source = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return source.includes('\0') ? null : { source, encoding, bom };
  } catch {
    return null;
  }
}

export function draftTextBytes(source: string, { encoding, bom }: DraftText): Uint8Array<ArrayBuffer> {
  if (encoding === 'utf-8') return new TextEncoder().encode(bom ? '\ufeff' + source : source);
  const text = bom ? '\ufeff' + source : source;
  const bytes = new Uint8Array(text.length * 2);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < text.length; index++) view.setUint16(index * 2, text.charCodeAt(index), encoding === 'utf-16le');
  return bytes;
}

export function supportsDraftText(name: string, mime: string) {
  return /^text\//i.test(mime) || /\.(html?|xhtml|css|scss|less|[cm]?js|tsx?|jsx|jsonc?|xml|svg|ya?ml|md|csv|tsv|txt|ini|toml|sql|py|rb|sh|ps1|php|vue|svelte|go|rs|c|cpp|h|java)$/i.test(name)
    || /^(makefile|dockerfile|\.gitignore|\.gitattributes|\.editorconfig)$/i.test(name);
}
