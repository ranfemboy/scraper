#!/usr/bin/env node
/**
 * Anichin Scraper — Node.js (anichin.moe), tanpa dependency (Node 18+).
 *
 * Situs ini di-protect Cloudflare Turnstile. Dari IP datacenter/guest pasti 403.
 * Cara pakai dari PC lo (IP rumah lewat CF dengan mudah):
 *
 *   1. Buka https://anichin.moe/ di browser (Chrome), pastiin udah masuk halaman normal.
 *   2. Ambil cookie: F12 > Application > Cookies > https://anichin.moe >
 *      copy nilai `cf_clearance`.
 *   3. Jalanin (UA HARUS sama persis dengan UA browser lo — cek di
 *      console: navigator.userAgent):
 *
 *   node anichin_dl.js search "solo leveling" --cookie "cf_clearance=xxx|csrftoken=yyy" --ua "Mozilla/5.0 ..."
 *   node anichin_dl.js video <link-episode>  --cookie "..." --ua "..."
 *   node anichin_dl.js get   <link-episode>  --out anime    (download file video)
 *
 * Opsi: --cookie "cf_clearance=...; csrftoken=..."   (cookie dari browser lo)
 *       --ua "user agent persis dari browser lo"
 *       --out <dir>  (folder download, default ./anichin)
 *       --limit N    (maks jumlah link video yang dikumpul, default 20)
 * Creator: Ran-Dev
 */

const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

const BASE = "https://anichin.moe";
const UA_DEFAULT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function parseArgs(argv) {
  const o = { limit: 20, out: "anichin" };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--cookie") o.cookie = argv[++i];
    else if (argv[i] === "--ua") o.ua = argv[++i];
    else if (argv[i] === "--out") o.out = argv[++i];
    else if (argv[i] === "--file") o.file = argv[++i];
    else if (argv[i] === "--limit") o.limit = parseInt(argv[++i], 10) || 20;
    else if (!o.cmd) o.cmd = argv[i];
    else if (!o.query) o.query = argv[i];
  }
  return o;
}

async function getPage(url, opts) {
  const headers = {
    "User-Agent": opts.ua,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "id-ID,id;q=0.9,en;q=0.8",
    Referer: BASE + "/",
  };
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await fetch(url, { headers, redirect: "follow" });
  const body = await res.text();
  if (res.status === 403 || /Just a moment|Attention Required/.test(body.slice(0, 2000))) {
    throw new Error(
      `Cloudflare ngeblok (${res.status}). Fix:\n` +
        `  1. Buka ${url} di browser lo\n` +
        `  2. F12 > Application > Cookies > https://anichin.moe > copy 'cf_clearance'\n` +
        `  3. Jalankan ulang dengan --cookie "cf_clearance=NILAI itu" dan --ua sesuai UA browser lo`
    );
  }
  return body;
}

// ---------------- search ----------------

