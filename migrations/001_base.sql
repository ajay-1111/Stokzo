-- Money is whole pence. Moments are timestamptz. local_date and local_hour are the shop's own clock.
-- Two roles use this database. The admin role owns everything and runs migrations. The app role
-- (created by the migration runner) can only do what is granted at the end of this file, and row-level
-- security limits it to one shop at a time, even if a query forgets to.

CREATE FUNCTION app_org()  RETURNS int LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.org',  true), '')::int $$;
CREATE FUNCTION app_shop() RETURNS int LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.shop', true), '')::int $$;

CREATE TABLE orgs (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, active int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE shops (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), name text NOT NULL,
  timezone text NOT NULL DEFAULT 'Europe/London', nation text NOT NULL DEFAULT 'england',
  vat_number text, alcohol_from text NOT NULL DEFAULT '08:00', alcohol_to text NOT NULL DEFAULT '23:00',
  agent_token_hash text UNIQUE, agent_seen_at timestamptz, active int NOT NULL DEFAULT 1
);
CREATE INDEX ON shops(org_id);
CREATE TABLE users (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), shop_id int NOT NULL REFERENCES shops(id),
  name text NOT NULL, email_hash text UNIQUE, email_enc text,      -- the address is encrypted; the hash is keyed and only used to find it
  role text NOT NULL CHECK (role IN ('staff','manager','owner')),
  password_hash text, pin_hash text, active int NOT NULL DEFAULT 1,
  manual_limit int NOT NULL DEFAULT 2500, can_reports int NOT NULL DEFAULT 0, stock_alerts int NOT NULL DEFAULT 1, perms text,
  pay_type text NOT NULL DEFAULT 'hourly' CHECK (pay_type IN ('hourly','salaried')),
  pay_rate int NOT NULL DEFAULT 0 CHECK (pay_rate >= 0),           -- pence per hour, or pence per year
  wage_band text NOT NULL DEFAULT '21+' CHECK (wage_band IN ('21+','18-20','under18','apprentice')),
  leave_days int NOT NULL DEFAULT 28 CHECK (leave_days BETWEEN 0 AND 60),
  totp_secret text, totp_on int NOT NULL DEFAULT 0, totp_last bigint, recovery text,
  created_at timestamptz NOT NULL DEFAULT now(), password_at timestamptz, erased_at timestamptz
);
CREATE INDEX ON users(org_id); CREATE INDEX ON users(shop_id);
CREATE TABLE shop_access (user_id int NOT NULL REFERENCES users(id), shop_id int NOT NULL REFERENCES shops(id), org_id int NOT NULL REFERENCES orgs(id), PRIMARY KEY (user_id, shop_id));
CREATE INDEX ON shop_access(shop_id);
/* Everyone who can work in the current shop: its own people, plus people given access from another shop in the same business. */
CREATE VIEW people WITH (security_invoker = true) AS
  SELECT u.* FROM users u WHERE u.shop_id = app_shop() OR EXISTS (SELECT 1 FROM shop_access a WHERE a.user_id = u.id AND a.shop_id = app_shop());

CREATE TABLE sessions (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users(id), org_id int NOT NULL, shop_id int NOT NULL REFERENCES shops(id),
  auth text NOT NULL CHECK (auth IN ('password','pin')), device text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL
);
CREATE INDEX ON sessions(user_id); CREATE INDEX ON sessions(expires_at);
CREATE TABLE user_tokens (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users(id), org_id int NOT NULL, kind text NOT NULL CHECK (kind IN ('reset','invite')),
  expires_at timestamptz NOT NULL, used_at timestamptz
);
CREATE INDEX ON user_tokens(user_id);

CREATE TABLE categories (
  id int GENERATED ALWAYS AS IDENTITY (START 100) PRIMARY KEY, shop_id int REFERENCES shops(id),   -- NULL = standard, seen by everyone
  name text NOT NULL, vat_rate int NOT NULL CHECK (vat_rate BETWEEN 0 AND 100), rule text NOT NULL DEFAULT 'none'
);
CREATE UNIQUE INDEX ON categories (coalesce(shop_id,0), lower(name));
INSERT INTO categories (id,name,vat_rate,rule) OVERRIDING SYSTEM VALUE VALUES
 (1,'Beer & cider',20,'alcohol'),(2,'Wine',20,'alcohol'),(3,'Spirits',20,'alcohol'),
 (4,'Tobacco',20,'tobacco'),(5,'Vapes & nicotine',20,'nicotine'),(6,'Soft drinks',20,'none'),
 (7,'Snacks & sweets',20,'none'),(8,'Grocery (no VAT)',0,'none'),(9,'Household & other',20,'none');
