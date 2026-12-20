#!/usr/bin/env node
const storefront = (process.argv[2] ?? 'gb').toLowerCase();
const UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';
const TEST_ALBUM = '1440833098';
const TOKEN_RE = /"(ey[\w-]+\.[\w-]+\.[\w-]+)"/g;

async function text(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

function payload(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

async function works(token) {
  const res = await fetch(`https://api.music.apple.com/v1/catalog/${storefront}/albums/${TEST_ALBUM}`, {
    headers: { Authorization: `Bearer ${token}`, Origin: 'https://music.apple.com', 'User-Agent': UA },
    signal: AbortSignal.timeout(20_000),
  });
  return res.status;
}

const page = await text(`https://music.apple.com/${storefront}/browse`);
const scripts = [...new Set(page.match(/\/assets\/index[^"']*\.js/g) ?? [])];
if (!scripts.length) throw new Error("Couldn't find Apple Music's index script on the page. The page layout may have changed.");

const candidates = new Set();
for (const path of scripts) {
  for (const m of (await text(`https://music.apple.com${path}`)).matchAll(TOKEN_RE)) candidates.add(m[1]);
}
if (!candidates.size) throw new Error('No tokens found in the script. The page layout may have changed.');

for (const token of candidates) {
  const p = payload(token);
  const status = await works(token);
  console.error(`  ${p.iss ?? 'unknown issuer'}: HTTP ${status}`);
  if (status === 200) {
    const expires = p.exp ? new Date(p.exp * 1000).toISOString().slice(0, 10) : 'unknown';
    console.error(`\nWorking token (expires ${expires}). Put it in application.yml under plugins.lavasrc.applemusic.mediaAPIToken:\n`);
    console.log(token);
    process.exit(0);
  }
}
console.error('\nNone of the tokens worked. Apple may have changed something; try again later or use the DevTools steps in the README.');
process.exit(1);
