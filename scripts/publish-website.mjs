import { readFile } from 'node:fs/promises';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { createSealosClient } from './release-sealos.mjs';

const releaseBase = new URL((await readFile(new URL('../src-tauri/sealos-release-url.txt', import.meta.url), 'utf8')).trim());
const bucket = releaseBase.pathname.split('/')[1];
const publicRoot = new URL('/' + bucket + '/', releaseBase);
const accessKeyId = process.env.SEALOS_ACCESS_KEY_ID;
const secretAccessKey = process.env.SEALOS_SECRET_ACCESS_KEY;
const checkOnly = process.argv.includes('--check');
if (!checkOnly && (!accessKeyId || !secretAccessKey)) throw new Error('Set SEALOS_ACCESS_KEY_ID and SEALOS_SECRET_ACCESS_KEY.');

const client = checkOnly ? null : createSealosClient({ accessKeyId, secretAccessKey });
const pdf = 'MotionStudio-Guide-zh-CN.pdf';
const guide = (await readFile(new URL('../docs/guide/index.html', import.meta.url), 'utf8'))
  .replace('../../output/pdf/' + pdf, './' + pdf);
const images = new Set([...guide.matchAll(/src="(images\/[\w-]+\.png)"/g)].map(match => match[1]));
if (!images.size || !guide.includes('href="./' + pdf + '"')) throw new Error('Missing guide assets.');

// Bundle the guide in the homepage. The template defers loading all screenshots
// until a visitor actually opens the guide. Retain the standalone page for old URLs.
const readText = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [home, guideCss, guideJs] = await Promise.all([
  readText('website/index.html'), readText('docs/guide/guide.css'), readText('docs/guide/guide.js'),
]);
const body = guide.match(/<body>([\s\S]+?)<\/body>/)?.[1];
const styles = guide.match(/<style>([\s\S]+?)<\/style>/)?.[1];
const title = guide.match(/<title>([^"<]+)<\/title>/)?.[1];
if (!body || !styles || !title || !home.includes('<!-- guide-view -->') || !home.includes('href="#guide"') || /<\/script/i.test(guideJs)) {
  throw new Error('Cannot embed the interactive guide');
}
const embedded = body.replaceAll('src="images/', 'src="./guide/images/')
  .replace('href="./' + pdf + '"', 'href="./guide/' + pdf + '"');
const homepage = home.replace('<!-- guide-view -->', () =>
  `<template id="guide-view" data-title="${title}"><style>${styles}\n${guideCss}</style>${embedded}</template>
  <script>${guideJs}</script>`);

// Publish only referenced assets. Resolve all local files before writing any public object.
const sources = [
  ['icon.svg', 'image/svg+xml'],
  ['style.css', 'text/css; charset=utf-8'],
  ['site.js', 'text/javascript; charset=utf-8'],
  ...Array.from(images, name => ['guide/' + name, 'image/png', 'docs/guide/' + name]),
  ['guide/' + pdf, 'application/pdf', 'output/pdf/' + pdf],
  ['guide/guide.css', 'text/css; charset=utf-8', 'docs/guide/guide.css'],
  ['guide/guide.js', 'text/javascript; charset=utf-8', 'docs/guide/guide.js'],
  ['guide/index.html', 'text/html; charset=utf-8', Buffer.from(guide)],
  ['index.html', 'text/html; charset=utf-8', Buffer.from(homepage)],
];

const files = await Promise.all(sources.map(async ([name, type, source = 'website/' + name]) => {
  const raw = Buffer.isBuffer(source) ? source : await readFile(new URL('../' + source, import.meta.url));
  const bytes = type.startsWith('text/') ? Buffer.from(raw.toString('utf8').replaceAll('\r\n', '\n')) : raw;
  return [name, type, bytes];
}));

try {
  // Make the entry page visible only after its dependencies are publicly readable.
  for (const [name, contentType, bytes] of files) {
    if (client) await client.send(new PutObjectCommand({
      Bucket: bucket, Key: name, Body: bytes, ContentType: contentType,
      CacheControl: 'no-cache', ContentDisposition: 'inline',
    }));
    const response = await fetch(new URL(name, publicRoot), {cache: 'no-store', signal: AbortSignal.timeout(30000)});
    const validHeaders = response.headers.get('content-type')?.split(';')[0] === contentType.split(';')[0] &&
      response.headers.get('content-disposition')?.split(';')[0] === 'inline';
    if (!response.ok || !validHeaders || !bytes.equals(Buffer.from(await response.arrayBuffer()))) {
      throw new Error('Published website file differs from the source: ' + name);
    }
    console.log('Verified website file: ' + name);
  }
} finally {
  client?.destroy();
}
