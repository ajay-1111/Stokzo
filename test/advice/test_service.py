"""The advice service on a real database: what it says, who may ask, and what it can never see or change."""
import hashlib
import hmac
import json
import time

import psycopg
import pytest
from fastapi.testclient import TestClient
from running import Shop

from advice.app import create_app
from advice.settings import load


@pytest.fixture(scope="module")
def shop():
    """A database with the sample shop."""
    s = Shop()
    yield s
    s.close()


@pytest.fixture(scope="module")
def web(shop):
    """The service, ready to be asked."""
    rules = load({"STOKZO__advice__keepSeconds": "0", "STOKZO__insights__show": "50"})
    with TestClient(create_app(shop.env["ADVICE_DATABASE_URL"], shop.env["ADVICE_KEY"], rules), raise_server_exceptions=False) as client:
        yield client


@pytest.fixture
def ask(shop, web):
    """Ask as the Node.js server does, or with something wrong."""

    def question(org=1, shop_id=1, key=None, late=0, body=None):
        """Sign a question and send it."""
        body = body if body is not None else json.dumps({"org": org, "shop": shop_id, "at": int(time.time() * 1000) - late * 1000}).encode()
        return web.post("/advice", content=body, headers={"X-Stokzo-Signature": hmac.new((key or shop.env["ADVICE_KEY"]).encode(), body, hashlib.sha256).hexdigest()})

    return question


def titles(answer) -> str:
    """Every title in one text."""
    return "\n".join(t["title"] for t in answer.json()["tips"])


def test_it_is_alive_and_shows_nothing_else(web):
    """Health checks answer. There are no public pages describing the service."""
    assert web.get("/healthz").json() == {"ok": True} == web.get("/readyz").json()
    assert {web.get(p).status_code for p in ("/docs", "/openapi.json", "/redoc", "/")} == {404}


def test_only_our_own_server_may_ask(ask, web):
    """No signature, the wrong key, an old question, a changed or strange one: all refused."""
    assert ask().status_code == 200
    assert web.post("/advice", json={"org": 1, "shop": 1, "at": 0}).status_code == 401
    assert ask(key="x" * 40).status_code == 401
    assert ask(late=120).status_code == ask(late=-120).status_code == 401
    assert ask(body=b"[]").status_code == ask(body=b'{"org":"1","shop":1,"at":1}').status_code == ask(body=b'{"org":1,"shop":1,"at":1,"more":1}').status_code == 400
    assert ask(body=b"{" + b" " * 2000).status_code == 413


def test_another_business_gets_nothing(ask):
    """A shop number with the wrong business number is as good as no shop at all."""
    assert ask(org=2).status_code == 404 and ask(shop_id=99).status_code == 404


def test_the_shape_of_an_answer(ask):
    """Seven days, and tips in order of urgency, each with a reason."""
    said = ask().json()
    assert len(said["forecast"]["days"]) == 7
    assert [{"act": 0, "look": 1, "info": 2}[t["level"]] for t in said["tips"]] == sorted({"act": 0, "look": 1, "info": 2}[t["level"]] for t in said["tips"])
    assert all(len(t["why"]) > 20 and t["view"] for t in said["tips"])


def test_stock_advice(ask, shop):
    """Running out, below zero, thin margins and dead stock are all noticed."""
    pid = dict(shop.sql("SELECT name, id FROM products"))
    shop.sql("UPDATE products SET cost=price WHERE id=%s", pid["Tonic water 1L"])
    move = "INSERT INTO stock_movements (shop_id,product_id,qty,reason,at) VALUES (1,%s,%s,'count',now() - %s * interval '1 day')"
    left = dict(shop.sql("SELECT product_id, qty FROM stock_levels"))
    for name, key in pid.items():
        if name != "Cola 500ml":
            shop.sql(move, key, 400, 0)  # plenty of everything else, whatever day this runs on
    left = dict(shop.sql("SELECT product_id, qty FROM stock_levels"))
    shop.sql(move, pid["Cola 500ml"], 2 - left[pid["Cola 500ml"]], 0)
    assert "Cola 500ml will run out before a delivery can arrive" in titles(ask())
    shop.sql(move, pid["Milk 1L"], -900, 0)
    shop.sql("INSERT INTO products (shop_id,name,category_id,price,cost) VALUES (1,'Dusty port',2,1500,800)")
    port = shop.sql("SELECT id FROM products WHERE name='Dusty port'")[0][0]
    shop.sql(move, port, 6, 60)
    answer = ask()
    why = " ".join(t["why"] for t in answer.json()["tips"])
    assert "less than 10% margin" in titles(answer) and "Tonic water 1L" in why
    assert "Stock is below zero for 1 product" in titles(answer) and "Milk 1L" in why
    assert "£48.00 is tied up in stock" in titles(answer) and "Dusty port" in why


