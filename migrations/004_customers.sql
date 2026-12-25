-- Loyalty customers, gift cards, services such as lottery and PayPoint, and things sold by weight.

-- Customers and gift cards belong to the business, so they work in all of its shops. Names and contact details are encrypted, and found again by a keyed fingerprint.
CREATE TABLE customers (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), shop_id int NOT NULL REFERENCES shops(id), name_enc text, email_enc text, phone_enc text,
  email_hash text, phone_hash text, card_hash text, receipts boolean NOT NULL DEFAULT false, points int NOT NULL DEFAULT 0,
  joined_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(), erased_at timestamptz, UNIQUE (org_id,id)
);
CREATE UNIQUE INDEX customer_email ON customers(org_id, email_hash) WHERE email_hash IS NOT NULL;
CREATE UNIQUE INDEX customer_phone ON customers(org_id, phone_hash) WHERE phone_hash IS NOT NULL;
CREATE UNIQUE INDEX customer_card ON customers(org_id, card_hash) WHERE card_hash IS NOT NULL;
CREATE INDEX ON customers(org_id, seen_at DESC) WHERE erased_at IS NULL;
-- A gift card is money owed to whoever holds it. Only a fingerprint of its number is kept, so a stolen database cannot be spent.
CREATE TABLE gift_cards (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), shop_id int NOT NULL REFERENCES shops(id), code_hash text NOT NULL, last4 text NOT NULL,
  balance int NOT NULL CHECK (balance >= 0), sold_at timestamptz NOT NULL DEFAULT now(), expires_on date NOT NULL, blocked_at timestamptz, UNIQUE (org_id,code_hash), UNIQUE (org_id,id)
);

-- Money taken or paid out for somebody else, or owed as a gift card. It goes through the till with a sale but is never the shop's own takings, and carries no VAT here.
CREATE TABLE sale_extras (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id int NOT NULL, sale_id uuid NOT NULL, kind text NOT NULL CHECK (kind IN ('gift','service')), service text, name text NOT NULL,
  amount int NOT NULL CHECK (amount <> 0), gift_id int REFERENCES gift_cards(id), refund_of bigint UNIQUE REFERENCES sale_extras(id), at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id,sale_id) REFERENCES sales(shop_id,id), CHECK ((kind='gift') = (gift_id IS NOT NULL)), CHECK ((kind='service') = (service IS NOT NULL))
);
CREATE INDEX ON sale_extras(sale_id); CREATE INDEX ON sale_extras(shop_id, at);
-- Every change to a balance, for ever.
CREATE TABLE point_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), customer_id int NOT NULL, shop_id int NOT NULL REFERENCES shops(id), sale_id uuid, points int NOT NULL,
  reason text NOT NULL CHECK (reason IN ('earned','spent','refund','adjusted','expired')), note text, user_id int, at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY (org_id,customer_id) REFERENCES customers(org_id,id)
);
CREATE INDEX ON point_moves(customer_id, id DESC); CREATE INDEX ON point_moves(sale_id);
CREATE TABLE gift_moves (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id int NOT NULL REFERENCES orgs(id), gift_id int NOT NULL, shop_id int NOT NULL REFERENCES shops(id), sale_id uuid, amount int NOT NULL,
  reason text NOT NULL CHECK (reason IN ('sold','topped_up','spent','refund','taken_back')), user_id int, at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY (org_id,gift_id) REFERENCES gift_cards(org_id,id)
);
CREATE INDEX ON gift_moves(gift_id, id DESC); CREATE INDEX ON gift_moves(sale_id);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['sale_extras','point_moves','gift_moves'] LOOP
  EXECUTE format('CREATE TRIGGER permanent BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION permanent()', t);
  EXECUTE format('CREATE TRIGGER never_emptied BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION permanent()', t);
END LOOP; END $$;

ALTER TABLE payments DROP CONSTRAINT payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('cash','card','card_unlinked','gift'));
ALTER TABLE payments ADD COLUMN gift_id int REFERENCES gift_cards(id);
ALTER TABLE sales ADD COLUMN customer_id int REFERENCES customers(id);
CREATE INDEX sales_customer ON sales(customer_id) WHERE customer_id IS NOT NULL;
-- Points used are money off, shared across the lines, so VAT and refunds stay right.
ALTER TABLE sale_lines ADD COLUMN grams int, ADD COLUMN points_off int NOT NULL DEFAULT 0;
-- Something sold by weight is priced for a kilogram, and its stock is counted in grams.
ALTER TABLE products ADD COLUMN sold_by text NOT NULL DEFAULT 'each' CHECK (sold_by IN ('each','weight'));

ALTER TABLE sale_extras ENABLE ROW LEVEL SECURITY; CREATE POLICY one_shop ON sale_extras USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()));
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['customers','gift_cards','point_moves','gift_moves'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('CREATE POLICY one_business ON %I USING (org_id = (SELECT app_org())) WITH CHECK (org_id = (SELECT app_org()))', t);
END LOOP; END $$;
GRANT SELECT, INSERT, UPDATE ON customers, gift_cards TO :app;
GRANT SELECT, INSERT ON sale_extras, point_moves, gift_moves TO :app;

-- Customers who have not been in for a long time are forgotten. Their sales stay, without a name.
CREATE FUNCTION forget_customers(months int) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE n bigint; BEGIN
  IF months < 6 THEN RAISE EXCEPTION 'customers are forgotten too soon'; END IF;
  INSERT INTO point_moves (org_id,customer_id,shop_id,points,reason) SELECT org_id,id,shop_id,-points,'expired' FROM customers WHERE erased_at IS NULL AND points <> 0 AND seen_at < now() - make_interval(months => months);
  UPDATE customers SET name_enc=NULL,email_enc=NULL,phone_enc=NULL,email_hash=NULL,phone_hash=NULL,card_hash=NULL,receipts=false,points=0,erased_at=now() WHERE erased_at IS NULL AND seen_at < now() - make_interval(months => months);
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;
REVOKE ALL ON FUNCTION forget_customers(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION forget_customers(int) TO :app;
-- The advice service may know what is sold by weight, so it can say kilograms.
GRANT SELECT (sold_by) ON products TO :advice;
