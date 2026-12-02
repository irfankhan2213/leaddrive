#!/usr/bin/env python3
"""
Offline & local cross-validated scikit-learn training pipeline for LeadDrive.

Reads leads + outreach_events from stdin, local JSON files, or Supabase PostgREST,
trains a StandardScaler + L2-regularized LogisticRegression model via StratifiedKFold
(benchmarking GradientBoostingClassifier when >= 20 samples), and emits a
LeadModelState JSON payload compatible with lib/lead-model.ts inference.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    brier_score_loss,
    f1_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler

LEAD_FEATURE_NAMES: tuple[str, ...] = (
    "has_email",
    "has_phone",
    "has_website",
    "has_instagram",
    "has_linkedin",
    "rating_norm",
    "reviews_log",
    "low_perf",
    "low_seo",
    "no_viewport",
    "no_booking_cta",
    "is_spa",
    "high_ticket_niche",
)

PRIOR_WEIGHTS: dict[str, float] = {
    "has_email": 0.9,
    "has_phone": 0.45,
    "has_website": 0.35,
    "has_instagram": 0.15,
    "has_linkedin": 0.2,
    "rating_norm": 0.55,
    "reviews_log": 0.4,
    "low_perf": 0.5,
    "low_seo": 0.35,
    "no_viewport": 0.45,
    "no_booking_cta": 0.65,
    "is_spa": 0.05,
    "high_ticket_niche": 0.75,
}
PRIOR_BIAS = -1.35

MODEL_VERSION = 1
LAPLACE_ALPHA = 2.0
C_GRID = (0.1, 0.5, 1.0, 3.0, 10.0)

HIGH_TICKET_RE = re.compile(
    r"(law|legal|attorney|med|clinic|spa|dental|dentist|orthodont|roof|solar|hvac|plumb|electric|"
    r"real estate|realtor|property|finance|wealth|consult|b2b|saas|agency|construct|remodel|"
    r"cosmetic|implant|chiro|surger|dermat)",
    re.IGNORECASE,
)
SIGNAL_SCORE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:/\s*100|%)")
LOW_PERF_TEXT_RE = re.compile(
    r"(mobile performance|slow|page speed|load time|performance is weak)",
    re.IGNORECASE,
)
LOW_SEO_TEXT_RE = re.compile(
    r"(seo fundamentals|meta description|page title|crawlable|local search visibility)",
    re.IGNORECASE,
)
SPA_RE = re.compile(r"(spa layout|spa client-rendered|single page app)", re.IGNORECASE)
NO_VIEWPORT_TEXT_RE = re.compile(
    r"(missing a responsive viewport|responsive mobile viewport)",
    re.IGNORECASE,
)
NO_BOOKING_TEXT_RE = re.compile(
    r"(booking|consultation|demo cta|quote|appointment|capture)",
    re.IGNORECASE,
)


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def sigmoid(z: float) -> float:
    safe_z = clamp(z, -20.0, 20.0)
    return 1.0 / (1.0 + math.exp(-safe_z))


def _parse_signal_numeric_score(value: str) -> float | None:
    match = SIGNAL_SCORE_RE.search(value or "")
    if match:
        try:
            num = float(match.group(1))
            return num if math.isfinite(num) else None
        except ValueError:
            return None
    try:
        num = float((value or "").strip())
        return num if math.isfinite(num) else None
    except ValueError:
        return None


def _as_signals(raw_signals: Any) -> list[dict[str, Any]]:
    if not isinstance(raw_signals, list):
        return []
    return [s for s in raw_signals if isinstance(s, dict)]


def extract_lead_features(lead: dict[str, Any]) -> dict[str, float]:
    signals = _as_signals(lead.get("signals"))
    weakness_text = f"{lead.get('weakness') or ''} {lead.get('qualification_reason') or ''}".lower()

    has_email = 1.0 if str(lead.get("email") or "").strip() else 0.0
    has_phone = 1.0 if str(lead.get("phone") or "").strip() else 0.0
    has_website = 1.0 if str(lead.get("website_url") or "").strip() else 0.0
    has_instagram = (
        1.0
        if str(lead.get("instagram_url") or "").strip()
        or any("instagram" in str(s.get("label") or "").lower() for s in signals)
        else 0.0
    )
    has_linkedin = (
        1.0
        if str(lead.get("linkedin_url") or "").strip()
        or any("linkedin" in str(s.get("label") or "").lower() for s in signals)
        else 0.0
    )

    raw_rating = lead.get("rating")
    rating_norm = 0.0
    if isinstance(raw_rating, (int, float)) and not isinstance(raw_rating, bool):
        if math.isfinite(float(raw_rating)) and float(raw_rating) > 0:
            rating_norm = clamp(float(raw_rating) / 5.0, 0.0, 1.0)

    raw_reviews = lead.get("reviews_count")
    reviews_log = 0.0
    if isinstance(raw_reviews, (int, float)) and not isinstance(raw_reviews, bool):
        if math.isfinite(float(raw_reviews)) and float(raw_reviews) > 0:
            reviews_log = clamp(math.log1p(float(raw_reviews)) / math.log1p(500.0), 0.0, 1.0)

    low_perf_signal = False
    low_seo_signal = False
    is_spa_signal = False
    no_viewport_signal = False
    no_booking_signal = False

    for sig in signals:
        label = str(sig.get("label") or "")
        value = str(sig.get("value") or "")
        severity = str(sig.get("severity") or "").lower()
        label_l = label.lower()
        value_l = value.lower()

        if label_l.startswith("performance"):
            num = _parse_signal_numeric_score(value)
            if (num is not None and num < 60.0) or severity == "critical":
                low_perf_signal = True

        if label_l.startswith("seo"):
            num = _parse_signal_numeric_score(value)
            if (num is not None and num < 80.0) or severity in ("critical", "warning"):
                low_seo_signal = True

        if SPA_RE.search(f"{label} {value}"):
            is_spa_signal = True

        if "viewport" in label_l and ("missing" in value_l or severity == "critical") and "spa" not in value_l:
            no_viewport_signal = True

        if ("conversion cta" in label_l or "booking" in label_l) and (
            "no obvious" in value_l or "missing" in value_l or severity == "critical"
        ):
            no_booking_signal = True

    low_perf = 1.0 if (low_perf_signal or LOW_PERF_TEXT_RE.search(weakness_text)) else 0.0
    low_seo = 1.0 if (low_seo_signal or LOW_SEO_TEXT_RE.search(weakness_text)) else 0.0
    is_spa = 1.0 if is_spa_signal else 0.0
    no_viewport = 1.0 if (no_viewport_signal or NO_VIEWPORT_TEXT_RE.search(weakness_text)) else 0.0
    no_booking_cta = 1.0 if (no_booking_signal or NO_BOOKING_TEXT_RE.search(weakness_text)) else 0.0

    niche_combo = f"{lead.get('niche') or ''} {lead.get('matched_keyword') or ''}"
    high_ticket_niche = 1.0 if HIGH_TICKET_RE.search(niche_combo) else 0.0

    return {
        "has_email": has_email,
        "has_phone": has_phone,
        "has_website": has_website,
        "has_instagram": has_instagram,
        "has_linkedin": has_linkedin,
        "rating_norm": rating_norm,
        "reviews_log": reviews_log,
        "low_perf": low_perf,
        "low_seo": low_seo,
        "no_viewport": no_viewport,
        "no_booking_cta": no_booking_cta,
        "is_spa": is_spa,
        "high_ticket_niche": high_ticket_niche,
    }


def classify_weakness_pattern(lead: dict[str, Any]) -> str:
    features = extract_lead_features(lead)
    text = f"{lead.get('weakness') or ''} {lead.get('qualification_reason') or ''}".lower()

    if features["no_booking_cta"] >= 1.0:
        return "Missing Booking / Quote CTA"
    if features["low_perf"] >= 1.0:
        return "Slow Mobile Performance"
    if features["no_viewport"] >= 1.0:
        return "Missing Mobile Viewport"
    if features["low_seo"] >= 1.0:
        return "Weak SEO Fundamentals"
    if features["is_spa"] >= 1.0:
        return "Client-Rendered SPA Layout"
    if re.search(r"could not be reliably loaded|unreachable|timeout|broken", text):
        return "Unreachable / Broken Website"
    if re.search(r"accessibility|tap target", text):
        return "Mobile Accessibility Gaps"
    if re.search(r"missing email|missing direct|contact info", text):
        return "Missing Direct Contact Info"
    if re.search(r"social|instagram|review|trust", text):
        return "Low Trust / Social Proof"

    trimmed = str(lead.get("weakness") or "").strip()
    if not trimmed:
        return "General Conversion Gap"
    if len(trimmed) > 48:
        return f"{trimmed[:45].rstrip()}..."
    return trimmed


def resolve_lead_training_target(
    lead: dict[str, Any], lead_events: list[dict[str, Any]]
) -> tuple[float, float] | None:
    event_types = {str(evt.get("event_type") or "") for evt in lead_events}
    status = str(lead.get("status") or "")
    hot_rating = str(lead.get("hot_rating") or "")
    replies = float(lead.get("replies") or 0)
    clicks = float(lead.get("clicks") or 0)
    opens = float(lead.get("opens") or 0)
    suppressed = bool(lead.get("suppressed"))

    if status == "converted" or "converted" in event_types:
        return (1.0, 1.5)
    if hot_rating == "hot":
        return (1.0, 1.4)
    if hot_rating == "cold":
        return (0.0, 1.4)
    if suppressed or "unsubscribed" in event_types or "bounced" in event_types:
        return (0.0, 1.3)
    if status == "replied" or replies > 0 or "replied" in event_types:
        return (0.9, 1.3)
    if clicks > 0 or "clicked" in event_types:
        return (0.6, 1.0)
    if hot_rating == "warm":
        return (0.5, 0.7)
    if status == "skipped":
        return (0.0, 1.0)
    if opens > 0 or "opened" in event_types:
        return (0.25, 0.5)
    if status == "outreach_sent" or "sent" in event_types:
        return (0.0, 0.5)
    return None


def _record_segment(
    bucket: dict[str, dict[str, Any]], raw_value: Any, is_win: bool
) -> None:
    clean = str(raw_value or "").strip()
    if not clean:
        return
    key = clean.lower()
    if key in bucket:
        bucket[key]["total"] += 1
        if is_win:
            bucket[key]["wins"] += 1
    else:
        bucket[key] = {"label": clean, "total": 1, "wins": 1 if is_win else 0}


def _finalize_segment_bucket(
    raw_bucket: dict[str, dict[str, Any]],
    kind: str,
    baseline_win_rate: float,
) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for key, entry in raw_bucket.items():
        total = int(entry["total"])
        wins = int(entry["wins"])
        win_rate = (wins + LAPLACE_ALPHA * baseline_win_rate) / (total + LAPLACE_ALPHA)
        raw_win_rate = (wins / total) if total > 0 else baseline_win_rate
        result[key] = {
            "key": key,
            "label": entry["label"],
            "kind": kind,
            "total": total,
            "wins": wins,
            "winRate": round(win_rate, 4),
            "rawWinRate": round(raw_win_rate, 4),
            "lift": round(win_rate - baseline_win_rate, 4),
        }
    return result


def _compute_segment_stats_and_demo_lift(
    samples: list[tuple[dict[str, Any], dict[str, float], float, float]],
    baseline_win_rate: float,
) -> tuple[dict[str, dict[str, Any]], dict[str, Any]]:
    raw_segments: dict[str, dict[str, dict[str, Any]]] = {
        "niche": {},
        "source": {},
        "city": {},
        "matched_keyword": {},
        "weakness": {},
    }

    with_demo_count = 0
    with_demo_wins = 0
    without_demo_count = 0
    without_demo_wins = 0

    for lead, _, y, _ in samples:
        is_win = y >= 0.5
        _record_segment(raw_segments["niche"], lead.get("niche"), is_win)
        _record_segment(raw_segments["source"], lead.get("source"), is_win)
        _record_segment(raw_segments["city"], lead.get("city"), is_win)
        _record_segment(raw_segments["matched_keyword"], lead.get("matched_keyword"), is_win)
        _record_segment(raw_segments["weakness"], classify_weakness_pattern(lead), is_win)

        has_demo = bool(
            str(lead.get("demo_url") or "").strip()
            or str(lead.get("v0_chat_id") or "").strip()
            or str(lead.get("status") or "") == "demo_ready"
        )
        if has_demo:
            with_demo_count += 1
            if is_win:
                with_demo_wins += 1
        else:
            without_demo_count += 1
            if is_win:
                without_demo_wins += 1

    segment_stats = {
        kind: _finalize_segment_bucket(bucket, kind, baseline_win_rate)
        for kind, bucket in raw_segments.items()
    }
    demo_lift = {
        "withDemoWinRate": round(with_demo_wins / with_demo_count, 4) if with_demo_count > 0 else 0.0,
        "withoutDemoWinRate": round(without_demo_wins / without_demo_count, 4) if without_demo_count > 0 else 0.0,
        "withDemoCount": with_demo_count,
        "withoutDemoCount": without_demo_count,
    }
    return segment_stats, demo_lift


def _empty_model_state(now_iso: str) -> dict[str, Any]:
    return {
        "version": MODEL_VERSION,
        "trainer": "python-sklearn",
        "bias": 0.0,
        "weights": {},
        "segmentStats": {
            "niche": {},
            "source": {},
            "city": {},
            "matched_keyword": {},
            "weakness": {},
        },
        "baselineWinRate": 0.5,
        "sampleCount": 0,
        "positiveCount": 0,
        "accuracy": 0.0,
        "metrics": {"modelFamily": "PriorHeuristicFallback"},
        "updatedAt": now_iso,
    }


def train_lead_model_dict(
    leads: list[dict[str, Any]],
    events: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    events_list = events or []

    events_by_lead_id: dict[str, list[dict[str, Any]]] = {}
    for evt in events_list:
        lead_id = evt.get("lead_id")
        if not lead_id:
            continue
        events_by_lead_id.setdefault(str(lead_id), []).append(evt)

    samples: list[tuple[dict[str, Any], dict[str, float], float, float]] = []
    for lead in leads:
        lead_id = lead.get("id")
        lead_events = events_by_lead_id.get(str(lead_id), []) if lead_id else []
        target = resolve_lead_training_target(lead, lead_events)
        if target is None:
            continue
        y, sample_weight = target
        features = extract_lead_features(lead)
        samples.append((lead, features, y, sample_weight))

    if not samples:
        return _empty_model_state(now_iso)

    sample_count = len(samples)
    y_bin = np.array([1 if s[2] >= 0.5 else 0 for s in samples], dtype=np.int32)
    sample_weights = np.array([s[3] for s in samples], dtype=np.float64)
    X = np.array(
        [[s[1][name] for name in LEAD_FEATURE_NAMES] for s in samples],
        dtype=np.float64,
    )

    positive_count = int(y_bin.sum())
    negative_count = int(sample_count - positive_count)
    baseline_win_rate = positive_count / sample_count
    segment_stats, demo_lift = _compute_segment_stats_and_demo_lift(samples, baseline_win_rate)

    # Cold-start or single-class fallback
    if sample_count < 6 or positive_count < 2 or negative_count < 2:
        prior_preds = []
        for s in samples:
            z = PRIOR_BIAS + sum(PRIOR_WEIGHTS[name] * s[1][name] for name in LEAD_FEATURE_NAMES)
            prior_preds.append(1 if sigmoid(z) >= 0.5 else 0)
        acc = round(float(accuracy_score(y_bin, prior_preds)), 4)
        return {
            "version": MODEL_VERSION,
            "trainer": "python-sklearn",
            "bias": round(PRIOR_BIAS, 5),
            "weights": dict(PRIOR_WEIGHTS),
            "segmentStats": segment_stats,
            "baselineWinRate": round(baseline_win_rate, 4),
            "sampleCount": sample_count,
            "positiveCount": positive_count,
            "accuracy": acc,
            "demoLift": demo_lift,
            "metrics": {
                "modelFamily": "PriorHeuristicFallback",
                "cvAccuracy": acc,
            },
            "updatedAt": now_iso,
        }

    # Stratified K-Fold CV over L2 penalty C
    n_splits = min(5, positive_count, negative_count)
    skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=42)
    splits = list(skf.split(X, y_bin))

    best_c = 1.0
    best_score_tuple = (-1.0, -1.0)
    best_oof_probs = np.zeros(sample_count, dtype=np.float64)

    for c_val in C_GRID:
        oof_probs = np.zeros(sample_count, dtype=np.float64)
        for train_idx, val_idx in splits:
            scaler_cv = StandardScaler()
            X_tr = scaler_cv.fit_transform(X[train_idx])
            X_va = scaler_cv.transform(X[val_idx])
            clf_cv = LogisticRegression(
                C=c_val,
                class_weight="balanced",
                max_iter=1000,
                random_state=42,
            )
            clf_cv.fit(X_tr, y_bin[train_idx], sample_weight=sample_weights[train_idx])
            oof_probs[val_idx] = clf_cv.predict_proba(X_va)[:, 1]

        oof_preds = (oof_probs >= 0.5).astype(np.int32)
        roc_auc = float(roc_auc_score(y_bin, oof_probs))
        bal_acc = float(balanced_accuracy_score(y_bin, oof_preds))
        score_tuple = (roc_auc, bal_acc)
        if score_tuple > best_score_tuple:
            best_score_tuple = score_tuple
            best_c = float(c_val)
            best_oof_probs = oof_probs

    best_oof_preds = (best_oof_probs >= 0.5).astype(np.int32)
    cv_accuracy = round(float(accuracy_score(y_bin, best_oof_preds)), 4)
    roc_auc = round(float(roc_auc_score(y_bin, best_oof_probs)), 4)
    f1 = round(float(f1_score(y_bin, best_oof_preds, zero_division=0)), 4)
    brier = round(float(brier_score_loss(y_bin, best_oof_probs)), 4)

    metrics: dict[str, Any] = {
        "modelFamily": "LogisticRegression(L2,StandardScaler)",
        "rocAuc": roc_auc,
        "f1": f1,
        "cvAccuracy": cv_accuracy,
        "brierScore": brier,
        "bestC": best_c,
    }

    if sample_count >= 20:
        gbm_oof_probs = np.zeros(sample_count, dtype=np.float64)
        for train_idx, val_idx in splits:
            gbm = GradientBoostingClassifier(
                n_estimators=80,
                max_depth=3,
                learning_rate=0.08,
                random_state=42,
            )
            gbm.fit(X[train_idx], y_bin[train_idx], sample_weight=sample_weights[train_idx])
            gbm_oof_probs[val_idx] = gbm.predict_proba(X[val_idx])[:, 1]
        metrics["gbmBenchmarkAuc"] = round(float(roc_auc_score(y_bin, gbm_oof_probs)), 4)

    # Fit final scaler + logistic regression on all samples
    final_scaler = StandardScaler()
    X_scaled = final_scaler.fit_transform(X)
    final_clf = LogisticRegression(
        C=best_c,
        class_weight="balanced",
        max_iter=1000,
        random_state=42,
    )
    final_clf.fit(X_scaled, y_bin, sample_weight=sample_weights)

    feature_means: dict[str, float] = {}
    feature_scales: dict[str, float] = {}
    weights: dict[str, float] = {}

    for idx, name in enumerate(LEAD_FEATURE_NAMES):
        mean_val = float(final_scaler.mean_[idx])
        scale_val = float(final_scaler.scale_[idx])
        if not math.isfinite(scale_val) or scale_val <= 1e-8:
            scale_val = 1.0
        feature_means[name] = round(mean_val, 6)
        feature_scales[name] = round(scale_val, 6)
        weights[name] = round(float(final_clf.coef_[0][idx]), 5)

    bias = round(float(final_clf.intercept_[0]), 5)

    return {
        "version": MODEL_VERSION,
        "trainer": "python-sklearn",
        "bias": bias,
        "weights": weights,
        "featureMeans": feature_means,
        "featureScales": feature_scales,
        "segmentStats": segment_stats,
        "baselineWinRate": round(baseline_win_rate, 4),
        "sampleCount": sample_count,
        "positiveCount": positive_count,
        "accuracy": cv_accuracy,
        "demoLift": demo_lift,
        "metrics": metrics,
        "updatedAt": now_iso,
    }


def _load_env_files() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    for filename in (".env.local", ".env"):
        env_path = repo_root / filename
        if not env_path.is_file():
            continue
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if (val.startswith('"') and val.endswith('"')) or (val.startswith("'") and val.endswith("'")):
                val = val[1:-1]
            if key and key not in os.environ:
                os.environ[key] = val


def _supabase_request(
    supabase_url: str,
    service_key: str,
    path_and_query: str,
    method: str = "GET",
    payload: Any = None,
    extra_headers: dict[str, str] | None = None,
) -> Any:
    url = f"{supabase_url.rstrip('/')}/rest/v1/{path_and_query.lstrip('/')}"
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Accept": "application/json",
    }
    data_bytes: bytes | None = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(payload).encode("utf-8")
    if extra_headers:
        headers.update(extra_headers)

    req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        body = resp.read().decode("utf-8")
        return json.loads(body) if body.strip() else None


def _retrain_supabase_user(supabase_url: str, service_key: str, user_id: str) -> dict[str, Any]:
    encoded_uid = urllib.parse.quote(user_id, safe="")
    leads = _supabase_request(
        supabase_url,
        service_key,
        f"leads?select=*&user_id=eq.{encoded_uid}&order=created_at.desc&limit=500",
    )
    if not isinstance(leads, list):
        leads = []

    lead_ids = [str(l["id"]) for l in leads if l.get("id")]
    events: list[dict[str, Any]] = []
    for i in range(0, len(lead_ids), 150):
        chunk = lead_ids[i : i + 150]
        in_clause = ",".join(urllib.parse.quote(lid, safe="") for lid in chunk)
        chunk_events = _supabase_request(
            supabase_url,
            service_key,
            f"outreach_events?select=id,lead_id,event_type,created_at,event_data&lead_id=in.({in_clause})&limit=2000",
        )
        if isinstance(chunk_events, list):
            events.extend(chunk_events)

    state = train_lead_model_dict(leads, events)
    upsert_row = {
        "user_id": user_id,
        "weights": {
            "version": state["version"],
            "bias": state["bias"],
            "baselineWinRate": state["baselineWinRate"],
            "positiveCount": state["positiveCount"],
            "demoLift": state.get("demoLift"),
            "trainer": state["trainer"],
            "featureMeans": state.get("featureMeans"),
            "featureScales": state.get("featureScales"),
            "metrics": state.get("metrics"),
            "features": state["weights"],
        },
        "segment_stats": state["segmentStats"],
        "sample_count": state["sampleCount"],
        "accuracy": state["accuracy"],
        "updated_at": state["updatedAt"],
    }
    _supabase_request(
        supabase_url,
        service_key,
        "lead_models?on_conflict=user_id",
        method="POST",
        payload=upsert_row,
        extra_headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
    )
    return state


def _discover_supabase_user_ids(supabase_url: str, service_key: str) -> list[str]:
    rows = _supabase_request(
        supabase_url,
        service_key,
        "leads?select=user_id&user_id=not.is.null&limit=2000",
    )
    if not isinstance(rows, list):
        return []
    seen: list[str] = []
    seen_set: set[str] = set()
    for row in rows:
        uid = row.get("user_id")
        if isinstance(uid, str) and uid and uid not in seen_set:
            seen_set.add(uid)
            seen.append(uid)
    return seen


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Train LeadDrive ML scoring model.")
    mode_group = parser.add_mutually_exclusive_group(required=True)
    mode_group.add_argument("--stdin", action="store_true", help="Read {leads, events} JSON from stdin.")
    mode_group.add_argument("--input", type=str, help="Path to local JSON file containing {leads, events}.")
    mode_group.add_argument("--user-id", type=str, help="Retrain and sync model for one Supabase user UUID.")
    mode_group.add_argument("--all-users", action="store_true", help="Retrain and sync models for all Supabase users.")
    parser.add_argument("--out", type=str, default="", help="Optional output path for --input mode.")
    args = parser.parse_args(argv)

    if args.stdin:
        raw = sys.stdin.read()
        payload = json.loads(raw) if raw.strip() else {}
        leads = payload.get("leads") if isinstance(payload, dict) else []
        events = payload.get("events") if isinstance(payload, dict) else []
        state = train_lead_model_dict(leads or [], events or [])
        sys.stdout.write(json.dumps(state))
        return 0

    if args.input:
        payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
        leads = payload.get("leads") if isinstance(payload, dict) else []
        events = payload.get("events") if isinstance(payload, dict) else []
        state = train_lead_model_dict(leads or [], events or [])
        output_text = json.dumps(state, indent=2)
        if args.out:
            Path(args.out).write_text(output_text, encoding="utf-8")
        else:
            sys.stdout.write(output_text + "\n")
        return 0

    _load_env_files()
    supabase_url = os.environ.get("NEXT_PUBLIC_SUPABASE_URL", "").strip()
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not supabase_url or not service_key:
        sys.stderr.write(
            "Error: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in env or .env.local.\n"
        )
        return 1

    try:
        user_ids = [args.user_id] if args.user_id else _discover_supabase_user_ids(supabase_url, service_key)
        summaries = []
        for uid in user_ids:
            state = _retrain_supabase_user(supabase_url, service_key, uid)
            summaries.append(
                {
                    "user_id": uid,
                    "sampleCount": state["sampleCount"],
                    "accuracy": state["accuracy"],
                    "metrics": state.get("metrics"),
                }
            )
        sys.stdout.write(json.dumps({"trainedUsers": len(summaries), "results": summaries}, indent=2) + "\n")
        return 0
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        sys.stderr.write(f"Supabase HTTP error {err.code}: {detail}\n")
        return 1
    except Exception as err:  # pragma: no cover - CLI safety net
        sys.stderr.write(f"Training failed: {err}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
