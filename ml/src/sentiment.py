import argparse
import json
import os
import re
import time
from pathlib import Path

import joblib
from datasets import load_dataset
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.svm import LinearSVC

PROJECT_ROOT = Path(__file__).resolve().parents[2]
ARTIFACTS_DIR = PROJECT_ROOT / "ml" / "artifacts"
MODEL_PATH = ARTIFACTS_DIR / "turkish_sentiment_v1.joblib"
REPORT_PATH = ARTIFACTS_DIR / "benchmark_report.json"

# Existing rule-based keywords (mirrored from backend/app/services/review_analyzer.py)
RULE_POSITIVE_KEYWORDS = [
    "hızlı kargo", "özenli paket", "sağlam geldi", "paketleme güzel", "sorunsuz ulaştı",
    "orijinal", "kaliteli", "harika", "bayıldım", "çok güzel", "sağlam", "memnun",
    "fiyat performans", "fiyatına göre", "değer", "uygun fiyat", "indirimde",
    "tavsiye ederim", "güzel", "iyi", "beğendim", "teşekkür", "süper", "mükemmel",
]
RULE_NEGATIVE_KEYWORDS = [
    "geç geldi", "kargo kötü", "hasarlı", "ezilmiş", "yırtık", "özensiz paket",
    "kalitesiz", "defolu", "sahte", "bozuk", "iade ettim", "kötü", "pişman", "yırtıldı",
    "pahalı", "fiyatını hak etmiyor", "değmez", "beğenmedim", "berbat", "rezalet",
    "eksik", "kırık", "yanlış ürün", "tavsiye etmem", "almayın", "sorunlu",
]


def normalize_turkish_text(text: str) -> str:
    lowered = text.replace("İ", "i").replace("I", "ı").lower()
    lowered = re.sub(r"http\S+|www\.\S+", " ", lowered)
    lowered = re.sub(r"\s+", " ", lowered).strip()
    return lowered


def predict_rule_based(texts: list[str]) -> list[int]:
    preds: list[int] = []
    for text in texts:
        pos = sum(1 for kw in RULE_POSITIVE_KEYWORDS if kw in text)
        neg = sum(1 for kw in RULE_NEGATIVE_KEYWORDS if kw in text)
        # Positive if positive hits >= negative hits (defaulting to majority class on 0-0 tie)
        preds.append(0 if neg > pos else 1)
    return preds


def build_feature_union() -> FeatureUnion:
    return FeatureUnion(
        [
            (
                "word_tfidf",
                TfidfVectorizer(
                    ngram_range=(1, 2),
                    max_features=30000,
                    min_df=3,
                    sublinear_tf=True,
                ),
            ),
            (
                "char_tfidf",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    max_features=40000,
                    min_df=5,
                    sublinear_tf=True,
                ),
            ),
        ]
    )


def evaluate_predictions(name: str, y_true: list[int], y_pred: list[int], elapsed_ms: float) -> dict:
    acc = accuracy_score(y_true, y_pred)
    macro_f1 = f1_score(y_true, y_pred, average="macro")
    neg_f1 = f1_score(y_true, y_pred, pos_label=0)
    pos_f1 = f1_score(y_true, y_pred, pos_label=1)
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1]).tolist()
    ms_per_100 = (elapsed_ms / max(1, len(y_true))) * 100

    return {
        "model": name,
        "accuracy": round(float(acc), 4),
        "macro_f1": round(float(macro_f1), 4),
        "negative_f1": round(float(neg_f1), 4),
        "positive_f1": round(float(pos_f1), 4),
        "confusion_matrix_0_1": cm,
        "inference_ms_per_100_reviews": round(float(ms_per_100), 2),
    }


