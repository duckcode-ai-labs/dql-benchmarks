// Module hooks that let Node load ZLens's TypeScript sources straight from a checkout:
// ZLens imports its own files as "./x.js" while the file on disk is "./x.ts". Node 22.18+
// strips the types itself, so no build is needed. Only relative imports from .ts files
// are rewritten; nothing else is touched.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.endsWith('.ts')) {
    const url = new URL(specifier, context.parentURL);
    if (url.protocol === 'file:' && !existsSync(fileURLToPath(url))) {
      const typescript = new URL(url.href.replace(/\.js$/, '.ts'));
      if (existsSync(fileURLToPath(typescript))) return nextResolve(typescript.href, context);
    }
  }
  return nextResolve(specifier, context);
}
