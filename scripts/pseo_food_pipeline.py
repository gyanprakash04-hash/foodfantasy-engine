#!/usr/bin/env python3
"""FoodFantasy hyperlocal dish & outlet directory pipeline.

Local SQLite staging (pipeline/directory.db, git-ignored) -> deterministic JSON export
(src/data/directory/approved/) -> `astro build` renders static /best/ and /place/ pages.

Standard library only. Typical runs:

    python3 scripts/pseo_food_pipeline.py --ingest pipeline/raw/directory/
    python3 scripts/pseo_food_pipeline.py --publish-limit 30 --export
    # CI (fresh runner, no DB): rebuild state from committed inputs and exports first
    python3 scripts/pseo_food_pipeline.py --sync-from-export --ingest pipeline/raw/directory/ \
        --publish-limit 30 --export

Data rule: every record must say where it came from (data_source + source_reference +
verified_at). Nothing here invents outlets, ratings, reviews or phone numbers; records
that fail validation are rejected with reasons and never reach the database.

OpenStreetMap rows (data_source=openstreetmap, built by scripts/fetch_osm_outlets.py) carry
only what OSM itself records: no price, no dishes, no ratings and no editorial copy. Those
fields must be empty for OSM rows, so nothing written by us can pass as OSM data or the
other way round. OSM data is (c) OpenStreetMap contributors under the ODbL 1.0.
"""
from __future__ import annotations

import argparse
import csv
import difflib
import hashlib
import json
import math
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DB = ROOT / "pipeline" / "directory.db"
DEFAULT_EXPORT_DIR = ROOT / "src" / "data" / "directory" / "approved"
DEFAULT_REPORT = ROOT / "pipeline" / "directory-ingest-report.json"

# Bayesian prior: m pseudo-reviews at the global mean C.
PRIOR_WEIGHT_M = 30
GLOBAL_MEAN_C = 3.8

DUPLICATE_RADIUS_M = 50.0
FUZZY_NAME_THRESHOLD = 0.85
NEARBY_RADIUS_KM = 3.0
NEARBY_LIMIT = 3
DEFAULT_PUBLISH_LIMIT = 30

OUTLET_TYPES = ("restaurant", "cafe", "fast_food", "dhaba", "cloud_kitchen", "sweet_shop")
# Where the record itself came from. Scraped third-party listings are not a valid source.
# openstreetmap = an OSM element (ODbL 1.0), identified by its URL in source_reference.
DATA_SOURCES = ("field_visit", "owner_submission", "licensed_dataset", "openstreetmap")
OSM_SOURCE = "openstreetmap"
OSM_REF = re.compile(r"^https://www\.openstreetmap\.org/(node|way)/[1-9][0-9]*$")
# Factual yes/no style attributes an OSM row may carry (OSM key with ':' replaced by '_').
AMENITY_KEYS = ("delivery", "takeaway", "outdoor_seating", "wheelchair", "air_conditioning", "diet_vegetarian", "diet_vegan")
AMENITY_VALUES = ("yes", "no", "only", "limited", "separated")
CUISINES_FILE = ROOT / "src" / "data" / "directory" / "cuisines.json"


def cuisine_slugs() -> set[str]:
    return {c["slug"] for c in json.loads(CUISINES_FILE.read_text(encoding="utf-8"))["cuisines"]}
