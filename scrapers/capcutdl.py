#!/usr/bin/env python3
"""
CapCut Downloader — Python, dari link apapun.
Support: template-detail/<id>, template/<id>, templates/<id>, short link /t/<code>,
dan link dengan slug title. Tanpa watermark (ambil video HD sumber template).

Pakai (butuh `pip install requests`, sisanya stdlib):
    python capcut_dl.py <url>                  # info + download
    python capcut_dl.py <url1> <url2> ...      # banyak link sekaligus
    python capcut_dl.py <url> -o output.mp4    # nama file kustom
    python capcut_dl.py <url> --info           # info doang, nggak download

Cara kerja:
1. Link pendek /t/<code> di-resolve via redirect.
2. Template ID diambil dari URL.
3. Halaman template-detail di-fetch, data JSON-nya (RENDER_DATA /
   window._ROUTER_DATA) diparse.
4. URL video dicari rekursif di JSON (key: video_urls / play_addr / url_list /
   videoUrl / download_url / playUrl dll), urutan kualitas terbaik dulu.
"""

import argparse
import json
import re
import sys
import urllib.parse
from pathlib import Path

try:
    import requests
except ImportError:
    sys.exit("Butuh requests: pip install requests")

HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.capcut.com/",
}

ID_RE = re.compile(r'(\d{15,25})')
# key JSON kandidat URL video (urut prioritas)
VIDEO_KEYS = ("video_urls", "videoUrl", "video_url", "playUrl", "play_url",
              "download_url", "downloadUrl", "play_addr", "playAddr")
# key yang isinya cover/ thumbnail (di-skip biar nggak salah ambil)
COVER_KEYS = ("cover", "thumbnail", "poster", "image", "avatar", "music",
              "audio", "sound", "bgm", "snippet")


def resolve_url(url: str) -> str:
    """Resolve short link /t/<code> dan strip redirect/track param."""
    if "/t/" not in url and "/template" in url:
        return url
    try:
        r = requests.head(url, headers=HEADERS, allow_redirects=True, timeout=30)
        return r.url
    except requests.RequestException:
        # fallback: GET (kadang HEAD ditolak)
        r = requests.get(url, headers=HEADERS, allow_redirects=True, timeout=30)
        return r.url


def extract_template_id(url: str):
    m = ID_RE.search(url)
    return m.group(1) if m else None


def fetch_page(template_id: str) -> str:
    url = f"https://www.capcut.com/template-detail/{template_id}"
    r = requests.get(url, headers=HEADERS, timeout=30)
    r.raise_for_status()
    return r.text


def find_json_blocks(html: str) -> list:
    """Ambil semua blok JSON dari RENDER_DATA & window._ROUTER_DATA."""
    blocks = []
    m = re.search(r'<script id="RENDER_DATA"[^>]*>(.*?)</script>', html, re.S)
    if m:
        try:
            blocks.append(json.loads(urllib.parse.unquote(m.group(1))))
        except Exception:
            pass
    m = re.search(r'window\._ROUTER_DATA\s*=\s*(\{.*?\})\s*</script>', html, re.S)
    if m:
        try:
            blocks.append(json.loads(m.group(1)))
        except Exception:
            pass
    m = re.search(r'<script[^>]*id="__MODERN_ROUTER_DATA__"[^>]*>(.*?)</script>', html, re.S)
    if m:
        try:
            blocks.append(json.loads(m.group(1)))
        except Exception:
            pass
    return blocks


def looks_like_video_url(u: str) -> bool:
    if not isinstance(u, str):
        return False
    if u.startswith("//"):
        u = "https:" + u
    return (u.startswith("http") and
            re.search(r'\.(mp4|mov|webm)(\?|$)|video|video_vod|capcutvod|tiktokcdn|bytecdn',
                      u, re.IGNORECASE) is not None)


def looks_like_cover(u: str) -> bool:
    return re.search(r'\.(jpg|jpeg|png|webp|heic)(\?|$)', u, re.I) is not None


def walk(node, path_key="", found=None):
    """Rekursif cari URL video di JSON; return list (priority, url)."""
    if found is None:
        found = []
    if isinstance(node, dict):
        for k, v in node.items():
            kl = str(k).lower()
            if isinstance(v, str) and looks_like_video_url(v) and not looks_like_cover(v):
                prio = 0
                for i, vk in enumerate(VIDEO_KEYS):
                    if vk.lower() in kl:
                        prio = i
                        break
                found.append((prio, len(path_key), v))
            elif any(c in kl for c in COVER_KEYS) and not any(vk.lower() in kl for vk in VIDEO_KEYS):
                continue  # skip cabang cover/music
            else:
                walk(v, path_key + "/" + str(k), found)
    elif isinstance(node, list):
        for item in node:
            walk(item, path_key, found)
    return found


