#!/usr/bin/env python3
"""Build the local public-domain Bible datasets used by the Scripture Library.

Usage: python3 scripts/fetch-public-domain-bibles.py

Source files: https://github.com/thiagobodruk/bible (JSON structure is MIT licensed; the text of
each translation keeps its own licence). Only translations that are public domain are included:
  - World English Bible (WEB, American Edition) - public domain
  - King James Version (KJV) - public domain in most countries; Crown copyright applies in the UK
KJV and WEB are public-domain translations on bible-api.com. Check the licence again before
redistribution, and confirm the KJV status for your country.

Output: apps/studio/public/bible/<id>.json
  { "id", "name", "language", "languageCode", "license", "source", "books": [
      { "id": "GEN", "name": "Genesis", "chapters": [[verse, ...], ...] } ] }
"""
import json
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "apps", "studio", "public", "bible")
RAW_BASE = "https://raw.githubusercontent.com/thiagobodruk/bible/master/json/"
SOURCE = "thiagobodruk/bible JSON (structure MIT); text from bible-api.com public-domain editions"

BOOK_IDS = [
    "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH",
    "EZR", "NEH", "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS",
    "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL", "MAT", "MRK", "LUK",
    "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT",
    "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
]

TRANSLATIONS = [
    {"file": "en_web", "id": "web", "name": "World English Bible (American Edition)", "language": "English",
     "languageCode": "en", "license": "Public Domain"},
    {"file": "en_kjv", "id": "kjv", "name": "King James Version", "language": "English",
     "languageCode": "en", "license": "Public Domain (not in the United Kingdom)"},
]


def fetch(file_name: str):
    url = RAW_BASE + file_name + ".json"
    req = urllib.request.Request(url, headers={"User-Agent": "lumacast-studio-data-build"})
    with urllib.request.urlopen(req, timeout=120) as res:
        return json.load(res)


def clean(verse) -> str:
    if isinstance(verse, str):
        return verse.strip()
    if isinstance(verse, dict):
        # Some upstream files use {"verse": "...", "note": ...} objects for a few verses.
        return str(verse.get("verse") or verse.get("text") or "").strip()
    return str(verse).strip()


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    for t in TRANSLATIONS:
        raw = fetch(t["file"])
        if len(raw) != len(BOOK_IDS):
            raise SystemExit(f"{t['file']}: expected {len(BOOK_IDS)} books, found {len(raw)}")
        books = []
        for book_id, src in zip(BOOK_IDS, raw):
            chapters = [[clean(v) for v in chapter] for chapter in src["chapters"]]
            books.append({"id": book_id, "name": src["name"], "chapters": chapters})
        payload = {
            "id": t["id"], "name": t["name"], "language": t["language"], "languageCode": t["languageCode"],
            "license": t["license"], "source": SOURCE, "books": books,
        }
        path = os.path.join(OUT_DIR, t["id"] + ".json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        verses = sum(len(ch) for b in books for ch in b["chapters"])
        print(f"{t['id']}: {len(books)} books, {verses} verses, {os.path.getsize(path) / 1024 / 1024:.2f} MB -> {path}")


if __name__ == "__main__":
    try:
        main()
    except Exception as err:  # noqa: BLE001
        print(f"failed: {err}", file=sys.stderr)
        raise SystemExit(1)