def load_turkish_reviews(max_samples: int) -> tuple[list[str], list[int]]:
    print("Hugging Face veri seti yukleniyor: fthbrmnby/turkish_product_reviews ...")
    dataset = load_dataset("fthbrmnby/turkish_product_reviews", split="train")

    texts: list[str] = []
    labels: list[int] = []
    for row in dataset:
        raw_text = row.get("sentence")
        raw_label = row.get("sentiment")
        if not isinstance(raw_text, str) or raw_label not in (0, 1):
            continue
        cleaned = normalize_turkish_text(raw_text)
        if len(cleaned) < 5:
            continue
        texts.append(cleaned)
        labels.append(int(raw_label))

    if max_samples > 0 and len(texts) > max_samples:
        texts, _, labels, _ = train_test_split(
            texts,
            labels,
            train_size=max_samples,
            stratify=labels,
            random_state=42,
        )

    neg_count = sum(1 for y in labels if y == 0)
    pos_count = len(labels) - neg_count
    print(
        f"Toplam ornek: {len(labels):,} | Olumlu (1): {pos_count:,} (%{pos_count/len(labels)*100:.1f}) "
        f"| Olumsuz (0): {neg_count:,} (%{neg_count/len(labels)*100:.1f})"
    )
    return texts, labels


def train_and_benchmark(max_samples: int = 80000) -> None:
    texts, labels = load_turkish_reviews(max_samples=max_samples)

    X_train, X_test, y_train, y_test = train_test_split(
        texts,
        labels,
        test_size=0.20,
        stratify=labels,
        random_state=42,
    )
    print(f"Egitim seti: {len(X_train):,} | Test seti: {len(X_test):,}\n")

    results: list[dict] = []

    # 1. Existing Rule-Based Baseline
    t0 = time.perf_counter()
    rule_preds = predict_rule_based(X_test)
    rule_ms = (time.perf_counter() - t0) * 1000
    rule_metrics = evaluate_predictions("Rule-Based Turkish Baseline", y_test, rule_preds, rule_ms)
    results.append(rule_metrics)

    # 2. Word+Char TF-IDF + Logistic Regression (balanced)
    lr_pipeline = Pipeline(
        [
            ("features", build_feature_union()),
            (
                "clf",
                LogisticRegression(
                    C=2.0,
                    max_iter=400,
                    class_weight="balanced",
                    random_state=42,
                ),
            ),
        ]
    )
    print("Egitiliyor: TF-IDF (Word+Char) + LogisticRegression ...")
    lr_pipeline.fit(X_train, y_train)
    t0 = time.perf_counter()
    lr_preds = lr_pipeline.predict(X_test).tolist()
    lr_ms = (time.perf_counter() - t0) * 1000
    lr_metrics = evaluate_predictions(
        "TF-IDF (Word+Char) + LogisticRegression", y_test, lr_preds, lr_ms
    )
    results.append(lr_metrics)

    # 3. Word+Char TF-IDF + Calibrated LinearSVC (balanced)
    svm_pipeline = Pipeline(
        [
            ("features", build_feature_union()),
            (
                "clf",
                CalibratedClassifierCV(
                    LinearSVC(C=0.8, class_weight="balanced", random_state=42),
                    cv=3,
                ),
            ),
        ]
    )
    print("Egitiliyor: TF-IDF (Word+Char) + Calibrated LinearSVC ...")
    svm_pipeline.fit(X_train, y_train)
    t0 = time.perf_counter()
    svm_preds = svm_pipeline.predict(X_test).tolist()
    svm_ms = (time.perf_counter() - t0) * 1000
    svm_metrics = evaluate_predictions(
        "TF-IDF (Word+Char) + Calibrated LinearSVC", y_test, svm_preds, svm_ms
    )
    results.append(svm_metrics)

    # Print comparison table
    print("\n" + "=" * 92)
    print(f"{'Model':<42} {'Acc':>8} {'Macro-F1':>10} {'Neg-F1':>9} {'Pos-F1':>9} {'ms/100':>8}")
    print("-" * 92)
    for r in results:
        print(
            f"{r['model']:<42} {r['accuracy']:>8.4f} {r['macro_f1']:>10.4f} "
            f"{r['negative_f1']:>9.4f} {r['positive_f1']:>9.4f} {r['inference_ms_per_100_reviews']:>8.2f}"
        )
    print("=" * 92 + "\n")

    # Pick best ML model by Macro-F1
    candidates = [
        (lr_metrics, lr_pipeline, lr_preds),
        (svm_metrics, svm_pipeline, svm_preds),
    ]
    best_metrics, best_pipeline, best_preds = max(candidates, key=lambda item: item[0]["macro_f1"])

    print(f"En iyi ML modeli: {best_metrics['model']} (Macro-F1: {best_metrics['macro_f1']:.4f})")
    print(
        classification_report(
            y_test, best_preds, target_names=["Olumsuz (0)", "Olumlu (1)"], digits=4
        )
    )

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    report_payload = {
        "dataset": "fthbrmnby/turkish_product_reviews",
        "total_samples": len(labels),
        "train_size": len(X_train),
        "test_size": len(X_test),
        "selected_model": best_metrics["model"]
        if best_metrics["macro_f1"] > rule_metrics["macro_f1"]
        else rule_metrics["model"],
        "beats_rule_baseline": best_metrics["macro_f1"] > rule_metrics["macro_f1"],
        "benchmarks": results,
    }
    REPORT_PATH.write_text(json.dumps(report_payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Benchmark raporu kaydedildi: {REPORT_PATH}")

    if best_metrics["macro_f1"] > rule_metrics["macro_f1"]:
        joblib.dump(best_pipeline, MODEL_PATH, compress=3)
        size_mb = MODEL_PATH.stat().st_size / (1024 * 1024)
        print(f"Model kural tabanli motoru gecti ve kaydedildi: {MODEL_PATH} ({size_mb:.2f} MB)")
    else:
        print("UYARI: ML modeli kural tabanli motoru gecemedi; model kaydedilmedi.")


def evaluate_live_postgres_reviews(limit: int = 20) -> None:
    if not MODEL_PATH.exists():
        print("Once modeli egitin: python ml/src/sentiment.py")
        return

    from dotenv import load_dotenv
    from sqlalchemy import create_engine, text

    load_dotenv(PROJECT_ROOT / ".env")
    db_url = os.getenv("DATABASE_URL")
    if not db_url:
        print(".env icinde DATABASE_URL bulunamadi.")
        return

    model = joblib.load(MODEL_PATH)
    engine = create_engine(db_url)

    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """
                SELECT p.platform, p.title, r.text
                FROM reviews r
                JOIN products p ON p.id = r.product_id
                ORDER BY r.created_at DESC
                LIMIT :limit
                """
            ),
            {"limit": limit},
        ).fetchall()

    if not rows:
        print("PostgreSQL'de henuz kayitli yorum yok.")
        return

    cleaned = [normalize_turkish_text(r[2]) for r in rows]
    probs = model.predict_proba(cleaned)[:, 1]

    print(f"\nPostgreSQL'deki son {len(rows)} gercek TrustCart yorumu uzerinde canli ML tahmini:\n")
    for (platform, title, raw_text), prob in zip(rows, probs):
        label = "OLUMLU" if prob >= 0.5 else "OLUMSUZ"
        snippet = raw_text.replace("\n", " ")[:95]
        print(f"[{platform:<11}] {label:<7} (%{prob*100:5.1f}) | {title[:28]:<28} | {snippet}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="TrustCart Turkish Sentiment ML Trainer & Benchmark")
    parser.add_argument(
        "--max-samples",
        type=int,
        default=80000,
        help="Katmanli orneklem sayisi (tum 235k veri icin 0 verin).",
    )
    parser.add_argument(
        "--eval-db",
        action="store_true",
        help="Egitimli modeli PostgreSQL'deki gercek yorumlarda test et.",
    )
    args = parser.parse_args()

    if args.eval_db:
        evaluate_live_postgres_reviews()
    else:
        train_and_benchmark(max_samples=args.max_samples)