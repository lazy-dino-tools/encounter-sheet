/** Reads the encounter formats people already have in their notes. */
export interface Combatant {
  name: string;
  /** Note link target, when the line links a creature note. */
  link?: string;
  count: number;
  player: boolean;
  hp?: number;
  ac?: string;
  /** Initiative modifier. */
  mod?: number;
  /** Fixed initiative result. */
  init?: number;
}
export interface Encounter { title: string; combatants: Combatant[]; warnings: string[] }
export type ParseYaml = (text: string) => unknown;

export const BLOCK_TYPES = ['encounter', 'initiative', 'encounter-builder'] as const;
export interface Block { type: string; body: string; heading: string; line: number }

/** Every encounter block of a note, with the heading it sits under. */
export function findBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  let heading = '';
  let open: { fence: string; type: string; line: number; body: string[] } | null = null;
  markdown.split(/\r?\n/).forEach((line, i) => {
    if (open) {
      const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
      if (close?.[1] && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
        if ((BLOCK_TYPES as readonly string[]).includes(open.type)) blocks.push({ type: open.type, body: open.body.join('\n'), heading, line: open.line });
        open = null;
      } else open.body.push(line);
      return;
    }
    const fence = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(line);
    if (fence?.[1]) { open = { fence: fence[1], type: fence[2] ?? '', line: i, body: [] }; return; }
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (h?.[1]) heading = plain(h[1]);
  });
  return blocks;
}

