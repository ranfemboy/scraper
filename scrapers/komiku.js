/** Scraper Komiku (komiku.id / api.komiku) — manhwa/manga */
const { getHtml, clean } = require('./util');

const BASE = 'https://komiku.id';

/** Manhwa/manga terbaru. type: manga | manhwa | manhua */
async function latest(type = 'manhwa', page = 1) {
  const $ = await getHtml(`${BASE}/${type === 'manga' ? 'manga' : type}/?page=${page}`);
  const items = [];
  $('.daftar .bge, .listmdl .kdl').each((_, el) => {
    const card = $(el);
    const a = card.find('a').first();
    const title = clean(card.find('h3, .kdl h3').first().text());
    const thumb = card.find('img').attr('src') || card.find('img').attr('data-src') || '';
    const endpoint = a.attr('href') ? a.attr('href').replace(BASE, '') : '';
    if (title) items.push({ title, thumb, endpoint });
  });
  return items;
}

/** Popularitas (populer.php) */
async function popular() {
  const $ = await getHtml(`${BASE}/populer.php`);
  const items = [];
  $('.daftar .bge').each((_, el) => {
    const card = $(el);
    const a = card.find('a').first();
    items.push({
      title: clean(card.find('h3').text()),
      thumb: card.find('img').attr('src') || '',
      rating: clean(card.find('.rating i, .bgei i').first().text()),
      endpoint: a.attr('href') ? a.attr('href').replace(BASE, '') : '',
    });
  });
  return items;
}

/** Cari judul */
async function search(q) {
  const $ = await getHtml(`${BASE}/?s=${encodeURIComponent(q)}`);
  const items = [];
  $('.daftar .bge, .listmdl .kdl').each((_, el) => {
    const card = $(el);
    const a = card.find('a').first();
    items.push({
      title: clean(card.find('h3').first().text()),
      thumb: card.find('img').attr('src') || '',
      endpoint: a.attr('href') ? a.attr('href').replace(BASE, '') : '',
    });
  });
  return items;
}

/** Detail judul + daftar chapter. endpoint: "/manga/xxx" */
async function detail(endpoint) {
  const $ = await getHtml(`${BASE}${endpoint}`);
  const info = {};
  $('.inf .spe span, .inf .spk span').each((_, el) => {
    const t = clean($(el).text());
    if (/^(Judul|Status|Genre|Tipe|Author)/i.test(t)) {
      const [k, ...rest] = t.split(':');
      info[k.toLowerCase()] = clean(rest.join(':'));
    }
  });
  const chapters = [];
  $('.daftarkomik .judulost, #ChList .daftarkomik a').each((_, el) => {
    const a = $(el).find('a').length ? $(el).find('a') : $(el);
    const href = a.attr('href') || '';
    chapters.push({
      chapter: clean(a.find('span.judul, .judul').first().text() || a.text()),
      endpoint: href.replace(BASE, ''),
    });
  });
  return {
    title: clean($('.inf h1, h1.post-title').first().text()),
    thumb: $('.inf img, .ims img').first().attr('src') || '',
    synopsis: clean($('.sinopsis p, .desc p').first().text()),
    ...info,
    chapters,
  };
}

module.exports = { latest, popular, search, detail };
