/** Server Express kecil buat nyoba scraper lewat HTTP */
const express = require('express');
const scraper = require('./index');

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (_, res) =>
  res.json({
    name: 'Ran Scraper',
    endpoints: [
      '/komiku/latest?type=manhwa&page=1',
      '/komiku/populer',
      '/komiku/search?q=naruto',
      '/komiku/detail?endpoint=/manga/xxx',
      '/animekompi/latest',
      '/animekompi/search?q=solo',
      '/animekompi/detail?endpoint=/anime/xxx',
      '/animekompi/servers?endpoint=/episode/xxx',
    ],
  })
);

const wrap = (fn) => async (req, res) => {
  try {
    res.json({ ok: true, data: await fn(req) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
};

app.get('/komiku/latest', wrap((r) => scraper.komiku.latest(r.query.type || 'manhwa', r.query.page || 1)));
app.get('/komiku/populer', wrap(() => scraper.komiku.popular()));
app.get('/komiku/search', wrap((r) => scraper.komiku.search(r.query.q || '')));
app.get('/komiku/detail', wrap((r) => scraper.komiku.detail(r.query.endpoint || '')));
app.get('/animekompi/latest', wrap(() => scraper.animekompi.latest()));
app.get('/animekompi/search', wrap((r) => scraper.animekompi.search(r.query.q || '')));
app.get('/animekompi/detail', wrap((r) => scraper.animekompi.detail(r.query.endpoint || '')));
app.get('/animekompi/servers', wrap((r) => scraper.animekompi.servers(r.query.endpoint || '')));

app.listen(PORT, () => console.log('Ran Scraper jalan di port ' + PORT));
