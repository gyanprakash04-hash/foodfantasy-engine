"""OpenStreetMap rules: pipeline validation, hub-first drip, and fetch_osm_outlets.py mapping.

All elements below are synthetic ("Test …" names, ids under 100). Run: npm run test:py
"""
import json
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import fetch_osm_outlets as fo  # noqa: E402
import pseo_food_pipeline as pp  # noqa: E402

TODAY = date(2026, 12, 1)
LOC = {"locality": "Test Nagar", "city": "Test City", "state": "Delhi", "lat": 28.5, "lon": 77.2,
       "radius_km": 1.0, "match": ["test nagar"]}


def osm(name="Test Cafe", i=1, cuisine="pizza", locality="Test Nagar", **over):
    rec = {
        "id": f"osm-node-{i}", "name": name, "outlet_type": "cafe", "city": "Test City", "locality": locality,
        "state": "Delhi", "address": "", "lat": 28.49 + i * 0.001, "lng": 77.2, "phone": "", "price_for_two": "",
        "is_pure_veg": "false", "rating": "", "review_count": "", "rating_source": "", "must_try_dishes_json": "",
        "tags_json": "", "editorial_summary": "", "pros_json": "", "cons_json": "", "faqs_json": "",
        "is_claimed": "false", "data_source": "openstreetmap",
        "source_reference": f"https://www.openstreetmap.org/node/{i}", "verified_at": "2025-06-01",
        "cuisines_json": json.dumps([cuisine]), "opening_hours": "", "website": "", "amenities_json": "",
        "retrieved_at": "2026-12-01",
    }
    rec.update(over)
    return rec


class OsmValidationTests(unittest.TestCase):
    def rejected(self, rec, fragment):
        with self.assertRaises(pp.ValidationError) as ctx:
            pp.validate_record(rec, today=TODAY)
        self.assertTrue(any(fragment in m for m in ctx.exception.errors), ctx.exception.errors)

    def test_minimal_osm_record_passes_without_address_or_price(self):
        e = pp.validate_record(osm(), today=TODAY)
        self.assertIsNone(e["address"])
        self.assertIsNone(e["price_for_two"])
        self.assertIsNone(e["rating"])
        self.assertEqual(e["cuisines"], ["pizza"])

    def test_osm_cannot_carry_invented_fields(self):
        self.rejected(osm(price_for_two="500"), "price")
        self.rejected(osm(rating="4.5", review_count="10", rating_source="foodfantasy_user_ratings"), "rating")
        self.rejected(osm(must_try_dishes_json=json.dumps([{"dish_name": "Test", "mention_count": 3}])), "dish")
        self.rejected(osm(editorial_summary="Lovely place."), "editorial")

    def test_osm_reference_and_vocabulary(self):
        self.rejected(osm(source_reference="https://maps.google.com/x"), "source_reference")
        self.rejected(osm(cuisines_json=json.dumps(["not-a-cuisine"])), "cuisine")
        self.rejected(osm(cuisines_json="[]"), "cuisine")
        self.rejected(osm(retrieved_at=""), "retrieved_at")


class HubFirstPublishTests(unittest.TestCase):
    def test_completes_a_hub_of_three_before_scattering(self):
        conn = pp.connect(":memory:")
        recs = [osm(f"Test Pizza {chr(64 + i)}", i, "pizza") for i in range(1, 4)]
        recs += [osm(f"Test Burger {chr(64 + i)}", 10 + i, "burgers") for i in range(1, 3)]
        recs += [osm(f"Test Sushi {chr(64 + i)}", 20 + i, "japanese", locality="Other Nagar") for i in range(1, 4)]
        pp.ingest(conn, recs, today=TODAY)
        ids = pp.publish(conn, 6)
        names = {r[0] for r in conn.execute(
            "SELECT name FROM food_directory_entities WHERE id IN (%s)" % ",".join("?" * len(ids)), ids)}
        # Two clusters that reach 3 outlets win over the burger pair, which can never form a hub.
        self.assertEqual(names, {f"Test Pizza {chr(64 + i)}" for i in range(1, 4)} | {f"Test Sushi {chr(64 + i)}" for i in range(1, 4)})


