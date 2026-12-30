import { App, FileSystemAdapter, MarkdownView, Modal, Notice, Plugin, PluginSettingTab, Setting, SuggestModal, TFile, normalizePath, parseYaml, requestUrl } from 'obsidian';
import { findBlocks, parseEncounter, type Block, type Combatant } from './encounter.ts';
import { readMonster, type Monster } from './monster.ts';
import { DEFAULT_LAYOUT, renderFights, type Fight, type Group, type Layout, type SheetOptions } from './sheet.ts';
import { BUY_URL, PRODUCT_ID, checkDue, checkLicense } from './license.ts';
import { htmlToPdf } from './pdf.ts';

type Raw = Record<string, unknown>;
interface StatblocksApi { hasCreature(name: string): boolean; getCreatureFromBestiary(name: string): Raw | null }
interface Settings extends SheetOptions { layout: Layout; licenseKey: string; full: boolean; checked: number }
interface Source { file: TFile; block: Block }
const DEFAULTS: Settings = { paper: 'A4', blankRows: 5, textSize: 8.5, layout: DEFAULT_LAYOUT, licenseKey: '', full: false, checked: 0 };

const postForm = async (url: string, body: string) => {
  const r = await requestUrl({ url, method: 'POST', contentType: 'application/x-www-form-urlencoded', body, throw: false });
  return { status: r.status, json: r.json as unknown };
};

export default class EncounterSheetPlugin extends Plugin {
  settings: Settings = { ...DEFAULTS, layout: { ...DEFAULT_LAYOUT } };

