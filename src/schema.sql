-- Money is whole pence. Times are UTC ISO strings. local_date/local_hour are the shop's own clock.
CREATE TABLE IF NOT EXISTS shops (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, timezone TEXT NOT NULL DEFAULT 'Europe/London',
  vat_number TEXT, alcohol_from TEXT NOT NULL DEFAULT '08:00', alcohol_to TEXT NOT NULL DEFAULT '23:00',
  agent_token_hash TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id),
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('staff','manager','owner')),
  password_hash TEXT NOT NULL, pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  manual_limit INTEGER NOT NULL DEFAULT 2500, can_reports INTEGER NOT NULL DEFAULT 0,
  stock_alerts INTEGER NOT NULL DEFAULT 1,
  pay_type TEXT NOT NULL DEFAULT 'hourly' CHECK (pay_type IN ('hourly','salaried')),
  pay_rate INTEGER NOT NULL DEFAULT 0,              -- pence per hour, or pence per year
  wage_band TEXT NOT NULL DEFAULT '21+' CHECK (wage_band IN ('21+','18-20','under18','apprentice'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  auth TEXT NOT NULL CHECK (auth IN ('password','pin')), expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, vat_rate INTEGER NOT NULL,
  rule TEXT NOT NULL DEFAULT 'none' CHECK (rule IN ('none','alcohol','tobacco','nicotine'))
);
INSERT OR IGNORE INTO categories (id,name,vat_rate,rule) VALUES
 (1,'Beer & cider',20,'alcohol'),(2,'Wine',20,'alcohol'),(3,'Spirits',20,'alcohol'),
 (4,'Tobacco',20,'tobacco'),(5,'Vapes & nicotine',20,'nicotine'),(6,'Soft drinks',20,'none'),
 (7,'Snacks & sweets',20,'none'),(8,'Grocery (no VAT)',0,'none'),(9,'Household & other',20,'none');
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id), name TEXT NOT NULL, email TEXT,
  lead_days INTEGER NOT NULL DEFAULT 2, UNIQUE (shop_id,name)
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL REFERENCES shops(id), name TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id), supplier_id INTEGER REFERENCES suppliers(id),
  price INTEGER NOT NULL CHECK (price >= 0), cost INTEGER NOT NULL DEFAULT 0 CHECK (cost >= 0),
  floor_price INTEGER NOT NULL DEFAULT 0,           -- alcohol duty + VAT, entered by the shop
  offer_qty INTEGER, offer_price INTEGER,           -- e.g. 4 for £6.00
  case_size INTEGER NOT NULL DEFAULT 1 CHECK (case_size > 0), safety_stock INTEGER NOT NULL DEFAULT 0,
  key_item INTEGER NOT NULL DEFAULT 0, quick_key INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS barcodes (
  shop_id INTEGER NOT NULL REFERENCES shops(id), code TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id), PRIMARY KEY (shop_id, code)
);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL, float_pence INTEGER NOT NULL, closed_at TEXT, counted INTEGER, expected INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_shift ON shifts(user_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  shift_id INTEGER REFERENCES shifts(id), kind TEXT NOT NULL CHECK (kind IN ('sale','refund')),
  refund_of TEXT REFERENCES sales(id), total INTEGER NOT NULL, vat INTEGER NOT NULL,
  age_check TEXT, approved_by INTEGER REFERENCES users(id), offline INTEGER NOT NULL DEFAULT 0,
  flags TEXT NOT NULL DEFAULT '', note TEXT, created_at TEXT NOT NULL, received_at TEXT NOT NULL,
  local_date TEXT NOT NULL, local_hour INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sales_day ON sales(shop_id, local_date);
CREATE TABLE IF NOT EXISTS sale_lines (
  id INTEGER PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id), product_id INTEGER REFERENCES products(id),
  category_id INTEGER NOT NULL REFERENCES categories(id), name TEXT NOT NULL, qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL, line_total INTEGER NOT NULL, vat_rate INTEGER NOT NULL, vat INTEGER NOT NULL,
  cost INTEGER,                                     -- NULL = cost not known yet (manual sale)
  manual_reason TEXT, note TEXT, barcode TEXT, refund_line INTEGER REFERENCES sale_lines(id)
);
CREATE INDEX IF NOT EXISTS lines_sale ON sale_lines(sale_id);
CREATE INDEX IF NOT EXISTS lines_product ON sale_lines(product_id);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, sale_id TEXT NOT NULL REFERENCES sales(id),
  method TEXT NOT NULL CHECK (method IN ('cash','card','card_unlinked')),
  amount INTEGER NOT NULL, tendered INTEGER, attempt_id TEXT
);
CREATE INDEX IF NOT EXISTS pay_sale ON payments(sale_id);
CREATE TABLE IF NOT EXISTS card_attempts (
  id TEXT PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL, amount INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','declined','unknown')),
  provider_ref TEXT, sale_id TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS manual_fixes (
  line_id INTEGER PRIMARY KEY REFERENCES sale_lines(id), product_id INTEGER NOT NULL REFERENCES products(id),
  cost INTEGER NOT NULL, user_id INTEGER NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL, reason TEXT NOT NULL CHECK (reason IN
   ('opening','delivery','sale','refund','manual_fix','breakage','expired','theft','own_use','count','return_to_supplier')),
  ref TEXT, note TEXT, user_id INTEGER, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS move_product ON stock_movements(product_id, at);
CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id),
  expires_on TEXT NOT NULL, qty INTEGER NOT NULL, cleared INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS drawer_events (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL, shift_id INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('no_sale','pay_in','pay_out','safe_drop')),
  amount INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS log_entries (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('refusal','incident','empty_shelf')),
  detail TEXT NOT NULL, note TEXT, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS time_entries (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  started_at TEXT NOT NULL, ended_at TEXT, break_minutes INTEGER NOT NULL DEFAULT 0,
  approved_by INTEGER, query TEXT, payslip_id INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_clock ON time_entries(user_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS payslips (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  period_from TEXT NOT NULL, period_to TEXT NOT NULL, pay_date TEXT NOT NULL, minutes INTEGER NOT NULL,
  gross INTEGER NOT NULL, tax INTEGER NOT NULL DEFAULT 0, ni INTEGER NOT NULL DEFAULT 0,
  pension INTEGER NOT NULL DEFAULT 0, other_deductions INTEGER NOT NULL DEFAULT 0, other_note TEXT,
  net INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued')),
  correction_of INTEGER REFERENCES payslips(id), correction_note TEXT, issued_at TEXT, wages_sent_at TEXT
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, shop_id INTEGER, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  dedupe_key TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, created_at TEXT NOT NULL, view TEXT
);
CREATE TABLE IF NOT EXISTS print_jobs (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, data BLOB NOT NULL, kick INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, shop_id INTEGER NOT NULL, user_id INTEGER, action TEXT NOT NULL,
  entity TEXT, detail TEXT, at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (shop_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (shop_id,key));
CREATE TABLE IF NOT EXISTS secrets (shop_id INTEGER NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (shop_id,name)); -- encrypted

-- Completed records can be corrected by adding to them, never rewritten or removed.
CREATE TRIGGER IF NOT EXISTS sales_no_update BEFORE UPDATE ON sales BEGIN SELECT RAISE(ABORT,'sales are permanent'); END;
CREATE TRIGGER IF NOT EXISTS sales_no_delete BEFORE DELETE ON sales BEGIN SELECT RAISE(ABORT,'sales are permanent'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_update BEFORE UPDATE ON sale_lines BEGIN SELECT RAISE(ABORT,'sales are permanent'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_delete BEFORE DELETE ON sale_lines BEGIN SELECT RAISE(ABORT,'sales are permanent'); END;
CREATE TRIGGER IF NOT EXISTS pays_no_update BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT,'payments are permanent'); END;
CREATE TRIGGER IF NOT EXISTS pays_no_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT,'payments are permanent'); END;
CREATE TRIGGER IF NOT EXISTS moves_no_update BEFORE UPDATE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock history is permanent'); END;
CREATE TRIGGER IF NOT EXISTS moves_no_delete BEFORE DELETE ON stock_movements BEGIN SELECT RAISE(ABORT,'stock history is permanent'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'audit log is permanent'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT,'audit log is permanent'); END;
CREATE TRIGGER IF NOT EXISTS payslip_lock BEFORE UPDATE ON payslips
 WHEN OLD.status='issued' AND (NEW.status<>'issued' OR NEW.gross<>OLD.gross OR NEW.net<>OLD.net OR NEW.tax<>OLD.tax
  OR NEW.ni<>OLD.ni OR NEW.pension<>OLD.pension OR NEW.other_deductions<>OLD.other_deductions OR NEW.minutes<>OLD.minutes
  OR NEW.user_id<>OLD.user_id OR NEW.pay_date<>OLD.pay_date OR NEW.period_from<>OLD.period_from OR NEW.period_to<>OLD.period_to)
 BEGIN SELECT RAISE(ABORT,'issued payslips are locked'); END;
CREATE TRIGGER IF NOT EXISTS payslip_no_delete BEFORE DELETE ON payslips WHEN OLD.status='issued'
 BEGIN SELECT RAISE(ABORT,'issued payslips are locked'); END;
