import json
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from train_lead_model import (  # noqa: E402
    LEAD_FEATURE_NAMES,
    PRIOR_WEIGHTS,
    extract_lead_features,
    train_lead_model_dict,
)


def make_lead(lead_id: str, **overrides):
    base = {
        "id": lead_id,
        "company_name": f"Company {lead_id}",
        "niche": "Local Services",
        "source": "google_maps",
        "status": "qualified",
        "weakness": "General conversion gap",
        "signals": [],
        "opens": 0,
        "clicks": 0,
        "replies": 0,
    }
    base.update(overrides)
    return base


class TrainLeadModelTests(unittest.TestCase):
    def test_extract_lead_features_parity(self):
        lead = make_lead(
            "f1",
            niche="Cosmetic Dental Clinic",
            email="dr@smile.com",
            phone="512-555-0100",
            website_url="https://smile.com",
            instagram_url="https://instagram.com/smile",
            linkedin_url="https://linkedin.com/company/smile",
            rating=4.8,
            reviews_count=200,
            weakness="Mobile performance is weak enough to lose visitors",
            signals=[
                {"label": "Performance", "value": "39/100", "severity": "critical"},
                {"label": "SEO", "value": "70/100", "severity": "warning"},
                {"label": "Mobile viewport", "value": "Missing responsive viewport", "severity": "critical"},
                {"label": "Conversion CTA", "value": "No obvious booking CTA", "severity": "critical"},
                {"label": "Architecture", "value": "SPA layout detected", "severity": "warning"},
            ],
        )
        feats = extract_lead_features(lead)
        self.assertEqual(set(feats.keys()), set(LEAD_FEATURE_NAMES))
        self.assertEqual(feats["has_email"], 1.0)
        self.assertEqual(feats["has_phone"], 1.0)
        self.assertEqual(feats["has_website"], 1.0)
        self.assertEqual(feats["has_instagram"], 1.0)
        self.assertEqual(feats["has_linkedin"], 1.0)
        self.assertGreater(feats["rating_norm"], 0.9)
        self.assertGreater(feats["reviews_log"], 0.5)
        self.assertEqual(feats["low_perf"], 1.0)
        self.assertEqual(feats["low_seo"], 1.0)
        self.assertEqual(feats["no_viewport"], 1.0)
        self.assertEqual(feats["no_booking_cta"], 1.0)
        self.assertEqual(feats["is_spa"], 1.0)
        self.assertEqual(feats["high_ticket_niche"], 1.0)

    def test_stdin_cli_trains_sklearn_model_with_high_roc_auc_and_gbm_benchmark(self):
        leads = []
        events = []
        for i in range(12):
            leads.append(
                make_lead(
                    f"win-{i}",
                    niche="Dental Clinics",
                    city="Austin",
                    source="google_maps",
                    matched_keyword="cosmetic dentist Austin",
                    email=f"owner{i}@dental.com",
                    phone=f"512-555-01{i:02d}",
                    website_url=f"https://dental{i}.com",
                    demo_url=f"https://demo.example.com/{i}",
                    rating=4.8,
                    reviews_count=180 + i * 5,
                    status="converted" if i % 2 == 0 else "outreach_sent",
                    hot_rating="hot" if i % 2 == 1 else None,
                    weakness="Slow mobile performance and missing booking CTA",
                    signals=[
                        {"label": "Performance", "value": "42/100", "severity": "critical"},
                        {"label": "Conversion CTA", "value": "No obvious booking CTA", "severity": "critical"},
                    ],
                )
            )
            if i == 0:
                events.append({"id": "evt-win", "lead_id": "win-0", "event_type": "converted"})

        for i in range(12):
            leads.append(
                make_lead(
                    f"loss-{i}",
                    niche="Gift Shop",
                    city="Dallas",
                    source="csv",
                    matched_keyword="gift shop Dallas",
                    rating=3.0,
                    reviews_count=3,
                    status="skipped" if i % 2 == 0 else "outreach_sent",
                    hot_rating="cold" if i % 2 == 1 else None,
                    weakness="Minor visual polish",
                    signals=[{"label": "Performance", "value": "94/100", "severity": "positive"}],
                )
            )

        script_path = Path(__file__).resolve().parent / "train_lead_model.py"
        proc = subprocess.run(
            [sys.executable, str(script_path), "--stdin"],
            input=json.dumps({"leads": leads, "events": events}),
            text=True,
            capture_output=True,
            check=True,
        )
        state = json.loads(proc.stdout)

        self.assertEqual(state["trainer"], "python-sklearn")
        self.assertEqual(state["sampleCount"], 24)
        self.assertEqual(state["positiveCount"], 12)
        self.assertIn("featureMeans", state)
        self.assertIn("featureScales", state)
        self.assertGreaterEqual(state["metrics"]["rocAuc"], 0.75)
        self.assertIn("gbmBenchmarkAuc", state["metrics"])
        self.assertGreater(state["weights"]["has_email"], 0.0)
        self.assertGreater(state["weights"]["high_ticket_niche"], 0.0)
        self.assertEqual(state["demoLift"]["withDemoCount"], 12)
        self.assertEqual(state["demoLift"]["withoutDemoCount"], 12)
        self.assertGreater(state["demoLift"]["withDemoWinRate"], state["demoLift"]["withoutDemoWinRate"])

    def test_cold_start_and_single_class_fallback(self):
        few_leads = [
            make_lead("c1", niche="Law Firms", hot_rating="hot", email="a@law.com"),
            make_lead("c2", niche="Law Firms", hot_rating="hot", email="b@law.com"),
            make_lead("c3", niche="Bakery", hot_rating="cold"),
        ]
        state = train_lead_model_dict(few_leads, [])
        self.assertEqual(state["trainer"], "python-sklearn")
        self.assertEqual(state["sampleCount"], 3)
        self.assertEqual(state["metrics"]["modelFamily"], "PriorHeuristicFallback")
        self.assertEqual(state["weights"], PRIOR_WEIGHTS)
        self.assertNotIn("featureMeans", state)

        empty_state = train_lead_model_dict([], [])
        self.assertEqual(empty_state["sampleCount"], 0)
        self.assertEqual(empty_state["trainer"], "python-sklearn")


if __name__ == "__main__":
    unittest.main()
