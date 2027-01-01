/**
 * A SKILL.md as the fields of a form (the skills contract §2): the `name` and the `description` of
 * its front matter, and the instructions under it. The text stays the one truth: reading it gives
 * the fields, and changing a field gives the text again, with every other key of the front matter
 * and every line that was not changed as they were written. The server reads the YAML and decides.
 */
export interface SkillText {
  readonly name: string;
  readonly description: string;
  /** What the agent reads once a task fits: the Markdown under the front matter. */
  readonly body: string;
  /** The other keys of the front matter, as written: a licence, the tools it allows. */
  readonly others: string;
}

export type SkillTextChange = Partial<Omit<SkillText, 'others'>>;

/** A top-level key of the front matter: its value, and the lines it takes. */
interface Entry {
  readonly key: string;
  readonly from: number;
  readonly to: number;
  /** Null where it is more than one text, which only the whole file shows. */
  readonly value: string | null;
}

interface Parts {
  readonly lines: readonly string[];
  /** The line that ends the front matter. */
  readonly end: number;
  readonly entries: readonly Entry[];
  /** Everything before the instructions: the front matter, and the empty line after it. */
  readonly head: string;
  readonly body: string;
}

const KEY = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/;
const COMMENT = /\s+#.*$/;

/** A YAML scalar of one key as a text, or null where the fields cannot show it. */
function scalar(first: string, more: readonly string[]): string | null {
  const head = first.trim();
  const block = /^([|>])[+-]?\s*(?:#.*)?$/.exec(head);
  if (block) {
    const indent = Math.min(
      ...more.filter((line) => line.trim()).map((line) => /^ */.exec(line)![0].length),
    );
    const lines = more.map((line) => line.slice(indent));
    const text =
      block[1] === '|'
        ? lines.join('\n')
        : lines
            .join('\n')
            .replace(/([^\n])\n(?=[^\n ])/g, '$1 ')
            .replace(/\n\n/g, '\n');
    return text.replace(/\n+$/, '');
  }
  const text = [head, ...more.map((line) => line.trim())].join(' ').trim();
  if (text.startsWith('"')) {
    const quoted = /^("(?:[^"\\]|\\.)*")(?:\s+#.*)?$/.exec(text);
    try {
      return quoted ? (JSON.parse(quoted[1]) as string) : null;
    } catch {
      return null;
    }
  }
  if (text.startsWith("'")) {
    const quoted = /^'((?:[^']|'')*)'(?:\s+#.*)?$/.exec(text);
    return quoted ? quoted[1].replaceAll("''", "'") : null;
  }
  // An anchor, an alias, a tag, a list or a map.
  if (/^[&*!{[%@`]/.test(text)) return null;
  return text.startsWith('#') ? '' : text.replace(COMMENT, '');
}

function partsOf(text: string): Parts | null {
  const lines = text.split('\n');
  if (lines[0].trim() !== '---') return null;
  const end = lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---');
  if (end < 0) return null;
  const entries: Entry[] = [];
  for (let i = 1; i < end;) {
    const key = KEY.exec(lines[i].trimEnd());
    let to = i + 1;
    while (key && to < end && (/^\s/.test(lines[to]) || !lines[to].trim())) to++;
    if (key) {
      entries.push({
        key: key[1],
        from: i,
        to,
        value: scalar(
          key[2] ?? '',
          lines.slice(i + 1, to).map((line) => line.trimEnd()),
        ),
      });
    }
    i = to;
  }
  const from = end + (lines[end + 1]?.trim() === '' && end + 2 < lines.length ? 2 : 1);
  return {
    lines,
    end,
    entries,
    head: lines.slice(0, from).join('\n') + (from < lines.length ? '\n' : ''),
    body: lines.slice(from).join('\n'),
  };
}

const valueOf = (parts: Parts, key: string) => parts.entries.find((e) => e.key === key)?.value;

/** The SKILL.md as fields, or null where its front matter is missing or more than they can show. */
export function readSkillText(skillMd: string): SkillText | null {
  const parts = partsOf(skillMd);
  if (!parts) return null;
  const name = valueOf(parts, 'name');
  const description = valueOf(parts, 'description');
  if (name === null || description === null) return null;
  const others = parts.entries
    .filter((e) => e.key !== 'name' && e.key !== 'description')
    .map((e) => parts.lines.slice(e.from, e.to).join('\n'))
    .join('\n');
  return { name: name ?? '', description: description ?? '', body: parts.body, others };
}

/** Words that YAML reads as something else than a text. */
const NOT_A_TEXT = /^(?:true|false|yes|no|on|off|null|y|n|~)$/i;

/** A text as a YAML scalar: as it is where that is safe, else in double quotes. */
function yaml(text: string): string {
  const plain =
    /^\p{L}[^\n\r\t"'\\]*$/u.test(text) &&
    !/:(?:\s|$)|\s#|\s$/.test(text) &&
    !NOT_A_TEXT.test(text);
  return text === '' || plain ? text : JSON.stringify(text);
}

/** The SKILL.md with a field changed, and the rest as it was. */
export function writeSkillText(skillMd: string, change: SkillTextChange): string {
  const parts = partsOf(skillMd) ?? partsOf('---\nname: \ndescription: \n---\n\n')!;
  const lines = [...parts.lines.slice(0, parts.end)];
  const rest = parts.head.split('\n').slice(parts.end).join('\n');
  // From the last line to the first, so that the lines before keep their places.
  for (const key of ['description', 'name'] as const) {
    const value = change[key];
    if (value === undefined || value === valueOf(parts, key)) continue;
    const entry = parts.entries.find((e) => e.key === key);
    const line = `${key}: ${yaml(value)}`;
    if (!entry) {
      lines.splice(key === 'name' ? 1 : lines.length, 0, line);
      continue;
    }
    // A name may stand after the description, whose lines may have changed their number by now.
    const from = lines.findIndex((l) => l.startsWith(`${key}:`));
    lines.splice(from, entry.to - entry.from, line);
  }
  let head = `${lines.join('\n')}\n${rest}`;
  if (!head.endsWith('\n')) head += '\n';
  const body = change.body ?? parts.body;
  // An empty line typed first belongs to the instructions, not to the gap above them.
  const gap = body.startsWith('\n') && !head.endsWith('\n\n') ? '\n' : '';
  return head + gap + body;
}