# Where the rating came from. Only the foodfantasy_* values may be marked up as AggregateRating.
RATING_SOURCES = ("none", "foodfantasy_field_visit", "foodfantasy_user_ratings", "licensed_third_party")
BOOL_TAGS = ("family_friendly", "parking_available", "late_night", "rooftop")
TEXT_TAGS = ("avg_wait_time", "hygiene_note")
SUMMARY_WORDS = (90, 120)

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS food_directory_entities (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    outlet_type TEXT NOT NULL CHECK (outlet_type IN ('restaurant','cafe','fast_food','dhaba','cloud_kitchen','sweet_shop')),
    city TEXT NOT NULL,
    city_slug TEXT NOT NULL,
    locality TEXT NOT NULL,
    locality_slug TEXT NOT NULL,
    state TEXT NOT NULL,
    address TEXT,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    phone TEXT,
    price_for_two INTEGER,
    is_pure_veg BOOLEAN NOT NULL,
    rating REAL,
    review_count INTEGER NOT NULL DEFAULT 0,
    bayesian_score REAL NOT NULL,
    must_try_dishes_json TEXT NOT NULL,
    tags_json TEXT NOT NULL,
    editorial_summary TEXT NOT NULL,
    pros_json TEXT NOT NULL,
    cons_json TEXT NOT NULL,
    faqs_json TEXT NOT NULL,
    is_claimed BOOLEAN NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    published_at TEXT,
    rating_source TEXT NOT NULL DEFAULT 'none',
    data_source TEXT NOT NULL,
    source_reference TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    phone_normalized TEXT,
    cuisines_json TEXT NOT NULL DEFAULT '[]',
    opening_hours TEXT,
    website TEXT,
    amenities_json TEXT NOT NULL DEFAULT '{}',
    retrieved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_fde_status_score ON food_directory_entities (status, bayesian_score DESC);
CREATE INDEX IF NOT EXISTS idx_fde_phone ON food_directory_entities (phone_normalized);
"""

COLUMNS = (
    "id", "slug", "name", "outlet_type", "city", "city_slug", "locality", "locality_slug", "state",
    "address", "lat", "lng", "phone", "price_for_two", "is_pure_veg", "rating", "review_count",
    "bayesian_score", "must_try_dishes_json", "tags_json", "editorial_summary", "pros_json",
    "cons_json", "faqs_json", "is_claimed", "status", "published_at", "rating_source",
    "data_source", "source_reference", "verified_at", "phone_normalized",
    "cuisines_json", "opening_hours", "website", "amenities_json", "retrieved_at",
)


class ValidationError(ValueError):
    def __init__(self, errors: list[str]):
        super().__init__("; ".join(errors))
        self.errors = errors


# ---------------------------------------------------------------- pure helpers

def bayesian_score(rating: float | None, review_count: int) -> float:
    """((C * m) + (rating * v)) / (m + v), rounded to 4 dp. No rating -> the prior mean."""
    v = review_count if rating is not None else 0
    r = rating if rating is not None else 0.0
    return round(((GLOBAL_MEAN_C * PRIOR_WEIGHT_M) + (r * v)) / (PRIOR_WEIGHT_M + v), 4)


def slugify(text: str) -> str:
    text = text.lower().replace("&", " and ")
    text = re.sub(r"['’`]", "", text)
    return re.sub(r"[^a-z0-9]+", "-", text).strip("-")


def normalize_phone(phone: str | None) -> str | None:
    """Indian numbers to bare national digits. Returns None for blank; raises on garbage."""
    if phone is None or str(phone).strip() == "":
        return None
    digits = re.sub(r"\D", "", str(phone))
    if digits.startswith("0091"):
        digits = digits[4:]
    elif digits.startswith("91") and len(digits) == 12:
        digits = digits[2:]
    digits = digits.lstrip("0")
    if not 8 <= len(digits) <= 11:
        raise ValueError(f"phone '{phone}' is not a valid Indian number")
    return digits


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371008.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


_NAME_NOISE = re.compile(r"\b(the|restaurant|restro|cafe|caf[eé]|dhaba|kitchen|sweets?|shop|and|pvt|ltd)\b")


def normalize_name(name: str) -> str:
    n = re.sub(r"[^a-z0-9 ]+", " ", name.lower().replace("&", " and "))
    n = _NAME_NOISE.sub(" ", n)
    return re.sub(r"\s+", " ", n).strip()


def names_match(a: str, b: str) -> bool:
    na, nb = normalize_name(a), normalize_name(b)
    if not na or not nb:
        return na == nb
    if na == nb or na in nb or nb in na:
        return True
    return difflib.SequenceMatcher(None, na, nb).ratio() >= FUZZY_NAME_THRESHOLD


def _bool(value: Any, field: str, errors: list[str], default: bool | None = None) -> bool | None:
    if value is None or (isinstance(value, str) and value.strip() == ""):
        if default is None:
            errors.append(f"{field} is required (true/false)")
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)) and value in (0, 1):
        return bool(value)
    s = str(value).strip().lower()
    if s in ("true", "yes", "y", "1"):
        return True
    if s in ("false", "no", "n", "0"):
        return False
    errors.append(f"{field} must be true/false, got '{value}'")
    return default


def _json_field(raw: dict[str, Any], key: str, errors: list[str]) -> Any:
    """Accept `key` as a parsed list/dict (JSON input) or `key_json` as a JSON string (CSV)."""
    value = raw.get(key, raw.get(f"{key}_json"))
    if isinstance(value, str):
        if value.strip() == "":
            return None
        try:
            return json.loads(value)
        except json.JSONDecodeError as exc:
            errors.append(f"{key}_json is not valid JSON ({exc.msg})")
            return None
    return value


def _text(raw: dict[str, Any], key: str, errors: list[str], required: bool = True) -> str:
    value = raw.get(key)
    s = "" if value is None else str(value).strip()
    if required and not s:
        errors.append(f"{key} is required")
    return s


def _str_list(value: Any, field: str, count: int, errors: list[str]) -> list[str]:
    if not isinstance(value, list) or len(value) != count or not all(isinstance(x, str) and x.strip() for x in value):
        errors.append(f"{field} must be a list of exactly {count} non-empty strings")
        return []
    return [x.strip() for x in value]


LONG_QUOTE = re.compile(r"[\"“”]([^\"“”]{60,})[\"“”]")


def validate_record(raw: dict[str, Any], today: date | None = None) -> dict[str, Any]:
    """Return a clean entity dict (status=draft, no id/slug yet) or raise ValidationError."""
    today = today or datetime.now(timezone.utc).date()
    e: list[str] = []
    out: dict[str, Any] = {}
    is_osm = str(raw.get("data_source") or "").strip().lower() == OSM_SOURCE

    out["name"] = _text(raw, "name", e)
    out["outlet_type"] = _text(raw, "outlet_type", e).lower()
    if out["outlet_type"] and out["outlet_type"] not in OUTLET_TYPES:
        e.append(f"outlet_type must be one of {', '.join(OUTLET_TYPES)}")
    for key in ("city", "locality", "state"):
        out[key] = _text(raw, key, e)
    # OSM often has coordinates but no street address; never make one up.
    out["address"] = _text(raw, "address", e, required=not is_osm) or None
    out["city_slug"] = slugify(str(raw.get("city_slug") or out["city"]))
    out["locality_slug"] = slugify(str(raw.get("locality_slug") or out["locality"]))

    for key, lo, hi in (("lat", 6.0, 37.5), ("lng", 68.0, 97.5)):
        try:
            out[key] = float(raw.get(key))  # type: ignore[arg-type]
            if not lo <= out[key] <= hi:
                e.append(f"{key} {out[key]} is outside India")
        except (TypeError, ValueError):
            e.append(f"{key} must be a number")

    out["phone"] = _text(raw, "phone", e, required=False) or None
    try:
        out["phone_normalized"] = normalize_phone(out["phone"])
    except ValueError as exc:
        e.append(str(exc))
        out["phone_normalized"] = None

    price_raw = raw.get("price_for_two")
    if is_osm:
        # OSM has no price data. A price on an OSM row could only have come from somewhere else.
        out["price_for_two"] = None
        if price_raw not in (None, ""):
            e.append("price_for_two must be empty for openstreetmap rows (OSM records no prices)")
    else:
        try:
            out["price_for_two"] = int(str(price_raw).replace(",", "").strip())
            if out["price_for_two"] <= 0:
                e.append("price_for_two must be a positive number of rupees")
        except (TypeError, ValueError):
            e.append("price_for_two must be a whole number of rupees")
    out["is_pure_veg"] = _bool(raw.get("is_pure_veg"), "is_pure_veg", e)
    out["is_claimed"] = _bool(raw.get("is_claimed"), "is_claimed", e, default=False)

    # Ratings: optional, but if present they must be real and say who collected them.
    rating_raw = raw.get("rating")
    rating_source = _text(raw, "rating_source", e, required=False).lower() or "none"
    if rating_source not in RATING_SOURCES:
        e.append(f"rating_source must be one of {', '.join(RATING_SOURCES)}")
    if rating_raw in (None, ""):
        out["rating"], out["review_count"] = None, 0
        if rating_source != "none":
            e.append("rating_source is set but rating is empty")
        rating_source = "none"
    else:
        try:
            out["rating"] = float(rating_raw)
            if not 1.0 <= out["rating"] <= 5.0:
                e.append("rating must be between 1 and 5")
        except (TypeError, ValueError):
            e.append("rating must be a number")
            out["rating"] = None
        try:
            out["review_count"] = int(raw.get("review_count"))  # type: ignore[arg-type]
            if out["review_count"] < 1:
                e.append("review_count must be >= 1 when a rating is given")
        except (TypeError, ValueError):
            e.append("review_count must be a whole number when a rating is given")
            out["review_count"] = 0
        if rating_source == "none":
            e.append("rating given without rating_source: say who collected it")
    out["rating_source"] = rating_source

    dishes = _json_field(raw, "must_try_dishes", e)
    clean_dishes = []
    if is_osm:
        if dishes:
            e.append("must_try_dishes must be empty for openstreetmap rows (OSM records no dish recommendations)")
    elif not isinstance(dishes, list) or not dishes:
        e.append("must_try_dishes must be a non-empty list")
    else:
        for i, d in enumerate(dishes):
            if not isinstance(d, dict) or not str(d.get("dish_name", "")).strip():
                e.append(f"must_try_dishes[{i}] needs dish_name")
                continue
            try:
                mentions = int(d.get("mention_count", 0))
                if mentions < 0:
                    raise ValueError
            except (TypeError, ValueError):
                e.append(f"must_try_dishes[{i}].mention_count must be a whole number >= 0")
                mentions = 0
            note = d.get("estimated_kcal_note")
            clean_dishes.append({
                "dish_name": str(d["dish_name"]).strip(),
                "dish_slug": slugify(str(d.get("dish_slug") or d["dish_name"])),
                "mention_count": mentions,
                "estimated_kcal_note": str(note).strip() if note not in (None, "") else None,
            })
        clean_dishes.sort(key=lambda d: (-d["mention_count"], d["dish_slug"]))
    out["must_try_dishes"] = clean_dishes

    tags = _json_field(raw, "tags", e) or {}
    clean_tags: dict[str, Any] = {}
    if not isinstance(tags, dict):
        e.append("tags must be an object")
    else:
        for k in tags:
            if k not in BOOL_TAGS + TEXT_TAGS:
                e.append(f"unknown tag '{k}'")
        for k in BOOL_TAGS:
            clean_tags[k] = bool(_bool(tags.get(k), f"tags.{k}", e, default=False))
        for k in TEXT_TAGS:
            if tags.get(k) not in (None, ""):
                clean_tags[k] = str(tags[k]).strip()
    out["tags"] = clean_tags

    summary = re.sub(r"\s+", " ", _text(raw, "editorial_summary", e, required=not is_osm))
    words = len(summary.split()) if summary else 0
    if is_osm and summary:
        e.append("editorial_summary must be empty for openstreetmap rows (write one only after a field visit)")
    if summary and not SUMMARY_WORDS[0] <= words <= SUMMARY_WORDS[1]:
        e.append(f"editorial_summary must be {SUMMARY_WORDS[0]}-{SUMMARY_WORDS[1]} words (has {words})")
    if LONG_QUOTE.search(summary):
        e.append("editorial_summary contains a long quotation; write original copy, do not paste reviews")
    out["editorial_summary"] = summary

    if is_osm:
        for key in ("pros", "cons", "faqs"):
            if _json_field(raw, key, e):
                e.append(f"{key} must be empty for openstreetmap rows (no editorial opinions on OSM data)")
        out["pros"], out["cons"], out["faqs"] = [], [], []
    else:
        out["pros"] = _str_list(_json_field(raw, "pros", e), "pros", 3, e)
        out["cons"] = _str_list(_json_field(raw, "cons", e), "cons", 2, e)
        faqs = _json_field(raw, "faqs", e)
        if (
            not isinstance(faqs, list)
            or len(faqs) != 3
            or not all(isinstance(f, dict) and str(f.get("question", "")).strip() and str(f.get("answer", "")).strip() for f in faqs)
        ):
            e.append("faqs must be a list of exactly 3 {question, answer} objects")
            out["faqs"] = []
        else:
            out["faqs"] = [{"question": str(f["question"]).strip(), "answer": str(f["answer"]).strip()} for f in faqs]

    out["data_source"] = _text(raw, "data_source", e).lower()
    if out["data_source"] and out["data_source"] not in DATA_SOURCES:
        e.append(f"data_source must be one of {', '.join(DATA_SOURCES)} (scraped listings are not accepted)")
    out["source_reference"] = _text(raw, "source_reference", e)
    if is_osm and out["source_reference"] and not OSM_REF.match(out["source_reference"]):
        e.append("source_reference for openstreetmap rows must be https://www.openstreetmap.org/node/<id> or /way/<id>")
    out["verified_at"] = _text(raw, "verified_at", e)
    out["retrieved_at"] = _text(raw, "retrieved_at", e, required=is_osm) or None
    for key in ("verified_at", "retrieved_at"):
        if out[key]:
            try:
                if date.fromisoformat(out[key]) > today:
                    e.append(f"{key} is in the future")
            except ValueError:
                e.append(f"{key} must be YYYY-MM-DD")

    cuisines = _json_field(raw, "cuisines", e) or []
    known = cuisine_slugs()
    if not isinstance(cuisines, list) or not all(isinstance(c, str) for c in cuisines):
        e.append("cuisines must be a list of cuisine slugs")
        cuisines = []
    for c in cuisines:
        if c not in known:
            e.append(f"unknown cuisine '{c}' (see src/data/directory/cuisines.json)")
    if len(set(cuisines)) != len(cuisines):
        e.append("cuisines contains duplicates")
    if is_osm and not cuisines:
        e.append("openstreetmap rows need at least one cuisine")
    out["cuisines"] = list(cuisines)

    out["opening_hours"] = _text(raw, "opening_hours", e, required=False) or None
    out["website"] = _text(raw, "website", e, required=False) or None
    if out["website"] and not re.match(r"^https?://[^\s/$.?#][^\s]*$", out["website"]):
        e.append("website must be an http(s) URL")
    amenities = _json_field(raw, "amenities", e) or {}
    if not isinstance(amenities, dict):
        e.append("amenities must be an object")
        amenities = {}
    for k, v in amenities.items():
        if k not in AMENITY_KEYS:
            e.append(f"unknown amenity '{k}'")
        elif v not in AMENITY_VALUES:
            e.append(f"amenity {k} must be one of {', '.join(AMENITY_VALUES)}")
    out["amenities"] = {k: amenities[k] for k in sorted(amenities)}
    if is_osm:
        if raw.get("rating") not in (None, ""):
            e.append("rating must be empty for openstreetmap rows")
        if out.get("is_claimed"):
            e.append("is_claimed must be false for openstreetmap rows")

    if e:
        raise ValidationError(e)
    out["bayesian_score"] = bayesian_score(out["rating"], out["review_count"])
    if raw.get("id"):
        out["id"] = str(raw["id"]).strip()
    return out


# ---------------------------------------------------------------- input files

def read_records(path: Path) -> list[dict[str, Any]]:
    if path.suffix.lower() == ".json":
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            raise ValueError(f"{path} must contain a JSON array of outlet objects")
        return data
    if path.suffix.lower() == ".csv":
        with path.open(newline="", encoding="utf-8-sig") as fh:
            return [dict(row) for row in csv.DictReader(fh)]
    raise ValueError(f"{path}: only .csv and .json are supported")


def input_files(path: Path) -> list[Path]:
    """A file, or every .csv/.json in a directory except _-prefixed templates."""
    if path.is_dir():
        return sorted(p for p in path.iterdir() if p.suffix.lower() in (".csv", ".json") and not p.name.startswith("_"))
    return [path]


# ---------------------------------------------------------------- database

def connect(db_path: Path | str) -> sqlite3.Connection:
    if str(db_path) != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA_SQL)
    return conn


def _to_row(entity: dict[str, Any]) -> dict[str, Any]:
    row = {k: entity.get(k) for k in COLUMNS}
    row["must_try_dishes_json"] = json.dumps(entity["must_try_dishes"], ensure_ascii=False, sort_keys=True)
    row["tags_json"] = json.dumps(entity["tags"], ensure_ascii=False, sort_keys=True)
    row["pros_json"] = json.dumps(entity["pros"], ensure_ascii=False)
    row["cons_json"] = json.dumps(entity["cons"], ensure_ascii=False)
    row["faqs_json"] = json.dumps(entity["faqs"], ensure_ascii=False, sort_keys=True)
    row["cuisines_json"] = json.dumps(entity.get("cuisines", []), ensure_ascii=False)
    row["amenities_json"] = json.dumps(entity.get("amenities", {}), ensure_ascii=False, sort_keys=True)
    row["is_pure_veg"] = int(bool(entity["is_pure_veg"]))
    row["is_claimed"] = int(bool(entity["is_claimed"]))
    return row


def find_duplicate(conn: sqlite3.Connection, entity: dict[str, Any]) -> sqlite3.Row | None:
    """Same id, same normalised phone, or < 50 m apart with a fuzzy name match."""
    if entity.get("id"):
        hit = conn.execute("SELECT * FROM food_directory_entities WHERE id = ?", (entity["id"],)).fetchone()
        if hit:
            return hit
    # OSM rows are identified by their element id (above). Phone matching is skipped for them:
    # chains in OSM often list one shared number for every branch in a city.
    if entity.get("phone_normalized") and entity.get("data_source") != OSM_SOURCE:
        hit = conn.execute(
            # Same city only: chains often share one call-centre number across cities.
            "SELECT * FROM food_directory_entities WHERE phone_normalized = ? AND city_slug = ? ORDER BY id LIMIT 1",
            (entity["phone_normalized"], entity["city_slug"]),
        ).fetchone()
        if hit:
            return hit
    # ~0.001 deg is ~111 m: a cheap bounding box before the exact distance check.
    candidates = conn.execute(
        "SELECT * FROM food_directory_entities WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? ORDER BY id",
        (entity["lat"] - 0.001, entity["lat"] + 0.001, entity["lng"] - 0.0012, entity["lng"] + 0.0012),
    ).fetchall()
    for row in candidates:
        if haversine_m(entity["lat"], entity["lng"], row["lat"], row["lng"]) < DUPLICATE_RADIUS_M and names_match(entity["name"], row["name"]):
            return row
    return None


def _unique_slug(conn: sqlite3.Connection, entity: dict[str, Any]) -> str:
    base = f"{slugify(entity['name'])}-{entity['locality_slug']}"
    candidates = [base, f"{base}-{entity['city_slug']}"] + [f"{base}-{entity['city_slug']}-{i}" for i in range(2, 100)]
    for slug in candidates:
        if not conn.execute("SELECT 1 FROM food_directory_entities WHERE slug = ?", (slug,)).fetchone():
            return slug
    raise RuntimeError(f"could not allocate a slug for {base}")


def _new_id(entity: dict[str, Any]) -> str:
    key = f"{normalize_name(entity['name'])}|{entity['city_slug']}|{entity['locality_slug']}|{entity['lat']:.5f}|{entity['lng']:.5f}"
    return "ffo_" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:12]


def upsert(conn: sqlite3.Connection, entity: dict[str, Any]) -> tuple[str, str]:
    """Insert as draft, or update the matching record in place (keeping its id, slug and status)."""
    existing = find_duplicate(conn, entity)
    if existing:
        entity = {**entity, "id": existing["id"], "slug": existing["slug"],
                  "status": existing["status"], "published_at": existing["published_at"]}
        row = _to_row(entity)
        sets = ", ".join(f"{c} = :{c}" for c in COLUMNS if c != "id")
        conn.execute(f"UPDATE food_directory_entities SET {sets} WHERE id = :id", row)
        return "updated", existing["id"]
    entity = {**entity, "status": "draft", "published_at": None}
    entity["id"] = entity.get("id") or _new_id(entity)
    entity["slug"] = _unique_slug(conn, entity)
    row = _to_row(entity)
    conn.execute(
        f"INSERT INTO food_directory_entities ({', '.join(COLUMNS)}) VALUES ({', '.join(':' + c for c in COLUMNS)})", row
    )
    return "inserted", entity["id"]


def ingest(conn: sqlite3.Connection, records: Iterable[dict[str, Any]], source: str = "", today: date | None = None) -> dict[str, Any]:
    report: dict[str, Any] = {"inserted": [], "updated": [], "rejected": []}
    with conn:
        for i, raw in enumerate(records):
            try:
                entity = validate_record(raw, today=today)
            except ValidationError as exc:
                report["rejected"].append({"source": source, "row": i + 1, "name": raw.get("name"), "errors": exc.errors})
                continue
            action, entity_id = upsert(conn, entity)
            report[action].append(entity_id)
    return report


HUB_MIN = 3  # mirrors MIN_HUB_OUTLETS in src/lib/directory.ts
# Broad labels that make weaker hubs than a specific cuisine; published after specific ones.
GENERIC_CUISINES = {"indian"}


def _completeness(row: sqlite3.Row) -> int:
    return sum(1 for k in ("address", "opening_hours", "phone", "website") if row[k])


def _hub_first_order(tier: list[sqlite3.Row], published: list[sqlite3.Row]) -> list[sqlite3.Row]:
    """Order one tier of equally scored drafts so each drip completes cuisine hubs.

    Unrated outlets (all OSM rows) all share the prior score, so plain score order would publish
    them in id order and scatter them: 30 outlets, no locality with 3 of a kind, no hub. Instead:
    1. clusters (city, locality, primary cuisine) that can reach the 3-outlet gate get just enough
       outlets to reach it, cheapest first;
    2. everything else follows round-robin across clusters, biggest first.
    Within a cluster the most complete, most recently edited record goes first. Deterministic.
    """
    def key(r: sqlite3.Row) -> tuple:
        c = json.loads(r["cuisines_json"] or "[]")
        return (r["city_slug"], r["locality_slug"], c[0] if c else f"~{r['id']}")

    live: dict[tuple, int] = {}
    for r in published:
        live[key(r)] = live.get(key(r), 0) + 1
    clusters: dict[tuple, list[sqlite3.Row]] = {}
    for r in tier:
        clusters.setdefault(key(r), []).append(r)
    for rows in clusters.values():
        rows.sort(key=lambda r: (-_completeness(r), -(date.fromisoformat(r["verified_at"]).toordinal()), r["id"]))

    first: list[sqlite3.Row] = []
    need = {k: max(0, HUB_MIN - live.get(k, 0)) for k in clusters}
    candidates = [k for k in clusters if need[k] > 0 and live.get(k, 0) + len(clusters[k]) >= HUB_MIN and not str(k[2]).startswith("~")]
    # Spread new hubs across localities (round-robin), each locality's most specific, biggest cluster first.
    per_loc: dict[tuple, list[tuple]] = {}
    for k in sorted(candidates, key=lambda k: (need[k], k[2] in GENERIC_CUISINES, -len(clusters[k]), k)):
        per_loc.setdefault(k[:2], []).append(k)
    completable: list[tuple] = []
    queues = [per_loc[loc] for loc in sorted(per_loc)]
    while any(queues):
        for q in queues:
            if q:
                completable.append(q.pop(0))
    for k in completable:
        first.extend(clusters[k][: need[k]])
        clusters[k] = clusters[k][need[k]:]
    rest: list[sqlite3.Row] = []
    order = sorted(clusters, key=lambda k: (-len(clusters[k]), k))
    while any(clusters[k] for k in order):
        for k in order:
            if clusters[k]:
                rest.append(clusters[k].pop(0))
    return first + rest


def publish(conn: sqlite3.Connection, limit: int, now: datetime | None = None) -> list[str]:
    """Promote up to `limit` best-scoring drafts.

    Higher Bayesian score first, then more reviews. Within a tier of equal score and review count
    (e.g. every unrated outlet) the hub-first order above decides. Fully deterministic.
    """
    if limit <= 0:
        return []
    stamp = (now or datetime.now(timezone.utc)).astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    with conn:
        drafts = conn.execute(
            "SELECT * FROM food_directory_entities WHERE status = 'draft' "
            "ORDER BY bayesian_score DESC, review_count DESC, id ASC").fetchall()
        published = conn.execute("SELECT * FROM food_directory_entities WHERE status = 'published'").fetchall()
        ordered: list[sqlite3.Row] = []
        i = 0
        while i < len(drafts) and len(ordered) < limit:
            j = i
            while j < len(drafts) and (drafts[j]["bayesian_score"], drafts[j]["review_count"]) == (drafts[i]["bayesian_score"], drafts[i]["review_count"]):
                j += 1
            ordered.extend(_hub_first_order(drafts[i:j], published) if j - i > 1 else drafts[i:j])
            i = j
        ids = [r["id"] for r in ordered[:limit]]
        conn.executemany(
            "UPDATE food_directory_entities SET status = 'published', published_at = ? WHERE id = ?",
            [(stamp, i) for i in ids],
        )
    return ids


# ---------------------------------------------------------------- export

def _entity_from_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "slug": row["slug"],
        "name": row["name"],
        "outlet_type": row["outlet_type"],
        "city": row["city"],
        "city_slug": row["city_slug"],
        "locality": row["locality"],
        "locality_slug": row["locality_slug"],
        "state": row["state"],
        "address": row["address"],
        "lat": row["lat"],
        "lng": row["lng"],
        "phone": row["phone"],
        "price_for_two": row["price_for_two"],
        "is_pure_veg": bool(row["is_pure_veg"]),
        "rating": row["rating"],
        "review_count": row["review_count"],
        "rating_source": row["rating_source"],
        "bayesian_score": row["bayesian_score"],
        "must_try_dishes": json.loads(row["must_try_dishes_json"]),
        "tags": json.loads(row["tags_json"]),
        "editorial_summary": row["editorial_summary"],
        "pros": json.loads(row["pros_json"]),
        "cons": json.loads(row["cons_json"]),
        "faqs": json.loads(row["faqs_json"]),
        "is_claimed": bool(row["is_claimed"]),
        "status": row["status"],
        "published_at": row["published_at"],
        "data_source": row["data_source"],
        "source_reference": row["source_reference"],
        "verified_at": row["verified_at"],
        "retrieved_at": row["retrieved_at"],
        "cuisines": json.loads(row["cuisines_json"]),
        "opening_hours": row["opening_hours"],
        "website": row["website"],
        "amenities": json.loads(row["amenities_json"]),
    }


def nearest_neighbours(entities: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    for a in entities:
        near = []
        for b in entities:
            if a["id"] == b["id"]:
                continue
            d_km = haversine_m(a["lat"], a["lng"], b["lat"], b["lng"]) / 1000
            if d_km <= NEARBY_RADIUS_KM:
                near.append({"slug": b["slug"], "name": b["name"], "locality": b["locality"],
                             "outlet_type": b["outlet_type"], "distance_km": round(d_km, 2)})
        near.sort(key=lambda n: (n["distance_km"], n["slug"]))
        out[a["id"]] = near[:NEARBY_LIMIT]
    return out


def _dump(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def export(conn: sqlite3.Connection, export_dir: Path) -> list[str]:
    """Write one JSON file per published outlet, swapping the directory atomically.

    Output is byte-for-byte stable for the same DB state, so a no-op drip run leaves git clean.
    """
    rows = conn.execute("SELECT * FROM food_directory_entities WHERE status = 'published' ORDER BY slug").fetchall()
    entities = [_entity_from_row(r) for r in rows]
    nearby = nearest_neighbours(entities)

    export_dir = Path(export_dir)
    export_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".approved-staging-", dir=export_dir.parent))
    try:
        for ent in entities:
            (staging / f"{ent['slug']}.json").write_text(_dump({**ent, "nearby": nearby[ent["id"]]}), encoding="utf-8")
        (staging / ".gitkeep").write_text("", encoding="utf-8")
        old = export_dir.parent / f".approved-old-{os.getpid()}"
        if export_dir.exists():
            os.replace(export_dir, old)
        os.replace(staging, export_dir)
        if old.exists():
            shutil.rmtree(old)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return [e["slug"] for e in entities]


def sync_from_export(conn: sqlite3.Connection, export_dir: Path) -> int:
    """Re-create published state from committed exports (CI runners start with no DB).

    The exported JSON is the durable record of what is live; the SQLite file is only a cache.
    """
    export_dir = Path(export_dir)
    if not export_dir.is_dir():
        return 0
    count = 0
    with conn:
        for f in sorted(export_dir.glob("*.json")):
            data = json.loads(f.read_text(encoding="utf-8"))
            entity = validate_record({**data, "verified_at": data["verified_at"]})
            entity.update(id=data["id"], slug=data["slug"], status="published", published_at=data["published_at"])
            row = _to_row(entity)
            conn.execute(
                f"INSERT OR REPLACE INTO food_directory_entities ({', '.join(COLUMNS)}) "
                f"VALUES ({', '.join(':' + c for c in COLUMNS)})", row)
            count += 1
    return count


# ---------------------------------------------------------------- CLI

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="FoodFantasy hyperlocal directory pipeline (SQLite staging -> static JSON).")
    p.add_argument("--db", default=str(DEFAULT_DB), help="SQLite staging DB (default: pipeline/directory.db)")
    p.add_argument("--ingest", action="append", metavar="PATH",
                   help="CSV/JSON file, or a directory of them (_-prefixed files skipped). Repeatable.")
    p.add_argument("--sync-from-export", action="store_true",
                   help="Restore published records from the export dir before anything else (for CI).")
    p.add_argument("--publish-limit", type=int, nargs="?", const=DEFAULT_PUBLISH_LIMIT, default=None, metavar="N",
                   help=f"Promote up to N top-scoring drafts (default N={DEFAULT_PUBLISH_LIMIT} when the flag is given).")
    p.add_argument("--export", action="store_true", help="Write published records to the export dir.")
    p.add_argument("--export-dir", default=str(DEFAULT_EXPORT_DIR))
    p.add_argument("--report", default=str(DEFAULT_REPORT), help="Where to write the ingest report JSON.")
    p.add_argument("--strict", action="store_true", help="Exit 2 if any ingested record was rejected.")
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if not (args.ingest or args.sync_from_export or args.publish_limit is not None or args.export):
        build_parser().print_help()
        return 1
    conn = connect(args.db)
    rejected = 0
    try:
        if args.sync_from_export:
            print(f"[directory] restored {sync_from_export(conn, Path(args.export_dir))} published record(s) from export")
        if args.ingest:
            combined: dict[str, Any] = {"inserted": [], "updated": [], "rejected": []}
            for target in args.ingest:
                for f in input_files(Path(target)):
                    rep = ingest(conn, read_records(f), source=str(f))
                    for k in combined:
                        combined[k].extend(rep[k])
            rejected = len(combined["rejected"])
            Path(args.report).parent.mkdir(parents=True, exist_ok=True)
            Path(args.report).write_text(_dump(combined), encoding="utf-8")
            print(f"[directory] ingest: {len(combined['inserted'])} inserted, {len(combined['updated'])} updated, {rejected} rejected")
            for r in combined["rejected"][:25]:
                print(f"  - {r['source']} row {r['row']} ({r['name']}): {' | '.join(r['errors'])}")
        if args.publish_limit is not None:
            ids = publish(conn, args.publish_limit)
            print(f"[directory] published {len(ids)} draft(s) (limit {args.publish_limit})")
        if args.export:
            slugs = export(conn, Path(args.export_dir))
            print(f"[directory] exported {len(slugs)} published outlet(s) to {args.export_dir}")
    finally:
        conn.close()
    return 2 if (args.strict and rejected) else 0


if __name__ == "__main__":
    sys.exit(main())
