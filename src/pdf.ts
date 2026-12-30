import { PAPER } from './sheet.ts';
declare const require: (id: string) => unknown;
interface PrintWindow { loadFile(p: string): Promise<void>; destroy(): void; webContents: { printToPDF(o: object): Promise<Uint8Array> } }
interface Remote { BrowserWindow: new (o: object) => PrintWindow }
interface Fs { mkdtemp(p: string): Promise<string>; writeFile(p: string, d: string): Promise<void>; unlink(p: string): Promise<void>; rmdir(p: string): Promise<void> }

/** Prints the page in a hidden window that runs no scripts and loads nothing from the network. */
export async function htmlToPdf(html: string, paper: keyof typeof PAPER): Promise<ArrayBuffer> {
  const { BrowserWindow } = require('@electron/remote') as Remote;
  const fs = require('fs/promises') as Fs, os = require('os') as { tmpdir(): string }, path = require('path') as { join(...p: string[]): string };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'encounter-sheet-'));
  const page = path.join(dir, 'sheet.html');
  const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, javascript: false } });
  try {
    await fs.writeFile(page, html);
    await win.loadFile(page);
    const out = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, pageSize: { width: PAPER[paper].width / 25.4, height: PAPER[paper].height / 25.4 } });
    return new Uint8Array(out).slice().buffer;
  } finally {
    win.destroy();
    await fs.unlink(page).catch(() => undefined);
    await fs.rmdir(dir).catch(() => undefined);
  }
}