  async onload() {
    const saved = (await this.loadData()) as Partial<Settings> | null;
    this.settings = { ...DEFAULTS, ...saved, layout: { ...DEFAULT_LAYOUT, ...saved?.layout } };
    this.addSettingTab(new SheetSettings(this.app, this));
    this.app.workspace.onLayoutReady(() => void this.recheck());
    this.addCommand({
      id: 'print-encounter', name: 'Print an encounter from this note',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file) return false;
        if (!checking) void this.start(file);
        return true;
      },
    });
    this.addCommand({
      id: 'print-all-encounters', name: 'Print several encounters as one file',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file || !(this.settings.full || PRODUCT_ID)) return false;
        if (!checking) void this.startSeveral(file);
        return true;
      },
    });
  }

  /** About once a week, asks again whether the key is still good, so a refunded key stops working. Without an answer nothing changes. */
  private async recheck() {
    const s = this.settings;
    if (!s.full || !checkDue(s.checked, Date.now())) return;
    const key = s.licenseKey, result = await checkLicense(key, PRODUCT_ID, postForm);
    if (result === 'offline' || s.licenseKey !== key) return;
    if (result === 'ok') s.checked = Date.now();
    else { s.full = false; new Notice('Encounter Sheet: your license key is no longer valid, so the full version is off. You can still print single encounters.', 15000); }
    await this.saveData(s);
  }

  private async startSeveral(file: TFile) {
    void this.recheck();
    if (!this.settings.full) { new Notice('Printing several encounters as one file is part of the full version. See the settings of this plugin.'); return; }
    const sources = await this.sources(file);
    if (!sources.length) { new Notice('No encounters found in this note or the notes it links to.'); return; }
    const own = sources.some(s => s.file === file);
    const items = sources.map(s => ({ source: s, title: parseEncounter(s.block, s.file.basename, parseYaml).title, on: !own || s.file === file }));
    new PickSeveral(this.app, items, chosen => void this.print(file, chosen, `${file.basename} (all encounters)`).catch(failed)).open();
  }

  /** The encounters in a note, then those in the notes it links to, in the order they appear. */
  private async sources(file: TFile): Promise<Source[]> {
    const cache = this.app.metadataCache.getFileCache(file);
    const links = [...(cache?.links ?? []), ...(cache?.embeds ?? [])].sort((a, b) => a.position.start.offset - b.position.start.offset);
    const files = new Set([file]);
    for (const l of links) { const f = this.app.metadataCache.getFirstLinkpathDest(l.link.split('#')[0] ?? '', file.path); if (f?.extension === 'md') files.add(f); }
    const found = await Promise.all([...files].map(async f => findBlocks(await this.app.vault.cachedRead(f)).map(block => ({ file: f, block }))));
    return found.flat();
  }

  private async start(file: TFile) {
    const blocks = findBlocks(await this.app.vault.read(file));
    if (!blocks.length) { new Notice('No encounter found. This note needs an encounter, initiative or encounter-builder block.'); return; }
    const run = (b: Block) => void this.print(file, [{ file, block: b }]).catch(failed);
    if (blocks.length === 1 && blocks[0]) run(blocks[0]);
    else new PickEncounter(this.app, blocks.map(b => ({ block: b, title: parseEncounter(b, file.basename, parseYaml).title })), run).open();
  }

  /** Makes the PDF beside the note and opens it. Returns its path. */
  async print(file: TFile, sources: Source[], name?: string): Promise<string> {
    const fights: Fight[] = [], notes = new Set<string>();
    for (const source of sources) {
      const encounter = parseEncounter(source.block, source.file.basename, parseYaml);
      encounter.warnings.forEach(w => notes.add(w));
      if (!encounter.combatants.length) { notes.add(`${encounter.title}: the encounter is empty.`); continue; }
      const groups: Group[] = [];
      for (const combatant of encounter.combatants) {
        const monster = combatant.player ? null : await this.findMonster(combatant, source.file);
        if (!combatant.player && !monster) notes.add(`${combatant.name}: no stat block found.`);
        groups.push({ combatant, monster });
      }
      fights.push({ title: encounter.title, groups });
    }
    const warnings = [...notes], title = name ?? fights[0]?.title ?? '';
    if (!fights.length) throw new Error(warnings[0] ?? 'the encounter is empty');
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) throw new Error('this needs the desktop app');
    const busy = new Notice(`Making the sheet for “${title}”…`, 0);
    let pdf: ArrayBuffer;
    try { pdf = await htmlToPdf(renderFights(title, fights, this.settings, this.settings.full ? this.settings.layout : DEFAULT_LAYOUT), this.settings.paper); } finally { busy.hide(); }
    const safe = title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'encounter';
    const folder = file.parent && file.parent.path !== '/' ? `${file.parent.path}/` : '';
    const path = normalizePath(`${folder}${safe}${name ? '' : ' (encounter sheet)'}.pdf`);
    await adapter.writeBinary(path, pdf);
    if (warnings.length) new Notice(warnings.join('\n'), 10000);
    // The vault notices a new file a moment after it is written.
    for (let i = 0; i < 20 && !this.app.vault.getFileByPath(path); i++) await sleep(100);
    const made = this.app.vault.getFileByPath(path);
    if (made) await this.app.workspace.getLeaf('tab').openFile(made);
    else new Notice(`Saved ${path}`);
    return path;
  }

  private async findMonster(c: Combatant, from: TFile): Promise<Monster | null> {
    const wanted = c.link ?? c.name;
    const note = this.app.metadataCache.getFirstLinkpathDest(wanted, from.path);
    const fromNote = note ? await this.creatureInNote(note) : null;
    const raw = fromNote ?? this.bestiary(wanted) ?? this.bestiary(c.name);
    return raw ? readMonster(raw, c.name) : null;
  }

  private bestiary(name: string): Raw | null {
    const api = (window as unknown as { FantasyStatblocks?: StatblocksApi }).FantasyStatblocks;
    try { return api?.hasCreature(name) ? api.getCreatureFromBestiary(name) : null; } catch { return null; }
  }

  private async creatureInNote(note: TFile): Promise<Raw | null> {
    const body = /^\s*(`{3,}|~{3,})\s*statblock\s*\r?\n([\s\S]*?)^\s*\1\s*$/m.exec(await this.app.vault.cachedRead(note))?.[2];
    const front = this.app.metadataCache.getFileCache(note)?.frontmatter;
    let raw: Raw | null = null;
    if (body) try { const y: unknown = parseYaml(body); if (y && typeof y === 'object') raw = y as Raw; } catch { /* fall through to the frontmatter */ }
    if (front && (front.statblock || front.stats || front.hp)) raw = { ...front, ...raw };
    if (!raw) return null;
    // `monster:` and `extends:` borrow the rest from the bestiary.
    const base = [raw.monster, raw.creature, raw.extends].flat().find((x): x is string => typeof x === 'string');
    return { ...(base ? this.bestiary(base) : null), name: note.basename, ...raw };
  }
}

const failed = (e: unknown) => { console.error('Encounter Sheet', e); new Notice(`Could not make the PDF: ${e instanceof Error ? e.message : String(e)}`); };

class PickSeveral extends Modal {
  constructor(app: App, private items: { source: Source; title: string; on: boolean }[], private done: (s: Source[]) => void) { super(app); }
  onOpen() {
    this.setTitle('Which encounters?');
    for (const i of this.items) new Setting(this.contentEl).setName(i.title).setDesc(i.source.file.basename).addToggle(t => t.setValue(i.on).onChange(v => { i.on = v; }));
    new Setting(this.contentEl).addButton(b => b.setButtonText('Print').setCta().onClick(() => {
      const chosen = this.items.filter(i => i.on).map(i => i.source);
      if (!chosen.length) { new Notice('Choose at least one encounter.'); return; }
      this.close();
      this.done(chosen);
    }));
  }
  onClose() { this.contentEl.empty(); }
}

class PickEncounter extends SuggestModal<{ block: Block; title: string }> {
  constructor(app: App, private items: { block: Block; title: string }[], private done: (b: Block) => void) { super(app); this.setPlaceholder('Which encounter?'); }
  getSuggestions(q: string) { return this.items.filter(i => i.title.toLowerCase().includes(q.toLowerCase())); }
  renderSuggestion(i: { block: Block; title: string }, el: HTMLElement) { el.createDiv({ text: i.title }); el.createEl('small', { text: `Line ${i.block.line + 1}` }); }
  onChooseSuggestion(i: { block: Block }) { this.done(i.block); }
}

class SheetSettings extends PluginSettingTab {
  constructor(app: App, private plugin: EncounterSheetPlugin) { super(app, plugin); }
  display() {
    const s = this.plugin.settings, save = () => this.plugin.saveData(s);
    this.containerEl.empty();
    new Setting(this.containerEl).setName('Paper').addDropdown(d => d.addOptions({ A4: 'A4', Letter: 'US Letter' }).setValue(s.paper).onChange(async v => { s.paper = v === 'Letter' ? 'Letter' : 'A4'; await save(); }));
    new Setting(this.containerEl).setName('Player rows').setDesc('Rows to write player characters in. Players named in the encounter use these first.').addSlider(d => d.setLimits(0, 10, 1).setValue(s.blankRows).onChange(async v => { s.blankRows = v; await save(); }));
    new Setting(this.containerEl).setName('Text size').addSlider(d => d.setLimits(7, 11, 0.5).setValue(s.textSize).onChange(async v => { s.textSize = v; await save(); }));
    if (s.full) this.layout(s.layout, save);
    if (s.full || PRODUCT_ID) this.license(s, save);
  }

  private layout(l: Layout, save: () => Promise<void>) {
    const el = this.containerEl;
    new Setting(el).setName('Layout').setHeading();
    new Setting(el).setName('Columns').addDropdown(d => d.addOptions({ 1: '1', 2: '2', 3: '3' }).setValue(String(l.columns)).onChange(async v => { l.columns = v === '1' ? 1 : v === '3' ? 3 : 2; await save(); }));
    new Setting(el).setName('Stat blocks').setDesc('At the back, a creature that appears in several encounters is printed once.').addDropdown(d => d.addOptions({ each: 'With each encounter', back: 'Once, at the back' }).setValue(l.statBlocks).onChange(async v => { l.statBlocks = v === 'back' ? 'back' : 'each'; await save(); }));
    new Setting(el).setName('Start each encounter on a new page').addToggle(t => t.setValue(l.newPage).onChange(async v => { l.newPage = v; await save(); }));
    new Setting(el).setName('Hit points').addDropdown(d => d.addOptions({ boxes: 'Boxes to tick', line: 'A line to write on' }).setValue(l.hp).onChange(async v => { l.hp = v === 'line' ? 'line' : 'boxes'; await save(); }));
    new Setting(el).setName('Line for conditions').setDesc('Under the hit points of every creature.').addToggle(t => t.setValue(l.conditions).onChange(async v => { l.conditions = v; await save(); }));
    new Setting(el).setName('Ability scores').addToggle(t => t.setValue(l.abilities).onChange(async v => { l.abilities = v; await save(); }));
    new Setting(el).setName('Round boxes').addSlider(d => d.setLimits(0, 20, 1).setValue(l.rounds).onChange(async v => { l.rounds = v; await save(); }));
  }

  private license(s: Settings, save: () => Promise<void>) {
    const el = this.containerEl;
    new Setting(el).setName('Full version').setHeading();
    if (s.full) { new Setting(el).setName('The full version is on').setDesc('Your license key works on all your own computers.').addButton(b => b.setButtonText('Remove key').onClick(async () => { s.full = false; s.licenseKey = ''; await save(); this.display(); })); return; }
    const about = new Setting(el).setName('Several encounters in one file, and your own layout').setDesc('One payment. The key is checked with gumroad.com when you unlock and about once a week; nothing else is sent.');
    if (BUY_URL) about.addButton(b => b.setButtonText('Buy').onClick(() => { window.open(BUY_URL); }));
    let key = s.licenseKey;
    new Setting(el).setName('License key').addText(t => t.setValue(key).onChange(v => { key = v; })).addButton(b => b.setButtonText('Unlock').setCta().onClick(async () => {
      b.setDisabled(true);
      const result = await checkLicense(key, PRODUCT_ID, postForm);
      b.setDisabled(false);
      if (result === 'ok') { s.full = true; s.licenseKey = key.trim(); s.checked = Date.now(); await save(); this.display(); new Notice('Thank you. The full version is on.'); }
      else new Notice(result === 'offline' ? 'Could not reach gumroad.com. Try again later.' : 'That key was not accepted. Check that it is copied in full.');
    }));
  }
}
