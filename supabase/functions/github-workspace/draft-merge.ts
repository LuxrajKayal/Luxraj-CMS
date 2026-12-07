import { diffArrays } from 'npm:diff@9.0.0';
import { draftText, draftTextBytes } from '../_shared/draft-text.ts';
import { WorkspaceError } from './git.ts';

type Line = { body: string; ending: string };
function lines(source: string) {
  const segments = source.split(/(\r\n|\r|\n)/);
  const result: Line[] = [];
  for (let index = 0; index < segments.length; index += 2) {
    if (segments[index] || segments[index + 1]) result.push({ body: segments[index], ending: segments[index + 1] ?? '' });
  }
  return result;
}

function edits(base: Line[], target: Line[]) {
  const parts = diffArrays(base, target, { comparator: (left, right) => left.body === right.body, timeout: 450 });
  if (!parts) throw new WorkspaceError('draft_merge_complex', 422);
  const changes = new Map<number, Line | null>();
  const inserts = new Map<number, Line[]>();
  let before = 0;
  let after = 0;
  let start = 0;
  let end = 0;

  function flush() {
    // Pair replacements inside a diff hunk by alignment, so adjacent edits
    // to different baseline lines do not overwrite each other.
    const added = after - end;
    const removed = before - start;
    for (let offset = 0; offset < removed; offset++) changes.set(start + offset, offset < added ? target[end + offset] : null);
    if (added > removed) inserts.set(before, target.slice(end + removed, after));
  }

  for (const part of parts) {
    const count = part.value.length;
    if (part.added) after += count;
    else if (part.removed) before += count;
    else {
      flush();
      for (let offset = 0; offset < count; offset++) {
        if (base[before + offset].ending !== target[after + offset].ending) changes.set(before + offset, target[after + offset]);
      }
      before += count;
      after += count;
      start = before;
      end = after;
    }
  }
  flush();
  return { changes, inserts };
}

export function mergeDraftText(baseBytes: Uint8Array<ArrayBuffer>, currentBytes: Uint8Array<ArrayBuffer>,
  editedBytes: Uint8Array<ArrayBuffer>) {
  const baseline = draftText(baseBytes);
  const current = draftText(currentBytes);
  const edited = draftText(editedBytes);
  if (!baseline || !current || !edited) throw new WorkspaceError('draft_text_encoding', 422);
  const base = lines(baseline.source);
  const existing = edits(base, lines(current.source));
  const incoming = edits(base, lines(edited.source));
  const result: string[] = [];
  const localEnding = /\r\n|[\n\r]/.exec(edited.source)?.[0] ?? /\r\n|[\n\r]/.exec(current.source)?.[0] ?? '\n';
  const merged: Line[] = [];
  for (let line = 0; line <= base.length; line++) {
    for (const insertion of incoming.inserts.get(line) ?? existing.inserts.get(line) ?? []) merged.push(insertion);
    if (line === base.length) break;
    const next = incoming.changes.get(line);
    const previous = existing.changes.get(line);
    if (next === undefined) {
      if (previous !== null) merged.push(previous ?? base[line]);
    } else if (next !== null) {
      const original = base[line];
      merged.push({
        body: next.body === original.body && previous ? previous.body : next.body,
        ending: next.ending === original.ending && previous ? previous.ending : next.ending,
      });
    }
  }
  for (let index = 0; index < merged.length; index++) {
    const { body, ending } = merged[index];
    result.push(body, ending || (index + 1 < merged.length ? localEnding : ''));
  }
  const encoding = edited.encoding === baseline.encoding && edited.bom === baseline.bom ? current : edited;
  return draftTextBytes(result.join(''), encoding);
}
