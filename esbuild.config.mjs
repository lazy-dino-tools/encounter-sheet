import { build } from 'esbuild';
await build({ entryPoints: ['src/main.ts'], bundle: true, format: 'cjs', target: 'es2022', platform: 'browser', external: ['obsidian', 'electron', '@electron/remote', 'fs/promises', 'os', 'path'], outfile: 'main.js', logLevel: 'info' });