def test_scanner_people_and_drawer_advice(ask, shop):
    """A dirty scanner, an unknown barcode, unusual refunds, no-sale openings and short drawers."""
    ella = shop.sql("SELECT id FROM users WHERE name='Ella Evening'")[0][0]
    shop.sql(
        """WITH s AS (INSERT INTO sales (id,shop_id,user_id,kind,total,vat,created_at,received_at,local_date,local_hour)
             SELECT gen_random_uuid(),1,%s,'sale',100,17,now()-interval '1 hour',now(),current_date,12 FROM generate_series(1,6) RETURNING id)
           INSERT INTO sale_lines (shop_id,sale_id,category_id,name,qty,unit_price,line_total,vat_rate,vat,cost,barcode,manual_reason) SELECT 1,id,7,'Snack',1,100,100,20,17,0,'5000000007777','scanner' FROM s""",
        ella,
    )
    shop.sql("INSERT INTO sales (id,refund_of,shop_id,user_id,kind,total,vat,created_at,received_at,local_date,local_hour) SELECT gen_random_uuid(),id,1,%s,'refund',-100,-17,now()-interval '2 days',now(),current_date-2,12 FROM sales WHERE kind='sale' LIMIT 400", ella)
    shop.sql("INSERT INTO drawer_events (shop_id,user_id,kind,reason,at) SELECT 1,%s,'no_sale','change',now()-interval '1 day' FROM generate_series(1,400)", ella)
    shop.sql("INSERT INTO shifts (shop_id,user_id,opened_at,float_pence,closed_at,counted,expected) SELECT 1,%s,now()-interval '3 days',0,now()-interval '2 days',900,1000 FROM generate_series(1,3)", ella)
    said = titles(ask())
    for words in ("The scanner may need attention", "Add barcode 5000000007777", "More refunds than usual on Ella Evening", "without a sale more often on Ella Evening", "Drawers have been short"):
        assert words in said, words


def test_the_database_role_can_only_read_what_advice_needs(shop):
    """Even with the service's own password, records cannot be changed, and private details cannot be read."""
    with psycopg.connect(shop.env["ADVICE_DATABASE_URL"], autocommit=True) as db:
        db.execute("SELECT set_config('app.org','1',false), set_config('app.shop','1',false)")
        assert db.execute("SELECT COUNT(*) FROM products").fetchone()[0] > 0
        for private in ("SELECT email_enc FROM users", "SELECT password_hash FROM users", "SELECT pay_rate FROM users", "SELECT * FROM payslips", "SELECT * FROM secrets", "SELECT * FROM log_entries", "SELECT * FROM audit_log", "SELECT note FROM sales", "SELECT * FROM sessions", "SELECT * FROM settings"):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(private)
        for change in ("UPDATE products SET price=1", "DELETE FROM sales", "INSERT INTO product_days VALUES (1,now(),1,1)", "CREATE TABLE x (a int)"):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                db.execute(change)
        db.execute("SELECT set_config('app.org','2',false), set_config('app.shop','2',false)")
        assert db.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 0


def test_it_refuses_a_role_that_is_too_strong(shop):
    """Given the app's own sign-in or the administrator's, it will not start."""
    for url in (shop.admin, shop.env["DATABASE_URL"]):
        with pytest.raises(RuntimeError, match="read-only role"), TestClient(create_app(url, "k" * 40)):
            pass
    with pytest.raises(RuntimeError, match="ADVICE_KEY"):
        create_app(shop.admin, "short")


def test_a_fault_tells_the_caller_nothing(ask, shop, capsys):
    """If the database says no, the answer is only 'failed', and the log holds the kind of fault without any figures."""
    shop.sql("REVOKE SELECT ON product_days FROM stokzo_advice")
    try:
        answer = ask()
    finally:
        shop.sql("GRANT SELECT ON product_days TO stokzo_advice")
    assert answer.status_code == 500 and answer.json() == {"error": "failed"}
    assert '"reason": "InsufficientPrivilege"' in capsys.readouterr().out


def test_it_waits_for_a_database_that_is_still_waking_up():
    """With no database it still starts and says it is alive. It says it is not ready, instead of stopping and starting."""
    rules = load({"STOKZO__advice__timeoutMs": "300"})
    with TestClient(create_app("postgres://stokzo_advice@127.0.0.1:1/x", "k" * 40, rules), raise_server_exceptions=False) as client:
        assert client.get("/healthz").status_code == 200 and client.get("/readyz").status_code == 500
