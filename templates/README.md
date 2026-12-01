# Data entry templates

Copy a template into `pipeline/raw/` (rename it, e.g. `kfc-india-2026-12.csv`), fill one row per item, run `npm run ingest`, then read `src/data/quarantine/quarantine-report.json`. Both templates use `;` as the separator so commas inside names are safe. Leave a cell **empty** when the source does not state the value. Never type an estimate.

## Rules for every row
- Copy numbers exactly as printed (keep decimals). Do not round.
- `sourceUrl` = the exact PDF or page the numbers came from (plain URL, no markdown).
- `verifiedAt` = the date you read the source (YYYY-MM-DD).
- `status` = `approved` only after a second look at the source; otherwise `review`.
- Multi-value cells use `|`: `allergens` = `Gluten|Milk|Soy`; `additionalServings` = `Medium (109 g):109|Large (154 g):154`.

## `pipeline/raw/_template-packaged-foods.csv` (pack labels: Amul, Britannia, Haldiram's, Nestlé, ITC …)
Files starting with `_` in `pipeline/raw/` are skipped by ingest, so the template can live there. Copy it to e.g. `britannia-2026-12.csv` and fill one row per product **and pack size**; rows with the same slug (same brand + product name) merge onto one page, and conflicting per-100 g values are quarantined.

| Column | Fill with |
| --- | --- |
| `id` | `<brand>-<product>-<pack g>`, e.g. `britannia-good-day-cashew-200` |
| `slug` | Leave empty: generated from brand + productName |
| `brand` / `productName` | As printed on the pack (no ™/®); keep pack size **out** of the name |
| `category` | `packaged-snacks`, `biscuits-bakery`, `dairy-beverages`, `cooked-meals` or `health-supplements` |
| `isVegetarian` | `true` for the green dot, `false` for brown; empty if no mark |
| `servingSizeG` / `servingLabel` | The label's serving, e.g. `25` / `3 Biscuits (25g)` |
| `packSizesG` | This pack's net weight, e.g. `200` (several: `75|200`) |
| `per100g.*` | Per 100 g column of the label (required) |
| `perServing.*` | Per-serve column if printed |
| `ingredients` | In label order, `|`-separated |
| `allergens` | From the allergen statement, `|`-separated |
| `sourceUrl` | Brand's official product page or label image URL |
| `sourceType` | `official-label` |

## `qsr-menu.template.csv` (restaurant / QSR charts)
| Column | Fill with |
| --- | --- |
| `id` | `<chain>-<year>-<short-name>`, e.g. `kfc-in-2026-popcorn-chicken-reg` |
| `brand` | Chain as it operates in India, e.g. `KFC India` |
| `productName` | Menu name as printed, without ™/® |
| `category` | `qsr-menu` |
| `isVegetarian` | `true`/`false` **only if the chart marks it** (veg/non-veg symbol); otherwise empty |
| `servingSizeG` | Serving weight in **grams**. Items listed only in ml (drinks) cannot be converted. Skip them for now |
| `servingLabel` | e.g. `Regular (77 g)` |
| `additionalServings` | Other sizes of the **same recipe** (see above) |
| `per100g.*` | Fill if the chart prints per-100 g values |
| `perServing.*` | Fill if the chart prints per-serving values |
| `per100gDerived` | `true` **only** when the chart has per-serving values and no per-100 g column. The pipeline then computes per-100 g from the serving weight and the page says so |
| `allergens` | As printed ("Contains"); keep "may contain" items out or prefix them `May contain:` |
| `customizationNotes` | Regional scope, e.g. `Values published for West & South India restaurants` |
| `sourceType` | `official-menu` |

## `ifct-2017.template.csv` (ICMR-NIN Indian Food Composition Tables 2017)
IFCT 2017 covers **raw** foods (cereals, pulses, vegetables, fruits, milk, meat) per 100 g edible portion. It does **not** contain cooked dishes like roti or dal tadka. Those need a separate published recipe database, so do not compute them yourself.

| Column | Fill with |
| --- | --- |
| `id` | `ifct-<food code>`, e.g. `ifct-A019` (the code printed in the table) |
| `slug` | Readable URL, e.g. `wheat-flour-atta-whole` (set it, or the brand gets prefixed) |
| `brand` | `IFCT 2017` (hidden on pages; staples have no brand hub) |
| `productName` | Food name as printed, plus a clarifier if needed, e.g. `Wheat flour, atta (whole)` |
| `category` | `staple-ingredients` |
| `servingSizeG` / `servingLabel` | `100` / `100 g (edible portion)` |
| `per100g.energyKj` | The ENERC value **in kJ** as printed; the pipeline converts to kcal (÷ 4.184) |
| `per100g.proteinG` | PROTCNT |
| `per100g.carbohydrateG` | CHOAVLDF (available carbohydrate) |
| `per100g.totalFatG` | FATCE |
| `per100g.fiberG` | FIBTG (total dietary fibre) |
| `per100g.saturatedFatG`, `sugarsG`, `sodiumMg` | Only from the matching IFCT table for the same food code |
| `sourceUrl` | `https://nin.res.in/ebooks/IFCT2017.pdf` (check the link still opens) |
| `sourceType` | `database` |
| `sourceCitation` | `Longvah T, Ananthan R, Bhaskarachary K, Venkaiah K. Indian Food Composition Tables 2017. National Institute of Nutrition (ICMR), Hyderabad.` |

**Licence note:** IFCT is published by ICMR-NIN. Individual nutrient facts with citation are normal practice, but republishing large parts of the table may need NIN's permission. Ask NIN before ingesting the full table.