def pick_best_url(found):
    if not found:
        return None
    found.sort(key=lambda x: (x[0], x[1]))
    u = found[0][2]
    return ("https:" + u) if u.startswith("//") else u


def parse_template(html: str, template_id: str) -> dict:
    info = {"template_id": template_id, "title": "Unknown", "author": "Unknown",
            "duration": None, "video_url": None}
    for blob in find_json_blocks(html):
        # Data utama biasanya di loaderData.$.templateDetail (format terbaru)
        main = blob.get("loaderData", {}).get("$", {}).get("templateDetail", {}) \
            if isinstance(blob, dict) else {}
        if isinstance(main, dict) and main.get("videoUrl"):
            info["video_url"] = main["videoUrl"]
            info["title"] = main.get("title") or info["title"]
            author = main.get("author") or {}
            info["author"] = author.get("name") or info["author"]
            dur = main.get("templateDuration") or main.get("duration")
            if dur:
                info["duration"] = float(dur) / 1000.0 if float(dur) > 3600 else float(dur)
            info["stats"] = {"play": main.get("playAmount"),
                             "like": main.get("likeAmount"),
                             "usage": main.get("usageAmount")}
            break
        # fallback: cari rekursif di seluruh JSON
        found = walk(blob)
        url = pick_best_url(found)
        if url and not info["video_url"]:
            info["video_url"] = url
        text = json.dumps(blob, ensure_ascii=False)
        m = re.search(r'"(?:templateName|title)"\s*:\s*"([^"]{1,120})"', text)
        if m and info["title"] == "Unknown" and not re.search(r'[\\/"<>]', m.group(1)):
            info["title"] = m.group(1)
        m = re.search(r'"(?:nickname|nickname_str|author_name|authorName|username)"\s*:\s*"([^"]{1,80})"', text)
        if m and info["author"] == "Unknown":
            info["author"] = m.group(1)
        m = re.search(r'"(?:templateDuration|duration)"\s*:\s*([\d.]+)', text)
        if m and info["duration"] is None:
            info["duration"] = float(m.group(1))
        if info["video_url"]:
            break
    return info


def download(url: str, out_path: Path):
    with requests.get(url, headers={**HEADERS, "Referer": "https://www.capcut.com/"},
                      stream=True, timeout=120) as r:
        r.raise_for_status()
        total = int(r.headers.get("content-length", 0))
        done = 0
        with open(out_path, "wb") as f:
            for chunk in r.iter_content(chunk_size=1 << 16):
                f.write(chunk)
                done += len(chunk)
                if total:
                    pct = done * 100 // total
                    sys.stdout.write(f"\r    {pct:3d}%  {done/1e6:.1f}/{total/1e6:.1f} MB")
                    sys.stdout.flush()
        print()
    return out_path, done


def process(raw_url: str, out: str = None, info_only=False) -> dict:
    print(f"[*] Resolve: {raw_url}")
    url = resolve_url(raw_url)
    tid = extract_template_id(url)
    if not tid:
        print(f"[!] Gagal: template ID tidak ketemu di URL (pastikan link template CapCut)")
        return {"url": raw_url, "status": "gagal", "error": "template ID tidak ketemu di URL"}
    print(f"[*] Template ID: {tid}")
    html = fetch_page(tid)
    info = parse_template(html, tid)
    info["url"] = raw_url
    if not info["video_url"]:
        info["status"] = "gagal"
        info["error"] = "URL video tidak ketemu (template private/kehapus/blokir region?)"
        return info
    info["status"] = "ok"
    print(f"    Judul   : {info['title']}")
    print(f"    Author  : {info['author']}")
    if info["duration"]:
        print(f"    Durasi  : {info['duration']:.1f}s")
    print(f"    Video   : {info['video_url'][:100]}...")
    if info_only:
        return info
    safe = re.sub(r'[^\w\- ]', '_', info["title"])[:60].strip() or tid
    out_path = Path(out) if out else Path(f"{safe}_{tid}.mp4")
    print(f"[*] Downloading -> {out_path}")
    path, size = download(info["video_url"], out_path)
    info["saved"] = str(path)
    info["size"] = size
    print(f"[+] Selesai: {path} ({size/1e6:.1f} MB)")
    return info


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="CapCut Downloader")
    ap.add_argument("urls", nargs="+", help="link CapCut (template / short link / id)")
    ap.add_argument("-o", "--output", help="nama file output (1 link saja)")
    ap.add_argument("--info", action="store_true", help="info doang tanpa download")
    args = ap.parse_args()

    results = []
    for i, u in enumerate(args.urls):
        try:
            results.append(process(u, out=args.output if len(args.urls) == 1 else None,
                                   info_only=args.info))
        except Exception as e:
            results.append({"url": u, "status": "gagal", "error": str(e)})
            print(f"[!] Error: {e}")
    Path("capcut_results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2))
    print("\nHasil disimpan ke capcut_results.json")
