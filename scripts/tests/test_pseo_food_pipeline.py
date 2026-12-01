"""unittest suite for scripts/pseo_food_pipeline.py.

Run: npm run test:py  (python3 -m unittest discover -s scripts/tests -p "test_*.py")
All outlets below are synthetic test fixtures ("Test Outlet …", 99999-numbers). They exist
only in this file and must never be copied into pipeline/raw/ or src/data/.
"""
import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import pseo_food_pipeline as pp  # noqa: E402

TODAY = date(2026, 12, 1)
SUMMARY = " ".join(["Synthetic fixture text for the unit test only."] * 12)  # 96 words


def fixture(name="Test Outlet Alpha", lat=28.5677, lng=77.2433, **over):
    rec = {
        "name": name,
        "outlet_type": "restaurant",
        "city": "Test City",
        "locality": "Test Nagar",
        "state": "Delhi",
        "address": "Fixture address, not a real place",
        "lat": lat,
        "lng": lng,
        "phone": "",
        "price_for_two": "400",
        "is_pure_veg": "true",
        "rating": "",
        "review_count": "",
        "rating_source": "",
        "must_try_dishes_json": json.dumps([{"dish_name": "Test Dish", "mention_count": 3, "estimated_kcal_note": ""}]),
        "tags_json": json.dumps({"family_friendly": True, "late_night": False}),
        "editorial_summary": SUMMARY,
        "pros_json": json.dumps(["p1", "p2", "p3"]),
        "cons_json": json.dumps(["c1", "c2"]),
        "faqs_json": json.dumps([{"question": f"q{i}", "answer": f"a{i}"} for i in range(3)]),
        "is_claimed": "false",
        "data_source": "field_visit",
        "source_reference": "unit test",
        "verified_at": "2026-11-30",
    }
    rec.update(over)
    return rec


class BayesianMathTests(unittest.TestCase):
    def test_formula_matches_spec(self):
        # ((3.8*30) + (4.6*120)) / (30+120) = 666/150 = 4.44
        self.assertEqual(pp.bayesian_score(4.6, 120), 4.44)
        # ((3.8*30) + (5*2)) / 32 = 124/32 = 3.875
        self.assertEqual(pp.bayesian_score(5.0, 2), 3.875)

    def test_rounds_to_four_places(self):
        self.assertEqual(pp.bayesian_score(4.3, 7), round((114 + 4.3 * 7) / 37, 4))

    def test_no_rating_is_prior_mean(self):
        self.assertEqual(pp.bayesian_score(None, 0), 3.8)
        self.assertEqual(pp.bayesian_score(None, 50), 3.8)

    def test_few_perfect_reviews_rank_below_many_good_ones(self):
        self.assertLess(pp.bayesian_score(5.0, 3), pp.bayesian_score(4.5, 400))

    def test_score_stored_on_ingest(self):
        conn = pp.connect(":memory:")
        pp.ingest(conn, [fixture(rating="4.6", review_count="120", rating_source="foodfantasy_field_visit")], today=TODAY)
        self.assertEqual(conn.execute("SELECT bayesian_score FROM food_directory_entities").fetchone()[0], 4.44)


class ValidationTests(unittest.TestCase):
    def test_valid_fixture_passes(self):
        e = pp.validate_record(fixture(), today=TODAY)
        self.assertEqual(e["locality_slug"], "test-nagar")
        self.assertEqual(e["must_try_dishes"][0]["dish_slug"], "test-dish")
        self.assertIsNone(e["must_try_dishes"][0]["estimated_kcal_note"])

    def assertRejected(self, rec, fragment):
        with self.assertRaises(pp.ValidationError) as ctx:
            pp.validate_record(rec, today=TODAY)
        self.assertTrue(any(fragment in m for m in ctx.exception.errors), ctx.exception.errors)

    def test_rating_needs_a_named_source(self):
        self.assertRejected(fixture(rating="4.2", review_count="10"), "rating_source")

    def test_scraped_source_rejected(self):
        self.assertRejected(fixture(data_source="google_maps_scrape"), "data_source")

    def test_summary_word_count(self):
        self.assertRejected(fixture(editorial_summary="Too short."), "90-120 words")

    def test_pasted_review_quote_rejected(self):
        quoted = SUMMARY[:300] + ' "' + "this place is amazing and the food is great " * 2 + '"'
        self.assertRejected(fixture(editorial_summary=quoted), "quotation")

    def test_exact_pros_cons_faq_counts(self):
        self.assertRejected(fixture(pros_json=json.dumps(["a", "b"])), "pros")
        self.assertRejected(fixture(cons_json=json.dumps(["a", "b", "c"])), "cons")

    def test_coordinates_must_be_in_india(self):
        self.assertRejected(fixture(lat=51.5, lng=-0.12), "outside India")

    def test_bad_phone_rejected(self):
        self.assertRejected(fixture(phone="12"), "phone")

    def test_future_verification_date_rejected(self):
        self.assertRejected(fixture(verified_at="2027-01-01"), "future")


