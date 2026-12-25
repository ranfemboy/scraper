#!/usr/bin/env node
/**
 * Pinterest Scraper — Node.js (id.pinterest.com), tanpa dependency (Node 18+).
 *
 * Perintah:
 *   node pinterest_dl.js search "haimiya"            # tampilkan daftar foto
 *   node pinterest_dl.js get "haimiya"               # download foto (default 16)
 *   node pinterest_dl.js get "haimiya" --limit 50    # download lebih banyak
 *   node pinterest_dl.js get <link-profil-atau-pin>  # langsung dari link
 *   Opsi: --limit N (default 16), --out <dir>
 *
 * Fallback chain:
 *   1. Guest API BaseSearchResource (jalan kalau Pinterest gak blokir guest)
 *   2. UserPinsResource — kalau query = username/profil Pinterest
 *      (pagination via bookmarks, bisa ratusan foto)
 *   3. Kalau query = link pin -> PinResource
 *
 * Output: ./<out>/<query>/ berisi foto kualitas orig + meta.json.
 * Creator: Ran-dev
 */

const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BASE = "https://id.pinterest.com";

async function resourceApi(endpoint, options, sourceUrl, handler) {
  const url = BASE + endpoint +
    "?source_url=" + encodeURIComponent(sourceUrl) +
    "&data=" + encodeURIComponent(JSON.stringify({ options, context: {} }));
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      accept: "application/json",
      "x-requested-with": "XMLHttpRequest",
      "x-pinterest-source-url": sourceUrl,
      "x-pinterest-pws-handler": handler || "www/[username].js",
      referer: BASE + "/",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// ---------------- mode 1: guest search API ----------------

async function apiSearch(query, bookmark = null) {
  const options = {
    appliedProductFilters: "---",
    auto_correction_disabled: false,
    query,
    redux_normalize_feed: true,
    rs: "navigate",
    scope: "pins",
    page_size: 25,
    bookmarks: bookmark ? [bookmark] : [],
  };
  const j = await resourceApi("/resource/BaseSearchResource/get/", options,
    `/search/pins/?q=${encodeURIComponent(query)}`, "www/search/[scope].js");
  const data = j.resource_response.data || {};
  const results = Array.isArray(data) ? data : data.results || [];
  const pins = results.filter((x) => x && x.type === "pin" && x.images);
  const bm = (j.resource && j.resource.options && j.resource.options.bookmarks) || [];
  return { pins, bookmark: bm[0] || null };
}

// ---------------- mode 2: profil/username ----------------

async function userPins(username, limit) {
  const pins = [];
  let bookmarks = [];
  for (let round = 0; round < 25 && pins.length < limit; round++) {
    let j;
    try {
      j = await resourceApi("/resource/UserPinsResource/get/",
        { username, page_size: 50, bookmarks }, `/@${username}/`, "www/[username].js");
    } catch (e) {
      if (round === 0) throw e; // username salah / gak ada -> lempar
      break;
    }
    const data = j.resource_response.data;
    if (!Array.isArray(data)) break;
    for (const p of data) {
      if (p && p.type === "pin" && p.images && !pins.some((x) => x.id === p.id)) {
        pins.push(p);
      }
    }
    const bm = (j.resource && j.resource.options && j.resource.options.bookmarks) || [];
    if (!bm.length || bm[0] === "-end-" || !data.length) break;
    bookmarks = bm;
  }
  return pins;
}

// ---------------- mode 3: pin by id ----------------

async function pinById(pinId) {
  const j = await resourceApi("/resource/PinResource/get/", {
    id: pinId,
    field_set_key: "unauth_react_main_pin",
  }, `/pin/${pinId}/`, "www/pin/[id].js");
  const d = j.resource_response.data;
  return d && d.type === "pin" ? [d] : [];
}

const pinIdFromUrl = (u) => (u.match(/pin\/(\d{10,25})/) || [])[1];

// ---------------- helpers ----------------

function dedupe(pins) {
  const seen = new Set();
  return pins.filter((p) => p && p.images && !seen.has(p.id) && seen.add(p.id));
}

function imgOf(pin) {
  const im = pin.images || {};
  for (const k of ["orig", "736x", "474x", "236x"]) {
    if (im[k] && im[k].url) return im[k];
  }
  return Object.values(im)[0] || null;
}

async function downloadImage(url, dest) {
  const res = await fetch(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
  return (await fs.promises.stat(dest)).size;
}

// ---------------- main ----------------

async function main() {
  const args = process.argv.slice(2);
  let action = null, query = null, limit = 16, outDir = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--limit") limit = parseInt(args[++i], 10) || 16;
    else if (args[i] === "--out") outDir = args[++i];
    else if (!action) action = args[i];
    else if (!query) query = args[i];
  }
  if (!action || !["search", "get"].includes(action) || !query) {
    console.log('Pakai: node pinterest_dl.js search|get "query" [--limit N] [--out dir]');
    process.exit(1);
  }

  console.log(`[*] Mencari "${query}"...`);
  let pins = [];

  // 1. guest API search
  try {
    const r = await apiSearch(query);
    pins = dedupe(pins.concat(r.pins));
    console.log(`[*] Guest API search: ${pins.length} pin`);
  } catch (e) {
    console.log(`[!] Guest search API: ${e.message}`);
  }

  // 2. profil/username
  if (pins.length < limit) {
    try {
      const up = await userPins(query, Math.max(limit, 50));
      console.log(`[*] Profil @${query}: ${up.length} pin`);
      pins = dedupe(pins.concat(up));
    } catch (e) {
      console.log(`[!] Profil @${query}: ${e.message}`);
    }
  }

  // 3. link pinterest langsung
  const pid = pinIdFromUrl(query);
  if (pins.length < limit && pid) {
    try {
      pins = dedupe(pins.concat(await pinById(pid)));
      console.log(`[*] Pin ${pid}: OK`);
    } catch (e) {
      console.log(`[!] PinResource: ${e.message}`);
    }
  }

  if (!pins.length) {
    console.log(
      `[!] Tidak ada foto ketemu. Pinterest mematikan search guest di region ini —\n` +
      `    pakai username profil Pinterest (contoh: "haimiya"), link profil,\n` +
      `    atau link pin langsung.`
    );
    process.exit(1);
  }

  const nShow = Math.max(limit, 16);
  console.log(`\n[+] ${pins.length} foto ditemukan:`);
  pins.slice(0, nShow).forEach((p, i) => {
    const im = imgOf(p);
    console.log(`  ${i + 1}. [${p.images.orig ? "orig" : "small"}] ${im.url}`);
  });

  if (action === "get") {
    const dir = outDir || path.join("pinterest", query.replace(/[^\w-]/g, "_"));
    fs.mkdirSync(dir, { recursive: true });
    let done = 0, bytes = 0;
    for (const [i, p] of pins.slice(0, limit).entries()) {
      const im = imgOf(p);
      if (!im) continue;
      const ext = (im.url.match(/\.(jpe?g|png|webp|gif)/i) || [, "jpg"])[1];
      const dest = path.join(dir, `${String(i + 1).padStart(3, "0")}_${p.id.slice(-8)}.${ext}`);
      try {
        bytes += await downloadImage(im.url, dest);
        done++;
        process.stdout.write(`\r    ${done}/${Math.min(limit, pins.length)} foto (${(bytes / 1e6).toFixed(1)} MB)   `);
      } catch (e) {
        console.log(`\n    [!] ${dest}: ${e.message}`);
      }
    }
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({
      query,
      count: done,
      pins: pins.slice(0, limit).map((p) => ({
        id: p.id,
        pin: `https://id.pinterest.com/pin/${p.id}/`,
        image: imgOf(p).url,
        desc: (p.description || p.grid_title || "").slice(0, 120),
      })),
    }, null, 2));
    console.log(`\n[+] Selesai: ${done} foto tersimpan di ${dir} (${(bytes / 1e6).toFixed(1)} MB)`);
  }

  fs.writeFileSync("pinterest_results.json", JSON.stringify(
    { query, total: pins.length, pins: pins.slice(0, 100).map((p) => ({
      id: p.id, pin: `https://id.pinterest.com/pin/${p.id}/`, image: imgOf(p).url,
      desc: (p.description || "").slice(0, 100) })) }, null, 2));
}

main().catch((e) => { console.error(`[!] ${e.message}`); process.exit(1); });
