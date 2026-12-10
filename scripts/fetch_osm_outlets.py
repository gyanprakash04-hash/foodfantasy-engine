#!/usr/bin/env python3
"""Build a directory batch CSV from OpenStreetMap eateries (ODbL 1.0).

    python3 scripts/fetch_osm_outlets.py                       # query Overpass, write the CSV
    python3 scripts/fetch_osm_outlets.py --snapshot-out pipeline/sources/osm/osm-metro-batch1.snapshot.json
    python3 scripts/fetch_osm_outlets.py --from-snapshot pipeline/sources/osm/osm-metro-batch1.snapshot.json
    python3 scripts/fetch_osm_outlets.py --batch metro-batch2 --from-snapshot pipeline/sources/osm/osm-metro-batch2.snapshot.json
    python3 scripts/fetch_osm_outlets.py --batch metro-batch3 --from-snapshot pipeline/sources/osm/osm-metro-batch3.snapshot.json
    python3 scripts/fetch_osm_outlets.py --batch metro-batch4 --from-snapshot pipeline/sources/osm/osm-metro-batch4.snapshot.json
    python3 scripts/fetch_osm_outlets.py --batch metro-batch6 --snapshot-out pipeline/sources/osm/osm-metro-batch6.snapshot.json  (Overpass, run on a machine that can reach it)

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
RAW_DIR = ROOT / "pipeline" / "raw" / "directory"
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

# Batch 2 (2026-12-02): 18 metro localities. Centres are the locality's OSM place / boundary element
# (or, where OSM has no place for a commercial hub, the named landmark element noted below).
LOCALITIES_BATCH2: list[dict[str, Any]] = [
    # Delhi-NCR
    {"key": "hauz-khas", "locality": "Hauz Khas", "city": "New Delhi", "state": "Delhi",
     "osm": "node/332002754", "lat": 28.5536023, "lon": 77.1948144, "radius_km": 1.0, "match": ["hauz khas"]},
    {"key": "saket", "locality": "Saket", "city": "New Delhi", "state": "Delhi",
     "osm": "relation/3662630", "lat": 28.5244107, "lon": 77.2137253, "radius_km": 1.0, "match": ["saket"]},
    {"key": "rajouri-garden", "locality": "Rajouri Garden", "city": "New Delhi", "state": "Delhi",
     "osm": "relation/3546537", "lat": 28.6451121, "lon": 77.1239332, "radius_km": 1.0, "match": ["rajouri"]},
    {"key": "sector-18-noida", "locality": "Sector 18", "city": "Noida", "state": "Uttar Pradesh",
     "osm": "relation/19397973", "lat": 28.5705399, "lon": 77.3228931, "radius_km": 0.6, "match": ["sector 18", "sector-18", "atta"]},
    # DLF Cyber Hub is a retail complex, not an OSM place: centre = its landuse=retail way.
    {"key": "cyber-hub", "locality": "Cyber Hub", "city": "Gurugram", "state": "Haryana",
     "osm": "way/1449268449", "lat": 28.4951011, "lon": 77.0885127, "radius_km": 0.5, "match": ["cyber", "sector 24", "sector 25", "dlf phase 2", "dlf phase ii"]},
    {"key": "sector-29-gurugram", "locality": "Sector 29", "city": "Gurugram", "state": "Haryana",
     "osm": "relation/3585181", "lat": 28.4669197, "lon": 77.0671306, "radius_km": 0.8, "match": ["sector 29", "sector-29"],
     "bbox": (28.4580915, 77.0574099, 28.4780640, 77.0741115)},
    # Bengaluru
    {"key": "hsr-layout", "locality": "HSR Layout", "city": "Bengaluru", "state": "Karnataka",
     "osm": "relation/17168010", "lat": 12.9116225, "lon": 77.6388622, "radius_km": 1.5, "match": ["hsr"],
     "bbox": (12.9011320, 77.6236224, 12.9262660, 77.6610760)},
    {"key": "whitefield", "locality": "Whitefield", "city": "Bengaluru", "state": "Karnataka",
     "osm": "relation/19883364", "lat": 12.9696365, "lon": 77.7497448, "radius_km": 1.5, "match": ["whitefield"]},
    {"key": "jayanagar", "locality": "Jayanagar", "city": "Bengaluru", "state": "Karnataka",
     "osm": "node/429853334", "lat": 12.9292731, "lon": 77.5824229, "radius_km": 1.5, "match": ["jayanagar", "jaya nagar"]},
    # MG Road is a street, not an OSM place: centre = Mahatma Gandhi Road metro station.
    {"key": "mg-road", "locality": "MG Road", "city": "Bengaluru", "state": "Karnataka",
     "osm": "node/6400857554", "lat": 12.9755264, "lon": 77.6067902, "radius_km": 0.8,
     "match": ["mg road", "m.g. road", "m g road", "mahatma gandhi", "brigade", "church street", "residency", "ashok nagar", "shanthala", "museum road", "st marks", "st. marks"]},
    # Mumbai
    {"key": "andheri-west", "locality": "Andheri West", "city": "Mumbai", "state": "Maharashtra",
     "osm": "node/884364390", "lat": 19.1172495, "lon": 72.8339680, "radius_km": 1.2, "match": ["andheri"]},
    {"key": "colaba", "locality": "Colaba", "city": "Mumbai", "state": "Maharashtra",
     "osm": "node/1640184983", "lat": 18.9150910, "lon": 72.8259691, "radius_km": 1.0, "match": ["colaba"]},
    {"key": "powai", "locality": "Powai", "city": "Mumbai", "state": "Maharashtra",
     "osm": "node/4759418251", "lat": 19.1187195, "lon": 72.9073476, "radius_km": 1.5, "match": ["powai", "hiranandani"]},
    {"key": "lower-parel", "locality": "Lower Parel", "city": "Mumbai", "state": "Maharashtra",
     "osm": "node/674751026", "lat": 19.0029881, "lon": 72.8303219, "radius_km": 1.0, "match": ["parel", "kamala"]},
    # Hyderabad
    {"key": "jubilee-hills", "locality": "Jubilee Hills", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/2926946740", "lat": 17.4308362, "lon": 78.4102882, "radius_km": 1.2, "match": ["jubilee"]},
    {"key": "madhapur", "locality": "Madhapur", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/349267516", "lat": 17.4408924, "lon": 78.3916304, "radius_km": 1.2, "match": ["madhapur", "hitech", "hi-tech", "hitec"]},
    # Pune
    {"key": "koregaon-park", "locality": "Koregaon Park", "city": "Pune", "state": "Maharashtra",
     "osm": "node/9121850286", "lat": 18.5377173, "lon": 73.8929915, "radius_km": 1.0, "match": ["koregaon"]},
    {"key": "viman-nagar", "locality": "Viman Nagar", "city": "Pune", "state": "Maharashtra",
     "osm": "node/12866376980", "lat": 18.5703877, "lon": 73.9133336, "radius_km": 1.0, "match": ["viman"]},
]

LOCALITIES_BATCH3: list[dict[str, Any]] = [
    # Chennai
    {"key": "t-nagar", "locality": "T. Nagar", "city": "Chennai", "state": "Tamil Nadu",
     "osm": "node/12255801857", "lat": 13.0385946, "lon": 80.2335793, "radius_km": 1.0,
     "match": ["t. nagar", "t.nagar", "t nagar", "thyagaraya", "thiyagaraya", "tnagar"]},
    {"key": "nungambakkam", "locality": "Nungambakkam", "city": "Chennai", "state": "Tamil Nadu",
     "osm": "node/247688962", "lat": 13.0620626, "lon": 80.2404870, "radius_km": 1.0, "match": ["nungambakkam"]},
    # Kolkata. Park Street is a street, not an OSM place: centre = Park Street metro station.
    {"key": "park-street", "locality": "Park Street", "city": "Kolkata", "state": "West Bengal",
     "osm": "node/5421528503", "lat": 22.5551591, "lon": 88.3501171, "radius_km": 0.8,
     "match": ["park street", "park st", "mother teresa sarani", "camac", "free school", "mirza ghalib", "middleton", "russel", "esplanade", "dharmatala"]},
    {"key": "salt-lake-sector-v", "locality": "Salt Lake Sector V", "city": "Kolkata", "state": "West Bengal",
     "osm": "node/10792425145", "lat": 22.5754543, "lon": 88.4322569, "radius_km": 1.0,
     "match": ["sector v", "sector 5", "sector-v", "salt lake", "bidhannagar", "bidhan nagar"]},
    # Ahmedabad
    {"key": "navrangpura", "locality": "Navrangpura", "city": "Ahmedabad", "state": "Gujarat",
     "osm": "node/1868642126", "lat": 23.0359998, "lon": 72.5643429, "radius_km": 1.0, "match": ["navrangpura"]},
    {"key": "vastrapur", "locality": "Vastrapur", "city": "Ahmedabad", "state": "Gujarat",
     "osm": "node/3415668799", "lat": 23.0400861, "lon": 72.5290418, "radius_km": 1.0, "match": ["vastrapur"]},
    # Jaipur
    {"key": "vaishali-nagar-jaipur", "locality": "Vaishali Nagar", "city": "Jaipur", "state": "Rajasthan",
     "osm": "node/8067954684", "lat": 26.9095703, "lon": 75.7391732, "radius_km": 1.0, "match": ["vaishali"]},
    {"key": "bani-park", "locality": "Bani Park", "city": "Jaipur", "state": "Rajasthan",
     "osm": "node/245754854", "lat": 26.9316554, "lon": 75.7958012, "radius_km": 1.0, "match": ["bani park", "banipark"]},
    # Chandigarh
    {"key": "sector-17-chandigarh", "locality": "Sector 17", "city": "Chandigarh", "state": "Chandigarh",
     "osm": "relation/7893056", "lat": 30.7400652, "lon": 76.7825889, "radius_km": 0.8, "match": ["sector 17", "sector-17", "17"],
     "bbox": (30.7334212, 76.7742476, 30.7466288, 76.7909706)},
    {"key": "sector-35-chandigarh", "locality": "Sector 35", "city": "Chandigarh", "state": "Chandigarh",
     "osm": "relation/7896549", "lat": 30.7261215, "lon": 76.7598867, "radius_km": 0.8, "match": ["sector 35", "sector-35", "35"],
     "bbox": (30.7193483, 76.7517313, 30.7330002, 76.7683301)},
    # Lucknow. Hazratganj centre = its landuse=commercial way (the place node sits 0.8 km north).
    {"key": "hazratganj", "locality": "Hazratganj", "city": "Lucknow", "state": "Uttar Pradesh",
     "osm": "way/213237648", "lat": 26.8475285, "lon": 80.9432003, "radius_km": 0.8, "match": ["hazratganj", "hazrat ganj"]},
    {"key": "gomti-nagar", "locality": "Gomti Nagar", "city": "Lucknow", "state": "Uttar Pradesh",
     "osm": "node/2217106695", "lat": 26.8528761, "lon": 80.9988505, "radius_km": 1.2, "match": ["gomti", "gomtinagar"]},
]

LOCALITIES_BATCH4: list[dict[str, Any]] = [
    # Gurugram. DLF Phase 4 = its admin boundary relation; Sohna Road is a road, not an OSM place:
    # centre = the Sohna Road trunk way at Sector 49.
    {"key": "dlf-phase-4", "locality": "DLF Phase 4", "city": "Gurugram", "state": "Haryana",
     "osm": "relation/3594710", "lat": 28.4640865, "lon": 77.0836441, "radius_km": 1.0,
     "match": ["dlf phase 4", "dlf phase iv", "dlf city phase 4", "phase 4", "phase iv", "galleria", "sector 27", "sector 28"]},
    {"key": "sohna-road", "locality": "Sohna Road", "city": "Gurugram", "state": "Haryana",
     "osm": "way/1289325142", "lat": 28.4115396, "lon": 77.0420415, "radius_km": 1.0,
     "match": ["sohna", "sector 48", "sector 49", "sector 50", "sector 47", "malibu", "south city"]},
    # Noida. Sector 76 = the Noida Sector 76 metro station (no OSM place node).
    {"key": "sector-76-noida", "locality": "Sector 76", "city": "Noida", "state": "Uttar Pradesh",
     "osm": "node/4950923223", "lat": 28.5653305, "lon": 77.3796581, "radius_km": 1.0,
     "match": ["sector 76", "sector-76", "sector 75", "sector 77", "sector 78"]},
    # Ghaziabad. Indirapuram has no OSM place node: centre = Indirapuram Habitat Centre (shop=mall way).
    {"key": "indirapuram", "locality": "Indirapuram", "city": "Ghaziabad", "state": "Uttar Pradesh",
     "osm": "way/536967391", "lat": 28.6399139, "lon": 77.3683422, "radius_km": 1.2,
     "match": ["indirapuram", "indira puram", "niti khand", "shakti khand", "nyay khand", "gyan khand", "ahinsa khand", "abhay khand"]},
    # Pune
    {"key": "baner", "locality": "Baner", "city": "Pune", "state": "Maharashtra",
     "osm": "node/6616602606", "lat": 18.5589937, "lon": 73.7845232, "radius_km": 1.0, "match": ["baner"]},
    {"key": "hinjawadi", "locality": "Hinjawadi", "city": "Pune", "state": "Maharashtra",
     "osm": "node/9455603476", "lat": 18.5927532, "lon": 73.7382151, "radius_km": 1.2, "match": ["hinjawadi", "hinjewadi", "hinjawdi"]},
    {"key": "kothrud", "locality": "Kothrud", "city": "Pune", "state": "Maharashtra",
     "osm": "relation/19586503", "lat": 18.5072618, "lon": 73.8056676, "radius_km": 1.2, "match": ["kothrud", "karve"]},
    # Hyderabad
    {"key": "gachibowli", "locality": "Gachibowli", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/701232038", "lat": 17.4436222, "lon": 78.3519638, "radius_km": 1.0, "match": ["gachibowli", "gachibowl"]},
    {"key": "banjara-hills", "locality": "Banjara Hills", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/1986351715", "lat": 17.4177464, "lon": 78.4399014, "radius_km": 1.0, "match": ["banjara", "road no"]},
    {"key": "kondapur", "locality": "Kondapur", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/2237665097", "lat": 17.4587912, "lon": 78.3730556, "radius_km": 1.0, "match": ["kondapur"]},
    # Kolkata. Salt Lake centre = the Sector I place node (Sector V is already in batch 3).
    {"key": "salt-lake", "locality": "Salt Lake", "city": "Kolkata", "state": "West Bengal",
     "osm": "node/10792425148", "lat": 22.5949519, "lon": 88.4130952, "radius_km": 1.0,
     "match": ["salt lake", "saltlake", "bidhannagar", "bidhan nagar", "sector i", "sector 1", "sector ii", "sector 2", "sector iii", "sector 3"]},
]


LOCALITIES_BATCH5: list[dict[str, Any]] = [
    # Sector 17 Chandigarh, Hazratganj, Gomti Nagar, T. Nagar and Park Street are already in batch 3.
    # Jaipur. Neither locality has an OSM place node: Malviya Nagar centre = Gaurav Tower I (shop=mall),
    # C-Scheme centre = the Statue Circle road way.
    {"key": "malviya-nagar-jaipur", "locality": "Malviya Nagar", "city": "Jaipur", "state": "Rajasthan",
     "osm": "node/2394723956", "lat": 26.8556371, "lon": 75.8065846, "radius_km": 1.0,
     "match": ["malviya", "malaviya", "jln", "jawahar lal nehru", "jagatpura", "gaurav tower", "world trade park"]},
    {"key": "c-scheme-jaipur", "locality": "C-Scheme", "city": "Jaipur", "state": "Rajasthan",
     "osm": "way/983520757", "lat": 26.9075617, "lon": 75.8055194, "radius_km": 1.0,
     "match": ["c-scheme", "c scheme", "c- scheme", "statue circle", "ashok nagar", "panch batti", "sardar patel", "prithviraj", "adarsh nagar", "bhagwan das"]},
    # Indore. Centre = the Vijay Nagar Square place=square node.
    {"key": "vijay-nagar-indore", "locality": "Vijay Nagar", "city": "Indore", "state": "Madhya Pradesh",
     "osm": "node/11692942377", "lat": 22.7511477, "lon": 75.8955492, "radius_km": 1.0,
     "match": ["vijay nagar", "vijaynagar", "scheme no", "scheme 54", "scheme 74", "ab road", "a.b. road"]},
    # Surat. Vesu has no OSM place node: centre = the ISKCON Vesu road way.
    {"key": "vesu-surat", "locality": "Vesu", "city": "Surat", "state": "Gujarat",
     "osm": "way/949321646", "lat": 21.1371079, "lon": 72.788677, "radius_km": 1.2,
     "match": ["vesu", "vip road", "bhatar", "althan"]},
    # Kochi. MG Road is a road, not an OSM place: centre = Ibis Kochi City Centre on MG Road.
    {"key": "mg-road-kochi", "locality": "MG Road", "city": "Kochi", "state": "Kerala",
     "osm": "way/768150145", "lat": 9.9811086, "lon": 76.2827595, "radius_km": 1.2,
     "match": ["mg road", "m.g. road", "m g road", "mahatma gandhi", "ernakulam", "ravipuram", "shenoys", "pallimukku", "jos junction"]},
    # Coimbatore. R.S. Puram has no place node: centre = the B-2 R.S. Puram police station node.
    {"key": "rs-puram-coimbatore", "locality": "R.S. Puram", "city": "Coimbatore", "state": "Tamil Nadu",
     "osm": "node/13001849060", "lat": 11.0053262, "lon": 76.9500311, "radius_km": 1.0,
     "match": ["r.s. puram", "rs puram", "r s puram", "r.s puram", "rspuram", "dbt road", "dr. rajendra prasad", "cowley brown"]},
    # Chennai. Anna Nagar centre = Anna Nagar Tower Park (the Anna Nagar place node is a different area in Tiruvottiyur).
    {"key": "anna-nagar-chennai", "locality": "Anna Nagar", "city": "Chennai", "state": "Tamil Nadu",
     "osm": "way/24240071", "lat": 13.0865345, "lon": 80.2142503, "radius_km": 1.2,
     "match": ["anna nagar", "annanagar", "shanthi colony", "thirumangalam", "2nd avenue", "3rd avenue"]},
    # Patna. Boring Road is a road: centre = the Boring Road way near the Boring Road crossing.
    {"key": "boring-road-patna", "locality": "Boring Road", "city": "Patna", "state": "Bihar",
     "osm": "way/746885310", "lat": 25.611005, "lon": 85.1208328, "radius_km": 1.0,
     "match": ["boring", "patliputra", "sri krishna puri", "srikrishnapuri", "ss place"]},
    # Bhubaneswar. Centre = the Saheed Nagar admin boundary way.
    {"key": "saheed-nagar-bhubaneswar", "locality": "Saheed Nagar", "city": "Bhubaneswar", "state": "Odisha",
     "osm": "way/466578732", "lat": 20.2886824, "lon": 85.8488154, "radius_km": 1.0,
     "match": ["saheed nagar", "shaheed nagar", "sahid nagar", "satya nagar", "janpath"]},
]

# Batch 6 (2026-12-10): 15 high-density metro localities. Centres from Nominatim on the OSM element
# named per row. Delhi localities without a place node use their admin boundary's centroid. Juhu
# replaces Bandra (Bandra West is in batch 1); Malleshwaram replaces Indiranagar/Koramangala
# (both in batch 1); Vasant Kunj stands for "Karama/Vasant Kunj" (Karama is not a Delhi locality).
LOCALITIES_BATCH6: list[dict[str, Any]] = [
    {"key": "dwarka", "locality": "Dwarka", "city": "New Delhi", "state": "Delhi",
     "osm": "relation/2816412", "lat": 28.5778130, "lon": 77.0582406, "radius_km": 1.5, "match": ["dwarka"]},
    {"key": "rohini", "locality": "Rohini", "city": "New Delhi", "state": "Delhi",
     "osm": "relation/3512861", "lat": 28.7023192, "lon": 77.1168821, "radius_km": 1.5, "match": ["rohini"]},
    {"key": "janakpuri", "locality": "Janakpuri", "city": "New Delhi", "state": "Delhi",
     "osm": "relation/3448436", "lat": 28.6219272, "lon": 77.0874757, "radius_km": 1.3, "match": ["janakpuri", "janak puri"]},
    {"key": "vasant-kunj", "locality": "Vasant Kunj", "city": "New Delhi", "state": "Delhi",
     "osm": "relation/3562238", "lat": 28.5292495, "lon": 77.1541335, "radius_km": 1.3, "match": ["vasant kunj"]},
    {"key": "sector-50-noida", "locality": "Sector 50", "city": "Noida", "state": "Uttar Pradesh",
     "osm": "way/67091339", "lat": 28.5711552, "lon": 77.3674862, "radius_km": 1.0, "match": ["sector 50", "sector-50"]},
    {"key": "malleshwaram", "locality": "Malleshwaram", "city": "Bengaluru", "state": "Karnataka",
     "osm": "node/427595936", "lat": 13.0027353, "lon": 77.5703253, "radius_km": 1.2, "match": ["malleshwaram", "malleswaram"]},
    {"key": "electronic-city", "locality": "Electronic City", "city": "Bengaluru", "state": "Karnataka",
     "osm": "node/459501900", "lat": 12.8496783, "lon": 77.6649749, "radius_km": 1.5, "match": ["electronic city", "electronics city", "hosur road"]},
    {"key": "juhu", "locality": "Juhu", "city": "Mumbai", "state": "Maharashtra",
     "osm": "node/1640244289", "lat": 19.1070215, "lon": 72.8275275, "radius_km": 1.2, "match": ["juhu"]},
    {"key": "thane-west", "locality": "Thane West", "city": "Thane", "state": "Maharashtra",
     "osm": "relation/7120000", "lat": 19.1943294, "lon": 72.9701779, "radius_km": 1.5, "match": ["thane"]},
    {"key": "vashi", "locality": "Vashi", "city": "Navi Mumbai", "state": "Maharashtra",
     "osm": "node/619090921", "lat": 19.0757840, "lon": 72.9952364, "radius_km": 1.2, "match": ["vashi"]},
    {"key": "kukatpally", "locality": "Kukatpally", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/1184187429", "lat": 17.4930841, "lon": 78.4054408, "radius_km": 1.2, "match": ["kukatpally", "kukkatpally", "kphb"]},
    {"key": "ameerpet", "locality": "Ameerpet", "city": "Hyderabad", "state": "Telangana",
     "osm": "node/2461447803", "lat": 17.4375012, "lon": 78.4482505, "radius_km": 1.0, "match": ["ameerpet"]},
    {"key": "tollygunge", "locality": "Tollygunge", "city": "Kolkata", "state": "West Bengal",
     "osm": "node/1350661689", "lat": 22.4986360, "lon": 88.3453908, "radius_km": 1.2, "match": ["tollygunge"]},
    {"key": "ballygunge", "locality": "Ballygunge", "city": "Kolkata", "state": "West Bengal",
     "osm": "node/10676698127", "lat": 22.5280337, "lon": 88.3659084, "radius_km": 1.2, "match": ["ballygunge"]},
    {"key": "alkapuri-vadodara", "locality": "Alkapuri", "city": "Vadodara", "state": "Gujarat",
     "osm": "node/2022818566", "lat": 22.3101726, "lon": 73.1756893, "radius_km": 1.2, "match": ["alkapuri", "race course", "racecourse"]},
]

BATCHES: dict[str, list[dict[str, Any]]] = {"metro-batch1": LOCALITIES, "metro-batch2": LOCALITIES_BATCH2, "metro-batch3": LOCALITIES_BATCH3, "metro-batch4": LOCALITIES_BATCH4, "metro-batch5": LOCALITIES_BATCH5, "metro-batch6": LOCALITIES_BATCH6}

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


def build_rows(elements: list[dict[str, Any]], retrieved: str, locs: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    cmap = cuisine_map()
    by_key = {l["key"]: l for l in (locs or LOCALITIES)}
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
    p.add_argument("--batch", default="metro-batch1", choices=sorted(BATCHES), help="Locality batch (default: metro-batch1)")
    p.add_argument("--out", help="CSV to write (default: pipeline/raw/directory/osm-<batch>.csv)")
    p.add_argument("--endpoint", default=OVERPASS, help="Overpass API interpreter URL")
    p.add_argument("--from-snapshot", metavar="JSON", help="Build from a saved snapshot instead of querying Overpass")
    p.add_argument("--snapshot-out", metavar="JSON", help="Also save the raw elements fetched from Overpass")
    p.add_argument("--only", action="append", metavar="KEY", help="Limit to these locality keys (repeatable)")
    args = p.parse_args(argv)

    out = Path(args.out) if args.out else RAW_DIR / f"osm-{args.batch}.csv"
    locs = [l for l in BATCHES[args.batch] if not args.only or l["key"] in args.only]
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

    rows = build_rows(elements, retrieved, locs)
    write_csv(rows, out)
    counts: dict[str, int] = {}
    for r in rows:
        counts[r["locality"]] = counts.get(r["locality"], 0) + 1
    print(f"[osm] {len(rows)} outlet rows written to {out}: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
