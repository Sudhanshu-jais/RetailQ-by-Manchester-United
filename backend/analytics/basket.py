"""Market Basket & Cross-Sell Intelligence — Exact co-occurrence Support, Confidence, and Lift."""

from __future__ import annotations

from functools import lru_cache

import numpy as np
import pandas as pd
from scipy.sparse import csr_matrix

from backend.data_store import get_transactions


@lru_cache(maxsize=32)
def compute_market_basket(
    stock_code: str | None = None,
    min_support_invoices: int = 40,
    top_n: int = 20,
) -> dict:
    """Compute exact product association rules (Support, Confidence, Lift) across fulfilled invoices."""
    df = get_transactions()
    pos = df[df["IsValidMerchandise"] & (~df["IsCancellation"])]

    # Focus on top 350 most frequent SKUs for crisp, statistically reliable bundle rules
    sku_counts = pos.groupby("StockCode")["Invoice"].nunique()
    top_skus = sku_counts.nlargest(350).index.tolist()
    if stock_code and stock_code != "ALL" and stock_code not in top_skus:
        if stock_code in sku_counts.index:
            top_skus.append(stock_code)

    sub = pos[pos["StockCode"].isin(top_skus)][["Invoice", "StockCode", "Description"]].drop_duplicates(
        subset=["Invoice", "StockCode"]
    )
    desc_map = sub.groupby("StockCode")["Description"].first().to_dict()

    inv_codes, inv_idx = np.unique(sub["Invoice"].to_numpy(), return_inverse=True)
    sku_codes, sku_idx = np.unique(sub["StockCode"].to_numpy(), return_inverse=True)
    n_invoices = len(inv_codes)
    n_skus = len(sku_codes)

    if n_invoices == 0 or n_skus < 2:
        return {"total_invoices": 0, "rules": [], "available_skus": []}

    mat = csr_matrix((np.ones(len(sub), dtype=np.int32), (inv_idx, sku_idx)), shape=(n_invoices, n_skus))
    co_occ = (mat.T @ mat).toarray()
    sku_freq = np.diag(co_occ)

    rules: list[dict] = []
    if stock_code and stock_code != "ALL" and stock_code in set(sku_codes):
        i = int(np.where(sku_codes == stock_code)[0][0])
        freq_a = int(sku_freq[i])
        if freq_a > 0:
            for j in range(n_skus):
                if i == j:
                    continue
                both = int(co_occ[i, j])
                if both < max(10, min_support_invoices // 3):
                    continue
                freq_b = int(sku_freq[j])
                support = both / n_invoices
                conf = both / freq_a
                lift = conf / (freq_b / n_invoices)
                rules.append(
                    {
                        "antecedent_code": str(sku_codes[i]),
                        "antecedent_desc": str(desc_map.get(sku_codes[i], sku_codes[i])),
                        "consequent_code": str(sku_codes[j]),
                        "consequent_desc": str(desc_map.get(sku_codes[j], sku_codes[j])),
                        "co_invoices": both,
                        "support_pct": round(support * 100.0, 2),
                        "confidence_pct": round(conf * 100.0, 1),
                        "lift": round(lift, 2),
                    }
                )
        rules.sort(key=lambda r: (r["lift"], r["confidence_pct"]), reverse=True)
    else:
        # Global top rules across upper triangle
        iu, ju = np.triu_indices(n_skus, k=1)
        both_arr = co_occ[iu, ju]
        valid = np.where(both_arr >= min_support_invoices)[0]
        for idx in valid:
            i, j = int(iu[idx]), int(ju[idx])
            both = int(both_arr[idx])
            freq_a = int(sku_freq[i])
            freq_b = int(sku_freq[j])
            # Orient rule from lower-frequency -> higher-confidence direction
            if freq_a <= freq_b:
                a_idx, b_idx, fa, fb = i, j, freq_a, freq_b
            else:
                a_idx, b_idx, fa, fb = j, i, freq_b, freq_a
            support = both / n_invoices
            conf = both / fa
            lift = conf / (fb / n_invoices)
            if lift < 2.0:
                continue
            rules.append(
                {
                    "antecedent_code": str(sku_codes[a_idx]),
                    "antecedent_desc": str(desc_map.get(sku_codes[a_idx], sku_codes[a_idx])),
                    "consequent_code": str(sku_codes[b_idx]),
                    "consequent_desc": str(desc_map.get(sku_codes[b_idx], sku_codes[b_idx])),
                    "co_invoices": both,
                    "support_pct": round(support * 100.0, 2),
                    "confidence_pct": round(conf * 100.0, 1),
                    "lift": round(lift, 2),
                }
            )
        rules.sort(key=lambda r: (r["lift"], r["co_invoices"]), reverse=True)

    return {
        "total_invoices": int(n_invoices),
        "analyzed_skus": int(n_skus),
        "selected_sku": stock_code or "ALL",
        "rules": rules[:top_n],
        "available_skus": [
            {"stock_code": str(s), "description": str(desc_map.get(s, s))}
            for s in sorted(top_skus)
        ][:150],
    }
