# RETAILIQ Competition Demonstration Walkthrough

1. **Executive Overview (`/`)**:
   - Showcases **£18.93M** net merchandise sales across **39,516** fulfilled invoices, **4,915** active SKUs, and **5,875** identified customers.
   - Hover any KPI `?` icon to inspect its exact formula and measurement unit.
   - Filter by date range, country, product, or toggle operational codes (`POST`, `M`, `D`, `BANK CHARGES`) on/off.

2. **Truth Engine (`/truth`) — Differentiator**:
   - Displays the **93.7 / 100** Data Quality Score and its 4-component weighted formula.
   - Highlights the **Dec 1–9, 2010 cross-sheet overlap** (`22,523` duplicate rows) and **Mega-Order Reversals** (`23843` and `23166`), proving how naive gross ranking without cleaning produces completely wrong top-product conclusions.

3. **Root Cause Investigator (`/investigate`) — Flagship Workflow**:
   - Compare `Sep–Nov 2010` vs `Sep–Nov 2011`: Net merchandise sales increased by **+£194,851.01 (+5.9%)**.
   - Midpoint decomposition shows **+£175,564.24** from higher average realized price and **+£14,635.41** from unit volume, plus **+£4,651.36** from lower cancellation drag.
   - Drill down into any SKU from the Overview table via the **Investigate** button.

4. **Decision Simulator (`/simulator`)**:
   - Test counterfactual historical scenarios (`Volume Shift %`, `Zero-Cancellation Upper Bound`, `Maintain 2010 Volume in 2011`, `Target Uplift Contribution`) with explicit assumptions and hypothetical disclaimers.

5. **Silent Signal Detector (`/signals`)**:
   - Adjust the Modified Z-Score threshold (`|Z| ≥ 2.8`) to inspect statistical anomalies in weekly revenue, cancellation spikes, extreme line quantities, and country shifts—complete with supporting invoice records.

6. **Customer Intelligence (`/customers`)**:
   - Explicitly flags the **22.24%** unattributed merchandise lines (`£2.57M`) before reporting **72.35%** repeat purchase rate, **63.28%** top-10% Pareto concentration, RFM segments, and monthly cohort retention.

7. **Forecast Lab (`/forecast`) & Executive Reports (`/reports`)**:
   - Inspect chronological out-of-sample forecast validation (`92` train weeks vs `12` test weeks) and export a board-ready **CSV** or **PDF** report.
