import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { findBlocks, parseEncounter } from '../src/encounter.ts';
import { readMonster } from '../src/monster.ts';
import { DEFAULT_LAYOUT, inline, packOrder, renderFights, renderSheet } from '../src/sheet.ts';
import { checkDue, checkLicense, type Post } from '../src/license.ts';
const read = (type: string, body: string) => parseEncounter({ type, body, heading: 'Bridge', line: 0 }, 'Note', parse);
const pick = (c: object, ...k: string[]) => Object.fromEntries(k.map(x => [x, (c as Record<string, unknown>)[x]]));

test('finds blocks, skips others and nested fences', () => {
  const b = findBlocks('# One\n```initiative\n2x Wolf\n```\n````md\n```initiative\nno\n```\n````\n## Two [[X|Y]]\n~~~encounter\nname: A\n~~~\n');
  assert.deepEqual(b.map(x => [x.type, x.heading]), [['initiative', 'One'], ['encounter', 'Two Y']]);
});
test('Quick Initiative lines', () => {
  const e = read('initiative', 'round 2\n> Goblin 2 [[Goblin]] init 14 mod +2 hp 5/7 ac 15 (prone, poisoned)\nAria player init 12 hp 31/31 ac 16\n3x [[Monsters/Goblin]]\nWolf hp 11 ac 13 init +2\nparty');
  assert.deepEqual(pick(e.combatants[0]!, 'name', 'link', 'init', 'mod', 'hp', 'ac'), { name: 'Goblin 2', link: 'Goblin', init: 14, mod: 2, hp: 7, ac: '15' });
  assert.equal(e.combatants[1]!.player, true);
  assert.deepEqual(pick(e.combatants[2]!, 'name', 'link', 'count'), { name: 'Goblin', link: 'Monsters/Goblin', count: 3 });
  assert.deepEqual(pick(e.combatants[3]!, 'name', 'mod', 'hp'), { name: 'Wolf', mod: 2, hp: 11 });
  assert.equal(e.combatants.length, 4);
});
test('Encounter Builder lines', () => {
  const e = read('encounter-builder', 'party 4x level 3\n3x Goblin Warrior\nOgre cr 2\n[[Goblin]] x3\nBandit captain xp 450\nAria level 4');
  assert.equal(e.combatants.filter(c => c.player).length, 5);
  assert.deepEqual(e.combatants.filter(c => !c.player).map(c => [c.name, c.count]), [['Goblin Warrior', 3], ['Ogre', 1], ['Goblin', 3], ['Bandit captain', 1]]);
});
test('Initiative Tracker YAML', () => {
  const e = read('encounter', 'name: Gate\nplayers: [Aria]\ncreatures:\n  - 2: "Gate guard, 11, 14, 1"\n  - Ogre\n  - 3: Goblin\n  - 1: {creature: Bell, initiative: 0}\n  - [Hobgoblin, Jim]\n  - 2: [[Wolf]]\n  - 1d4: Bat');
  assert.equal(e.title, 'Gate');
  assert.deepEqual(e.combatants.slice(1).map(c => [c.name, c.count, c.hp, c.ac, c.mod, c.init, c.link]), [
    ['Gate guard', 2, 11, '14', 1, undefined, undefined], ['Ogre', 1, undefined, undefined, undefined, undefined, undefined], ['Goblin', 3, undefined, undefined, undefined, undefined, undefined],
    ['Bell', 1, undefined, undefined, undefined, 0, undefined], ['Jim', 1, undefined, undefined, undefined, undefined, 'Hobgoblin'], ['Wolf', 2, undefined, undefined, undefined, undefined, 'Wolf'], ['Bat', 1, undefined, undefined, undefined, undefined, undefined]]);
  assert.equal(e.warnings.length, 1);
});
test('bad YAML and huge counts are reported, not thrown', () => {
  assert.match(read('encounter', 'creatures: [').warnings[0]!, /not valid YAML/);
  const e = read('initiative', '500x Rat'); assert.equal(e.combatants[0]!.count, 40); assert.equal(e.warnings.length, 1);
});
test('monster fields', () => {
  const m = readMonster({ hp: '59 (7d10 + 21)', stats: [19, 8, 16, 5, 7, 7], ac: 11, saves: [{ dexterity: -1 }], actions: [['Club', 'Hit'], { name: 'Bite', desc: 'x' }], traits: [] }, 'Ogre');
  assert.deepEqual(pick(m, 'name', 'hp', 'hpNote', 'mod', 'ac'), { name: 'Ogre', hp: 59, hpNote: '7d10 + 21', mod: -1, ac: '11' });
  assert.deepEqual(m.sections.map(s => [s.title, s.entries.length]), [['Actions', 2]]);
});
test('markup is escaped and Markdown kept', () => {
  assert.equal(inline('*Hit:* 5 <img src=x> **b** [[Prone|prone]] 2 * 3 * 4'), '<i>Hit:</i> 5 &lt;img src=x&gt; <b>b</b> prone 2 * 3 * 4');
});
test('bullets inside a description start new lines', () => {
  assert.equal(inline('one of these: • Magma.\n• Tremor.\nMore'), 'one of these:<br>• Magma.<br>• Tremor. More');
});
test('one stat block, one numbered hit point row per creature', () => {
  const e = read('initiative', '3x Goblin\nAria player');
  const m = readMonster({ name: 'Goblin', hp: 7, ac: 15, stats: [8, 14, 10, 10, 8, 8] }, 'Goblin');
  const html = renderSheet('A <b>', e.combatants.map(c => ({ combatant: c, monster: c.player ? null : m })), { paper: 'A4', blankRows: 4, textSize: 8.5 });
  assert.equal(html.match(/class="card"/g)!.length, 1);
  assert.equal(html.match(/class="hp"/g)!.length, 3);
  assert.equal(html.match(/<span class="five">|<i><\/i>/g)!.length, 3 * (2 + 7));
  assert.equal(html.match(/<tr>/g)!.length, 1 + 1 + 4);
  assert.ok(html.includes('Goblin 3') && html.includes('A &lt;b&gt;') && html.includes('roll d20 +2'));
});
test("a short card fills the gap before a long one", () => {
  const o = { paper: "A4", blankRows: 5, textSize: 8.5 } as const;
  const g = (name: string, chars: number) => ({ combatant: { name, count: 1, player: false }, monster: readMonster({ name, hp: 10, actions: [{ name: "A", desc: "x".repeat(chars) }] }, name) });
  const all = [g("Short", 200), g("Long", 3500), g("Tiny", 50)];
  assert.deepEqual(packOrder(all, o).map(x => x.combatant.name), ["Short", "Tiny", "Long"]);
  assert.equal(packOrder(all, o).length, all.length);
});
test('several fights: a shared creature is printed once at the back', () => {
  const o = { paper: 'A4', blankRows: 2, textSize: 8.5 } as const;
  const fight = (title: string, body: string) => ({ title, groups: read('initiative', body).combatants.map(c => ({ combatant: c, monster: readMonster({ name: c.name, hp: 7, actions: [{ name: 'Bite', desc: `by ${c.name}` }] }, c.name) })) });
  const fights = [fight('One', '2x Goblin\nOgre'), fight('Two', '3x Goblin')];
  const each = renderFights('Night', fights, o, DEFAULT_LAYOUT), back = renderFights('Night', fights, o, { ...DEFAULT_LAYOUT, statBlocks: 'back', conditions: true, rounds: 0 });
  assert.equal(each.match(/by Goblin/g)!.length, 2);
  assert.equal(back.match(/by Goblin/g)!.length, 1);
  assert.equal(back.match(/class="hp"/g)!.length, 6);
  assert.equal(back.match(/class="cond"/g)!.length, 6);
  assert.equal(back.match(/<article/g)!.length, 3);
  assert.ok(!back.includes('class="rounds"') && each.includes('class="rounds"'));
});
test('license answers', async () => {
  const sent: string[] = [];
  const says = (status: number, json: unknown): Post => (_, body) => { sent.push(body); return Promise.resolve({ status, json }); };
  assert.equal(await checkLicense(' A-B ', 'p==', says(200, { success: true, purchase: { refunded: false } })), 'ok');
  assert.equal(sent[0], 'product_id=p%3D%3D&license_key=A-B&increment_uses_count=false');
  assert.equal(await checkLicense('x', 'p', says(200, { success: true, purchase: { refunded: true } })), 'invalid');
  assert.equal(await checkLicense('x', 'p', says(404, { success: false })), 'invalid');
  assert.equal(await checkLicense('x', 'p', says(503, null)), 'offline');
  assert.equal(await checkLicense('x', 'p', () => Promise.reject(new Error('no network'))), 'offline');
  assert.equal(await checkLicense('', 'p', says(200, { success: true })), 'invalid');
  assert.equal(await checkLicense('x', 'p', says(403, { error: 'blocked' })), 'offline');
  assert.equal(await checkLicense('x', 'p', says(200, null)), 'offline');
  const day = 86400000;
  assert.equal(checkDue(100 * day, 106 * day), false);
  assert.equal(checkDue(100 * day, 107 * day), true);
  assert.equal(checkDue(200 * day, 107 * day), true);
});