class DeduplicationTests(unittest.TestCase):
    def setUp(self):
        self.conn = pp.connect(":memory:")

    def count(self):
        return self.conn.execute("SELECT COUNT(*) FROM food_directory_entities").fetchone()[0]

    def test_phone_normalisation(self):
        for raw in ("+91 99999 00001", "099999-00001", "919999900001", "0091 9999900001"):
            self.assertEqual(pp.normalize_phone(raw), "9999900001")

    def test_same_phone_merges(self):
        pp.ingest(self.conn, [fixture(phone="+91 99999 00001")], today=TODAY)
        rep = pp.ingest(self.conn, [fixture(name="Totally Different Name", lat=28.60, lng=77.30, phone="09999900001")], today=TODAY)
        self.assertEqual(self.count(), 1)
        self.assertEqual(len(rep["updated"]), 1)

    def test_same_phone_other_city_does_not_merge(self):
        pp.ingest(self.conn, [fixture(phone="9999900001")], today=TODAY)
        pp.ingest(self.conn, [fixture(name="Chain Branch", city="Other City", lat=19.07, lng=72.88, phone="9999900001")], today=TODAY)
        self.assertEqual(self.count(), 2)

    def test_close_and_similar_name_merges(self):
        pp.ingest(self.conn, [fixture(name="Test Outlet Alpha")], today=TODAY)
        # ~20 m north, name differs only by a generic word and case.
        pp.ingest(self.conn, [fixture(name="test outlet alpha restaurant", lat=28.56788)], today=TODAY)
        self.assertEqual(self.count(), 1)

    def test_close_but_different_name_kept(self):
        pp.ingest(self.conn, [fixture(name="Test Outlet Alpha")], today=TODAY)
        pp.ingest(self.conn, [fixture(name="Bravo Fixture Sweets", lat=28.56785)], today=TODAY)
        self.assertEqual(self.count(), 2)

    def test_same_name_far_apart_kept(self):
        pp.ingest(self.conn, [fixture()], today=TODAY)
        pp.ingest(self.conn, [fixture(lat=28.5700)], today=TODAY)  # ~255 m away
        self.assertEqual(self.count(), 2)
        slugs = sorted(r[0] for r in self.conn.execute("SELECT slug FROM food_directory_entities"))
        self.assertEqual(slugs, ["test-outlet-alpha-test-nagar", "test-outlet-alpha-test-nagar-test-city"])

    def test_duplicate_within_one_batch(self):
        pp.ingest(self.conn, [fixture(phone="9999900002"), fixture(phone="9999900002")], today=TODAY)
        self.assertEqual(self.count(), 1)

    def test_update_keeps_published_status_and_slug(self):
        pp.ingest(self.conn, [fixture()], today=TODAY)
        pp.publish(self.conn, 5)
        pp.ingest(self.conn, [fixture(price_for_two="650")], today=TODAY)
        row = self.conn.execute("SELECT status, price_for_two, slug FROM food_directory_entities").fetchone()
        self.assertEqual(tuple(row), ("published", 650, "test-outlet-alpha-test-nagar"))

    def test_rejected_rows_never_reach_db(self):
        rep = pp.ingest(self.conn, [fixture(outlet_type="food_truck")], today=TODAY)
        self.assertEqual(self.count(), 0)
        self.assertEqual(len(rep["rejected"]), 1)


