"""Configuration, paths, metric definitions, and dataset scope limits for RETAILIQ."""

from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT_DIR / "data"
RAW_ZIP_PATH = DATA_DIR / "raw" / "online_retail_II.zip"
PROCESSED_DIR = DATA_DIR / "processed"
RAW_PARQUET_PATH = PROCESSED_DIR / "transactions_raw.parquet"
CLEAN_PARQUET_PATH = PROCESSED_DIR / "transactions_clean.parquet"
AUDIT_JSON_PATH = PROCESSED_DIR / "truth_engine_audit.json"

CURRENCY_SYMBOL = "£"
CURRENCY_CODE = "GBP"

# Non-product / operational StockCodes identified in UCI Online Retail II
OPERATIONAL_STOCK_CODES = {
    "POST",
    "D",
    "M",
    "DOT",
    "CRUK",
    "C2",
    "BANK CHARGES",
    "PADS",
    "AMAZONFEE",
    "ADJUST",
    "ADJUST2",
    "TEST001",
    "TEST002",
    "S",
    "B",
}

METRIC_DEFINITIONS = {
    "net_transaction_value": {
        "label": "Net Transaction Value",
        "unit": "GBP (£)",
        "definition": "Sum of Quantity * UnitPrice across valid retained invoice lines (positive sales minus cancellation/return reversals).",
    },
    "gross_sales_value": {
        "label": "Gross Sales Value",
        "unit": "GBP (£)",
        "definition": "Sum of Quantity * UnitPrice across non-cancellation positive sales lines only.",
    },
    "units_sold": {
        "label": "Net Units Sold",
        "unit": "Units",
        "definition": "Net sum of Quantity across retained invoice lines (positive units minus cancelled/returned units).",
    },
    "invoice_count": {
        "label": "Distinct Invoices",
        "unit": "Invoices",
        "definition": "Count of unique Invoice identifiers (excluding cancellation invoices when counting fulfilled orders).",
    },
    "average_order_value": {
        "label": "Average Order Value (AOV)",
        "unit": "GBP (£) / Invoice",
        "definition": "Gross sales value divided by distinct non-cancellation invoices.",
    },
    "active_products": {
        "label": "Active Products",
        "unit": "StockCodes",
        "definition": "Count of distinct product StockCodes with at least one retained transaction in the selected scope.",
    },
    "identified_customers": {
        "label": "Identified Customers",
        "unit": "CustomerIDs",
        "definition": "Count of distinct non-null CustomerIDs. Guest/unattributed rows are tracked separately and never merged into one customer.",
    },
    "cancellation_rate": {
        "label": "Cancellation Rate",
        "unit": "% of Gross Sales",
        "definition": "Absolute value of cancelled transaction value divided by gross sales value.",
    },
}

DATASET_LIMITATIONS = [
    "Historical benchmark from a single UK-based non-store giftware retailer (Dec 2009 – Dec 2011); not representative of all retail businesses.",
    "No unit cost, COGS, or supplier pricing data: RETAILIQ cannot calculate gross margin, net profit, or unit profitability.",
    "No stock-on-hand, inventory receipts, warehouse capacity, or supplier lead times: RETAILIQ cannot determine stockout risk or safe reorder quantities.",
    "No operating expenses, payroll, taxes, or bank balances: RETAILIQ cannot establish cash flow or working capital.",
    "No marketing spend, campaign calendars, or web traffic data: RETAILIQ cannot attribute demand shifts to specific marketing campaigns.",
    "Unidentified transactions (~22–23% of lines lack CustomerID) cannot be assigned to individual customers without distorting repeat-purchase and RFM metrics.",
]
