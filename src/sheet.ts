import { abilityMod, type Monster } from './monster.ts';
import type { Combatant } from './encounter.ts';

export interface Group { combatant: Combatant; monster: Monster | null }
export interface SheetOptions { paper: 'A4' | 'Letter'; blankRows: number; textSize: number }
/** Layout choices. The defaults are the free sheet. */
export interface Layout { columns: 1 | 2 | 3; hp: 'boxes' | 'line'; abilities: boolean; conditions: boolean; rounds: number; statBlocks: 'each' | 'back'; newPage: boolean }
export const DEFAULT_LAYOUT: Layout = { columns: 2, hp: 'boxes', abilities: true, conditions: false, rounds: 10, statBlocks: 'each', newPage: true };
export interface Fight { title: string; groups: Group[] }
export const PAPER = { A4: { width: 210, height: 297 }, Letter: { width: 215.9, height: 279.4 } } as const;

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The little Markdown stat blocks use. Everything is escaped first, so a note cannot inject markup. */
export function inline(s: string): string {
  const cleaned = s
    .replace(/<\/?(?:strong|b|em|i|br|p|div|span)\b[^>]*>/gi, ' ')
    .replace(/<statblock-link[^>]*>|\[STATBLOCK-LINK:/gi, '')
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b ?? a.split('#')[0] ?? a)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`dice:\s*([^`|]+)[^`]*`/g, '$1');
  return escapeHtml(cleaned).replace(/(\*\*|__)(?=\S)(.+?)\1/g, '<b>$2</b>').replace(/(?<![\w*])([*_])(?=\S)(.+?)(?<=\S)\1(?![\w*])/g, '<i>$2</i>').replace(/\s*\n\s*(?=(?:[•●]|[-*]\s))/g, '<br>').replace(/([:.;])\s+(?=•\s)/g, '$1<br>').replace(/\s*\n\s*/g, ' ');
}
const signed = (n: number) => (n < 0 ? `\u2212${-n}` : `+${n}`);
/** Above this many hit points, boxes stop being quicker than writing the number. */
const MAX_BOXES = 80;

function boxes(hp: number): string {
  let out = '';
  for (let i = 0; i < hp; i += 5) out += `<span class="five">${'<i></i>'.repeat(Math.min(5, hp - i))}</span>`;
  return out;
}
const label = (c: Combatant, i: number) => (c.count > 1 ? `${c.name} ${i + 1}` : c.name);

function hpRows(g: Group, l: Layout): string {
  const hp = g.combatant.hp ?? g.monster?.hp;
  return Array.from({ length: g.combatant.count }, (_, i) =>
    `<div class="hp"><span class="who">${escapeHtml(label(g.combatant, i))}</span><span class="max">${hp ?? '___'} HP</span>${l.hp === 'boxes' && hp !== undefined && hp <= MAX_BOXES ? `<span class="boxes">${boxes(hp)}</span>` : '<span class="write"></span>'}</div>${l.conditions ? '<div class="cond"><span>Conditions</span><span class="write"></span></div>' : ''}`).join('');
}

/** `full` is the whole card; `track` leaves the stat block for the back; `block` is that stat block on its own. */
function card(g: Group, l: Layout, part: 'full' | 'track' | 'block' = 'full', long = false): string {
  const m = g.monster, c = g.combatant;
  const title = part === 'block' && m ? m.name : c.name;
  const from = part !== 'block' && m && m.name.toLowerCase() !== c.name.toLowerCase() ? ` <small>(${escapeHtml(m.name)})</small>` : '';
  const ac = c.ac ?? m?.ac ?? '';
  const head = `<h2>${escapeHtml(title)}${from}${part !== 'block' && c.count > 1 ? ` <small>\u00d7${c.count}</small>` : ''}</h2>${m?.line ? `<p class="line">${inline(m.line)}</p>` : ''}`;
  const key = `<p class="key"><b>AC</b> ${inline(ac) || '___'} <b>HP</b> ${c.hp ?? m?.hp ?? '___'}${m?.hpNote && c.hp === undefined ? ` (${inline(m.hpNote)})` : ''}${m?.speed ? ` <b>Speed</b> ${inline(m.speed)}` : ''}</p>`;
  if (!m) return `<section class="card"><div class="top">${head}${key}${hpRows(g, l)}</div><p class="missing">No stat block found for this name.</p></section>`;
  if (part === 'track') return `<section class="card"><div class="top">${head}${key}${hpRows(g, l)}</div></section>`;
  const names = ['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha'];
  const stats = l.abilities && m.stats.length === 6 ? `<div class="stats">${m.stats.map((s, i) => `<span><b>${names[i]}</b> ${s} (${signed(abilityMod(s))})</span>`).join('')}</div>` : '';
  const facts = m.facts.length ? `<p class="facts">${m.facts.map(f => `<b>${f.name}</b> ${inline(f.text)}`).join(' &middot; ')}</p>` : '';
  const sections = m.sections.map(s => `<h3>${s.title}</h3>${s.intro ? `<p>${inline(s.intro)}</p>` : ''}${s.entries.map(e => `<p>${e.name ? `<b>${inline(e.name.replace(/[.:]$/, ''))}.</b> ` : ''}${inline(e.text)}</p>`).join('')}`).join('');
  return `<section class="card${long ? ' long' : ''}"><div class="top">${head}${key}${part === 'block' ? '' : hpRows(g, l)}${stats}</div>${facts}${sections}</section>`;
}

