# Ran Scraper 🔍

Scraper anime/manga publik — **Node.js + cheerio**, tanpa dependency berat.

## Isi
- **komiku.js** — manhwa/manga: `latest(type, page)`, `popular()`, `search(q)`, `detail(endpoint)`
- **animekompi.js** — anime: `latest()`, `search(q)`, `detail(endpoint)`, `servers(episodeEndpoint)`

## Instalasi
```bash
npm install
node server.js   # API demo di port 3000
```

## Contoh pakai sebagai module
```js
const scraper = require('./index');

(async () => {
  const list = await scraper.komiku.latest('manhwa');   // manga | manhwa | manhua
  console.log(list);

  const cari = await scraper.animekompi.search('solo leveling');
  console.log(cari);

  const detail = await scraper.animekompi.detail(cari[0].endpoint);
  console.log(detail.episodes);
})();
```

## Contoh via HTTP
```
GET /komiku/latest?type=manhwa
GET /komiku/search?q=naruto
GET /animekompi/latest
GET /animekompi/detail?endpoint=/anime/xxx
```

## Catatan
- Untuk edukasi & pengembangan pribadi. Hormati ToS situs sumber, jangan spam request.
- Struktur HTML situs sumber bisa berubah — selector mungkin perlu disesuaikan.

## Lisensi
MIT — © ranfemboy
