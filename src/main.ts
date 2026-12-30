import { App, FileSystemAdapter, MarkdownView, Notice, Plugin, PluginSettingTab, Setting, SuggestModal, TFile, normalizePath, parseYaml } from 'obsidian';
import { findBlocks, parseEncounter, type Block, type Combatant } from './encounter.ts';
import { readMonster, type Monster } from './monster.ts';
import { renderSheet, type Group, type SheetOptions } from './sheet.ts';
import { htmlToPdf } from './pdf.ts';

type Raw = Record<string, unknown>;
interface StatblocksApi { hasCreature(name: string): boolean; getCreatureFromBestiary(name: string): Raw | null }
const DEFAULTS: SheetOptions = { paper: 'A4', blankRows: 5, textSize: 8.5 };

export default class EncounterSheetPlugin extends Plugin {
  settings: SheetOptions = { ...DEFAULTS };

  async onload() {
    this.settings = { ...DEFAULTS, ...((await this.loadData()) as Partial<SheetOptions> | null) };
    this.addSettingTab(new SheetSettings(this.app, this));
    this.addCommand({
      id: 'print-encounter', name: 'Print an encounter from this note',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file) return false;
        if (!checking) void this.start(file);
        return true;
      },
    });
  }

  private async start(file: TFile) {
    const blocks = findBlocks(await this.app.vault.read(file));
    if (!blocks.length) { new Notice('No encounter found. This note needs an encounter, initiative or encounter-builder block.'); return; }
    const run = (b: Block) => void this.print(file, b).catch((e: unknown) => { console.error('Encounter Sheet', e); new Notice(`Could not make the PDF: ${e instanceof Error ? e.message : String(e)}`); });
    if (blocks.length === 1 && blocks[0]) run(blocks[0]);
    else new PickEncounter(this.app, blocks.map(b => ({ block: b, title: parseEncounter(b, file.basename, parseYaml).title })), run).open();
  }

  /** Makes the PDF beside the note and opens it. Returns its path. */
  async print(file: TFile, block: Block): Promise<string> {
    const encounter = parseEncounter(block, file.basename, parseYaml);
    const warnings = [...encounter.warnings];
    if (!encounter.combatants.length) throw new Error(warnings[0] ?? 'the encounter is empty');
    const groups: Group[] = [];
    for (const combatant of encounter.combatants) {
      const monster = combatant.player ? null : await this.findMonster(combatant, file);
      if (!combatant.player && !monster) warnings.push(`${combatant.name}: no stat block found.`);
      groups.push({ combatant, monster });
    }
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) throw new Error('this needs the desktop app');
    const busy = new Notice(`Making the sheet for “${encounter.title}”…`, 0);
    let pdf: ArrayBuffer;
    try { pdf = await htmlToPdf(renderSheet(encounter.title, groups, this.settings), this.settings.paper); } finally { busy.hide(); }
    const safe = encounter.title.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'encounter';
    const folder = file.parent && file.parent.path !== '/' ? `${file.parent.path}/` : '';
    const path = normalizePath(`${folder}${safe} (encounter sheet).pdf`);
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
    const front = this.app.metadataCache.getFileCache(note)?.frontmatter as Raw | undefined;
    let raw: Raw | null = null;
    if (body) try { const y: unknown = parseYaml(body); if (y && typeof y === 'object') raw = y as Raw; } catch { /* fall through to the frontmatter */ }
    if (front && (front.statblock || front.stats || front.hp)) raw = { ...front, ...raw };
    if (!raw) return null;
    // `monster:` and `extends:` borrow the rest from the bestiary.
    const base = [raw.monster, raw.creature, raw.extends].flat().find((x): x is string => typeof x === 'string');
    return { ...(base ? this.bestiary(base) : null), name: note.basename, ...raw };
  }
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
  }
}
