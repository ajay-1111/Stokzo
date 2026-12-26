-- The customer's own screen, phone alerts, fridge sensors, wholesaler prices, shelf photos, digital proof of age, legal acceptances and shop plans.

-- A tablet or second computer facing the customer. The till sends it the basket, encrypted, and it sends back what the customer taps.
CREATE TABLE till_screens (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), code_hash text, code_until timestamptz, token_hash text UNIQUE,
  show_enc text, turn int NOT NULL DEFAULT 0, said_enc text, said_at timestamptz, seen_at timestamptz, at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz
);
CREATE INDEX ON till_screens(shop_id);
CREATE UNIQUE INDEX one_code ON till_screens(code_hash) WHERE code_hash IS NOT NULL;
-- Which shop a screen belongs to, from its one-time code or its secret. It answers only with numbers.
CREATE FUNCTION screen_join(code text, secret text) RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ UPDATE till_screens SET code_hash=NULL,token_hash=secret,seen_at=now() WHERE code_hash=code AND code_until>now() AND ended_at IS NULL RETURNING id $$;
CREATE FUNCTION screen_shop(secret text) RETURNS TABLE (org_id int, shop_id int, id int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT s.org_id,t.shop_id,t.id FROM till_screens t JOIN shops s ON s.id=t.shop_id JOIN orgs o ON o.id=s.org_id WHERE t.token_hash=secret AND t.ended_at IS NULL AND s.active=1 AND o.active=1 $$;

-- Phones and computers that asked for alerts. The address of the phone is encrypted, because anybody holding it could send to it.
CREATE TABLE push_devices (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int REFERENCES orgs(id), shop_id int REFERENCES shops(id), user_id int REFERENCES users(id), person_id int REFERENCES support_people(id), address_hash text NOT NULL UNIQUE, address_enc text NOT NULL,
  device text NOT NULL DEFAULT '', kinds text NOT NULL DEFAULT '', at timestamptz NOT NULL DEFAULT now(), last_at timestamptz, CHECK ((user_id IS NULL) <> (person_id IS NULL)), CHECK ((user_id IS NULL) = (shop_id IS NULL))
);
CREATE INDEX ON push_devices(shop_id); CREATE INDEX ON push_devices(user_id);

-- Fridge and freezer sensors. A reading can never be changed afterwards.
ALTER TABLE check_items ADD COLUMN sensor text, ADD COLUMN wait_minutes int NOT NULL DEFAULT 30, ADD COLUMN last_value numeric, ADD COLUMN last_at timestamptz, ADD COLUMN out_since timestamptz, ADD COLUMN told_at timestamptz, ADD COLUMN quiet_told boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_sensor ON check_items(shop_id, lower(sensor)) WHERE sensor IS NOT NULL AND active=1;
CREATE TABLE sensor_readings (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), item_id int NOT NULL REFERENCES check_items(id), value numeric NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON sensor_readings(item_id, at);

-- What each supplier charges for a pack, and how to reach a wholesaler's own system when they have agreed to it.
CREATE TABLE supplier_prices (
  shop_id int NOT NULL REFERENCES shops(id), supplier_id int NOT NULL REFERENCES suppliers(id), product_id int NOT NULL, pack int NOT NULL CHECK (pack > 0), price int NOT NULL CHECK (price >= 0), seen_on date NOT NULL, source text NOT NULL CHECK (source IN ('typed','list','feed','delivery')),
  PRIMARY KEY (supplier_id, product_id), FOREIGN KEY (shop_id,product_id) REFERENCES products(shop_id,id)
);
CREATE INDEX ON supplier_prices(product_id);
CREATE TABLE supplier_links (supplier_id int PRIMARY KEY REFERENCES suppliers(id), shop_id int NOT NULL REFERENCES shops(id), prices_url text, orders_url text, account text, key_enc text, last_at timestamptz, last_said text, last_ok boolean, asked_at timestamptz NOT NULL DEFAULT 'epoch');

-- A photo of each shelf when it was full, with a box drawn round each product.
CREATE TABLE shelf_photos (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), name text NOT NULL, photo_enc text NOT NULL, boxes jsonb NOT NULL, user_id int NOT NULL REFERENCES users(id), at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE INDEX ON shelf_photos(shop_id);

-- One digital proof of age. Only whether they are old enough is kept, and only until the sale is made.
CREATE TABLE id_checks (id uuid PRIMARY KEY, shop_id int NOT NULL REFERENCES shops(id), user_id int NOT NULL REFERENCES users(id), remote text, age int NOT NULL, status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','passed','failed','used')), at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON id_checks(shop_id);

-- Which version of each legal document a business accepted, who accepted it, and a fingerprint of the words they saw.
CREATE TABLE legal_accepts (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), user_id int NOT NULL REFERENCES users(id), doc text NOT NULL, version text NOT NULL, words_hash text NOT NULL, at timestamptz NOT NULL DEFAULT now(), UNIQUE (org_id, doc, version));

-- What a business pays Stokzo, as the payment company tells it. Cards and bank details are never here.
ALTER TABLE support_accounts ADD COLUMN plan_key text, ADD COLUMN customer_ref text, ADD COLUMN paid_ref text, ADD COLUMN paid_state text, ADD COLUMN shops_paid int, ADD COLUMN ends_on date, ADD COLUMN late_since date;
CREATE UNIQUE INDEX one_plan ON support_accounts(paid_ref) WHERE paid_ref IS NOT NULL;
-- An owner sees their own plan, and never the desk's notes about them.
CREATE FUNCTION my_plan() RETURNS TABLE (plan text, plan_key text, pence int, standing text, renews_on date, ends_on date, late_since date, paid_state text, has_customer boolean, shops int, since timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(a.plan,''),a.plan_key,coalesce(a.pence,0),coalesce(a.standing,'trial'),a.renews_on,a.ends_on,a.late_since,a.paid_state,a.customer_ref IS NOT NULL,(SELECT count(*)::int FROM shops s WHERE s.org_id=o.id AND s.active=1),o.created_at FROM orgs o LEFT JOIN support_accounts a ON a.org_id=o.id WHERE o.id=app_org() $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['till_screens','sensor_readings','supplier_prices','supplier_links','shelf_photos','id_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY one_shop ON %I USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['sensor_readings','legal_accepts'] LOOP
    EXECUTE format('CREATE TRIGGER permanent BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION permanent()', t);
    EXECUTE format('CREATE TRIGGER never_emptied BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION permanent()', t);
  END LOOP;
END $$;
ALTER TABLE push_devices ENABLE ROW LEVEL SECURITY; CREATE POLICY one_shop ON push_devices USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()) AND org_id = (SELECT app_org())); CREATE POLICY desk ON push_devices USING (person_id IS NOT NULL AND (SELECT app_support())) WITH CHECK (person_id IS NOT NULL AND (SELECT app_support()));
ALTER TABLE legal_accepts ENABLE ROW LEVEL SECURITY; CREATE POLICY one_business ON legal_accepts USING (org_id = (SELECT app_org())) WITH CHECK (org_id = (SELECT app_org())); CREATE POLICY desk ON legal_accepts FOR SELECT USING ((SELECT app_support()));
GRANT SELECT, INSERT, UPDATE ON till_screens, shelf_photos, id_checks TO :app; GRANT SELECT, INSERT, UPDATE, DELETE ON push_devices, supplier_prices, supplier_links TO :app; GRANT SELECT, INSERT ON sensor_readings, legal_accepts TO :app;
ALTER TABLE outbox DROP CONSTRAINT outbox_channel_check, ADD CONSTRAINT outbox_channel_check CHECK (channel IN ('email','event','alert','shelf','order','push','buy'));

-- Old sensor readings, finished screens and used age checks are deleted.
CREATE FUNCTION forget_small(sensor_days int) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE n bigint; BEGIN
  IF sensor_days < 90 THEN RAISE EXCEPTION 'fridge readings are forgotten too soon'; END IF; PERFORM set_config('app.retention', 'on', true);
  DELETE FROM sensor_readings WHERE at < now() - make_interval(days => sensor_days); GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM id_checks WHERE at < now() - interval '1 day'; UPDATE till_screens SET show_enc=NULL,said_enc=NULL WHERE (ended_at IS NOT NULL OR coalesce(seen_at,at) < now() - interval '1 day') AND (show_enc IS NOT NULL OR said_enc IS NOT NULL);
  UPDATE till_screens SET ended_at=now(),token_hash=NULL,code_hash=NULL WHERE ended_at IS NULL AND coalesce(seen_at,at) < now() - interval '60 days'; RETURN n; END $$;
REVOKE ALL ON FUNCTION screen_join(text,text), screen_shop(text), my_plan(), forget_small(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION screen_join(text,text), screen_shop(text), my_plan(), forget_small(int) TO :app;
