/** Scraper Animekompi — anime terbaru, search, detail + episode */
const { getHtml, clean } = require('./util');

// Domain bisa berubah (vip/zip/org) — override dengan env ANIMEKOMPI_BASE
const BASE = process.env.ANIMEKOMPI_BASE || 'https://animekompi.vip';

/** Anime terbaru di homepage */
async function latest() {
  const $ = await getHtml(BASE);
  const items = [];
  $('.listupd .bs, .listupd .bsx, article.bs').each((_, el) => {
    const card = $(el);
    const a = card.find('a').first();
    const title = clean(card.find('.tt, h2, .title').first().text());
    const thumb = card.find('img').attr('src') || card.find('img').attr('data-src') || '';
    if (title) items.push({ title, thumb, endpoint: a.attr('href') || '' });
  });
  return items;
}

/** Cari anime */
async function search(q) {
  const $ = await getHtml(`${BASE}/?s=${encodeURIComponent(q)}`);
  const items = [];
  $('.listupd .bs, .listupd .bsx').each((_, el) => {
    const card = $(el);
    const a = card.find('a').first();
    items.push({
      title: clean(card.find('.tt, h2').first().text()),
      thumb: card.find('img').attr('src') || '',
      endpoint: a.attr('href') || '',
    });
  });
  return items;
}

/** Detail anime + daftar episode. endpoint: full URL atau path */
async function detail(endpoint) {
  const url = endpoint.startsWith('http') ? endpoint : BASE + endpoint;
  const $ = await getHtml(url);
  const episodes = [];
  $('.eplister ul li, .eplister li').each((_, el) => {
    const a = $(el).find('a').first();
    episodes.push({
      ep: clean($(el).find('.epl-num').text()) || clean(a.find('.epl-num').text()),
      title: clean($(el).find('.epl-title').text() || a.attr('title') || ''),
      endpoint: a.attr('href') || '',
    });
  });
  const genres = [];
  $('.genxed a, .genre-info a').each((_, el) => genres.push(clean($(el).text())));
  return {
    title: clean($('.entry-title, h1.entry-title').first().text()),
    thumb: $('.thumb img, .poster img').first().attr('src') || '',
    synopsis: clean($('.entry-content p, .synopsis p').first().text()),
    genres,
    episodes,
  };
}

/** Server streaming dari halaman episode (iframe/post) */
async function servers(episodeEndpoint) {
  const url = episodeEndpoint.startsWith('http') ? episodeEndpoint : BASE + episodeEndpoint;
  const $ = await getHtml(url);
  const list = [];
  $('.server-item, .megavid iframe, iframe[src*="embed"], iframe[src*="blogger"]').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src') || '';
    if (src) list.push({ name: clean($(el).text()) || 'default', url: src });
  });
  return list;
}

module.exports = { latest, search, detail, servers };
