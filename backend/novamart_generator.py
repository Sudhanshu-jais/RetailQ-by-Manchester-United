"""Reproducible synthetic e-commerce dataset generator for NovaMart (Demo Store).

Generates ~12 months (2025) of internally consistent synthetic retail records
with a fixed random seed (42). Explicitly marked as synthetic demo data.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from backend.config import DATA_DIR

NOVAMART_DIR = DATA_DIR / "novamart"
NOVAMART_META_PATH = NOVAMART_DIR / "novamart_meta.json"

FIRST_NAMES = [
    "Aarav", "Emma", "Liam", "Olivia", "Noah", "Ava", "Ethan", "Sophia",
    "Mason", "Isabella", "Lucas", "Mia", "Oliver", "Charlotte", "Elijah", "Amelia",
    "James", "Harper", "Benjamin", "Evelyn", "Daniel", "Abigail", "Henry", "Emily",
    "Alexander", "Ella", "Sebastian", "Scarlett", "Jack", "Grace",
]
LAST_NAMES = [
    "Patel", "Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller",
    "Davis", "Rodriguez", "Martinez", "Hernandez", "Lopez", "Gonzalez", "Wilson",
    "Anderson", "Thomas", "Taylor", "Moore", "Jackson", "Martin", "Lee", "Perez",
    "Thompson", "White", "Harris", "Sanchez", "Clark", "Ramirez", "Lewis",
]
CITIES = [
    "London", "Manchester", "Birmingham", "Leeds", "Bristol",
    "Edinburgh", "Glasgow", "Liverpool", "Oxford", "Cambridge",
]

# 12 Categories with 50 realistic synthetic products
PRODUCT_CATALOG: list[tuple[str, str, float, float]] = [
    # Electronics (5)
    ("Wireless Noise-Cancelling Headphones", "Electronics", 89.0, 42.0),
    ("USB-C Fast Charging Hub", "Electronics", 34.0, 14.0),
    ("Bluetooth Portable Speaker", "Electronics", 54.0, 24.0),
    ("Smart LED Desk Lamp", "Electronics", 42.0, 18.0),
    ("Ergonomic Wireless Mouse", "Electronics", 29.0, 11.0),
    # Home & Kitchen (5)
    ("Stainless Steel Pour-Over Kettle", "Home & Kitchen", 38.0, 16.0),
    ("Ceramic Matcha Bowl Set", "Home & Kitchen", 32.0, 13.0),
    ("Cast Iron Skillet 10-Inch", "Home & Kitchen", 48.0, 21.0),
    ("Airtight Glass Storage Jars (Set of 4)", "Home & Kitchen", 26.0, 10.0),
    ("Linen Table Runner", "Home & Kitchen", 22.0, 8.5),
    # Apparel (4)
    ("Organic Cotton Crewneck Sweater", "Apparel", 58.0, 24.0),
    ("Merino Wool Everyday Socks (3-Pack)", "Apparel", 24.0, 9.0),
    ("Lightweight Rain Shell Jacket", "Apparel", 84.0, 38.0),
    ("Relaxed Chino Trousers", "Apparel", 52.0, 22.0),
    # Beauty & Care (4)
    ("Botanical Hydrating Face Serum", "Beauty & Care", 36.0, 12.0),
    ("Cedarwood Hand Cream", "Beauty & Care", 16.0, 5.5),
    ("Mineral Daily Sunscreen SPF 50", "Beauty & Care", 22.0, 8.0),
    ("Silk Sleep Eye Mask", "Beauty & Care", 28.0, 10.0),
    # Fitness (4)
    ("Natural Cork Yoga Mat", "Fitness", 49.0, 20.0),
    ("Insulated Steel Water Bottle 750ml", "Fitness", 24.0, 9.0),
    ("Fabric Resistance Band Set", "Fitness", 19.0, 6.5),
    ("Foam Recovery Roller", "Fitness", 27.0, 11.0),
    # Office & Stationery (4)
    ("Hardcover Dotted Notebook A5", "Office & Stationery", 15.0, 5.0),
    ("Brass Rollerball Pen", "Office & Stationery", 26.0, 9.5),
    ("Felt Desk Mat Large", "Office & Stationery", 28.0, 11.0),
    ("Aluminum Laptop Riser", "Office & Stationery", 44.0, 18.0),
    # Books (4)
    ("Modern Retail Strategy Hardcover", "Books", 28.0, 11.0),
    ("Minimalist Home Cooking Guide", "Books", 26.0, 10.0),
    ("Nordic Architecture Monograph", "Books", 38.0, 16.0),
    ("Daily Reflection Journal", "Books", 18.0, 6.5),
    # Toys & Games (4)
    ("Wooden Strategy Board Game", "Toys & Games", 36.0, 14.0),
    ("1000-Piece Botanical Puzzle", "Toys & Games", 21.0, 8.0),
    ("Magnetic Building Tile Set", "Toys & Games", 45.0, 19.0),
    ("Origami Craft Studio Kit", "Toys & Games", 16.0, 6.0),
    # Accessories (4)
    ("Full-Grain Leather Cardholder", "Accessories", 35.0, 13.0),
    ("Canvas Weekend Tote Bag", "Accessories", 46.0, 18.0),
    ("Polarized Acetate Sunglasses", "Accessories", 62.0, 24.0),
    ("Braided Nylon Watch Strap", "Accessories", 22.0, 7.5),
    # Pet Supplies (4)
    ("Woven Rope Dog Chew Toy", "Pet Supplies", 14.0, 4.5),
    ("Ceramic Elevated Pet Bowl", "Pet Supplies", 29.0, 11.0),
    ("Reflective Walking Leash", "Pet Supplies", 24.0, 9.0),
    ("Washable Linen Pet Bed", "Pet Supplies", 54.0, 23.0),
    # Pantry & Coffee (4)
    ("Single-Origin Espresso Beans 500g", "Pantry & Coffee", 18.0, 7.0),
    ("Ceremonial Grade Matcha Tin 50g", "Pantry & Coffee", 24.0, 9.5),
    ("Wildflower Raw Honey 350g", "Pantry & Coffee", 14.0, 5.5),
    ("Artisan Earl Grey Loose Leaf", "Pantry & Coffee", 15.0, 5.5),
    # Outdoor (4)
    ("Compact Travel Hammock", "Outdoor", 42.0, 17.0),
    ("Rechargeable Camping Lantern", "Outdoor", 32.0, 13.0),
    ("Waterproof Picnic Blanket", "Outdoor", 35.0, 14.0),
    ("Titanium Camping Mug", "Outdoor", 21.0, 8.0),
]


def generate_novamart_dataset(force: bool = False, seed: int = 42) -> dict:
    """Generate and persist the reproducible synthetic NovaMart demo dataset."""
    NOVAMART_DIR.mkdir(parents=True, exist_ok=True)
    req_files = [
        NOVAMART_DIR / "customers.parquet",
        NOVAMART_DIR / "products.parquet",
        NOVAMART_DIR / "orders.parquet",
        NOVAMART_DIR / "order_items.parquet",
        NOVAMART_META_PATH,
    ]
    if not force and all(p.exists() for p in req_files):
        with NOVAMART_META_PATH.open("r", encoding="utf-8") as fh:
            return json.load(fh)

    rng = np.random.default_rng(seed)

    # 1. Customers (500)
    n_customers = 500
    base_reg = datetime(2024, 1, 1)
    customers_rows = []
    for i in range(1, n_customers + 1):
        cid = f"NM-CUST-{i:04d}"
        name = f"{rng.choice(FIRST_NAMES)} {rng.choice(LAST_NAMES)}"
        city = str(rng.choice(CITIES))
        reg_date = (base_reg + timedelta(days=int(rng.integers(0, 520)))).strftime("%Y-%m-%d")
        # Assign customer loyalty tier (affects repeat purchase frequency)
        tier_p = rng.random()
        customers_rows.append(
            {
                "customer_id": cid,
                "name": name,
                "city": city,
                "registration_date": reg_date,
                "_weight": 4.5 if tier_p < 0.15 else (2.0 if tier_p < 0.55 else 0.7),
            }
        )
    customers_df = pd.DataFrame(customers_rows)
    cust_probs = customers_df["_weight"].to_numpy()
    cust_probs = cust_probs / cust_probs.sum()
    customers_out = customers_df.drop(columns=["_weight"])

    # 2. Products (50 across 12 categories)
    products_rows = []
    for idx, (pname, cat, price, cost) in enumerate(PRODUCT_CATALOG, start=1):
        # Assign trend slope: some products grow in H2, some decline, most steady
        if idx % 7 == 0:
            trend = 0.7  # growing product
        elif idx % 9 == 0:
            trend = -0.55  # declining product
        else:
            trend = 0.05
        products_rows.append(
            {
                "product_id": f"NM-PROD-{idx:03d}",
                "product_name": pname,
                "category": cat,
                "selling_price": float(price),
                "product_cost": float(cost),
                "_trend": trend,
                "_base_pop": float(rng.uniform(0.6, 2.2)),
            }
        )
    products_df = pd.DataFrame(products_rows)
    products_out = products_df.drop(columns=["_trend", "_base_pop"])

    # 3. Orders (~5,000 across 2025-01-01 to 2025-12-31) with seasonality, weekends, and 2 injected anomaly days
    start_date = datetime(2025, 1, 1)
    days = [start_date + timedelta(days=d) for d in range(365)]
    day_weights = []
    for d in days:
        m = d.month
        # Seasonal curve: spring steady, summer mild dip, Nov-Dec Q4 peak
        seasonal = {1: 0.78, 2: 0.82, 3: 0.92, 4: 0.96, 5: 1.02, 6: 0.95, 7: 0.88, 8: 0.90, 9: 1.05, 10: 1.15, 11: 1.48, 12: 1.58}[m]
        weekend_boost = 1.25 if d.weekday() >= 5 else 1.0
        w = seasonal * weekend_boost
        # Inject realistic promo spike (Nov 28 Black Friday) and system outage drop (Jul 14)
        if d.strftime("%Y-%m-%d") == "2025-11-28":
            w *= 3.2
        elif d.strftime("%Y-%m-%d") == "2025-07-14":
            w *= 0.25
        day_weights.append(w)

    day_probs = np.array(day_weights) / np.sum(day_weights)
    n_orders = 5000
    chosen_day_indices = rng.choice(len(days), size=n_orders, p=day_probs)
    chosen_day_indices.sort()

    payment_methods = ["Card", "PayPal", "Apple Pay", "Bank Transfer"]
    pay_probs = [0.58, 0.22, 0.14, 0.06]

    # Pre-build common bundle pairs for realistic Market Basket discovery
    bundle_pairs = [
        (0, 1),   # Headphones + USB-C Hub
        (5, 6),   # Pour-Over Kettle + Matcha Bowl
        (18, 19), # Cork Yoga Mat + Water Bottle
        (22, 23), # Dotted Notebook + Brass Pen
        (42, 43), # Espresso Beans + Matcha Tin
    ]

    orders_rows = []
    items_rows = []
    n_prods = len(products_df)
    prod_trends = products_df["_trend"].to_numpy()
    prod_pops = products_df["_base_pop"].to_numpy()
    prod_prices = products_df["selling_price"].to_numpy()
    prod_ids = products_df["product_id"].tolist()

    for ord_idx in range(1, n_orders + 1):
        oid = f"NM-ORD-{ord_idx:05d}"
        d_idx = int(chosen_day_indices[ord_idx - 1])
        odate = days[d_idx]
        time_frac = float(d_idx) / 365.0  # 0.0 -> 1.0 across the year

        cid = str(rng.choice(customers_out["customer_id"].to_numpy(), p=cust_probs))
        pay = str(rng.choice(payment_methods, p=pay_probs))

        # Status: ~93.5% Completed, ~6.5% Cancelled (slightly higher on Electronics/Apparel or promo spike)
        cancel_prob = 0.065
        if odate.strftime("%Y-%m-%d") == "2025-05-19":
            cancel_prob = 0.42  # injected cancellation anomaly day for Anomaly Detector
        status = "Cancelled" if rng.random() < cancel_prob else "Completed"

        # Dynamic product weights at time_frac
        w_t = np.maximum(0.15, prod_pops * (1.0 + prod_trends * (time_frac - 0.5) * 2.0))
        w_t = w_t / w_t.sum()

        n_items = int(rng.choice([1, 2, 3, 4], p=[0.32, 0.38, 0.20, 0.10]))
        chosen_prods = list(rng.choice(n_prods, size=n_items, replace=False, p=w_t))

        # Inject natural bundle co-occurrence (~45% chance if first item is in bundle_pairs)
        for a, b in bundle_pairs:
            if a in chosen_prods and b not in chosen_prods and rng.random() < 0.45:
                chosen_prods.append(b)
                break

        order_gross = 0.0
        for p_idx in chosen_prods:
            qty = int(rng.choice([1, 2, 3], p=[0.74, 0.20, 0.06]))
            unit_p = float(prod_prices[p_idx])
            order_gross += qty * unit_p
            items_rows.append(
                {
                    "order_id": oid,
                    "product_id": prod_ids[p_idx],
                    "quantity": qty,
                    "unit_price": unit_p,
                }
            )

        # Realistic promo discount (0%, 5%, 10%, 15% on ~32% of orders)
        disc_rate = float(rng.choice([0.0, 0.05, 0.10, 0.15], p=[0.68, 0.14, 0.12, 0.06]))
        discount = round(order_gross * disc_rate, 2)

        orders_rows.append(
            {
                "order_id": oid,
                "customer_id": cid,
                "order_date": odate.strftime("%Y-%m-%d"),
                "order_status": status,
                "payment_method": pay,
                "discount": discount,
            }
        )

    orders_df = pd.DataFrame(orders_rows)
    items_df = pd.DataFrame(items_rows)

    customers_out.to_parquet(NOVAMART_DIR / "customers.parquet", index=False)
    products_out.to_parquet(NOVAMART_DIR / "products.parquet", index=False)
    orders_df.to_parquet(NOVAMART_DIR / "orders.parquet", index=False)
    items_df.to_parquet(NOVAMART_DIR / "order_items.parquet", index=False)

    meta = {
        "dataset_id": "novamart",
        "display_name": "Demo Store — NovaMart",
        "is_synthetic_demo": True,
        "seed": seed,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "date_range": {"start": "2025-01-01", "end": "2025-12-31"},
        "counts": {
            "customers": int(len(customers_out)),
            "products": int(len(products_out)),
            "categories": int(products_out["category"].nunique()),
            "orders": int(len(orders_df)),
            "completed_orders": int((orders_df["order_status"] == "Completed").sum()),
            "cancelled_orders": int((orders_df["order_status"] == "Cancelled").sum()),
            "order_items": int(len(items_df)),
        },
        "notice": "SYNTHETIC DEMO DATA — Fictional NovaMart e-commerce records generated with fixed seed=42 for demonstration.",
    }
    with NOVAMART_META_PATH.open("w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)

    return meta


if __name__ == "__main__":
    print(json.dumps(generate_novamart_dataset(force=True), indent=2))
