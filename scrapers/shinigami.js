#!/usr/bin/env node
/**
 * Shinigami Scraper — Node.js (s2.shinigami.mx)
 * Scraper & downloader manga via API internal situsnya (api.shinigami.io/v1)
 * — tanpa auth, tanpa dependency (native fetch, Node 18+).
 *
 * Perintah:
 *   node shinigami_dl.js search "demon emperor"        # cari manga
 *   node shinigami_dl.js chapters <judul|id>           # daftar semua chapter
 *   node shinigami_dl.js download <judul|id> 1-10      # download range chapter
 *   node shinigami_dl.js download <judul|id> 951 latest# chapter tertentu
 *   node shinigami_dl.js download <judul|id>           # download SEMUA
 *
 * Opsi:
 *   --out <dir>    folder output (default ./manga)
 *   --no-cbz       jangan bikin .cbz
 *   --latest       shortcut: download chapter terbaru saja
 *
 * Output: ./manga/<Judul>/c<num>/ berisi halaman .jpg + file .cbz
 * siap dibaca di Tachiyomi/CDisplay. Hasil ke-log ke shinigami_results.json.
 *
 * Note: support pembuat asli kalau suka karyanya.
 * Creator: Ran-Dev
 */

const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

const API = "https://api.shinigami.io/v1";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const HEADERS = { "User-Agent": UA, Referer: "https://s2.shinigami.mx/" };