CREATE TABLE suppliers (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, email text,
  lead_days int NOT NULL DEFAULT 2, UNIQUE (shop_id,name), UNIQUE (shop_id,id)
);
CREATE TABLE products (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL,
  category_id int NOT NULL REFERENCES categories(id), supplier_id int,
  price int NOT NULL CHECK (price >= 0), cost int NOT NULL DEFAULT 0 CHECK (cost >= 0),
  floor_price int NOT NULL DEFAULT 0 CHECK (floor_price >= 0),     -- lowest legal price, entered by the shop
  offer_qty int, offer_price int,                                  -- e.g. 4 for £6.00
  case_size int NOT NULL DEFAULT 1 CHECK (case_size > 0), safety_stock int NOT NULL DEFAULT 0,
  key_item int NOT NULL DEFAULT 0, quick_key int NOT NULL DEFAULT 0, active int NOT NULL DEFAULT 1,
  UNIQUE (shop_id,id), FOREIGN KEY (shop_id,supplier_id) REFERENCES suppliers(shop_id,id)
);
CREATE INDEX ON products(shop_id, active, name);
CREATE TABLE barcodes (
  shop_id int NOT NULL, code text NOT NULL, product_id int NOT NULL, PRIMARY KEY (shop_id,code), FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE INDEX ON barcodes(product_id);

CREATE TABLE shifts (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id),
  opened_at timestamptz NOT NULL, float_pence int NOT NULL, closed_at timestamptz, counted int, expected int
);
CREATE UNIQUE INDEX one_open_shift ON shifts(shop_id,user_id) WHERE closed_at IS NULL;
CREATE INDEX ON shifts(shop_id, closed_at);
CREATE TABLE sales (
  id uuid PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), shift_id int REFERENCES shifts(id),
  kind text NOT NULL CHECK (kind IN ('sale','refund')), refund_of uuid, total int NOT NULL, vat int NOT NULL,
  age_check text, approved_by int REFERENCES users(id), offline int NOT NULL DEFAULT 0, flags text NOT NULL DEFAULT '', note text,
  created_at timestamptz NOT NULL, received_at timestamptz NOT NULL, local_date date NOT NULL, local_hour int NOT NULL,
  UNIQUE (shop_id,id), FOREIGN KEY (shop_id,refund_of) REFERENCES sales(shop_id,id), CHECK ((kind='refund') = (refund_of IS NOT NULL))
);
CREATE INDEX sales_day ON sales(shop_id, local_date) INCLUDE (total, kind, local_hour);
CREATE INDEX sales_recent ON sales(shop_id, created_at DESC);
CREATE INDEX sales_shift ON sales(shift_id);
CREATE INDEX sales_refunds ON sales(refund_of) WHERE refund_of IS NOT NULL;
CREATE INDEX sales_flagged ON sales(shop_id, created_at DESC) WHERE flags <> '';
CREATE TABLE sale_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, sale_id uuid NOT NULL, product_id int,
  category_id int NOT NULL REFERENCES categories(id), name text NOT NULL, qty int NOT NULL CHECK (qty <> 0),
  unit_price int NOT NULL, line_total int NOT NULL, vat_rate int NOT NULL, vat int NOT NULL,
  cost int,                                                        -- NULL = cost not known yet (manual sale)
  manual_reason text, note text, barcode text, refund_line bigint REFERENCES sale_lines(id), deal text,
  FOREIGN KEY (shop_id,sale_id) REFERENCES sales(shop_id,id), FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE INDEX ON sale_lines(sale_id); CREATE INDEX ON sale_lines(product_id);
