#!/usr/bin/env python3
"""Build a directory batch CSV from OpenStreetMap eateries (ODbL 1.0).

    python3 scripts/fetch_osm_outlets.py                       # query Overpass, write the CSV
    python3 scripts/fetch_osm_outlets.py --snapshot-out pipeline/sources/osm/osm-metro-batch1.snapshot.json
    python3 scripts/fetch_osm_outlets.py --from-snapshot pipeline/sources/osm/osm-metro-batch1.snapshot.json

Then: python3 scripts/pseo_food_pipeline.py --ingest pipeline/raw/directory/osm-metro-batch1.csv --publish-limit 30 --export

What it keeps, per locality (a circle around the locality's OSM place node, optionally clipped to
the locality's OSM boundary box):
  amenity=restaurant|cafe|fast_food with a name and a cuisine tag we can map to
  src/data/directory/cuisines.json, not tagged disused/abandoned/closed, and not addressed to a
  different suburb.
Only OSM's own tags are copied: name, coordinates, address parts, phone, website, opening_hours,
cuisine, diet:vegetarian/vegan and a few yes/no amenities. Nothing is inferred or added: no
prices, ratings, dishes or descriptions. Rows go in as drafts with data_source=openstreetmap.

Licence: OpenStreetMap data is (c) OpenStreetMap contributors and available under the Open
Database License 1.0 (https://www.openstreetmap.org/copyright). The CSV and snapshot are a
Derivative Database under the same licence; the site credits OSM on every page that uses it
and publishes the derived data at /data/openstreetmap-outlets.json.

Standard library only.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
from pseo_food_pipeline import normalize_phone  # noqa: E402  (same rule the ingest applies)

CUISINES_FILE = ROOT / "src" / "data" / "directory" / "cuisines.json"
DEFAULT_OUT = ROOT / "pipeline" / "raw" / "directory" / "osm-metro-batch1.csv"
TEMPLATE = ROOT / "pipeline" / "raw" / "directory" / "_template-outlets.csv"
OVERPASS = "https://overpass-api.de/api/interpreter"
USER_AGENT = "FoodFantasyDirectory/1.0 (+https://foodfantasy.in)"

# Centre = the locality's own OSM place element. radius_km keeps neighbouring areas out
# (e.g. Paharganj from Connaught Place). bbox = the locality's OSM boundary box, where OSM has one.
LOCALITIES: list[dict[str, Any]] = [
    {"key": "lajpat-nagar", "locality": "Lajpat Nagar", "city": "New Delhi", "state": "Delhi",
     "osm": "node/10815131003", "lat": 28.5660924, "lon": 77.2432851, "radius_km": 1.0, "match": ["lajpat"]},
    {"key": "connaught-place", "locality": "Connaught Place", "city": "New Delhi", "state": "Delhi",
     "osm": "node/561299050", "lat": 28.6317695, "lon": 77.2193804, "radius_km": 0.8, "match": ["connaught", "janpath"]},
    {"key": "sector-62", "locality": "Sector 62", "city": "Noida", "state": "Uttar Pradesh",
     "osm": "node/10811810934", "lat": 28.6211447, "lon": 77.3643493, "radius_km": 1.0, "match": ["sector 62"]},
    {"key": "indiranagar", "locality": "Indiranagar", "city": "Bengaluru", "state": "Karnataka",
     "osm": "node/448991617", "boundary": "relation/19883335", "lat": 12.9732913, "lon": 77.6404672, "radius_km": 1.2, "match": ["indiranagar", "indira nagar"],
     "bbox": (12.9684181, 77.6308356, 12.9938145, 77.6567723)},
    {"key": "koramangala", "locality": "Koramangala", "city": "Bengaluru", "state": "Karnataka",
     "osm": "node/429918282", "lat": 12.9357366, "lon": 77.6240810, "radius_km": 1.2, "match": ["koramangala"]},
    {"key": "bandra-west", "locality": "Bandra West", "city": "Mumbai", "state": "Maharashtra",
     "osm": "way/300718053", "boundary": "way/300718053", "lat": 19.0583358, "lon": 72.8302669, "radius_km": 1.2, "match": ["bandra"],
     "bbox": (19.0405971, 72.8182339, 19.0816220, 72.8413455)},
]

AMENITY_TYPE = {"restaurant": "restaurant", "cafe": "cafe", "fast_food": "fast_food"}
CLOSED_KEYS = ("disused", "abandoned", "was:amenity", "disused:amenity", "demolished", "razed", "end_date")
AMENITY_TAGS = {
    "delivery": "delivery", "takeaway": "takeaway", "outdoor_seating": "outdoor_seating", "wheelchair": "wheelchair",
    "air_conditioning": "air_conditioning", "diet:vegetarian": "diet_vegetarian", "diet:vegan": "diet_vegan",
}
AMENITY_VALUES = {"yes", "no", "only", "limited", "separated"}
EXTRA_COLUMNS = ["cuisines_json", "opening_hours", "website", "amenities_json", "retrieved_at"]


def cuisine_map() -> dict[str, str]:
    out: dict[str, str] = {}
    for c in json.loads(CUISINES_FILE.read_text(encoding="utf-8"))["cuisines"]:
        for v in c["osm"]:
            out[v] = c["slug"]
    return out


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(a))


def map_cuisines(raw: str, cmap: dict[str, str]) -> list[str]:
    out: list[str] = []
    for part in re.split(r"[;,]", raw or ""):
        v = re.sub(r"\s+", "_", part.strip().lower())
        slug = cmap.get(v)
        if slug and slug not in out:
            out.append(slug)
    # Specific cuisines first: the first one decides which hub a drip completes first.
    return sorted(out, key=lambda c: c == "indian")


def first_phone(tags: dict[str, str]) -> str | None:
    for k in ("phone", "contact:phone", "contact:mobile"):
        if tags.get(k):
            p = tags[k].split(";")[0].strip()
            digits = re.sub(r"\D", "", p)
            # Placeholder-looking numbers (one digit repeated 6+ times) are left out.
            if re.search(r"(\d)\1{5,}", digits):
                return None
            try:
                normalize_phone(p)
            except ValueError:
                return None  # malformed in OSM: leave it out rather than guess the right digits
            return p
    return None


def website(tags: dict[str, str]) -> str | None:
    w = (tags.get("website") or tags.get("contact:website") or "").split(";")[0].strip()
    return w if re.match(r"^https?://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(/[^\s]*)?$", w) else None


def address(tags: dict[str, str]) -> str | None:
    if tags.get("addr:full"):
        return tags["addr:full"].strip()
    parts = []
    for k in ("addr:unit", "addr:housename", "addr:housenumber", "addr:block", "addr:street", "addr:place", "addr:suburb"):
        v = (tags.get(k) or "").strip()
        if not v:
            continue
        if k == "addr:block":
            v = f"Block {v}" if len(v) <= 3 else v
        if v.lower() not in (p.lower() for p in parts):
            parts.append(v)
    pc = (tags.get("addr:postcode") or "").strip()
    if not parts:
        return None  # a postcode alone is not an address
    return ", ".join(parts) + (f" {pc}" if re.fullmatch(r"\d{6}", pc) else "")


def other_suburb(tags: dict[str, str], loc: dict[str, Any]) -> bool:
    """True when OSM addresses the place to a different named area than the one queried."""
    for k in ("addr:suburb", "addr:full"):
        v = (tags.get(k) or "").lower()
        if v and not any(m in v for m in loc["match"]):
            if k == "addr:full" and not re.search(r"sector|nagar|block|stage|layout|bandra|place", v):
                continue
            return True
    return False


def element_to_row(el: dict[str, Any], loc: dict[str, Any], cmap: dict[str, str], retrieved: str) -> dict[str, Any] | None:
    tags = el.get("tags") or {}
    if tags.get("amenity") not in AMENITY_TYPE or not tags.get("name", "").strip():
        return None
    if any(tags.get(k) for k in CLOSED_KEYS) or tags.get("opening_hours", "").strip().lower() == "closed":
        return None
    lat, lon = el["lat"], el["lon"]
    if haversine_km(loc["lat"], loc["lon"], lat, lon) > loc["radius_km"]:
        return None
    if loc.get("bbox"):
        s, w, n, e = loc["bbox"]
        if not (s <= lat <= n and w <= lon <= e):
            return None
    if other_suburb(tags, loc):
        return None
    cuisines = map_cuisines(tags.get("cuisine", ""), cmap)
    if not cuisines:
        return None
    amenities = {AMENITY_TAGS[k]: tags[k] for k in AMENITY_TAGS if tags.get(k) in AMENITY_VALUES}
    edited = el["timestamp"][:10]
    return {
        "id": f"osm-{el['type']}-{el['id']}",
        "name": tags["name"].strip(),
        "outlet_type": AMENITY_TYPE[tags["amenity"]],
        "city": loc["city"],
        "city_slug": "",
        "locality": loc["locality"],
        "locality_slug": "",
        "state": loc["state"],
        "address": address(tags) or "",
        "lat": f"{lat:.6f}",
        "lng": f"{lon:.6f}",
        "phone": first_phone(tags) or "",
        "price_for_two": "",
        "is_pure_veg": "true" if tags.get("diet:vegetarian") == "only" else "false",
        "rating": "",
        "review_count": "",
        "rating_source": "",
        "must_try_dishes_json": "",
        "tags_json": "",
        "editorial_summary": "",
        "pros_json": "",
        "cons_json": "",
        "faqs_json": "",
        "is_claimed": "false",
        "data_source": "openstreetmap",
        "source_reference": f"https://www.openstreetmap.org/{el['type']}/{el['id']}",
        "verified_at": edited,
        "cuisines_json": json.dumps(cuisines),
        "opening_hours": (tags.get("opening_hours") or "").strip(),
        "website": website(tags) or "",
        "amenities_json": json.dumps(amenities, sort_keys=True) if amenities else "",
        "retrieved_at": retrieved,
    }


# ---------------------------------------------------------------- sources

def overpass_query(loc: dict[str, Any]) -> str:
    r = int(loc["radius_km"] * 1000)
    return (
        f'[out:json][timeout:90];nwr(around:{r},{loc["lat"]},{loc["lon"]})'
        f'["amenity"~"^(restaurant|cafe|fast_food)$"]["name"]["cuisine"];out center meta;'
    )


def fetch_overpass(loc: dict[str, Any], endpoint: str, attempts: int = 5) -> list[dict[str, Any]]:
    data = urllib.parse.urlencode({"data": overpass_query(loc)}).encode()
    delay = 10.0
    for i in range(attempts):
        req = urllib.request.Request(endpoint, data=data, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                payload = json.load(resp)
            break
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as exc:
            if i == attempts - 1:
                raise
            print(f"  {loc['key']}: {exc}; retrying in {delay:.0f}s", file=sys.stderr)
            time.sleep(delay)
            delay *= 2
    out = []
    for el in payload.get("elements", []):
        if el["type"] == "relation":
            continue
        c = el.get("center") or {}
        lat, lon = el.get("lat", c.get("lat")), el.get("lon", c.get("lon"))
        if lat is None or lon is None:
            continue
        out.append({"loc": loc["key"], "type": el["type"], "id": el["id"], "version": el.get("version"),
                    "timestamp": el.get("timestamp", ""), "lat": lat, "lon": lon, "tags": el.get("tags", {})})
    return out


def load_snapshot(path: Path) -> tuple[list[dict[str, Any]], str]:
    snap = json.loads(path.read_text(encoding="utf-8"))
    els = []
    for e in snap["elements"]:
        els.append({"loc": e["loc"], "type": {"n": "node", "w": "way"}.get(e.get("type", e.get("ty")), e.get("type", e.get("ty"))),
                    "id": e["id"], "version": e.get("version", e.get("v")), "timestamp": e.get("timestamp", e.get("ts")),
                    "lat": e["lat"], "lon": e["lon"], "tags": e.get("tags", e.get("t", {}))})
    return els, snap["retrieved_at"]


def build_rows(elements: list[dict[str, Any]], retrieved: str) -> list[dict[str, Any]]:
    cmap = cuisine_map()
    by_key = {l["key"]: l for l in LOCALITIES}
    rows, seen = [], set()
    for el in sorted(elements, key=lambda e: (e["loc"], e["type"], e["id"])):
        if (el["type"], el["id"]) in seen or el["loc"] not in by_key:
            continue
        row = element_to_row(el, by_key[el["loc"]], cmap, retrieved)
        if row:
            seen.add((el["type"], el["id"]))
            rows.append(row)
    return rows


def write_csv(rows: list[dict[str, Any]], out: Path) -> None:
    with TEMPLATE.open(newline="", encoding="utf-8") as fh:
        header = next(csv.reader(fh))
    for col in EXTRA_COLUMNS:
        if col not in header:
            header.append(col)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=header, lineterminator="\n")
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in header})


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--out", default=str(DEFAULT_OUT), help="CSV to write (default: pipeline/raw/directory/osm-metro-batch1.csv)")
    p.add_argument("--endpoint", default=OVERPASS, help="Overpass API interpreter URL")
    p.add_argument("--from-snapshot", metavar="JSON", help="Build from a saved snapshot instead of querying Overpass")
    p.add_argument("--snapshot-out", metavar="JSON", help="Also save the raw elements fetched from Overpass")
    p.add_argument("--only", action="append", metavar="KEY", help="Limit to these locality keys (repeatable)")
    args = p.parse_args(argv)

    locs = [l for l in LOCALITIES if not args.only or l["key"] in args.only]
    if args.from_snapshot:
        elements, retrieved = load_snapshot(Path(args.from_snapshot))
        elements = [e for e in elements if e["loc"] in {l["key"] for l in locs}]
    else:
        retrieved = datetime.now(timezone.utc).date().isoformat()
        elements = []
        for loc in locs:
            got = fetch_overpass(loc, args.endpoint)
            print(f"  {loc['key']}: {len(got)} elements")
            elements.extend(got)
            time.sleep(2)  # be polite to the shared public server
        if args.snapshot_out:
            snap = {"license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors",
                    "source": args.endpoint, "retrieved_at": retrieved, "elements": elements}
            Path(args.snapshot_out).parent.mkdir(parents=True, exist_ok=True)
            Path(args.snapshot_out).write_text(json.dumps(snap, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    rows = build_rows(elements, retrieved)
    write_csv(rows, Path(args.out))
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["locality"]] = counts.get(r["locality"], 0) + 1
    print(f"[osm] {len(rows)} outlet rows written to {args.out}: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
