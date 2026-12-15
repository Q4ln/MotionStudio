import { existsSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
export const base = 'https://ms.hotuns.me';
export function fileFor(url) {
  const file = resolve('dist', '.' + decodeURIComponent(new URL(url, base).pathname));
  if (!file.startsWith(resolve('dist') + sep) && file !== resolve('dist')) throw Error(file);
  return existsSync(file) && statSync(file).isDirectory() ? resolve(file, 'index.html') : file;
}
export async function staticSite(page) {
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    const path = fileFor(url);
    if (!existsSync(path)) return route.fulfill({ status: 404, body: 'Missing ' + url.pathname });
    await route.fulfill({ path });
  });
}
