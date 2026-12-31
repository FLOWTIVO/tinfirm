-- Serious findings in the inbox (ADR-0125, decision 13): GET /inbox reads the company's open findings of severity HIGH
-- each time an Owner or Admin opens Tinfirm, among findings that are never deleted. Most of those are LOW or decided.
CREATE INDEX run_finding_serious_idx ON run_finding (company_id, detected_at DESC, id DESC)
    WHERE status = 'OPEN' AND severity = 'HIGH';
