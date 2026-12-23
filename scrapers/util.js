/** Util umum: fetch HTML + helper parsing */
const cheerio = require('cheerio');

const UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';

async function getHtml(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`);
  return cheerio.load(await res.text());
}

function clean(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/** "Rp 2.000" -> 2000 */
function toInt(text) {
  const n = String(text || '').replace(/[^\d]/g, '');
  return n ? parseInt(n, 10) : 0;
}

module.exports = { getHtml, clean, toInt, UA };
