#!/usr/bin/env python3
"""
Spotify MP3 Installer
Alur: Cari Judul -> match metadata lagu (Spotify -> Deezer) -> ambil audio
      (YouTube Music; kalau kena bot-check -> SoundCloud) -> MP3 192kbps
      dengan tag ID3 (judul, artis, album, cover art).

Note: Spotify itu DRM, file streaming-nya nggak bisa diekstrak langsung.
Jadi audio diambil dari sumber pengganti (YouTube Music / SoundCloud),
metadata & cover art diambil dari Spotify/Deezer biar tag MP3-nya akurat.

Creator : Ran-Dev

Instal:
    pip install yt-dlp requests    (+ ffmpeg di PATH)

Pakai:
    python spotify_dl.py "judul lagu"              # cari & install teratas
    python spotify_dl.py "judul lagu" --pick       # pilih manual dari hasil
    python spotify_dl.py "judul lagu" --source sc  # paksa SoundCloud
    python spotify_dl.py "judul lagu" --out ~/Music
    echo "lagu 1\nlagu 2" | python spotify_dl.py --playlist --quiet
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

import requests

try:
    import yt_dlp
except ImportError:
    sys.exit("Butuh yt-dlp: pip install yt-dlp")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
SPOTIFY_TOKEN_URL = ("https://open.spotify.com/get_access_token"
                     "?reason=transport&productType=web_player")
DEEZER_SEARCH = "https://api.deezer.com/search"


# ---------------- 1. Cari judul: metadata ----------------

def spotify_search(query: str, limit=5):
    """Metadata dari Spotify (token anon web player). Bisa gagal kalau
    Spotify blokir — panggilan ini di-skip begitu aja."""
    try:
        r = requests.get(SPOTIFY_TOKEN_URL, headers={"User-Agent": UA}, timeout=15)
        tok = r.json().get("accessToken")
        if not tok:
            return []
        resp = requests.get("https://api.spotify.com/v1/search",
                            params={"q": query, "type": "track", "limit": limit},
                            headers={"Authorization": f"Bearer {tok}",
                                     "User-Agent": UA}, timeout=15)
        if resp.status_code != 200:
            return []
        return [{
            "title": t["name"],
            "artist": ", ".join(a["name"] for a in t["artists"]),
            "album": t["album"]["name"],
            "duration_s": t["duration_ms"] // 1000,
            "cover": max((im["url"] for im in t["album"]["images"]),
                         default="", key=lambda im: im["width"]),
        } for t in resp.json().get("tracks", {}).get("items", [])]
    except Exception:
        return []


def deezer_search(query: str, limit=5):
    """Metadata dari Deezer (public API, tanpa auth)."""
    try:
        r = requests.get(DEEZER_SEARCH, params={"q": query, "limit": limit},
                         timeout=15)
        return [{
            "title": t["title"],
            "artist": t["artist"]["name"],
            "album": t["album"]["title"],
            "duration_s": t["duration"],
            "cover": t["album"].get("cover_big") or t["album"].get("cover_medium", ""),
        } for t in r.json().get("data", [])]
    except Exception:
        return []


def search_meta(query: str):
    tracks = spotify_search(query)
    src = "spotify"
    if not tracks:
        tracks = deezer_search(query)
        src = "deezer" if tracks else "none"
    return tracks, src


# ---------------- 2. Dapet lagunya: audio stream ----------------

def fetch_audio(query: str, out_dir: Path, source="auto", quiet=True):
    """source: yt (YouTube Music), sc (SoundCloud), auto (yt -> fallback sc)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    searches = {"yt": ["ytsearch1:"], "sc": ["scsearch1:"],
                "auto": ["ytsearch1:", "scsearch1:"]}[source]
    last_err = None
    for prefix in searches:
        opts = {
            "format": "bestaudio[format_id!*=preview]/bestaudio/best",
            "noplaylist": True,
            "quiet": quiet,
            "no_warnings": quiet,
            "outtmpl": str(out_dir / "%(id)s.%(ext)s"),
            "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "mp3",
                                "preferredquality": "192"}],
        }
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(prefix + query, download=True)
                if "entries" in info:
                    info = info["entries"][0]
                mp3 = Path(ydl.prepare_filename(info)).with_suffix(".mp3")
                if mp3.exists() and mp3.stat().st_size > 0:
                    return mp3, info, ("youtube-music" if prefix.startswith("yt")
                                       else "soundcloud")
        except Exception as e:
            last_err = e
            print(f"[!] Sumber {prefix} gagal: {str(e).splitlines()[0][:90]}")
    raise RuntimeError(f"Semua sumber audio gagal. Error terakhir: {last_err}")