CREATE INDEX ON sale_lines(refund_line) WHERE refund_line IS NOT NULL;
CREATE INDEX manual_lines ON sale_lines(shop_id) WHERE manual_reason IS NOT NULL;
CREATE TABLE payments (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, sale_id uuid NOT NULL, method text NOT NULL CHECK (method IN ('cash','card','card_unlinked')),
  amount int NOT NULL, tendered int, attempt_id uuid UNIQUE, FOREIGN KEY (shop_id,sale_id) REFERENCES sales(shop_id,id)
);
CREATE INDEX ON payments(sale_id);
CREATE TABLE card_attempts (
  id uuid PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), amount int NOT NULL CHECK (amount > 0),
  status text NOT NULL CHECK (status IN ('pending','approved','declined','unknown')), provider text, provider_ref text, sale_id uuid, created_at timestamptz NOT NULL
);
CREATE INDEX ON card_attempts(shop_id, created_at) WHERE sale_id IS NULL;
CREATE TABLE manual_fixes (
  line_id bigint PRIMARY KEY REFERENCES sale_lines(id), shop_id int NOT NULL, product_id int NOT NULL, cost int NOT NULL, user_id int NOT NULL REFERENCES users(id), at timestamptz NOT NULL,
  FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);

CREATE TABLE stock_movements (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, product_id int NOT NULL, qty int NOT NULL,
  reason text NOT NULL CHECK (reason IN ('opening','delivery','sale','refund','manual_fix','breakage','expired','theft','own_use','count','return_to_supplier','transfer_out','transfer_in')),
  ref text, note text, user_id int, at timestamptz NOT NULL, FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE INDEX ON stock_movements(product_id, at); CREATE INDEX ON stock_movements(shop_id, at) WHERE reason IN ('breakage','expired','theft','own_use');
-- Running totals, kept by a trigger so lists stay fast however long the history grows.
CREATE TABLE stock_levels (product_id int PRIMARY KEY, shop_id int NOT NULL, qty int NOT NULL, first_at timestamptz NOT NULL);
CREATE INDEX ON stock_levels(shop_id);
CREATE TABLE product_days (product_id int NOT NULL, day date NOT NULL, shop_id int NOT NULL, sold int NOT NULL, PRIMARY KEY (product_id, day));
CREATE FUNCTION count_stock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ BEGIN
  INSERT INTO stock_levels AS l VALUES (NEW.product_id, NEW.shop_id, NEW.qty, NEW.at)
    ON CONFLICT (product_id) DO UPDATE SET qty = l.qty + EXCLUDED.qty, first_at = least(l.first_at, EXCLUDED.first_at);
  IF NEW.reason IN ('sale','refund','manual_fix') THEN
    INSERT INTO product_days AS d VALUES (NEW.product_id, (NEW.at AT TIME ZONE 'UTC')::date, NEW.shop_id, -NEW.qty) ON CONFLICT (product_id, day) DO UPDATE SET sold = d.sold + EXCLUDED.sold;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER count_stock AFTER INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION count_stock();
CREATE TABLE batches (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, product_id int NOT NULL, expires_on date NOT NULL, qty int NOT NULL, cleared int NOT NULL DEFAULT 0,
  FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE INDEX ON batches(shop_id, expires_on) WHERE cleared = 0;
CREATE TABLE purchase_orders (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), supplier_id int, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','part','received','cancelled')),
  created_by int NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL, sent_at timestamptz, note text, UNIQUE (shop_id,id), FOREIGN KEY (shop_id,supplier_id) REFERENCES suppliers(shop_id,id)
);
CREATE TABLE order_lines (
  order_id int NOT NULL, shop_id int NOT NULL, product_id int NOT NULL, qty int NOT NULL CHECK (qty > 0), received int NOT NULL DEFAULT 0, cost int NOT NULL,
  PRIMARY KEY (order_id, product_id), FOREIGN KEY (shop_id,order_id) REFERENCES purchase_orders(shop_id,id), FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE TABLE transfers (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), from_shop int NOT NULL REFERENCES shops(id), to_shop int NOT NULL REFERENCES shops(id), status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','received','returned')),
  lines jsonb NOT NULL, sent_by int NOT NULL REFERENCES users(id), sent_at timestamptz NOT NULL, done_by int REFERENCES users(id), done_at timestamptz, CHECK (from_shop <> to_shop)
);
CREATE INDEX ON transfers(from_shop); CREATE INDEX ON transfers(to_shop);
CREATE TABLE deals (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, qty int NOT NULL CHECK (qty BETWEEN 2 AND 24), price int NOT NULL CHECK (price > 0),
  product_ids int[] NOT NULL, starts_on date, ends_on date, active int NOT NULL DEFAULT 1
);
CREATE INDEX ON deals(shop_id);

CREATE TABLE drawer_events (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), shift_id int REFERENCES shifts(id),
  kind text NOT NULL CHECK (kind IN ('no_sale','pay_in','pay_out','safe_drop')), amount int NOT NULL DEFAULT 0 CHECK (amount >= 0), reason text NOT NULL, at timestamptz NOT NULL
);
CREATE INDEX ON drawer_events(shop_id, at); CREATE INDEX ON drawer_events(shift_id);
CREATE TABLE log_entries (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('refusal','incident','empty_shelf')), detail text NOT NULL, note text, at timestamptz NOT NULL   -- detail and note are encrypted: they can describe customers
);
CREATE INDEX ON log_entries(shop_id, at);

