# Encounter Sheet

Print a fight from your Obsidian note: one sheet with the turn order, a numbered row of hit point boxes for every creature, and each stat block once.

Put the cursor in a note with an encounter and run **Print an encounter from this note**. The PDF is saved beside the note and opens. If the note has several encounters, you pick one.

## It reads the encounters you already have

| Block | Written by |
| --- | --- |
| `encounter` | Initiative Tracker |
| `initiative` | Quick Initiative |
| `encounter-builder` | Encounter Builder |

You do not need those plugins installed to print.

````
```initiative
Aria player hp 31 ac 16
3x [[Goblin]]
[[Bugbear]]
```
````

Stat blocks come from the linked note (a `statblock` block or its properties), or from the Fantasy Statblocks bestiary if you have that plugin. A creature with no stat block still gets its hit point row. No monsters are included with this plugin.

## Free and full version

Printing one encounter at a time is free, stat blocks included. Some features need a paid license key:

- Print several encounters as one file, from the note and the notes it links to.
- Your own layout: one to three columns, stat blocks at the back (each creature once), hit point boxes or a line, a line for conditions, ability scores, round boxes.

The key costs 6 US dollars, one payment, on [Gumroad](https://lazydino.gumroad.com/l/tmqlfa). Paste it under **Full version** in the plugin settings.

## Good to know

- Average hit points are used. Up to 80 hit points are drawn as boxes; above that you get a line to write on.
- Up to 40 copies of one creature are printed.
- Settings: A4 or US Letter, rows for players, text size.
- Desktop only.
- Network use: the free version uses none. With a license key, the plugin sends the key and the product ID to gumroad.com when you click **Unlock** and about once a week after that, to check that the key is still valid. If you are offline, the full version stays on. There is no telemetry.
- While printing, the page is written to your system's temporary folder and removed afterwards.

Encounter Sheet is not affiliated with Obsidian or with any game publisher.

MIT License
