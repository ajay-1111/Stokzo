-- The advice service, written in Python, gets its own way in. It can read what advice needs from one shop at a time, and change nothing.
-- It cannot read emails, passwords, PINs, pay, payslips, notes, incidents, privacy requests or any key.
GRANT USAGE ON SCHEMA public TO :advice;
GRANT EXECUTE ON FUNCTION app_org(), app_shop() TO :advice;
GRANT SELECT (id, org_id, timezone) ON shops TO :advice;
GRANT SELECT (id, org_id, shop_id, name) ON users TO :advice;
GRANT SELECT (id, shop_id, name, category_id, supplier_id, price, cost, active) ON products TO :advice;
GRANT SELECT (id, shop_id, vat_rate) ON categories TO :advice;
GRANT SELECT (id, shop_id, lead_days) ON suppliers TO :advice;
GRANT SELECT ON stock_levels, product_days TO :advice;
GRANT SELECT (id, shop_id, user_id, kind, total, created_at, local_date, local_hour) ON sales TO :advice;
GRANT SELECT (id, shop_id, sale_id, manual_reason, barcode) ON sale_lines TO :advice;
GRANT SELECT (line_id, shop_id) ON manual_fixes TO :advice;
GRANT SELECT (id, shop_id, closed_at, counted, expected) ON shifts TO :advice;
GRANT SELECT (id, shop_id, user_id, kind, at) ON drawer_events TO :advice;
