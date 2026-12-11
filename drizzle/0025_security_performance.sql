-- No data deletion and no changes to existing balances, evidence or rules.
CREATE TABLE IF NOT EXISTS request_rate_limits (
  rate_key TEXT PRIMARY KEY,
  hits INTEGER NOT NULL DEFAULT 1,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_request_rate_limits_reset ON request_rate_limits(reset_at);
CREATE INDEX IF NOT EXISTS idx_greenfin_experience_rule_farmer ON greenfin_experience_transactions(rule_version, farmer_id, effective_value);
CREATE INDEX IF NOT EXISTS idx_greenfin_records_document_created ON greenfin_standardized_records(document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_greenfin_anomalies_record_resolved ON greenfin_anomalies(record_id, is_resolved);
CREATE INDEX IF NOT EXISTS idx_greenfin_anomalies_document ON greenfin_anomalies(document_id, is_resolved, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_change_requests_requester_created ON change_requests(requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_product_created ON orders(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_farmer_stories_image_status ON farmer_stories(image_key, status);
CREATE INDEX IF NOT EXISTS idx_farmer_news_image_status ON farmer_news(image_key, status);
CREATE INDEX IF NOT EXISTS idx_evidence_farmer_submitted ON evidence(farmer_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_farmer_distance ON projects(farmer_id, distance_km);
CREATE INDEX IF NOT EXISTS idx_outcome_reports_farmer_submitted ON outcome_reports(farmer_id, submitted_at DESC);
