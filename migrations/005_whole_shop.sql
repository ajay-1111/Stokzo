-- Bills, daily checks, staff records, recalls, tabs, bottle deposits, online orders, newspapers, reduced prices, supplier claims, things customers asked for, and groups of neighbouring shops.

ALTER TABLE products ADD COLUMN container text NOT NULL DEFAULT 'none' CHECK (container IN ('none','plastic','metal','glass')), ADD COLUMN containers int NOT NULL DEFAULT 1 CHECK (containers BETWEEN 1 AND 99),
  ADD COLUMN marked_price int CHECK (marked_price > 0), ADD COLUMN daily int NOT NULL DEFAULT 0, ADD COLUMN online int NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN help_hash text, ADD COLUMN lang text; -- lang: the words this person wants to see
-- The view was made before that column, so make it again.
CREATE OR REPLACE VIEW people WITH (security_invoker = true) AS SELECT u.* FROM users u WHERE u.shop_id = app_shop() OR EXISTS (SELECT 1 FROM shop_access a WHERE a.user_id = u.id AND a.shop_id = app_shop());

-- Money going out that is not stock on the shelf. A repeating bill makes its next one when it is paid.
CREATE TABLE bills (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), category text NOT NULL, name text NOT NULL, supplier_id int REFERENCES suppliers(id),
  amount int NOT NULL CHECK (amount > 0), vat int NOT NULL DEFAULT 0 CHECK (vat >= 0), bill_date date NOT NULL, due_on date NOT NULL, paid_on date, repeats text NOT NULL DEFAULT 'none' CHECK (repeats IN ('none','weekly','monthly','quarterly','yearly')),
  user_id int NOT NULL, at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz, CHECK (vat <= amount)
);
CREATE INDEX ON bills(shop_id, due_on);
-- Money the shop is owed by, or has claimed from, a supplier after a delivery that was short or dearer than agreed.
CREATE TABLE supplier_claims (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), supplier_id int REFERENCES suppliers(id), reference text, lines jsonb NOT NULL, amount int NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','sent','credited','refused')), kind text NOT NULL DEFAULT 'delivery' CHECK (kind IN ('delivery','papers')), user_id int NOT NULL, at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE INDEX ON supplier_claims(shop_id, at);

-- Daily checks such as fridge temperatures, and each answer, which can never be changed afterwards.
CREATE TABLE check_items (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, part text NOT NULL CHECK (part IN ('open','day','close')), kind text NOT NULL CHECK (kind IN ('tick','temperature')), low numeric, high numeric, active int NOT NULL DEFAULT 1
);
CREATE INDEX ON check_items(shop_id);
CREATE TABLE check_results (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, item_id int NOT NULL REFERENCES check_items(id), name text NOT NULL, day date NOT NULL, value numeric, ok boolean NOT NULL, note text, user_id int NOT NULL, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON check_results(shop_id, day);
-- Training, right to work and licences. The note is encrypted.
CREATE TABLE staff_records (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), kind text NOT NULL, name text NOT NULL, done_on date NOT NULL, expires_on date, note_enc text, added_by int NOT NULL, at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz
);
CREATE INDEX ON staff_records(shop_id, user_id);
-- A recall belongs to the business, so one entry stops the item at every till in every shop.
CREATE TABLE recalls (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), shop_id int NOT NULL REFERENCES shops(id), product_id int NOT NULL, name text NOT NULL, codes text[] NOT NULL, reason text NOT NULL, user_id int NOT NULL, at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz
);
CREATE INDEX ON recalls(org_id) WHERE ended_at IS NULL;

-- "Pay me on Friday". A tab is money a customer owes the shop.
CREATE TABLE tabs (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name_enc text, phone_enc text, most int NOT NULL CHECK (most >= 0), balance int NOT NULL DEFAULT 0, active int NOT NULL DEFAULT 1, opened_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON tabs(shop_id);
CREATE TABLE tab_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, tab_id int NOT NULL REFERENCES tabs(id), sale_id uuid, amount int NOT NULL, reason text NOT NULL CHECK (reason IN ('bought','paid','refund','written_off')), user_id int, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON tab_moves(tab_id, id DESC);
ALTER TABLE sale_extras DROP CONSTRAINT sale_extras_kind_check, ADD CONSTRAINT sale_extras_kind_check CHECK (kind IN ('gift','service','tab','deposit')), ADD COLUMN tab_id int REFERENCES tabs(id), ADD CONSTRAINT sale_extras_tab CHECK ((kind='tab') = (tab_id IS NOT NULL));
ALTER TABLE payments DROP CONSTRAINT payments_method_check, ADD CONSTRAINT payments_method_check CHECK (method IN ('cash','card','card_unlinked','gift','tab','app')), ADD COLUMN tab_id int REFERENCES tabs(id);

-- A lower price for some items close to their date. The sticker's own barcode brings up the lower price.
CREATE TABLE reductions (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), product_id int NOT NULL, batch_id int REFERENCES batches(id), price int NOT NULL CHECK (price > 0), was int NOT NULL, qty int NOT NULL CHECK (qty > 0), sold int NOT NULL DEFAULT 0, code text NOT NULL, ends_on date NOT NULL, ended_at timestamptz, user_id int NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, code), FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
ALTER TABLE sale_lines ADD COLUMN reduction_id int REFERENCES reductions(id);

