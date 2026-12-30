/** Turns a Fantasy Statblocks creature, however it was written, into what the sheet prints. */
export interface Entry { name: string; text: string }
export interface Section { title: string; intro?: string; entries: Entry[] }
export interface Monster {
  name: string; line: string; ac: string; hp?: number; hpNote: string; speed: string;
  stats: number[]; mod?: number; facts: Entry[]; sections: Section[];
}

type Raw = Record<string, unknown>;
const text = (v: unknown): string => {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k} ${text(x)}`.trim()).join(', ');
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : '';
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const signed = (n: number) => (n < 0 ? `\u2212${-n}` : `+${n}`);
export const abilityMod = (score: number) => Math.floor((score - 10) / 2);

function bonuses(v: unknown): string {
  const pairs = (Array.isArray(v) ? (v as unknown[]) : [v]).flatMap(x => (x && typeof x === 'object' ? Object.entries(x) : []));
  // Fantasy Statblocks also allows { name, desc } style entries here.
  return pairs.filter(([k]) => k !== 'desc').map(([k, n]) => `${cap(k)} ${typeof n === 'number' ? signed(n) : text(n)}`).join(', ');
}

function entries(v: unknown): Entry[] {
  if (!Array.isArray(v)) return [];
  return v.map((x): Entry => {
    if (Array.isArray(x)) return { name: text(x[0]), text: x.slice(1).map(text).join(' ') };
    if (x && typeof x === 'object') {
      const o = x as Raw;
      if ('name' in o || 'desc' in o) return { name: text(o.name), text: [text(o.desc), ...entries(o.traits).map(t => `${t.name}. ${t.text}`)].filter(Boolean).join(' ') };
      const [k, val] = Object.entries(o)[0] ?? ['', ''];
      return { name: k, text: text(val) };
    }
    return { name: '', text: text(x) };
  }).filter(e => e.name || e.text);
}

export function readMonster(raw: Raw, fallbackName: string): Monster {
  const stats = Array.isArray(raw.stats) ? raw.stats.map(Number).filter(Number.isFinite).slice(0, 6) : [];
  const hpText = text(raw.hp);
  const hpMatch = /^\d+/.exec(hpText);
  const dice = text(raw.hit_dice);
  const explicit = Number(raw.modifier ?? raw.initiative ?? NaN);
  const type = [text(raw.size), text(raw.type)].filter(Boolean).join(' ') + (raw.subtype ? ` (${text(raw.subtype)})` : '');
  const facts: Entry[] = ([
    ['Saves', bonuses(raw.saves)], ['Skills', bonuses(raw.skillsaves)],
    ['Vulnerable', text(raw.damage_vulnerabilities)], ['Resist', text(raw.damage_resistances)],
    ['Immune', [text(raw.damage_immunities), text(raw.condition_immunities)].filter(Boolean).join('; ')],
    ['Senses', text(raw.senses)], ['Languages', text(raw.languages)], ['CR', text(raw.cr)],
  ] as [string, string][]).filter(([, v]) => v).map(([name, t]) => ({ name, text: t }));
  const sections: Section[] = ([
    ['Traits', raw.traits, ''], ['Spells', raw.spells, ''], ['Actions', raw.actions, ''], ['Bonus actions', raw.bonus_actions, ''], ['Reactions', raw.reactions, ''],
    ['Legendary actions', raw.legendary_actions, text(raw.legendary_description)], ['Mythic actions', raw.mythic_actions, text(raw.mythic_description)], ['Lair actions', raw.lair_actions, ''],
  ] as [string, unknown, string][]).map(([title, v, intro]) => ({ title, intro, entries: entries(v) })).filter(s => s.entries.length > 0);
  return {
    name: text(raw.name) || fallbackName,
    line: [type, text(raw.alignment)].filter(Boolean).join(', '),
    ac: text(raw.ac), hp: hpMatch ? Number(hpMatch[0]) : undefined,
    hpNote: dice || hpText.replace(/^\d+\s*/, '').replace(/^\((.*)\)$/, '$1'),
    speed: text(raw.speed), stats,
    mod: Number.isFinite(explicit) ? explicit : stats[1] !== undefined ? abilityMod(stats[1]) : undefined,
    facts, sections,
  };
}
