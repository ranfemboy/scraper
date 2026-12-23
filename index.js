/**
 * Ran Scraper — kumpulan scraper anime/manga (Node.js + cheerio)
 *
 * Modul:
 *   komiku.js     -> manhwa/manga terbaru, populer, search, detail
 *   animekompi.js -> anime terbaru, search, detail + episode
 *
 * Semua fungsi async dan mengembalikan objek/array JSON biasa.
 * Untuk edukasi & pengembangan pribadi — hormati ToS situs sumber.
 */
module.exports = {
  komiku: require('./scrapers/komiku'),
  animekompi: require('./scrapers/animekompi'),
};