const plain = (s: string) => s.replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b ?? a).replace(/[*_`]/g, '').trim();

const num = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const m = /^\s*([+-]?\d+)/.exec(v);
  return m ? Number(m[1]) : undefined;
};

function nameAndLink(raw: string): { name: string; link?: string } {
  const m = /\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/.exec(raw);
  if (!m?.[1]) return { name: plain(raw) };
  const before = plain(raw.slice(0, m.index));
  return { name: before || (m[2] ?? m[1].split('/').pop() ?? m[1]).trim(), link: m[1].trim() };
}

/** Quick Initiative and Encounter Builder: one combatant per line. */
function parseLines(body: string, title: string): Encounter {
  const out: Encounter = { title, combatants: [], warnings: [] };
  for (const original of body.split(/\r?\n/)) {
    let line = original.trim().replace(/^>\s*/, '').replace(/^[-*]\s+/, '');
    if (!line || /^round\s+\d+$/i.test(line)) continue;
    const party = /^party(?:\s+(\d+)x?)?(?:\s+level\s+\d+)?$/i.exec(line);
    if (party) {
      const n = Math.min(Number(party[1] ?? 0), 12);
      for (let i = 0; i < n; i++) out.combatants.push({ name: '', count: 1, player: true });
      continue;
    }
    const link = /\[\[[^\]]*\]\]/.exec(line)?.[0];
    // Keep the link out of the way so words inside it are never read as fields.
    if (link) line = line.replace(link, '\uE000');
    line = line.replace(/\([^)]*\)\s*$/, '');
    let count = 1, player = false, hp: number | undefined, ac: string | undefined, mod: number | undefined, init: number | undefined;
    const take = (re: RegExp, fn: (m: RegExpExecArray) => void) => { const m = re.exec(line); if (m) { fn(m); line = line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length); } };
    take(/^(\d+)\s*x\s+|^(\d+)x(?=\uE000)/i, m => { count = Number(m[1] ?? m[2]); });
    take(/\s+x\s*(\d+)(?=\s|$)/i, m => { count = Number(m[1]); });
    take(/\s+hp\s+(\d+)(?:\s*\/\s*(\d+))?(?=\s|$)/i, m => { hp = Number(m[2] ?? m[1]); });
    take(/\s+ac\s+(\d+)(?=\s|$)/i, m => { ac = m[1]; });
    take(/\s+mod\s+([+-]?\d+)(?=\s|$)/i, m => { mod = Number(m[1]); });
    take(/\s+init\s+([+-]\d+)(?=\s|$)/i, m => { mod = Number(m[1]); });
    take(/\s+init\s+(\d+)(?=\s|$)/i, m => { init = Number(m[1]); });
    take(/\s+(?:cr\s+[\d./]+|xp\s+\d+)(?=\s|$)/i, () => {});
    take(/\s+player(?=\s|$)/i, () => { player = true; });
    take(/\s+level\s+\d+(?=\s|$)/i, () => { player = true; });
    const nl = nameAndLink(line.replace('\uE000', link ?? '').replace(/\s+/g, ' '));
    if (!nl.name) { out.warnings.push(`Could not read: ${original.trim()}`); continue; }
    out.combatants.push({ ...nl, count: clampCount(count, nl.name, out.warnings), player, hp, ac, mod, init });
  }
  return out;
}

const MAX_COPIES = 40;
function clampCount(n: number, name: string, warnings: string[]): number {
  if (n > MAX_COPIES) { warnings.push(`${name}: only the first ${MAX_COPIES} of ${n} are printed.`); return MAX_COPIES; }
  return Math.max(1, Math.trunc(n) || 1);
}

/** Initiative Tracker: YAML with `name` and `creatures`. */
function parseTracker(body: string, title: string, parseYaml: ParseYaml): Encounter {
  let data: unknown;
  try { data = parseYaml(body); } catch (e) { return { title, combatants: [], warnings: [`This encounter block is not valid YAML: ${e instanceof Error ? e.message : String(e)}`] }; }
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const out: Encounter = { title: typeof o.name === 'string' && o.name.trim() ? o.name.trim() : title, combatants: [], warnings: [] };
  const players = Array.isArray(o.players) ? o.players : typeof o.players === 'string' && !/^(none|all)$/i.test(o.players) ? [o.players] : [];
  for (const p of players) if (typeof p === 'string') out.combatants.push({ ...nameAndLink(p), count: 1, player: true });
  for (const entry of Array.isArray(o.creatures) ? o.creatures : []) {
    const c = readCreature(entry, out.warnings);
    if (c) out.combatants.push(c); else out.warnings.push(`Could not read creature: ${JSON.stringify(entry)}`);
  }
  return out;
}

function readCreature(entry: unknown, warnings: string[]): Combatant | null {
  let count = 1, body: unknown = entry;
  if (typeof entry === 'string') {
    const m = /^(\d+)\s*:\s*(.+)$/.exec(entry);
    if (m) { count = Number(m[1]); body = m[2]; }
  } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const keys = Object.keys(entry);
    const only = keys[0];
    if (keys.length === 1 && only !== undefined && only !== 'creature') {
      const value = (entry as Record<string, unknown>)[only];
      if (/^\d+$/.test(only)) { count = Number(only); body = value; }
      else {
        if (/\d*d\d+/i.test(only)) warnings.push(`${only}: a rolled number of creatures is printed as one. Edit the count to print more.`);
        body = value;
      }
    }
  }
  // `[[Note]]` unquoted in YAML arrives as a nested list.
  if (Array.isArray(body) && body.length === 1 && Array.isArray(body[0])) body = `[[${String(body[0][0])}]]`;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const o = body as Record<string, unknown>;
    if (typeof o.creature !== 'string') return null;
    const nl = nameAndLink(o.creature);
    return { name: typeof o.name === 'string' ? o.name : nl.name, link: nl.link ?? (typeof o.name === 'string' ? nl.name : undefined), count: clampCount(count, nl.name, warnings), player: false, hp: num(o.hp), ac: typeof o.ac === 'number' || typeof o.ac === 'string' ? String(o.ac) : undefined, mod: num(o.modifier ?? o.mod), init: num(o.initiative) };
  }
  const parts = Array.isArray(body) ? body.map(String) : typeof body === 'string' ? body.split(',').map(s => s.trim()) : [];
  if (!parts[0]) return null;
  // "Hobgoblin, Jim" is a bestiary creature with a display name; numbers follow in the order hp, ac, modifier.
  const nl = nameAndLink(parts[0]);
  const rest = parts.slice(1).filter(p => !/^(hidden|friendly|ally)$/i.test(p));
  const display = rest[0] && num(rest[0]) === undefined ? rest.shift() : undefined;
  return { name: display ?? nl.name, link: nl.link ?? (display ? nl.name : undefined), count: clampCount(count, nl.name, warnings), player: false, hp: num(rest[0]), ac: rest[1], mod: num(rest[2]) };
}

export function parseEncounter(block: Block, noteName: string, parseYaml: ParseYaml): Encounter {
  const title = block.heading || noteName;
  return block.type === 'encounter' ? parseTracker(block.body, title, parseYaml) : parseLines(block.body, title);
}
