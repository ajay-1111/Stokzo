-- The support desk: the people who run Stokzo, tickets and live chat, saved answers, messages to shops, and a permanent list of what support did.
-- Support people are not shop users. They have their own sign-in, and the database only shows them the desk's tables when the server says a support person is asking.
CREATE FUNCTION app_support() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.support', true), '') = 'on' $$;

CREATE TABLE support_people (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, email_hash text NOT NULL UNIQUE, email_enc text NOT NULL, role text NOT NULL CHECK (role IN ('lead','agent')),
  password_hash text, totp_secret text, totp_last bigint, totp_on int NOT NULL DEFAULT 0, recovery text, active int NOT NULL DEFAULT 1, mails int NOT NULL DEFAULT 1,
  chats int NOT NULL DEFAULT 1, seen_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()   -- chats: ready to answer live chat. seen_at: last time the desk was open
);
CREATE TABLE support_sessions (token_hash text PRIMARY KEY, person_id int NOT NULL REFERENCES support_people(id), device text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL);
CREATE TABLE support_tokens (token_hash text PRIMARY KEY, person_id int NOT NULL REFERENCES support_people(id), expires_at timestamptz NOT NULL, used_at timestamptz);

CREATE TABLE tickets (
  id int GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY, token_hash text NOT NULL UNIQUE, token_enc text NOT NULL, org_id int REFERENCES orgs(id), shop_id int REFERENCES shops(id), user_id int REFERENCES users(id),
  source text NOT NULL CHECK (source IN ('contact','chat','app','desk')), kind text NOT NULL, urgency text NOT NULL DEFAULT 'normal' CHECK (urgency IN ('low','normal','high','urgent')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','working','waiting','solved','closed')), subject_enc text,
  name_enc text, email_enc text, email_hash text, shop_said text, shop_no text,   -- what a visitor typed. It proves nothing until support has checked it
  assigned_to int REFERENCES support_people(id), allow_fix boolean NOT NULL DEFAULT false, due_at timestamptz, late_told boolean NOT NULL DEFAULT false,
  customer_seen timestamptz, desk_seen timestamptz, last_from text NOT NULL DEFAULT 'customer', stars int CHECK (stars BETWEEN 1 AND 5),
  at timestamptz NOT NULL DEFAULT now(), first_reply_at timestamptz, solved_at timestamptz, closed_at timestamptz, changed_at timestamptz NOT NULL DEFAULT now(), forgotten_at timestamptz, CHECK ((shop_id IS NULL) = (org_id IS NULL))
);
CREATE INDEX ON tickets(shop_id, changed_at DESC); CREATE INDEX ON tickets(status, changed_at DESC); CREATE INDEX ON tickets(email_hash);
-- Everything that happened on a ticket, in order. Notes marked private are only for support.
CREATE TABLE ticket_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ticket_id int NOT NULL REFERENCES tickets(id), who text NOT NULL CHECK (who IN ('customer','support','system')), name text, name_enc text, person_id int REFERENCES support_people(id),   -- name for support, name_enc for a customer
  kind text NOT NULL CHECK (kind IN ('message','note','step','look','fix','facts')), private boolean NOT NULL DEFAULT false, body_enc text NOT NULL, at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON ticket_lines(ticket_id, id);
CREATE TABLE ticket_files (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, ticket_id int NOT NULL REFERENCES tickets(id), line_id bigint NOT NULL REFERENCES ticket_lines(id), data_enc text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON ticket_files(ticket_id);
-- Support may look inside a shop only during a visit, which has a reason and ends by itself.
CREATE TABLE support_visits (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, person_id int NOT NULL REFERENCES support_people(id), org_id int NOT NULL REFERENCES orgs(id), shop_id int NOT NULL REFERENCES shops(id), ticket_id int REFERENCES tickets(id), reason text NOT NULL, at timestamptz NOT NULL DEFAULT now(), until timestamptz NOT NULL);
CREATE INDEX ON support_visits(person_id, shop_id, until);
CREATE TABLE support_log (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, person_id int REFERENCES support_people(id), action text NOT NULL, ticket_id int, shop_id int, detail text, at timestamptz NOT NULL DEFAULT now());
CREATE TABLE support_answers (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, title text NOT NULL, body text NOT NULL, open boolean NOT NULL DEFAULT false, used int NOT NULL DEFAULT 0, removed_at timestamptz, changed_at timestamptz NOT NULL DEFAULT now());   -- open: customers can read it too
CREATE TABLE support_news (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('news','work','fault')), title text NOT NULL, body text NOT NULL DEFAULT '', shop_id int REFERENCES shops(id), from_at timestamptz NOT NULL, until_at timestamptz, ended_at timestamptz, person_id int REFERENCES support_people(id));
-- What each business pays for. A record for the desk; no money moves here.
CREATE TABLE support_accounts (org_id int PRIMARY KEY REFERENCES orgs(id), plan text NOT NULL DEFAULT '', pence int NOT NULL DEFAULT 0 CHECK (pence >= 0), standing text NOT NULL DEFAULT 'trial' CHECK (standing IN ('trial','paying','late','free','leaving')), renews_on date, notes_enc text, changed_at timestamptz NOT NULL DEFAULT now());

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['support_people','support_sessions','support_tokens','support_visits','support_log','support_answers','support_news','support_accounts','tickets','ticket_lines','ticket_files'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY desk ON %I USING ((SELECT app_support())) WITH CHECK ((SELECT app_support()))', t);
  END LOOP;
END $$;
CREATE TRIGGER permanent BEFORE UPDATE OR DELETE ON support_log FOR EACH ROW EXECUTE FUNCTION permanent();
CREATE TRIGGER never_emptied BEFORE TRUNCATE ON support_log FOR EACH STATEMENT EXECUTE FUNCTION permanent();
-- A shop sees its own tickets, without support's private notes, and who from support has looked inside.
CREATE POLICY own ON tickets USING (shop_id = (SELECT app_shop())) WITH CHECK (shop_id = (SELECT app_shop()) AND org_id = (SELECT app_org()));
CREATE POLICY own_read ON ticket_lines FOR SELECT USING (NOT private AND ticket_id IN (SELECT id FROM tickets WHERE shop_id = (SELECT app_shop())));
CREATE POLICY own_add ON ticket_lines FOR INSERT WITH CHECK (NOT private AND who <> 'support' AND ticket_id IN (SELECT id FROM tickets WHERE shop_id = (SELECT app_shop())));
CREATE POLICY own ON ticket_files USING (ticket_id IN (SELECT id FROM tickets WHERE shop_id = (SELECT app_shop()))) WITH CHECK (ticket_id IN (SELECT id FROM tickets WHERE shop_id = (SELECT app_shop())));
CREATE POLICY own ON support_visits FOR SELECT USING (shop_id = (SELECT app_shop()));
CREATE POLICY own ON support_news FOR SELECT USING (shop_id IS NULL OR shop_id = (SELECT app_shop()));
CREATE POLICY reading ON support_answers FOR SELECT USING (open AND removed_at IS NULL);

GRANT SELECT, INSERT, UPDATE ON support_people, support_tokens, support_answers, support_news, support_accounts, tickets TO :app;
GRANT SELECT, INSERT, UPDATE, DELETE ON support_sessions TO :app;
GRANT SELECT, INSERT ON ticket_lines, ticket_files, support_visits, support_log TO :app;

-- Emails about a ticket from somebody without a shop belong to no shop.
ALTER TABLE outbox ALTER COLUMN shop_id DROP NOT NULL;
CREATE POLICY desk ON outbox USING (shop_id IS NULL AND (SELECT app_support())) WITH CHECK (shop_id IS NULL AND (SELECT app_support()));

-- The desk's list of shops. Counts and dates only: no takings, no people.
CREATE FUNCTION desk_shops() RETURNS TABLE (id int, org_id int, name text, business text, nation text, active int, created_at timestamptz, shops int, last_sale timestamptz, sales_week bigint, people bigint, failed_mail bigint, agent_seen timestamptz, plan text, pence int, standing text, renews_on date, open_tickets bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.org_id, s.name, o.name, s.nation, least(s.active,o.active), o.created_at, (SELECT count(*)::int FROM shops x WHERE x.org_id=o.id), (SELECT max(created_at) FROM sales WHERE shop_id=s.id), (SELECT count(*) FROM sales WHERE shop_id=s.id AND created_at>now()-interval '7 days' AND kind='sale'),
    (SELECT count(*) FROM users WHERE shop_id=s.id AND active=1), (SELECT count(*) FROM outbox WHERE shop_id=s.id AND status='failed' AND created_at>now()-interval '7 days'), s.agent_seen_at, coalesce(a.plan,''), coalesce(a.pence,0), coalesce(a.standing,'trial'), a.renews_on, (SELECT count(*) FROM tickets t WHERE t.shop_id=s.id AND t.status NOT IN ('solved','closed'))
  FROM shops s JOIN orgs o ON o.id=s.org_id LEFT JOIN support_accounts a ON a.org_id=o.id WHERE app_support() ORDER BY s.name, s.id $$;
-- Open or pause a whole business. Pausing signs everybody out and stops new sign-ins; nothing is deleted.
CREATE FUNCTION desk_pause(o int, on_ boolean) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE n int; BEGIN
  IF NOT app_support() THEN RAISE EXCEPTION 'only for support'; END IF; UPDATE orgs SET active = CASE WHEN on_ THEN 0 ELSE 1 END WHERE id=o; GET DIAGNOSTICS n = ROW_COUNT; IF on_ THEN DELETE FROM sessions WHERE org_id=o; END IF; RETURN n; END $$;
-- Shops an address belongs to, to help support check who is writing. Numbers only.
CREATE FUNCTION desk_match(h text) RETURNS TABLE (shop_id int, user_id int, role text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT u.shop_id,u.id,u.role FROM users u WHERE app_support() AND u.email_hash=h AND u.active=1 $$;
CREATE FUNCTION desk_mail() RETURNS TABLE (waiting bigint, failed bigint, oldest timestamptz) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT count(*) FILTER (WHERE status IN ('queued','sending')), count(*) FILTER (WHERE status='failed' AND created_at>now()-interval '7 days'), min(created_at) FILTER (WHERE status IN ('queued','sending')) FROM outbox WHERE app_support() $$;
-- Send a shop's failed emails again.
CREATE FUNCTION mail_again() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE n int; BEGIN UPDATE outbox SET status='queued',attempts=0,next_at=now() WHERE shop_id=app_shop() AND status='failed' AND body<>''; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;
-- Some time after a ticket is closed, the words, pictures and names on it are deleted. What kind of ticket it was, and how long it took, is kept.
CREATE FUNCTION forget_tickets(months int) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$ DECLARE n bigint; BEGIN
  IF months < 3 THEN RAISE EXCEPTION 'tickets are forgotten too soon'; END IF; PERFORM set_config('app.retention', 'on', true);
  CREATE TEMP TABLE gone ON COMMIT DROP AS SELECT id FROM tickets WHERE status='closed' AND forgotten_at IS NULL AND closed_at < now() - make_interval(months => months);
  DELETE FROM ticket_files WHERE ticket_id IN (SELECT id FROM gone); DELETE FROM ticket_lines WHERE ticket_id IN (SELECT id FROM gone);
  UPDATE tickets SET name_enc=NULL,email_enc=NULL,email_hash=NULL,shop_said=NULL,shop_no=NULL,subject_enc=NULL,forgotten_at=now() WHERE id IN (SELECT id FROM gone); GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM support_sessions WHERE expires_at < now(); DELETE FROM support_tokens WHERE expires_at < now() - interval '7 days'; RETURN n; END $$;
REVOKE ALL ON FUNCTION app_support(), desk_shops(), desk_pause(int,boolean), desk_match(text), desk_mail(), mail_again(), forget_tickets(int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_support(), desk_shops(), desk_pause(int,boolean), desk_match(text), desk_mail(), mail_again(), forget_tickets(int) TO :app;
