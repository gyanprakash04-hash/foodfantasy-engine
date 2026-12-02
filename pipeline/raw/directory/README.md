# Directory input batches

Drop verified outlet batches here as `.csv` or `.json` (array of objects). Files starting with `_` are templates and are skipped.
`_template-outlets.csv` has the exact header. Then run:

```bash
npm run directory:ingest             # validate, dedupe, score, upsert into pipeline/directory.db as draft
npm run directory:publish            # promote the top 60 drafts and export src/data/directory/approved/
# or one file, anywhere:  python3 scripts/pseo_food_pipeline.py --ingest my-outlets.csv
```

On GitHub, committing a batch here to `main` triggers `.github/workflows/daily-drip-publish.yml`: it validates the batch at once
(the run fails and lists every rejected row) and refreshes outlets that are already live. New outlets go live 60 per day through the
daily 06:00 IST run, or any number through a manual run (Actions → Daily directory drip publish → Run workflow).
An exported spreadsheet ingests as-is once its header row matches `_template-outlets.csv` exactly.

**Never add an outlet, rating, review count or phone number you did not get from one of the three accepted sources below.**
Copying listings, ratings or review text from Google Maps, Zomato, Swiggy, Justdial or similar sites breaks their terms and is rejected by policy.

| Column | Required | Rules |
| --- | --- | --- |
| `id` | no | Stable id if you have one; otherwise derived from name + locality + coordinates. |
| `name` | yes | Outlet name as shown on its signboard. |
| `outlet_type` | yes | `restaurant`, `cafe`, `dhaba`, `cloud_kitchen` or `sweet_shop`. |
| `city`, `locality`, `state`, `address` | yes | `city_slug` / `locality_slug` are derived when blank. |
| `lat`, `lng` | yes | Decimal degrees, must be inside India. Used for dedupe (< 50 m + similar name) and "nearest within 3 km". |
| `phone` | no | Only the outlet's public business number. Normalised to national digits for dedupe. Leave blank if unknown. |
| `price_for_two` | yes | Whole rupees. |
| `is_pure_veg`, `is_claimed` | yes / no | `true` / `false`. |
| `rating`, `review_count` | no | Leave both blank unless you have real ratings. |
| `rating_source` | if rated | `foodfantasy_field_visit` or `foodfantasy_user_ratings` (collected by FoodFantasy.in: shown as AggregateRating schema and on the owner badge), or `licensed_third_party` (shown with attribution, never marked up). |
| `must_try_dishes_json` | yes | `[{"dish_name":"Chole Bhature","mention_count":12,"estimated_kcal_note":"..."}]`. `dish_slug` is derived. `mention_count` = times recommended in your own visit notes or first-party reader feedback. `estimated_kcal_note` only if it cites a basis (e.g. a FoodFantasy nutrition page). |
| `tags_json` | no | `{"family_friendly":true,"parking_available":false,"late_night":false,"rooftop":false,"avg_wait_time":"10-15 min","hygiene_note":"Open kitchen"}` |
| `editorial_summary` | yes | 90 to 120 words of original Indian English written from the visit. No pasted review text (long quotations are rejected). |
| `pros_json` / `cons_json` | yes | Exactly 3 / exactly 2 strings. |
| `faqs_json` | yes | Exactly 3 `{"question","answer"}` objects specific to the outlet and its dishes. |
| `data_source` | yes | `field_visit`, `owner_submission` (owner confirmed via the Claim form) or `licensed_dataset`. |
| `source_reference` | yes | Visit log id, owner email thread / form id, or licence + dataset version. Not published on the site. |
| `verified_at` | yes | `YYYY-MM-DD` the details were last checked. |

Rejected rows, with reasons, are written to `pipeline/directory-ingest-report.json` (git-ignored).

## OpenStreetMap batches (`osm-*.csv`)

`scripts/fetch_osm_outlets.py` builds these from OpenStreetMap (ODbL 1.0) for the localities listed in the script. A live run queries Overpass and can save a snapshot (`--snapshot-out`); `--from-snapshot pipeline/sources/osm/<file>.json` rebuilds the CSV offline.

Rules the pipeline enforces for `data_source=openstreetmap`:

- Only fields OSM records: name, type, coordinates, address (from `addr:*` only), phone, website, `opening_hours`, cuisine tags, `diet:*` and amenity yes/no tags. Price, rating, dishes, summary, pros, cons and FAQs must stay empty.
- `source_reference` is the OSM element URL, `verified_at` is the element's last edit date, `retrieved_at` is the download date.
- `cuisines_json` uses slugs from `src/data/directory/cuisines.json`. A cuisine hub is built only once 3 published outlets in one locality share it, and it is listed alphabetically because nothing is rated.
- Every page showing OSM data credits "© OpenStreetMap contributors" with the ODbL link, and the derived database is republished at `/data/openstreetmap-outlets.json` (share-alike).
- An OSM place page is indexed only with an address plus hours, phone or website. Thinner ones are built as noindex and left out of `sitemap-pseo.xml`.