async function search(query, opts) {
  const html = opts.file
    ? require("fs").readFileSync(opts.file, "utf8")
    : await getPage(`${BASE}/?s=${encodeURIComponent(query)}`, opts);
  if (/Tidak ditemukan|No results|Nothing Found/i.test(html)) {
    console.log("[i] Situs bilang hasilnya kosong untuk query ini — coba kata kunci lebih umum (mis. tanpa tanda hubung).");
  }
  const seen = new Set();
  const items = [];

  // pola 0: item .bsx theme Animestream — <a href="URL"><div class="limit">...<div class="tt">TITLE
  const re3 = /<div class="bsx"><a[^>]+href=["']([^"']+)["'][\s\S]{0,300}?<div class="tt">([^<]+)</g;
  let m3;
  while ((m3 = re3.exec(html)) && items.length < 30) {
    const url = m3[1].startsWith("http") ? m3[1] : BASE + m3[1];
    const title = m3[2].replace(/\s+/g, " ").trim();
    if (seen.has(url) || !title) continue;
    seen.add(url);
    items.push({ title, url });
  }
  // pola 1: <a href title="..."> — hasil search WP theme
  const re2 = /<a[^>]+href=["']((?:https:\/\/anichin\.moe)?\/[^"']+)["'][^>]*title=["']([^"']+)["']/g;
  let m2;
  while ((m2 = re2.exec(html)) && items.length < 30) {
    const url = m2[1].startsWith("http") ? m2[1] : BASE + m2[1];
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ title: m2[2].replace(/\s+/g, " ").trim(), url });
  }
  // pola 2: link /anime/ atau /series/ langsung
  const re = /<a[^>]+href=["']((?:https:\/\/anichin\.moe)?\/(?:anime|series|nonton|episode)\/[^"']+)["'][^>]*>([\s\S]{0,150}?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && items.length < 30) {
    const url = m[1].startsWith("http") ? m[1] : BASE + m[1];
    let title = m[2].replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    if (seen.has(url) || !title) continue;
    seen.add(url);
    items.push({ title, url });
  }
  return items;
}

// ---------------- ambil link video dari halaman episode ----------------