class PublishDripTests(unittest.TestCase):
    def setUp(self):
        self.conn = pp.connect(":memory:")
        recs = [
            fixture(name=f"Test Outlet {i:02d}", lat=28.50 + i * 0.01, rating=str(3.0 + i * 0.1),
                    review_count=str(10 * i), rating_source="foodfantasy_user_ratings")
            for i in range(1, 11)
        ]
        pp.ingest(self.conn, recs, today=TODAY)

    def statuses(self):
        return dict(self.conn.execute("SELECT name, status FROM food_directory_entities"))

    def test_limit_respected_and_best_first(self):
        now = datetime(2026, 12, 1, 6, 0, tzinfo=timezone.utc)
        ids = pp.publish(self.conn, 3, now=now)
        self.assertEqual(len(ids), 3)
        published = sorted(n for n, s in self.statuses().items() if s == "published")
        self.assertEqual(published, ["Test Outlet 08", "Test Outlet 09", "Test Outlet 10"])
        stamps = {r[0] for r in self.conn.execute("SELECT published_at FROM food_directory_entities WHERE status='published'")}
        self.assertEqual(stamps, {"2026-12-01T06:00:00Z"})

    def test_successive_drips_drain_queue(self):
        self.assertEqual(len(pp.publish(self.conn, 4)), 4)
        self.assertEqual(len(pp.publish(self.conn, 4)), 4)
        self.assertEqual(len(pp.publish(self.conn, 4)), 2)
        self.assertEqual(pp.publish(self.conn, 4), [])
        self.assertTrue(all(s == "published" for s in self.statuses().values()))

    def test_zero_limit_publishes_nothing(self):
        self.assertEqual(pp.publish(self.conn, 0), [])

    def test_cli_default_limit_is_30(self):
        self.assertEqual(pp.build_parser().parse_args(["--publish-limit"]).publish_limit, 30)
        self.assertIsNone(pp.build_parser().parse_args(["--export"]).publish_limit)


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name) / "approved"
        self.conn = pp.connect(":memory:")
        pp.ingest(self.conn, [
            fixture(name="Test Outlet A", lat=28.5677, lng=77.2433),
            fixture(name="Test Outlet B", lat=28.5700, lng=77.2433),  # ~0.26 km
            fixture(name="Test Outlet C", lat=28.5800, lng=77.2433),  # ~1.37 km
            fixture(name="Test Outlet D", lat=28.5850, lng=77.2433),  # ~1.92 km
            fixture(name="Test Outlet E", lat=28.6500, lng=77.2433),  # ~9.2 km
            fixture(name="Test Outlet Draft", lat=28.5678, lng=77.2500),
        ], today=TODAY)
        self.conn.execute("UPDATE food_directory_entities SET status='published', published_at='2026-12-01T00:00:00Z' WHERE name != 'Test Outlet Draft'")

    def tearDown(self):
        self.tmp.cleanup()

    def load(self, slug):
        return json.loads((self.dir / f"{slug}.json").read_text())

    def test_only_published_exported(self):
        slugs = pp.export(self.conn, self.dir)
        self.assertEqual(len(slugs), 5)
        self.assertFalse((self.dir / "test-outlet-draft-test-nagar.json").exists())

    def test_nearby_within_3km_top3_sorted(self):
        pp.export(self.conn, self.dir)
        near = self.load("test-outlet-a-test-nagar")["nearby"]
        self.assertEqual([n["name"] for n in near], ["Test Outlet B", "Test Outlet C", "Test Outlet D"])
        self.assertTrue(all(n["distance_km"] <= 3 for n in near))
        self.assertEqual(self.load("test-outlet-e-test-nagar")["nearby"], [])

    def test_export_is_deterministic_and_replaces_stale_files(self):
        pp.export(self.conn, self.dir)
        first = {p.name: p.read_bytes() for p in self.dir.iterdir()}
        (self.dir / "stale-outlet.json").write_text("{}")
        pp.export(self.conn, self.dir)
        second = {p.name: p.read_bytes() for p in self.dir.iterdir()}
        self.assertEqual(first, second)
        self.assertEqual(list(self.dir.parent.glob(".approved-*")), [])

    def test_exported_shape(self):
        pp.export(self.conn, self.dir)
        e = self.load("test-outlet-a-test-nagar")
        self.assertIs(e["is_pure_veg"], True)
        self.assertEqual(e["status"], "published")
        self.assertEqual(e["rating_source"], "none")
        for key in ("must_try_dishes", "tags", "pros", "cons", "faqs", "nearby", "bayesian_score", "data_source"):
            self.assertIn(key, e)

    def test_sync_from_export_restores_published_state(self):
        pp.export(self.conn, self.dir)
        fresh = pp.connect(":memory:")
        self.assertEqual(pp.sync_from_export(fresh, self.dir), 5)
        n = fresh.execute("SELECT COUNT(*) FROM food_directory_entities WHERE status='published'").fetchone()[0]
        self.assertEqual(n, 5)
        pp.export(fresh, self.dir)  # round trip is byte-identical
        self.assertEqual(self.load("test-outlet-a-test-nagar")["published_at"], "2026-12-01T00:00:00Z")

    def test_cli_end_to_end(self):
        raw = Path(self.tmp.name) / "batch.json"
        raw.write_text(json.dumps([fixture(name=f"Test Cli {i}", lat=28.50 + i * 0.01) for i in range(4)]))
        db = Path(self.tmp.name) / "d.db"
        args = ["--db", str(db), "--export-dir", str(self.dir), "--report", str(Path(self.tmp.name) / "r.json")]
        self.assertEqual(pp.main(args + ["--ingest", str(raw)]), 0)
        self.assertEqual(pp.main(args + ["--publish-limit", "2", "--export"]), 0)
        self.assertEqual(len(list(self.dir.glob("*.json"))), 2)
        self.assertEqual(pp.main(args + ["--publish-limit", "--export"]), 0)
        self.assertEqual(len(list(self.dir.glob("*.json"))), 4)
        with sqlite3.connect(db) as c:
            self.assertEqual(c.execute("SELECT COUNT(*) FROM food_directory_entities WHERE status='draft'").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