# ---------------- 3. Tag MP3 (ID3 + cover) via ffmpeg ----------------

def tag_mp3(path: Path, meta: dict | None):
    if not meta:
        return
    cover = None
    if meta.get("cover"):
        try:
            cover = path.parent / "cover_tmp.jpg"
            cover.write_bytes(requests.get(meta["cover"], timeout=15).content)
        except Exception:
            cover = None
    base = ["-metadata", f'title={meta.get("title", "")}',
            "-metadata", f'artist={meta.get("artist", "")}',
            "-metadata", f'album={meta.get("album", "")}']
    if cover and cover.exists() and cover.stat().st_size > 0:
        cmd = (["ffmpeg", "-y", "-i", str(path), "-i", str(cover),
                "-map", "0:a", "-map", "1:v", "-c:a", "copy", "-c:v", "copy",
                "-disposition:v", "attached_pic"] + base +
               [str(path.parent / (path.stem + "_t.mp3"))])
        subprocess.run(cmd, capture_output=True)
        tagged = path.parent / (path.stem + "_t.mp3")
        if tagged.exists() and tagged.stat().st_size > 0:
            tagged.replace(path)
        cover.unlink(missing_ok=True)
    else:
        tmp = path.with_suffix(".tmp.mp3")
        subprocess.run(["ffmpeg", "-y", "-i", str(path)] + base + [str(tmp)],
                       capture_output=True)
        if tmp.exists() and tmp.stat().st_size > 0:
            tmp.replace(path)


def clean_name(s: str) -> str:
    return re.sub(r'[\\/:*?"<>|]', '_', s)[:100].strip() or "song"


def install_song(query: str, out_dir: Path, source="auto", quiet=False) -> dict:
    print(f"\n[*] Mencari: {query}")
    tracks, src = search_meta(query)
    meta = None
    if tracks:
        meta = tracks[0]
        print(f"[*] Match ({src}): {meta['title']} — {meta['artist']} "
              f"[{meta['album']}] ({meta['duration_s']}s)")
    else:
        print("[!] Metadata nggak ketemu, pakai judul query apa adanya")
    print("[*] Mengambil audio & convert MP3 (192kbps)...")
    mp3, info, used = fetch_audio(query, out_dir, source, quiet)
    print(f"[*] Sumber audio: {used}  ({info.get('duration', '?')}s)")
    tag_mp3(mp3, meta)
    final_name = (f"{clean_name(meta['artist'] + ' - ' + meta['title'])}" if meta
                  else clean_name(info.get("title", query)))
    final = out_dir / f"{final_name}.mp3"
    mp3.replace(final)
    print(f"[+] Sukses: {final}  ({final.stat().st_size/1e6:.1f} MB)")
    return {"query": query, "file": str(final), "source": used,
            "meta": meta, "stream_url": info.get("webpage_url", "")}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Spotify MP3 Installer")
    ap.add_argument("query", nargs="?", help="judul lagu")
    ap.add_argument("--pick", action="store_true", help="pilih manual dari hasil")
    ap.add_argument("--source", choices=["auto", "yt", "sc"], default="auto",
                    help="sumber audio (default: auto = YouTube Music -> SoundCloud)")
    ap.add_argument("--out", default="mp3", help="folder output (default: ./mp3)")
    ap.add_argument("--playlist", action="store_true",
                    help="baca banyak judul dari stdin (1 baris = 1 judul)")
    ap.add_argument("--quiet", action="store_true", help="sembunyikan log yt-dlp")
    args = ap.parse_args()

    out_dir = Path(args.out)
    results = []
    if args.playlist:
        titles = [l.strip() for l in sys.stdin if l.strip()]
        if not titles:
            sys.exit("[!] Stdin kosong — beri judul via echo/pipe")
        for t in titles:
            try:
                results.append(install_song(t, out_dir, args.source, args.quiet))
            except Exception as e:
                print(f"[!] Gagal: {t} -> {e}")
                results.append({"query": t, "file": None, "error": str(e)})
    else:
        if not args.query:
            ap.print_help()
            sys.exit(1)
        results.append(install_song(args.query, out_dir, args.source, args.quiet))

    Path("spotify_dl_results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2))
    ok = sum(1 for r in results if r.get("file"))
    print(f"\nSelesai: {ok}/{len(results)} lagu ter-install di folder '{out_dir}'")