class FetchMappingTests(unittest.TestCase):
    cmap = fo.cuisine_map()

    def el(self, **tags):
        base = {"amenity": "cafe", "name": "Test Cafe", "cuisine": "coffee_shop"}
        base.update(tags)
        return {"type": "node", "id": 7, "lat": 28.5001, "lon": 77.2001, "timestamp": "2024-03-02T10:00:00Z", "tags": base}

    def test_maps_only_recorded_tags(self):
        row = fo.element_to_row(self.el(**{"addr:street": "Test Road", "diet:vegetarian": "only",
                                           "opening_hours": "Mo-Su 09:00-21:00"}), LOC, self.cmap, "2026-12-01")
        self.assertEqual(row["id"], "osm-node-7")
        self.assertEqual(row["address"], "Test Road")
        self.assertEqual(row["is_pure_veg"], "true")
        self.assertEqual(json.loads(row["cuisines_json"]), ["coffee"])
        self.assertEqual(row["verified_at"], "2024-03-02")
        self.assertEqual(row["source_reference"], "https://www.openstreetmap.org/node/7")
        for k in ("price_for_two", "rating", "review_count", "must_try_dishes_json", "editorial_summary", "phone"):
            self.assertEqual(row[k], "", k)
        pp.validate_record(row, today=TODAY)  # what the fetcher writes, the pipeline accepts

    def test_skips_unusable_elements(self):
        self.assertIsNone(fo.element_to_row(self.el(name=""), LOC, self.cmap, "2026-12-01"))
        self.assertIsNone(fo.element_to_row(self.el(cuisine="martian"), LOC, self.cmap, "2026-12-01"))
        self.assertIsNone(fo.element_to_row(self.el(**{"disused:amenity": "cafe"}), LOC, self.cmap, "2026-12-01"))
        self.assertIsNone(fo.element_to_row(self.el(**{"addr:suburb": "Elsewhere"}), LOC, self.cmap, "2026-12-01"))
        far = self.el(); far["lat"] = 28.6
        self.assertIsNone(fo.element_to_row(far, LOC, self.cmap, "2026-12-01"))

    def test_cuisines_generic_last_and_phones_checked(self):
        self.assertEqual(fo.map_cuisines("indian;pizza;unknown", self.cmap), ["pizza", "indian"])
        self.assertIsNone(fo.first_phone({"phone": "+91 9999999999"}))
        self.assertIsNone(fo.first_phone({"phone": "12"}))
        self.assertIsNone(fo.website({"website": "not a url"}))
        self.assertIsNone(fo.address({"addr:postcode": "110024"}))


if __name__ == "__main__":
    unittest.main()


class OsmBatchConfigTests(unittest.TestCase):
    def test_batches_have_unique_keys_and_needed_fields(self):
        keys = []
        for batch, locs in fo.BATCHES.items():
            for loc in locs:
                for field in ("key", "locality", "city", "state", "osm", "lat", "lon", "radius_km", "match"):
                    self.assertIn(field, loc, f"{batch}/{loc.get('key')} lacks {field}")
                self.assertRegex(loc["osm"], r"^(node|way|relation)/\d+$")
                self.assertTrue(0 < loc["radius_km"] <= 1.5)
                keys.append(loc["key"])
        self.assertEqual(len(keys), len(set(keys)), "a locality key is used twice")
        self.assertEqual(len(fo.BATCHES["metro-batch2"]), 18)

    def test_build_rows_uses_the_batch_it_is_given(self):
        loc = dict(LOC, key="test-batch2-nagar")
        el = {"loc": "test-batch2-nagar", "type": "node", "id": 42, "version": 1, "timestamp": "2025-06-01T00:00:00Z",
              "lat": 28.5, "lon": 77.2, "tags": {"amenity": "cafe", "name": "Test Batch Cafe", "cuisine": "pizza"}}
        self.assertEqual(fo.build_rows([el], "2026-12-02"), [])  # unknown to batch 1
        rows = fo.build_rows([el], "2026-12-02", [loc])
        self.assertEqual([r["name"] for r in rows], ["Test Batch Cafe"])