-- Orders placed ahead: from the shop's own page, or from a delivery app. Names and phone numbers are encrypted, and forgotten after a while.
CREATE TABLE shop_links (slug text PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), shop_id int NOT NULL UNIQUE REFERENCES shops(id));
CREATE TABLE web_orders (
  id uuid PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), source text NOT NULL, ref text NOT NULL, status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','accepted','ready','collected','refused','cancelled')), name_enc text, phone_enc text, note_enc text,
  lines jsonb NOT NULL, total int NOT NULL CHECK (total >= 0), paid boolean NOT NULL DEFAULT false, ready_at timestamptz, why text, sale_id uuid, remote text, at timestamptz NOT NULL DEFAULT now(), changed_at timestamptz NOT NULL DEFAULT now(), UNIQUE (shop_id, source, ref)
);
CREATE INDEX ON web_orders(shop_id, at DESC);

-- Newspapers and magazines: what came, and what went back. The supplier gives money back for what is returned.
CREATE TABLE paper_days (
  shop_id int NOT NULL, product_id int NOT NULL, day date NOT NULL, delivered int NOT NULL DEFAULT 0 CHECK (delivered >= 0), returned int NOT NULL DEFAULT 0 CHECK (returned >= 0), user_id int NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (product_id, day), FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE INDEX ON paper_days(shop_id, day);
-- What customers asked for that the shop does not sell. Nothing about who asked.
CREATE TABLE asks (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, day date NOT NULL, times int NOT NULL DEFAULT 1, done_at timestamptz, UNIQUE (shop_id, name, day));

-- Groups of neighbouring shops, which may belong to different owners. A shop sees only the groups it has joined, and only what is posted there.
CREATE TABLE circles (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, code_hash text NOT NULL UNIQUE, made_by int NOT NULL REFERENCES shops(id), at timestamptz NOT NULL DEFAULT now());
CREATE TABLE circle_shops (circle_id int NOT NULL REFERENCES circles(id), shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, contact text NOT NULL, joined_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (circle_id, shop_id));
CREATE INDEX ON circle_shops(shop_id);
CREATE TABLE circle_posts (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, circle_id int NOT NULL REFERENCES circles(id), shop_id int NOT NULL REFERENCES shops(id), kind text NOT NULL CHECK (kind IN ('spare','bulk')), product_id int, name text NOT NULL, qty int NOT NULL CHECK (qty > 0), price int NOT NULL CHECK (price >= 0), until date NOT NULL, note text, closed_at timestamptz, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON circle_posts(circle_id);
CREATE TABLE circle_replies (post_id int NOT NULL REFERENCES circle_posts(id), shop_id int NOT NULL REFERENCES shops(id), qty int NOT NULL CHECK (qty > 0), status text NOT NULL DEFAULT 'asked' CHECK (status IN ('asked','agreed','done','refused')), at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (post_id, shop_id));
CREATE FUNCTION my_circles() RETURNS SETOF int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT circle_id FROM circle_shops WHERE shop_id = app_shop() $$;
CREATE FUNCTION circle_make(n text, h text, shop_name text, how text) RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH c AS (INSERT INTO circles (name,code_hash,made_by) VALUES (n,h,app_shop()) RETURNING id) INSERT INTO circle_shops (circle_id,shop_id,name,contact) SELECT id,app_shop(),shop_name,how FROM c RETURNING circle_id $$;
CREATE FUNCTION circle_join(h text, shop_name text, how text) RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO circle_shops (circle_id,shop_id,name,contact) SELECT id,app_shop(),shop_name,how FROM circles WHERE code_hash=h ON CONFLICT (circle_id,shop_id) DO UPDATE SET name=EXCLUDED.name, contact=EXCLUDED.contact RETURNING circle_id $$;
CREATE FUNCTION post_circle(p int) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT circle_id FROM circle_posts WHERE id=p $$;
CREATE FUNCTION post_shop(p int) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT shop_id FROM circle_posts WHERE id=p $$;
-- Which shop an online order page belongs to. It answers only with numbers.
CREATE FUNCTION shop_by_link(s text) RETURNS TABLE (org_id int, shop_id int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT l.org_id,l.shop_id FROM shop_links l JOIN shops h ON h.id=l.shop_id JOIN orgs o ON o.id=l.org_id WHERE l.slug=s AND h.active=1 AND o.active=1 $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['check_results','tab_moves'] LOOP
    EXECUTE format('CREATE TRIGGER permanent BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION permanent()', t);
    EXECUTE format('CREATE TRIGGER never_emptied BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION permanent()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['bills','supplier_claims','check_items','check_results','staff_records','tabs','tab_moves','reductions','web_orders','paper_days','asks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY one_shop ON %I USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()))', t);
  END LOOP;
END $$;
ALTER TABLE recalls ENABLE ROW LEVEL SECURITY; CREATE POLICY one_business ON recalls USING (org_id = (SELECT app_org())) WITH CHECK (org_id = (SELECT app_org()));
ALTER TABLE shop_links ENABLE ROW LEVEL SECURITY; CREATE POLICY one_shop ON shop_links USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()) AND org_id = (SELECT app_org()));
ALTER TABLE circles ENABLE ROW LEVEL SECURITY; CREATE POLICY joined ON circles FOR SELECT USING (id IN (SELECT my_circles()));
ALTER TABLE circle_shops ENABLE ROW LEVEL SECURITY; CREATE POLICY joined ON circle_shops FOR SELECT USING (circle_id IN (SELECT my_circles())); CREATE POLICY leave ON circle_shops FOR DELETE USING (shop_id = (SELECT app_shop()));
ALTER TABLE circle_posts ENABLE ROW LEVEL SECURITY; CREATE POLICY joined ON circle_posts FOR SELECT USING (circle_id IN (SELECT my_circles()));
CREATE POLICY post ON circle_posts FOR INSERT WITH CHECK (shop_id = (SELECT app_shop()) AND circle_id IN (SELECT my_circles())); CREATE POLICY mine ON circle_posts FOR UPDATE USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()));
ALTER TABLE circle_replies ENABLE ROW LEVEL SECURITY; CREATE POLICY joined ON circle_replies FOR SELECT USING (post_circle(post_id) IN (SELECT my_circles()));
CREATE POLICY reply ON circle_replies FOR INSERT WITH CHECK (shop_id = (SELECT app_shop()) AND status='asked' AND post_circle(post_id) IN (SELECT my_circles()));
CREATE POLICY change_own ON circle_replies FOR UPDATE USING (shop_id = (SELECT app_shop()) AND status='asked') WITH CHECK (shop_id = (SELECT app_shop()) AND status='asked');
CREATE POLICY answer ON circle_replies FOR UPDATE USING (post_shop(post_id) = (SELECT app_shop()));
GRANT SELECT, INSERT, UPDATE ON bills, supplier_claims, check_items, staff_records, recalls, tabs, reductions, web_orders, paper_days, asks, shop_links TO :app; GRANT DELETE ON shop_links TO :app;
GRANT SELECT, INSERT ON check_results, tab_moves TO :app;
GRANT SELECT ON circles TO :app; GRANT SELECT, DELETE ON circle_shops TO :app; GRANT SELECT, INSERT, UPDATE ON circle_posts, circle_replies TO :app;
REVOKE ALL ON FUNCTION my_circles(), circle_make(text,text,text,text), circle_join(text,text,text), post_circle(int), post_shop(int), shop_by_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_circles(), circle_make(text,text,text,text), circle_join(text,text,text), post_circle(int), post_shop(int), shop_by_link(text) TO :app;