CREATE TABLE payslips (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id),
  period_from date NOT NULL, period_to date NOT NULL, pay_date date NOT NULL, minutes int NOT NULL,
  gross int NOT NULL, tax int NOT NULL DEFAULT 0, ni int NOT NULL DEFAULT 0, pension int NOT NULL DEFAULT 0, other_deductions int NOT NULL DEFAULT 0, other_note text,
  net int NOT NULL, status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued')),
  correction_of int REFERENCES payslips(id), correction_note text, issued_at timestamptz, wages_sent_at timestamptz,
  CHECK (net = gross - tax - ni - pension - other_deductions), CHECK (period_to >= period_from)
);
CREATE INDEX ON payslips(shop_id, pay_date); CREATE INDEX ON payslips(user_id);
CREATE TABLE time_entries (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id),
  started_at timestamptz NOT NULL, ended_at timestamptz, break_minutes int NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  approved_by int REFERENCES users(id), query text, payslip_id int REFERENCES payslips(id), CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX one_open_clock ON time_entries(user_id) WHERE ended_at IS NULL;
CREATE INDEX ON time_entries(shop_id, started_at); CREATE INDEX ON time_entries(payslip_id);
CREATE TABLE rota (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, note text, CHECK (ends_at > starts_at)
);
CREATE INDEX ON rota(shop_id, starts_at); CREATE INDEX ON rota(user_id, starts_at);
CREATE TABLE leave_requests (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), from_date date NOT NULL, to_date date NOT NULL,
  days int NOT NULL CHECK (days > 0), kind text NOT NULL CHECK (kind IN ('holiday','unpaid')), status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked','approved','declined','cancelled')),
  decided_by int REFERENCES users(id), asked_at timestamptz NOT NULL, CHECK (to_date >= from_date)
);
CREATE INDEX ON leave_requests(shop_id, from_date); CREATE INDEX ON leave_requests(user_id);

CREATE TABLE privacy_requests (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), kind text NOT NULL CHECK (kind IN ('access','erase','correct','object','complaint','breach')),
  person_enc text, detail_enc text NOT NULL, received_at timestamptz NOT NULL, due_at timestamptz NOT NULL, acknowledged_at timestamptz, closed_at timestamptz, outcome_enc text, created_by int REFERENCES users(id)
);
CREATE INDEX ON privacy_requests(shop_id, closed_at);
/* The name on pay records after somebody has been erased, kept encrypted and only until the law stops requiring it. */
CREATE TABLE retained_people (user_id int PRIMARY KEY REFERENCES users(id), shop_id int NOT NULL REFERENCES shops(id), data_enc text NOT NULL, keep_until date NOT NULL);

CREATE TABLE outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email','event')), recipient text NOT NULL, subject text NOT NULL, body text NOT NULL, view text,  -- recipient, body and view are encrypted
  dedupe_key text UNIQUE, status text NOT NULL DEFAULT 'queued', attempts int NOT NULL DEFAULT 0, next_at timestamptz NOT NULL DEFAULT now(), last_error text, created_at timestamptz NOT NULL
);
CREATE INDEX ON outbox(next_at) WHERE status IN ('queued','sending');
CREATE TABLE api_keys (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), org_id int NOT NULL REFERENCES orgs(id), name text NOT NULL, key_hash text NOT NULL UNIQUE,
  scopes text NOT NULL, created_by int NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL, last_used_at timestamptz, revoked_at timestamptz
);
CREATE INDEX ON api_keys(shop_id);
CREATE TABLE print_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), data bytea NOT NULL, kick int NOT NULL,
  status text NOT NULL DEFAULT 'queued', error text, expires_at timestamptz NOT NULL
);
CREATE INDEX ON print_jobs(shop_id, status);
CREATE TABLE settings (shop_id int NOT NULL REFERENCES shops(id), key text NOT NULL, value text NOT NULL, PRIMARY KEY (shop_id,key));
CREATE TABLE secrets (shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, value text NOT NULL, PRIMARY KEY (shop_id,name));    -- encrypted

