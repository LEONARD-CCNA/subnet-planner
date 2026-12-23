/** Packs everything into one page, dist/index.html, that also works opened straight from a disk or a USB stick. */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const { outputFiles } = await build({ entryPoints: ['src/app.ts'], bundle: true, minify: true, write: false, format: 'iife', target: 'es2022', charset: 'utf8' });
const script = outputFiles[0]!.text.replaceAll('</script', '<\\/script');
const page = readFileSync('src/index.html', 'utf8')
  .replace('/* style */', () => readFileSync('src/style.css', 'utf8'))
  .replace('/* script */', () => script);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', page);
console.log(`dist/index.html, ${Math.round(page.length / 1024)} KB`);
