export interface MetricDefinition {
  label: string;
  unit: string;
  definition: string;
}

export interface OverviewResponse {
  empty: boolean;
  kpis: {
    net_transaction_value: number;
    gross_sales_value: number;
    cancellation_value: number;
    units_sold: number;
    units_gross: number;
    invoice_count: number;
    cancellation_invoices: number;
    average_order_value: number;
    active_products: number;
    identified_customers: number;
    unattributed_rows: number;
    unattributed_pct: number;
    cancellation_rate: number;
    row_count: number;
  };
  metric_definitions: Record<string, MetricDefinition>;
  trend: Array<{
    period: string;
    net_value_gbp: number;
    gross_value_gbp: number;
    cancel_value_gbp: number;
    units_net: number;
    invoices: number;
  }>;
  top_products: Array<{
    stock_code: string;
    description: string;
    net_value_gbp: number;
    gross_value_gbp: number;
    cancel_value_gbp: number;
    units_net: number;
    invoices: number;
    avg_unit_price: number;
  }>;
  countries: Array<{
    country: string;
    net_value_gbp: number;
    share_pct: number;
    units_net: number;
    invoices: number;
    identified_customers: number;
  }>;
  data_quality: {
    overall_score: number;
    formula_description: string;
    components: Array<{
      name: string;
      weight: number;
      score: number;
      detail: string;
    }>;
  };
  limitations: string[];
}

export interface FilterOptions {
  date_min: string;
  date_max: string;
  countries: string[];
  products: Array<{
    stock_code: string;
    description: string;
    net_value_gbp: number;
  }>;
}

export interface TruthEngineResponse {
  generated_at: string;
  raw_meta: {
    archive_name: string;
    archive_bytes: number;
    raw_total_rows: number;
    date_min: string;
    date_max: string;
    sheets: Array<{
      sheet: string;
      rows: number;
      date_min: string;
      date_max: string;
      missing_customer_id: number;
      missing_description: number;
    }>;
  };
  data_quality: OverviewResponse['data_quality'];
  audit_steps: Array<{
    rule_id: string;
    title: string;
    description: string;
    rows_affected: number;
    value_impact_gbp: number;
    action: string;
  }>;
  comparison_table: Array<{
    metric: string;
    unit: string;
    raw: number;
    clean_all: number;
    clean_merchandise: number;
    delta_raw_to_merch: number;
  }>;
  warnings: Array<{
    severity: string;
    title: string;
    detail: string;
  }>;
  cleaning_impact_examples: {
    raw_top_gross_without_cancellations: Array<{
      stock_code: string;
      description: string;
      value_gbp: number;
    }>;
    clean_top_net_merchandise: Array<{
      stock_code: string;
      description: string;
      value_gbp: number;
    }>;
    reversal_spotlights: Array<{
      stock_code: string;
      description: string;
      gross_uncleaned_gbp: number;
      net_after_cancellations_gbp: number;
      difference_gbp: number;
    }>;
  };
  operational_code_breakdown: Array<{
    stock_code: string;
    rows: number;
    net_value_gbp: number;
  }>;
}

export interface RootCauseResponse {
  scope: {
    period_a: { start: string; end: string };
    period_b: { start: string; end: string };
    stock_code: string;
    country: string;
  };
  period_a_summary: Record<string, number>;
  period_b_summary: Record<string, number>;
  headline: {
    net_delta_gbp: number;
    net_delta_pct: number;
    direction: string;
  };
  decomposition: {
    volume_effect_gbp: number;
    price_effect_gbp: number;
    cancellation_effect_gbp: number;
    net_delta_gbp: number;
  };
  cleaning_sensitivity: {
    net_merchandise_delta_gbp: number;
    gross_without_cancellations_delta_gbp: number;
    including_operational_codes_delta_gbp: number;
    explanation: string;
  };
  top_declines: Array<{
    stock_code: string;
    description: string;
    period_a_gbp: number;
    period_b_gbp: number;
    delta_gbp: number;
  }>;
  top_gains: Array<{
    stock_code: string;
    description: string;
    period_a_gbp: number;
    period_b_gbp: number;
    delta_gbp: number;
  }>;
  country_contributions: Array<{
    country: string;
    period_a_gbp: number;
    period_b_gbp: number;
    delta_gbp: number;
  }>;
  weekly_trajectory: {
    period_a: Array<{ week: string; net_value_gbp: number; period: string }>;
    period_b: Array<{ week: string; net_value_gbp: number; period: string }>;
  };
  findings: string[];
  next_actions: string[];
}
