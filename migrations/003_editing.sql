-- Editing many things at once, shelf labels, pay summaries before tax, emails about shifts and hours, and the shared product list.

-- The price on the label now on the shelf. Different from the price means a new label is needed.
ALTER TABLE products ADD COLUMN label_price int;
UPDATE products SET label_price = price;

-- A pay summary shows pay before tax. The shop's accountant sends the official payslip.
ALTER TABLE payslips ADD COLUMN before_tax boolean NOT NULL DEFAULT false;
ALTER TABLE payslips ADD CONSTRAINT summary_has_no_tax CHECK (NOT before_tax OR (tax = 0 AND ni = 0 AND pension = 0 AND other_deductions = 0));

-- Changes waiting to be told to somebody in one email, so planning ten shifts does not send ten emails.
CREATE TABLE notices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('shifts','hours','leave')), detail text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON notices (shop_id, user_id, kind);
ALTER TABLE notices ENABLE ROW LEVEL SECURITY;
CREATE POLICY one_shop ON notices USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()));
GRANT SELECT, INSERT, DELETE ON notices TO :app;

-- A shop may change the categories it added itself, never the standard ones.
CREATE POLICY change ON categories FOR UPDATE USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()));
GRANT UPDATE (name, vat_rate, rule) ON categories TO :app;

-- The shared product list. Two parts: files Stokzo is allowed to use, and names given by shops that chose to take part.
CREATE TABLE catalogue_items (code text PRIMARY KEY, name text NOT NULL, source text NOT NULL, at timestamptz NOT NULL DEFAULT now());
ALTER TABLE catalogue_items ENABLE ROW LEVEL SECURITY;
CREATE TABLE shared_names (org_id int NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, code text NOT NULL, name text NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (org_id, code));
CREATE INDEX ON shared_names (code);
ALTER TABLE shared_names ENABLE ROW LEVEL SECURITY;
CREATE POLICY one_business ON shared_names USING (org_id = (SELECT app_org())) WITH CHECK (org_id = (SELECT app_org()));
GRANT SELECT, INSERT, UPDATE, DELETE ON shared_names TO :app;
-- The name for a barcode. A name from shops is only given out once enough different businesses agree on it, and never says who they are.
CREATE FUNCTION catalogue_find(wanted text[], enough int) RETURNS TABLE (name text, source text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  (SELECT i.name, i.source FROM catalogue_items i WHERE i.code = ANY(wanted) LIMIT 1)
  UNION ALL
  (SELECT min(s.name), 'shops' FROM shared_names s WHERE s.code = ANY(wanted) GROUP BY lower(s.name) HAVING count(DISTINCT s.org_id) >= GREATEST(enough, 2) ORDER BY count(DISTINCT s.org_id) DESC, 1 LIMIT 1)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION catalogue_find(text[], int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION catalogue_find(text[], int) TO :app;

-- What the print helper found when the owner asked it to look for printers.
ALTER TABLE shops ADD COLUMN agent_find_at timestamptz, ADD COLUMN agent_found text;

-- What can be undone for a while. Undoing adds a matching entry the other way. Nothing is rubbed out.
CREATE TABLE undoable (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), kind text NOT NULL, label text NOT NULL,
  data jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now(), undone_at timestamptz, undone_by int REFERENCES users(id)
);
CREATE INDEX ON undoable (shop_id, id DESC) WHERE undone_at IS NULL;
ALTER TABLE undoable ENABLE ROW LEVEL SECURITY;
CREATE POLICY one_shop ON undoable USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()));
GRANT SELECT, INSERT, UPDATE, DELETE ON undoable TO :app;