async function extractVideos(episodeUrl, opts) {
  const html = opts.file
    ? require("fs").readFileSync(opts.file, "utf8")
    : await getPage(episodeUrl, opts);
  const found = new Set();
  const out = [];

  // 1) iframe player (megacloud/megaplay/dll)
  const iframeRe = /<iframe[^>]+src=["']([^"']+)["']/gi;
  let m;
  while ((m = iframeRe.exec(html))) {
    const u = m[1];
    if (/player|embed|stream|video|iframe/i.test(u) && !found.has(u)) {
      found.add(u);
      out.push({ kind: "iframe", url: u, label: "iframe" });
    }
  }

  // 2) direct stream di script/attr (mp4/m3u8)
  const direct = /https?:\/\/[^"'\\\s]+?\.(?:mp4|m3u8)[^"'\\\s]*/gi;
  let d;
  while ((d = direct.exec(html))) {
    const u = d[0];
    if (!found.has(u)) {
      found.add(u);
      out.push({ kind: "direct", url: u, label: u.includes(".m3u8") ? "hls" : "mp4" });
    }
  }

  // 3) player ajax: theme anichin sering load player via ajax pake post id
  const postId = (html.match(/post_id["']?\s*[:=]\s*["']?(\d+)/i) || [])[1];
  if (postId) {
    // coba ajax theme (umum di theme Anichin/AnimePlay: ts_acp / player ajax)
    try {
      const res = await fetch(`${BASE}/wp-admin/admin-ajax.php`, {
        method: "POST",
        headers: {
          "User-Agent": opts.ua,
          "Content-Type": "application/x-www-form-urlencoded",
          referer: episodeUrl,
          ...(opts.cookie ? { cookie: opts.cookie } : {}),
        },
        body: new URLSearchParams({ action: "rqi_apdx", post: postId }),
      });
      if (res.ok) {
        const t = await res.text();
        const iframeRe = /(?:src|data-src)="(https?:\/\/[^"]+\/(?:embed|streaming|player)[^"]*)"/gi;
        let x;
        while ((x = iframeRe.exec(t))) {
          if (!found.has(x[1])) {
            found.add(x[1]);
            out.push({ kind: "iframe", url: x[1], label: "ajax-player" });
          }
        }
      }
    } catch { /* server ajax beda-beda, abaikan kalau gagal */ }
  }

  // 4) semua iframe apapun (last resort)
  if (!out.length) {
    const all = /<iframe[^>]+src=["'](https?:\/\/[^"']+)["']/gi;
    let x;
    while ((x = all.exec(html))) {
      if (!found.has(x[1])) {
        found.add(x[1]);
        out.push({ kind: "iframe", url: x[1], label: "iframe" });
      }
    }
  }
  return out;
}

// ---------------- download ----------------

async function download(url, dest, opts) {
  const res = await fetch(url, { headers: { "User-Agent": opts.ua, referer: BASE + "/" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
  return (await fs.promises.stat(dest)).size;
}

// ---------------- mode interaktif (buat orang awam) ----------------

async function ask(rl, q) {
  process.stdout.write(q);
  if (rl.queue.length) return Promise.resolve(rl.queue.shift());
  if (rl.eof) return Promise.resolve(null);
  return new Promise((res) => {
    rl.once("line", (l) => {
      const i = rl.queue.indexOf(l);
      if (i >= 0) rl.queue.splice(i, 1);
      res(l);
    });
  });
}

async function listEpisodes(animeUrl, opts) {
  const html = opts.file
    ? require("fs").readFileSync(opts.file, "utf8")
    : await getPage(animeUrl, opts);
  const seen = new Set();
  const eps = [];
  const re = /<a[^>]+href=["']([^"']*?-episode-([a-z0-9-]+)[^"']*?)["'][^>]*(?:title=["']([^"']+)["'])?/gi;
  let m;
  while ((m = re.exec(html))) {
    const url = m[1].startsWith("http") ? m[1] : BASE + m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const num = m[2].replace(/-subtitle.*$/i, "").replace(/-/g, ".");
    eps.push({ num, url, title: (m[3] || "").replace(/\s+/g, " ").trim() });
  }
  // urutkan dari episode terbaru
  eps.sort((a, b) => parseFloat(b.num) - parseFloat(a.num));
  return eps;
}

async function interactive(opts) {
  const readline = await import("node:readline");
  const rl = readline.createInterface({ input: process.stdin });
  rl.queue = [];
  rl.eof = false;
  rl.on("line", (l) => rl.queue.push(l));
  rl.on("close", () => { rl.eof = true; });
  console.log("");
  console.log("  ╔═══════════════════════════════════════╗");
  console.log("  ║   📺  ANICHIN DOWNLOADER  📺          ║");
  console.log("  ║   Cari donghua, ambil link video      ║");
  console.log("  ╚═══════════════════════════════════════╝");
  console.log("");
  try {
    while (true) {
      const q = await ask(rl, "🎬 Mau nonton apa? (ketik judul, atau 'q' buat keluar): ");
      if (!q || q.toLowerCase() === "q") break;

      let items;
      try {
        items = await search(q, opts);
      } catch (e) {
        console.log("\n❌ " + e.message + "\n");
        continue;
      }
      if (!items.length) {
        console.log("😢 Gak nemu. Coba kata kunci lain (lebih pendek, tanpa tanda hubung).\n");
        continue;
      }
      console.log(`\n✅ Dapet ${items.length} hasil:\n`);
      items.slice(0, 15).forEach((it, i) => console.log(`   ${i + 1}. ${it.title}`));
      console.log("");

      const pick = await ask(rl, "👉 Pilih nomor (1-" + Math.min(items.length, 15) + "): ");
      const idx = parseInt(pick, 10) - 1;
      if (!(idx >= 0 && idx < Math.min(items.length, 15))) {
        console.log("❌ Nomornya gak valid.\n");
        continue;
      }
      const chosen = items[idx];
      console.log("\n⏳ Buka: " + chosen.title + "\n");

      let target = chosen.url;
      let videos = [];

      if (/\/anime\/|\/series\//.test(chosen.url)) {
        // halaman series → tampilin daftar episode
        const eps = await listEpisodes(chosen.url, opts);
        if (!eps.length) {
          console.log("😢 Gak ada daftar episode di halaman itu.\n");
          continue;
        }
        console.log(`📚 Ada ${eps.length} episode (terbaru duluan):\n`);
        eps.slice(0, 20).forEach((ep, i) =>
          console.log(`   ${i + 1}. Episode ${ep.num}`)
        );
        console.log("");
        const epPick = await ask(rl, `👉 Pilih episode (1-${Math.min(eps.length, 20)}, atau nomor episode langsung mis. 669): `);
        let ep = null;
        const n = parseFloat(epPick);
        if (n) ep = eps.find((e) => parseFloat(e.num) === n);
        if (!ep) {
          const i2 = parseInt(epPick, 10) - 1;
          if (i2 >= 0 && i2 < Math.min(eps.length, 20)) ep = eps[i2];
        }
        if (!ep) {
          console.log("❌ Gak valid.\n");
          continue;
        }
        console.log("\n⏳ Ambil link video episode " + ep.num + "...\n");
        target = ep.url;
      } else {
        console.log("⏳ Ambil link video...\n");
      }

      videos = await extractVideos(target, opts);
      if (!videos.length) {
        console.log("😢 Gak ada link video ketemu di halaman itu.\n");
        continue;
      }
      const direct = videos.filter((v) => v.kind === "direct");
      const players = videos.filter((v) => v.kind !== "direct");

      if (direct.length) {
        console.log("🎉 LINK VIDEO SIAP:\n");
        direct.slice(0, 5).forEach((v, i) =>
          console.log(`   ▶️  Link ${i + 1}: ${v.url}\n`)
        );
        console.log("   ℹ️  Buka link di browser / copy ke downloader buat nonton.\n");
      }
      if (players.length) {
        console.log("🖥️  LINK PLAYER (buka di browser, video-nya main di situ):\n");
        players.slice(0, 5).forEach((v, i) =>
          console.log(`   ${i + 1}. ${v.url}\n`)
        );
      }
      fs.writeFileSync("hasil_anichin.json", JSON.stringify({ judul: chosen.title, halaman: target, videos }, null, 2));
      console.log("💾 Semua link tersimpan di file: hasil_anichin.json\n");
    }
    console.log("👋 Dadah!");
  } finally {
    rl.close();
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!o.cmd) return interactive(o);
  if (!["search", "video", "get"].includes(o.cmd) || !o.query) {
    console.log(
      "Pakai gampangnya:\n" +
        "  node anichin_dl.js          ← mode app, tinggal jawab pertanyaan\n" +
        "\n" +
        "Mode jagoan:\n" +
        "  node anichin_dl.js search \"judul\" --file html.html\n" +
        "  node anichin_dl.js video <link> --file html.html\n" +
        "Opsi: --cookie \"...\" --ua \"UA browser lo\" --out dir --limit N --file html.html"
    );
    process.exit(1);
  }

  if (!o.file && !o.cookie) {
    console.log(
      "[!] Perhatian: tanpa cookie cf_clearance kemungkinan besar Cloudflare ngeblok.\n" +
        "    Buka anichin.moe di browser > F12 > Application > Cookies > cf_clearance,\n" +
        "    lalu --cookie \"cf_clearance=...\" --ua \"UA browser lo\"."
    );
  }

  if (o.cmd === "search") {
    const items = await search(o.query, o);
    if (!items.length) return console.log("[!] Gak ada hasil");
    console.log(`[+] ${items.length} hasil:`);
    items.forEach((it, i) => console.log(`  ${i + 1}. ${it.title}\n     ${it.url}`));
  } else {
    console.log("[*] Ambil video dari:", o.query);
    const videos = await extractVideos(o.query, o);
    if (!videos.length) {
      console.log("[!] Gak ada link video ketemu. Kirimin gue isi halaman episodena biar gue bedah player-nya.");
    } else {
      console.log(`[+] ${videos.length} link ketemu:`);
      for (const [i, v] of videos.entries()) {
        console.log(`  ${i + 1}. [${v.kind}] ${v.url.slice(0, 120)}`);
      }
      fs.writeFileSync("anichin_videos.json", JSON.stringify({ page: o.query, videos }, null, 2));
      console.log("\nDetail: anichin_results.json");
    }
  }
}

main().catch((e) => { console.error(`[!] ${e.message}`); process.exit(1); });
