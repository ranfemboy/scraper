/** Scraper Komiku (komiku.org) — manhwa/manga */
const { getHtml, clean } = require('./util');

const BASE = 'https://komiku.org';

function parseCard($) {
  const items = [];
  // struktur baru: article.ls2 | struktur lama: .bge
  $('article.ls2, .daftar .bge').each((_, el) => {
    const card = $(el);
    const a = card.find('a').first();
    const title = clean(card.find('h3 a, h3').first().text());
    const thumb = card.find('img').attr('data-src') || card.find('img').attr('src') || '';
    const href = a.attr('href') || '';
    if (title) {
      items.push({
        title,
        thumb: thumb.startsWith('http') ? thumb : BASE + thumb,
        endpoint: href.startsWith('http') ? href.replace(BASE, '') : href,
        genre: clean(card.find('.ls2t').first().text()) || undefined,
        chapter: clean(card.find('.ls2l').first().text()) || undefined,
        chapterEndpoint: (card.find('.ls2l').attr('href') || '').replace(BASE, '') || undefined,
      });
    }
  });
  return items;
}

/** Manhwa/manga terbaru. type: manga | manhwa | manhua */
async function latest(type = 'manhwa', page = 1) {
  const tipeMap = { manga: 'manga', manhwa: 'manhwa', manhua: 'manhua' };
  const tipe = tipeMap[type] || 'manhwa';
  const qs = page > 1 ? `&page=${page}` : '';
  const $ = await getHtml(`${BASE}/pustaka/?tipe=${tipe}${qs}`);
  return parseCard($);
}

/**
 * Komik populer.
 * Catatan: endpoint populer.php versi lama sudah 404; memakai halaman utama
 * (yang menampilkan komik paling baru di-update) sebagai fallback.
 */
async function popular() {
  const $ = await getHtml(BASE);
  return parseCard($);
}

/**
 * Cari judul. Situs memfilter via JavaScript (client-side), jadi scraper ini
 * mengambil daftar pustaka lalu memfilter judul di sisi scraper.
 */
async function search(q) {
  const $ = await getHtml(`${BASE}/pustaka/`);
  const needle = String(q || '').toLowerCase();
  return parseCard($).filter((it) => it.title.toLowerCase().includes(needle));
}

/** Detail judul + daftar chapter. endpoint: "/manga/xxx" */
async function detail(endpoint) {
  const $ = await getHtml(`${BASE}${endpoint}`);
  const info = {};
  // tabel info: td/td pasangan di .inftable
  $('.inftable td').each((i, el) => {
    if (i % 2 === 0) {
      const k = clean($(el).text()).toLowerCase();
      const v = clean($(el).next().text());
      if (k && v) info[k] = v;
    }
  });
  const genres = [];
  $('.inftable a[href*="/genre/"], .genre a').each((_, el) => genres.push(clean($(el).text())));
  const chapters = [];
  $('#ChList a, .daftarkomik a').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (href) chapters.push({ chapter: clean($(el).text()), endpoint: href.replace(BASE, '') });
  });
  // chapter awal & terbaru dari tombol linkbutt
  let firstCh, latestCh;
  $('.linkbutt a').each((_, el) => {
    const t = clean($(el).find('span').last().text());
    const href = ($(el).attr('href') || '').replace(BASE, '');
    if (/^awal/i.test(clean($(el).find('span').first().text()))) firstCh = { chapter: t, endpoint: href };
    else if (/^terbaru/i.test(clean($(el).find('span').first().text()))) latestCh = { chapter: t, endpoint: href };
  });
  const thumbEl = $('[itemprop="image"] img, .ims img').first();
  const thumbRaw = thumbEl.attr('src') || thumbEl.attr('data-src') || '';
  return {
    title: clean($('meta[property="og:title"]').attr('content') || $('h1').first().text()),
    thumb: thumbRaw.startsWith('http') ? thumbRaw : BASE + thumbRaw,
    synopsis: clean($('.sinopsis p, .desc p, [itemprop="description"]').first().text()),
    firstChapter: firstCh,
    latestChapter: latestCh,
    ...info,
    genres,
    chapters,
  };
}

module.exports = { latest, popular, search, detail };