async function apiGet(endpoint, params = {}) {
  const url = new URL(API + endpoint);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} di ${endpoint}`);
  const j = await res.json();
  if (j.retcode !== 0) throw new Error(`API error ${endpoint}: ${j.message}`);
  return j;
}

const clean = (s) => String(s).replace(/[\\/:*?"<>|]/g, "_").slice(0, 80).trim();

// ---------------- pencarian & detail ----------------

async function search(query) {
  const j = await apiGet("/manga/list", { q: query });
  return j.data || [];
}

async function getDetail(mangaId) {
  const j = await apiGet(`/manga/detail/${mangaId}`);
  return j.data;
}

async function listChapters(mangaId, maxItems = 3000) {
  const out = [];
  let cursor = null;
  while (out.length < maxItems) {
    const params = { limit: 50 };
    if (cursor) params.cursor = cursor;
    const j = await apiGet(`/chapter/${mangaId}/list`, params);
    out.push(...(j.data || []));
    const meta = j.meta || {};
    if (!meta.has_next || !meta.next_cursor) break;
    cursor = meta.next_cursor;
  }
  return out;
}

// ---------------- download ----------------

async function chapterPages(chapterId) {
  const j = await apiGet(`/chapter/detail/${chapterId}`);
  const d = j.data;
  const base = d.base_url.replace(/\/+$/, "");
  const dir = "/" + d.chapter.path.replace(/^\/+|\/+$/g, "");
  return d.chapter.data.map((name) => `${base}${dir}/${name}`);
}

async function downloadPage(url, dest) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path.basename(url)}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
  return (await fs.promises.stat(dest)).size;
}

async function downloadChapter(mangaDir, ch, opts = {}) {
  const cnum = ch.chapter_number ?? ch.chapter_title ?? ch.chapter_id.slice(0, 8);
  const cbz = path.join(mangaDir, `c${cnum}.cbz`);
  const cdir = path.join(mangaDir, `c${cnum}`);
  if (!opts.noCbz && fs.existsSync(cbz)) {
    console.log(`    [skip] c${cnum} sudah ada`);
    return { chapter: cnum, status: "skip" };
  }
  const pages = await chapterPages(ch.chapter_id);
  fs.mkdirSync(cdir, { recursive: true });
  console.log(`    c${cnum}: ${pages.length} halaman`);
  let total = 0;
  const CONCURRENCY = 6;
  let idx = 0;
  async function worker() {
    while (idx < pages.length) {
      const i = idx++;
      total += await downloadPage(pages[i], path.join(cdir, `${String(i + 1).padStart(3, "0")}.jpg`));
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (!opts.noCbz) {
    try {
      makeCbz(cbz, cdir);
    } catch (e) {
      console.log(`    [!] CBZ gagal: ${e.message}, halaman tetap tersimpan di ${cdir}`);
    }
  }
  return { chapter: cnum, pages: pages.length, bytes: total, status: "ok" };
}

// Minimal ZIP writer (STORE, no compression) — dependency-free CBZ
function makeCbz(zipPath, dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const data = fs.readFileSync(path.join(dir, f));
    const name = Buffer.from(f);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x5482, 12); // dos time/date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, name, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(0, 6); cen.writeUInt16LE(0, 8); cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x5482, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cen, name]));
    offset += 30 + name.length + data.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(zipPath, Buffer.concat([...chunks, cenBuf, end]));
  return files.length;
}

async function resolveTarget(target) {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(target)) return getDetail(target);
  const res = await search(target);
  if (!res.length) throw new Error(`Manga '${target}' tidak ditemukan`);
  const exact = res.find((r) => r.title.toLowerCase() === target.toLowerCase());
  const pick = exact || res[0];
  if (!exact) {
    console.log("[*] Judul tidak persis sama, pakai hasil teratas:");
    console.log(`    -> ${pick.title}`);
  }
  return getDetail(pick.manga_id);
}

// ---------------- CLI ----------------

async function main() {
  const args = process.argv.slice(2);
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out") flags.out = args[++i];
    else if (args[i] === "--no-cbz") flags.noCbz = true;
    else if (args[i] === "--latest") flags.latest = true;
    else positional.push(args[i]);
  }
  const [cmd, target, ...rest] = positional;
  if (!cmd || !["search", "chapters", "download"].includes(cmd)) {
    console.log(
      "Pakai:\n" +
        '  node shinigami_dl.js search "judul"\n' +
        "  node shinigami_dl.js chapters <judul|id>\n" +
        "  node shinigami_dl.js download <judul|id> [ch1 ch2 1-10|latest]\n" +
        "  Opsi: --out <dir>  --no-cbz  --latest"
    );
    process.exit(1);
  }

  if (cmd === "search") {
    const res = await search(target || "");
    if (!res.length) return console.log("[!] Tidak ada hasil");
    for (const [i, r] of res.slice(0, 10).entries()) {
      const tax = r.taxonomy || {};
      const genres = (tax.Genre || []).map((g) => g.name).slice(0, 4).join(", ");
      const typ = (tax.Type || []).map((g) => g.name).join(", ");
      console.log(`  ${i + 1}. ${r.title}  [${typ || r.status}] ch.${r.latest_chapter_number} | ${genres}`);
      console.log(`     id: ${r.manga_id}`);
    }
  } else if (cmd === "chapters") {
    const detail = await resolveTarget(target);
    console.log(`${detail.title} — total ${detail.total_chapters} chapter\n`);
    for (const c of await listChapters(detail.manga_id)) {
      console.log(`  c${c.chapter_number}  (${c.release_date.slice(0, 10)})  id: ${c.chapter_id}`);
    }
  } else if (cmd === "download") {
    const detail = await resolveTarget(target);
    const mangaDir = path.join(flags.out || "manga", clean(detail.title));
    fs.mkdirSync(mangaDir, { recursive: true });
    console.log(`[*] ${detail.title} -> ${mangaDir}`);
    const all = await listChapters(detail.manga_id);
    let wanted;
    if (flags.latest || rest.includes("latest")) {
      wanted = [all.reduce((a, b) => (b.chapter_number > a.chapter_number ? b : a))];
    } else if (rest.length === 0) {
      wanted = all;
    } else {
      const nums = new Set();
      for (const spec of rest) {
        if (spec.includes("-")) {
          const [a, b] = spec.split("-").map(Number);
          for (let n = a; n <= b; n++) nums.add(n);
        } else nums.add(Number(spec));
      }
      wanted = all.filter((c) => nums.has(Number(c.chapter_number)));
    }
    if (!wanted.length) throw new Error("Chapter tidak ketemu");
    console.log(`[*] ${wanted.length} chapter untuk di-download`);
    const results = [];
    for (const c of wanted) {
      try {
        results.push(await downloadChapter(mangaDir, c, flags));
        await new Promise((r) => setTimeout(r, 400));
      } catch (e) {
        console.log(`    [!] c${c.chapter_number} gagal: ${e.message}`);
        results.push({ chapter: c.chapter_number, status: "gagal", err: e.message });
      }
    }
    fs.writeFileSync("shinigami_results.json", JSON.stringify(results, null, 2));
    const ok = results.filter((r) => r.status === "ok").length;
    console.log(`\nSelesai: ${ok}/${wanted.length} chapter -> ${mangaDir}`);
  }
}

main().catch((e) => {
  console.error(`[!] ${e.message}`);
  process.exit(1);
});