ALTER TABLE outbox DROP CONSTRAINT outbox_channel_check, ADD CONSTRAINT outbox_channel_check CHECK (channel IN ('email','event','alert','shelf','order'));
-- Names and numbers on finished online orders are forgotten, and so are closed tabs that are paid up.
CREATE FUNCTION forget_shoppers(days int) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE n bigint; BEGIN
  IF days < 7 THEN RAISE EXCEPTION 'orders are forgotten too soon'; END IF;
  UPDATE web_orders SET status='cancelled', why='Not collected' WHERE status IN ('new','accepted','ready') AND at < now() - make_interval(days => days);
  UPDATE web_orders SET name_enc=NULL,phone_enc=NULL,note_enc=NULL WHERE name_enc IS NOT NULL AND changed_at < now() - make_interval(days => days) AND status IN ('collected','refused','cancelled'); GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE tabs SET name_enc=NULL,phone_enc=NULL WHERE active=0 AND balance=0 AND name_enc IS NOT NULL AND last_at < now() - make_interval(days => days);
  DELETE FROM asks WHERE day < now()::date - 365; RETURN n; END $$;
REVOKE ALL ON FUNCTION forget_shoppers(int) FROM PUBLIC; GRANT EXECUTE ON FUNCTION forget_shoppers(int) TO :app;