-- The record chain. Each shop has its own, so shops never wait for each other.
CREATE TABLE audit_heads (shop_id int PRIMARY KEY REFERENCES shops(id), seq bigint NOT NULL, mac text NOT NULL);
CREATE TABLE audit_log (
  shop_id int NOT NULL REFERENCES shops(id), id bigint NOT NULL, user_id int, action text NOT NULL, entity text NOT NULL DEFAULT '', detail text, at timestamptz NOT NULL, mac text NOT NULL, PRIMARY KEY (shop_id,id)
);
CREATE INDEX ON audit_log(shop_id, at); CREATE INDEX audit_sales ON audit_log(shop_id, entity) WHERE action IN ('sale','refund'); CREATE INDEX ON audit_log(shop_id, action, id);
-- Sign-ins and blocked attempts, kept apart from the permanent chain because they hold addresses and must be deleted in time.
CREATE TABLE security_events (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int, shop_id int, user_id int, event text NOT NULL, detail text, ip text, device text, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON security_events(org_id, at); CREATE INDEX ON security_events(at);
-- Counters for slowing down guesses, and short claims so two servers never do one job twice. Keys are hashed.
CREATE UNLOGGED TABLE throttles (key text PRIMARY KEY, count int NOT NULL, until timestamptz NOT NULL);
CREATE TABLE claims (key text PRIMARY KEY, until timestamptz NOT NULL);
CREATE TABLE system_state (key text PRIMARY KEY, value text NOT NULL, at timestamptz NOT NULL DEFAULT now());

-- Completed records can be corrected by adding to them, never rewritten or removed.
CREATE FUNCTION permanent() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF current_setting('app.retention', true) = 'on' AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;    -- only the retention job, which the app role cannot imitate: it has no DELETE right
  RAISE EXCEPTION '% records are permanent', TG_TABLE_NAME USING ERRCODE = 'P0001';
END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['sales','sale_lines','payments','stock_movements','audit_log','manual_fixes','drawer_events'] LOOP
  EXECUTE format('CREATE TRIGGER permanent BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION permanent()', t);
  EXECUTE format('CREATE TRIGGER never_emptied BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION permanent()', t);
END LOOP; END $$;
CREATE FUNCTION payslip_lock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'issued' AND coalesce(current_setting('app.retention', true), '') <> 'on' THEN RAISE EXCEPTION 'issued payslips are locked'; END IF; RETURN OLD;
  END IF;
  IF OLD.status = 'issued' AND to_jsonb(NEW) - 'wages_sent_at' <> to_jsonb(OLD) - 'wages_sent_at' THEN RAISE EXCEPTION 'issued payslips are locked'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payslip_lock BEFORE UPDATE OR DELETE ON payslips FOR EACH ROW EXECUTE FUNCTION payslip_lock();

/* ---- The few things that must work before we know which shop is asking. Each does one job and nothing else. ---- */
CREATE FUNCTION auth_by_email(h text) RETURNS SETOF users LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT u.* FROM users u JOIN orgs o ON o.id = u.org_id WHERE u.email_hash = h AND u.active = 1 AND o.active = 1 $$;
CREATE FUNCTION session_get(h text, idle interval) RETURNS TABLE (user_id int, org_id int, shop_id int, auth text) LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH s AS (SELECT s.* FROM sessions s JOIN users u ON u.id = s.user_id JOIN orgs o ON o.id = u.org_id JOIN shops p ON p.id = s.shop_id
      WHERE s.token_hash = h AND s.expires_at > now() AND s.seen_at > now() - idle AND u.active = 1 AND o.active = 1 AND p.active = 1
        AND (u.shop_id = s.shop_id OR EXISTS (SELECT 1 FROM shop_access a WHERE a.user_id = u.id AND a.shop_id = s.shop_id))),
    t AS (UPDATE sessions x SET seen_at = now() FROM s WHERE x.token_hash = s.token_hash AND s.seen_at < now() - interval '1 minute')
  SELECT s.user_id, s.org_id, s.shop_id, s.auth FROM s $$;
CREATE FUNCTION agent_shop(h text) RETURNS TABLE (id int, org_id int) LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH s AS (SELECT * FROM shops WHERE agent_token_hash = h AND active = 1), t AS (UPDATE shops x SET agent_seen_at = now() FROM s WHERE x.id = s.id AND coalesce(s.agent_seen_at, '-infinity') < now() - interval '3 seconds') SELECT s.id, s.org_id FROM s $$;
CREATE FUNCTION key_shop(h text) RETURNS TABLE (id int, org_id int, shop_id int, scopes text) LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH k AS (SELECT a.* FROM api_keys a JOIN shops s ON s.id = a.shop_id JOIN orgs o ON o.id = a.org_id WHERE a.key_hash = h AND a.revoked_at IS NULL AND s.active = 1 AND o.active = 1),
    t AS (UPDATE api_keys x SET last_used_at = now() FROM k WHERE x.id = k.id AND coalesce(k.last_used_at, '-infinity') < now() - interval '1 minute') SELECT k.id, k.org_id, k.shop_id, k.scopes FROM k $$;
CREATE FUNCTION token_take(h text, k text[]) RETURNS TABLE (user_id int, org_id int, shop_id int, kind text) LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE user_tokens t SET used_at = now() FROM users u WHERE t.token_hash = h AND t.kind = ANY(k) AND t.used_at IS NULL AND t.expires_at > now() AND u.id = t.user_id AND u.active = 1 RETURNING t.user_id, t.org_id, u.shop_id, t.kind $$;
CREATE FUNCTION all_shops() RETURNS TABLE (id int, org_id int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT s.id, s.org_id FROM shops s JOIN orgs o ON o.id = s.org_id WHERE s.active = 1 AND o.active = 1 ORDER BY 1 $$;
CREATE FUNCTION outbox_take(n int, tries int) RETURNS SETOF outbox LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE outbox SET status = 'sending', attempts = attempts + 1, next_at = now() + interval '5 minutes'
  WHERE id IN (SELECT id FROM outbox WHERE status IN ('queued','sending') AND next_at <= now() AND attempts < tries ORDER BY id LIMIT n FOR UPDATE SKIP LOCKED) RETURNING * $$;
CREATE FUNCTION outbox_done(i bigint, result text, err text, tries int, wait int) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE outbox SET last_error = err, status = CASE WHEN err IS NULL THEN result WHEN attempts >= tries THEN 'failed' ELSE 'queued' END, next_at = now() + (make_interval(secs => wait) * power(3, least(attempts, 7))) WHERE id = i $$;
CREATE FUNCTION business_create(org text, shop text, tz text, nat text, person text, ehash text, eenc text, agent text) RETURNS TABLE (org_id int, shop_id int, user_id int)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE o int; s int; u int; BEGIN
  INSERT INTO orgs (name) VALUES (org) RETURNING id INTO o;
  INSERT INTO shops (org_id,name,timezone,nation,agent_token_hash) VALUES (o,shop,tz,nat,agent) RETURNING id INTO s;
  INSERT INTO users (org_id,shop_id,name,email_hash,email_enc,role,manual_limit) VALUES (o,s,person,ehash,eenc,'owner',100000) RETURNING id INTO u;
  RETURN QUERY SELECT o, s, u; END $$;
/* Deletes what is past its date. Runs daily. Returns how much went. */
CREATE FUNCTION retention(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE out jsonb := '{}'; n bigint; old date := (now() - make_interval(years => (p->>'pay_years')::int))::date; BEGIN
  IF (p->>'pay_years')::int < 6 OR (p->>'sales_years')::int < 6 OR (p->>'security_days')::int < 30 THEN RAISE EXCEPTION 'retention periods are too short'; END IF;
  PERFORM set_config('app.retention', 'on', true);
  DELETE FROM sessions WHERE expires_at < now(); DELETE FROM user_tokens WHERE expires_at < now() - interval '7 days'; DELETE FROM throttles WHERE until < now(); DELETE FROM claims WHERE until < now();
  DELETE FROM security_events WHERE at < now() - make_interval(days => (p->>'security_days')::int); GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('security_events', n);
  UPDATE outbox SET recipient = '', body = '', view = NULL WHERE status IN ('sent','not_sent','failed') AND created_at < now() - interval '7 days' AND body <> ''; DELETE FROM outbox WHERE created_at < now() - interval '30 days'; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('emails', n);
  DELETE FROM print_jobs WHERE expires_at < now() - interval '7 days'; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('print_jobs', n);
  DELETE FROM log_entries WHERE at < now() - make_interval(months => (p->>'incident_months')::int); GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('incidents', n);
  DELETE FROM privacy_requests WHERE closed_at < now() - interval '3 years'; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('privacy_requests', n);
  UPDATE time_entries SET payslip_id = NULL WHERE payslip_id IN (SELECT id FROM payslips WHERE pay_date < old);
  DELETE FROM time_entries WHERE started_at < old; DELETE FROM leave_requests WHERE to_date < old; DELETE FROM rota WHERE ends_at < now() - interval '1 year';
  DELETE FROM payslips WHERE pay_date < old AND NOT EXISTS (SELECT 1 FROM payslips c WHERE c.correction_of = payslips.id AND c.pay_date >= old); GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('payslips', n);
  DELETE FROM retained_people WHERE keep_until < now()::date; GET DIAGNOSTICS n = ROW_COUNT; out := out || jsonb_build_object('leavers', n);
  RETURN out; END $$;

/* ---- One shop at a time ---- */
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers','products','barcodes','shifts','sales','sale_lines','payments','card_attempts','manual_fixes','stock_movements','stock_levels','product_days','batches','purchase_orders','order_lines','deals',
    'drawer_events','log_entries','payslips','time_entries','rota','leave_requests','privacy_requests','retained_people','outbox','print_jobs','api_keys','settings','secrets','audit_heads','audit_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY one_shop ON %I USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['users','shop_access','sessions','user_tokens','shops'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY one_business ON %I USING (org_id = (SELECT app_org())) WITH CHECK (org_id = (SELECT app_org()))', t);
  END LOOP;
END $$;
ALTER TABLE orgs ENABLE ROW LEVEL SECURITY; CREATE POLICY one_business ON orgs USING (id = (SELECT app_org()));
ALTER TABLE categories ENABLE ROW LEVEL SECURITY; CREATE POLICY see ON categories FOR SELECT USING (shop_id IS NULL OR shop_id = (SELECT app_shop())); CREATE POLICY add ON categories FOR INSERT WITH CHECK (shop_id = (SELECT app_shop()));
ALTER TABLE transfers ENABLE ROW LEVEL SECURITY; CREATE POLICY either_end ON transfers USING (org_id = (SELECT app_org()) AND (SELECT app_shop()) IN (from_shop, to_shop)) WITH CHECK (org_id = (SELECT app_org()) AND (SELECT app_shop()) IN (from_shop, to_shop));
ALTER TABLE security_events ENABLE ROW LEVEL SECURITY; CREATE POLICY see ON security_events FOR SELECT USING (org_id = (SELECT app_org())); CREATE POLICY add ON security_events FOR INSERT WITH CHECK (true);

/* ---- What the app role may do. Nothing here lets it change or delete a completed record. ---- */
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :app;
GRANT EXECUTE ON FUNCTION app_org(), app_shop(), auth_by_email(text), session_get(text,interval), agent_shop(text), key_shop(text), token_take(text,text[]), all_shops(), outbox_take(int,int), outbox_done(bigint,text,text,int,int), business_create(text,text,text,text,text,text,text,text), retention(jsonb) TO :app;
GRANT SELECT ON people, orgs, stock_levels, product_days, system_state TO :app;
GRANT SELECT, INSERT ON sales, sale_lines, payments, manual_fixes, stock_movements, audit_log, categories, drawer_events, security_events, log_entries TO :app;
GRANT SELECT, INSERT, UPDATE ON users, shops, suppliers, products, shifts, card_attempts, batches, purchase_orders, order_lines, transfers, deals, time_entries, leave_requests, privacy_requests, print_jobs, api_keys, audit_heads, settings, secrets, throttles, claims, retained_people, system_state TO :app;
GRANT SELECT, INSERT, UPDATE, DELETE ON payslips, rota, barcodes, sessions, user_tokens, shop_access TO :app;
GRANT INSERT, SELECT ON outbox TO :app;
GRANT DELETE ON secrets, throttles, claims, order_lines TO :app;