function turnOrder(groups: Group[], blankRows: number): string {
  const rows: { name: string; init: string; note: string }[] = [];
  for (const g of groups) {
    const c = g.combatant;
    if (c.player) { rows.push({ name: c.name, init: c.init === undefined ? '' : String(c.init), note: c.ac ? `AC ${c.ac}` : '' }); continue; }
    const mod = c.mod ?? g.monster?.mod, ac = c.ac ?? g.monster?.ac ?? '';
    const bits = [ac ? `AC ${/^\d+/.exec(ac)?.[0] ?? ac}` : '', c.init === undefined && mod !== undefined ? `roll d20 ${signed(mod)}` : ''].filter(Boolean).join(' \u00b7 ');
    rows.push({ name: c.count > 1 ? `${c.name} \u00d7${c.count}` : c.name, init: c.init === undefined ? '' : String(c.init), note: bits });
  }
  const players = rows.filter((_, i) => groups[i]?.combatant.player).length;
  for (let i = players; i < blankRows; i++) rows.push({ name: '', init: '', note: '' });
  return `<table class="order"><thead><tr><th>Init</th><th>Turn order</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td class="box">${escapeHtml(r.init)}</td><td>${escapeHtml(r.name)}</td><td class="note">${escapeHtml(r.note)}</td></tr>`).join('')}</tbody></table>`;
}

const columnWidth = (o: SheetOptions, l: Layout) => (PAPER[o.paper].width - 20 - 6 * (l.columns - 1)) / l.columns;

/** Rough printed height of a card in millimetres. Only used to choose an order, so it need not be exact. */
function cardHeight(g: Group, o: SheetOptions, l: Layout): number {
  const line = o.textSize * 1.28 * 0.3528, width = columnWidth(o, l), perLine = 5.73 * width / o.textSize, perRow = Math.max(5, 5 * Math.floor((width - 39) / 17.3));
  const para = (s: string) => s.split(/\n|(?=\u2022)/).reduce((h, p) => h + Math.ceil(p.length / perLine) * line, 0.8);
  const hp = g.combatant.hp ?? g.monster?.hp ?? 0;
  let h = 18 + g.combatant.count * ((l.hp === 'boxes' && hp <= MAX_BOXES ? 2.2 + Math.max(1, Math.ceil(hp / perRow)) * 3.6 : 7) + (l.conditions ? 6 : 0));
  if (!g.monster) return h + line;
  if (l.statBlocks === 'back') return h;
  if (l.abilities && g.monster.stats.length === 6) h += 10;
  h += para(g.monster.facts.map(f => `${f.name} ${f.text}`).join(" - "));
  for (const s of g.monster.sections) h += 6.5 + (s.intro ? para(s.intro) : 0) + s.entries.reduce((t, e) => t + para(`${e.name}. ${e.text}`), 0);
  return h;
}

/** Puts each card in the first column with room for it, so a short card fills a gap instead of starting a page. */
export function packOrder(groups: Group[], o: SheetOptions, l: Layout = DEFAULT_LAYOUT, withOrder = true): Group[] {
  const page = PAPER[o.paper].height - 20;
  const rows = Math.max(o.blankRows, groups.filter(g => g.combatant.player).length) + groups.filter(g => !g.combatant.player).length;
  const columns: { left: number; cards: Group[] }[] = [{ left: page - 12 - (withOrder ? 9 + rows * 6.2 : 0), cards: [] }, ...Array.from({ length: l.columns - 1 }, () => ({ left: page - 12, cards: [] }))];
  for (const g of groups.filter(x => !x.combatant.player)) {
    const h = cardHeight(g, o, l);
    let column = columns.find(c => c.left >= h);
    if (!column) { column = { left: page, cards: [] }; columns.push(column); }
    column.left -= h;
    column.cards.push(g);
  }
  return columns.flatMap(c => c.cards);
}

export const renderSheet = (title: string, groups: Group[], o: SheetOptions, l: Layout = DEFAULT_LAYOUT) => renderFights(title, [{ title, groups }], o, l);

/** One document for any number of fights. */
export function renderFights(title: string, fights: Fight[], o: SheetOptions, l: Layout): string {
  const rounds = l.rounds ? `<div class="rounds">Round ${Array.from({ length: l.rounds }, (_, i) => `<i>${i + 1}</i>`).join('')}</div>` : '';
  const back = l.statBlocks === 'back';
  // In narrow columns a long stat block may not fit in one, so let it run on instead of leaving a page half empty.
  const long = (g: Group) => l.columns === 3 && cardHeight(g, o, { ...l, statBlocks: 'each' }) > PAPER[o.paper].height - 32;
  const body = fights.map(f => `<article><header><h1>${escapeHtml(f.title)}</h1>${rounds}</header><main>${turnOrder(f.groups, o.blankRows)}${packOrder(f.groups, o, l).map(g => card(g, l, back ? 'track' : 'full', long(g))).join('')}</main></article>`);
  if (back) {
    // The same creature in several fights is printed once.
    const once = new Map<string, Group>();
    for (const g of fights.flatMap(f => f.groups)) if (g.monster) once.set(JSON.stringify(g.monster), g);
    if (once.size) body.push(`<article class="back"><header><h1>Stat blocks</h1></header><main>${packOrder([...once.values()].map(g => ({ combatant: { name: g.monster?.name ?? '', count: 0, player: false }, monster: g.monster })), o, { ...l, statBlocks: 'each' }, false).map(g => card(g, l, 'block', long(g))).join('')}</main></article>`);
  }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escapeHtml(title)}</title><style>
@page{size:${PAPER[o.paper].width}mm ${PAPER[o.paper].height}mm;margin:10mm}
*{box-sizing:border-box;margin:0;padding:0}
body{font:${o.textSize}pt/1.28 "Segoe UI","Helvetica Neue",Arial,"Noto Sans","Microsoft JhengHei",sans-serif;color:#000}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1.5pt solid #000;padding-bottom:1.5mm;margin-bottom:3mm}
h1{font-size:15pt;line-height:1.1}.rounds{white-space:nowrap;font-size:7.5pt;padding-right:.4mm}.rounds i{display:inline-block;width:4.6mm;height:4.6mm;line-height:4.4mm;border:.6pt solid #000;text-align:center;font-style:normal;margin-left:.7mm}
main{columns:${l.columns};column-gap:6mm;column-fill:balance}article+article{margin-top:7mm}${l.newPage ? 'article+article' : 'article.back'}{break-before:page;margin-top:0}header{break-after:avoid}
.order{width:100%;border-collapse:collapse;margin-bottom:4mm;break-inside:avoid}.order th{text-align:left;font-size:8pt;padding-bottom:1mm}.order td{border:.6pt solid #000;height:6.2mm;padding:0 1.5mm}.order .box{width:11mm;text-align:center;font-weight:700}.order td.note{border-left:0;text-align:right;font-size:7.5pt;white-space:nowrap}.order td:nth-child(2){border-right:0}
.card{break-inside:avoid;margin-bottom:4mm;border-top:1.2pt solid #000;padding-top:1mm}.long{break-inside:auto}.top{break-inside:avoid}h2{font-size:12pt;line-height:1.15}h2 small{font-size:9pt;font-weight:400}h3{font-size:9pt;border-bottom:.5pt solid #000;margin:1.6mm 0 .8mm;break-after:avoid}
p{margin-bottom:.8mm;orphans:2;widows:2;overflow-wrap:anywhere}.line{font-style:italic;font-size:8pt}
.hp{display:flex;align-items:flex-start;gap:1.5mm;padding:.9mm 0;border-top:.4pt solid #999;break-inside:avoid}.who{flex:0 0 25mm;font-weight:700;overflow-wrap:anywhere}.max{flex:0 0 11mm;font-size:7.5pt;padding-top:.3mm}.boxes{flex:1;line-height:0}.five{display:inline-block;white-space:nowrap;margin:0 1mm .7mm 0}.five i{display:inline-block;width:2.9mm;height:2.9mm;border:.6pt solid #000;margin-right:.35mm}.write{flex:1;border-bottom:.6pt solid #000;height:5mm}
.stats{display:grid;grid-template-columns:repeat(3,1fr);font-size:8pt;border-top:.4pt solid #999;border-bottom:.4pt solid #999;padding:.7mm 0;margin:.6mm 0 1mm}.missing{font-style:italic}.cond+.hp{border-top:0}.cond{display:flex;gap:1.5mm;align-items:flex-end;font-size:7.5pt;padding-bottom:.9mm;break-inside:avoid}
</style></head><body>${body.join('')}</body></html>`;
}
