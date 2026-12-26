"""The customer's own screen, Talk to Stokzo, trips, shelves, fridges, cameras, claims, legal pages and the launch list, done by the people who use them."""
import base64
import json
import re
from datetime import datetime
from pathlib import Path

import pytest
from running import Shop, empty_basket, open_desk, open_till

MEASURE = (Path(__file__).parent / "measure.js").read_text(encoding="utf8")
SCREENS = [(320, 568), (390, 844), (768, 1024), (800, 600), (1024, 600), (1280, 800), (1920, 1080)]


@pytest.fixture(scope="module")
def shop():
    """A shop with points, charity and a welcome. No error may be in the server's log at the end."""
    s = Shop()
    for key, value in {"loyalty": {"on": True, "perPound": 1, "worth": 1, "least": 100}, "services": {"on": ["charity"], "commission": {}}, "screen": {"offers": True, "points": True, "receipts": True, "charity": True, "words": "Good to see you"}}.items():
        s.sql("INSERT INTO settings (shop_id,key,value) VALUES (1,%s,%s) ON CONFLICT (shop_id,key) DO UPDATE SET value=excluded.value", key, json.dumps(value))
    s.start()
    yield s
    errors = s.errors()
    s.close()
    assert not errors, errors


def fits(page, where: str) -> None:
    """Measure the customer screen on every size, by finger."""
    wrong = []
    for width, height in SCREENS:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(60)
        wrong += [f"{where} {width}x{height}: {x}" for x in page.evaluate(MEASURE, {"touch": False})]
    page.set_viewport_size({"width": 1280, "height": 800})
    assert not wrong, "\n".join(wrong)


def test_the_customer_sees_the_sale_and_can_help_themselves(person):
    """A second monitor follows the till: items, savings, one more for an offer, charity, a question, cash and change."""
    one = person("owner")
    open_till(one)
    till = one.page
    face = one.context.new_page()
    face.goto(f"{one.shop.url}/#display")
    face.wait_for_selector("text=Good to see you")
    fits(face, "welcome")
    for _ in range(3):
        till.click(".item:has-text('Pale ale')")
    face.wait_for_selector(".near:has-text('Add 1 more and save')")
    till.click(".item:has-text('Milk')")
    assert face.locator(".face-shop li").count() == 2
    fits(face, "shopping")
    for lang, words in {"pl": "Mam pytanie", "ur": "میرا ایک سوال ہے", "ta": "எனக்கு ஒரு கேள்வி"}.items():
        face.select_option("[aria-label=Language]", lang)
        face.wait_for_selector(f"text={words}")
        fits(face, f"shopping in {lang}")
    face.select_option("select", "en")
    face.click(".near")
    till.wait_for_selector(".asked:has-text('would like the offer')")
    till.click(".item:has-text('Pale ale')")
    face.wait_for_selector(".face-total:has-text('You save £1.00')")
    assert face.inner_text(".face-total b") == "£10.45"
    face.click("text=Round up 55p for charity")
    face.wait_for_selector(".face-total b:has-text('£11.00')")
    till.wait_for_selector(".basket .lines li:has-text('Charity')")
    till.click(".lines [aria-label='One less Pale ale 500ml']")
    face.wait_for_selector(".sums:has-text('Charity')")
    assert face.inner_text(".face-total b").endswith(".00"), "it rounds again when the basket changes"
    face.click("[aria-label='Something is wrong with Milk 1L']")
    till.wait_for_selector(".asked:has-text('asking about Milk')")
    till.click("[data-act=askedDone]")
    till.click("[data-how=cash]")
    face.wait_for_selector("text=Can we see your ID?")
    till.click("[data-pick=looks25]")
    till.wait_for_selector("[name=given]")
    till.fill("[name=given]", "20")
    face.wait_for_selector("text=Your change is")
    fits(face, "cash")
    till.click("dialog .go")
    empty_basket(till)
    face.wait_for_selector("h1:has-text('change')")
    row = one.shop.sql("SELECT s.total,(SELECT sum(amount) FROM sale_extras x WHERE x.sale_id=s.id) FROM sales s ORDER BY created_at DESC LIMIT 1")[0]
    assert (row[0] + row[1]) % 100 == 0 and row[1] > 0, "charity is counted apart from the sale"


def test_a_tablet_joins_and_finds_the_customers_points(person):
    """A tablet somewhere else joins with the number, shows the basket, and the customer types their own phone number and email."""
    one = person("owner")
    open_till(one)
    till, tablet = one.page, person(width=1024, height=768, touch=True)
    till.evaluate("""() => fetch('/api/customers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ella Brown', phone: '07700 900123', agreed: true }) }).then(r => r.text())""")
    till.click("[data-act=person_menu]")
    till.click("[data-pick=customer]")
    till.click("[data-pick=tablet]")
    code = till.inner_text(".pair").replace(" ", "")
    t = tablet.open(f"#display={code}")
    till.wait_for_selector("dialog:has-text('Joined')")
    till.keyboard.press("Escape")
    till.click(".item:has-text('Milk')")
    t.wait_for_selector(".face-shop li:has-text('Milk')")
    t.click("text=Add my points")
    t.fill("[name=v]", "07700900123")
    t.click(".face-ask .go")
    t.wait_for_selector(".points:has-text('Ella')")
    till.wait_for_selector(".member:has-text('Ella')")
    t.click("text=Email my receipt")
    t.fill("[name=v]", "ella@post.test")
    t.click(".face-ask .go")
    till.wait_for_selector(".member:has-text('receipt will be emailed')")
    till.click("[data-how=cash]")
    till.wait_for_selector("[name=given]")
    till.click("dialog .go")
    empty_basket(till)
    t.wait_for_selector("text=Your receipt is on its way")
    till.wait_for_timeout(600)
    assert one.shop.sql("SELECT count(*) FROM outbox WHERE subject LIKE '%%eceipt%%'")[0][0] >= 1
    till.click("[data-act=person_menu]")
    till.click("[data-pick=customer]")
    till.click("[data-pick^='end:']")
    t.wait_for_selector("text=Join this screen to a till")


def test_talking_to_stokzo(person):
    """Type a job, read the plan, say yes, and undo it. Nothing happens before the yes."""
    one = person("owner")
    p = one.page

    def stock() -> int:
        """How many Merlot the records show."""
        return one.shop.sql("SELECT l.qty FROM stock_levels l JOIN products p ON p.id=l.product_id WHERE p.name LIKE 'Merlot%%'")[0][0]
    before = stock()
    p.click("[data-act=talk]")
    p.fill("#say", "add twenty four merlot")
    p.press("#say", "Enter")
    p.wait_for_selector(".plan:has-text('24 Merlot')")
    assert stock() == before
    p.fill("#say", "yes")
    p.press("#say", "Enter")
    p.wait_for_selector(".said:has-text('Booked in')")
    assert stock() == before + 24
    p.fill("#say", "how many merlot are left?")
    p.click("#say-go")
    p.wait_for_selector(f".said:has-text('{before + 24} of Merlot')")
    p.fill("#say", "open the rota")
    p.press("#say", "Enter")
    p.wait_for_selector("h1:has-text('Rota')")
    p.click("[data-act=talk]")
    p.fill("#say", "sell 2 milk")
    p.press("#say", "Enter")
    p.click("#say-yes")
    p.wait_for_selector(".basket .lines li:has-text('Milk')")
    assert p.inner_text(".basket .qty span") == "2"


def test_the_cheapest_trip_becomes_orders(person):
    """Type two prices, see where to go, and make the order."""
    one = person("owner")
    one.shop.sql("UPDATE products SET safety_stock=0")
    one.shop.sql("UPDATE products SET safety_stock=400 WHERE name LIKE 'London gin%%'")
    p = one.page
    p.goto(f"{one.shop.url}/#/helpers/trip")
    p.reload()
    for who, price in (("Demo Wholesale", "60"), ("Demo Wine Merchant", "55")):
        p.click(f"tr:has-text('{who}') [data-act=tripPrice]")
        p.fill("dialog .picker input", "London gin")
        p.click("dialog [data-choose]")
        p.fill("[name=pack]", "6")
        p.fill("[name=price]", price)
        one.save()
    p.wait_for_selector(".big:has-text('Demo Wine Merchant')")
    p.click("[data-act=tripOrder]")
    p.wait_for_selector("h1:has-text('Orders')")
    assert one.shop.sql("SELECT s.name FROM purchase_orders o JOIN suppliers s ON s.id=o.supplier_id ORDER BY o.id DESC LIMIT 1")[0][0] == "Demo Wine Merchant"


SHELF = """empty => { const c = document.createElement('canvas'); c.width = 900; c.height = 360; const g = c.getContext('2d'); g.fillStyle = '#ddd'; g.fillRect(0, 0, 900, 360); for (let i = 0; i < 15; i++) if (!(empty && i > 4 && i < 10)) {
  g.fillStyle = ['#a33', '#37a', '#383', '#b80', '#539'][i % 5]; g.fillRect(i * 60 + 6, 40, 46, 280); g.fillStyle = '#fff'; g.fillRect(i * 60 + 12, 120 + (i % 3) * 30, 34, 60); g.fillStyle = '#222'; g.fillRect(i * 60 + 16, 60 + (i % 4) * 12, 20, 14); } return c.toDataURL('image/jpeg', .9).split(',')[1]; }"""


def test_a_photo_finds_the_gap_on_a_shelf(person):
    """Teach a full shelf by drawing round three products, then take a photo with one missing."""
    one = person("owner")
    p = one.page

    def photo(empty: bool) -> dict:
        """A picture of the shelf, as the camera would hand it over."""
        return {"name": "shelf.jpg", "mimeType": "image/jpeg", "buffer": base64.b64decode(p.evaluate(SHELF, empty))}

    p.goto(f"{one.shop.url}/#/helpers/shelf")
    p.reload()
    p.click("[data-act=shelfNew]")
    p.set_input_files("dialog [name=file]", photo(False))
    p.click("dialog .go")
    p.wait_for_selector("dialog .shelf-photo img")
    p.fill("dialog [name=name]", "Wine wall")
    for i in range(3):
        box = p.locator("dialog .shelf-photo").bounding_box()
        p.mouse.move(box["x"] + box["width"] * (i / 3 + 0.005), box["y"] + box["height"] * 0.1)
        p.mouse.down()
        p.mouse.move(box["x"] + box["width"] * ((i + 1) / 3 - 0.005), box["y"] + box["height"] * 0.9, steps=4)
        p.mouse.up()
        p.wait_for_selector(f"dialog .boxes .with:nth-child({i + 1})")
    for i, name in enumerate(("Merlot 75cl", "Cola 500ml", "Milk 1L")):
        p.locator("dialog .boxes select").nth(i).select_option(label=name)
    one.save()
    p.wait_for_selector(".shelf-two img")
    p.set_input_files(".shelf-two input[type=file]", photo(True))
    p.wait_for_selector(".shelf-photo .gap")
    assert p.locator(".shelf-photo .gap").count() == 1
    assert "Cola" in p.inner_text(".shelf-two .plainlist")


def test_fridges_cameras_and_a_claim(person):
    """Add a sensor, connect a camera and open a moment, then make the file for the insurer."""
    one = person("owner")
    p = one.page
    p.goto(f"{one.shop.url}/#/care/fridges")
    p.reload()
    p.click("[data-act=fridgeNew]")
    p.fill("[name=name]", "Beer fridge")
    p.fill("[name=sensor]", "beer-1")
    one.save()
    p.wait_for_selector(".panel:has-text('Waiting for its first reading')")
    p.click("[data-act=fridgeKey]")
    p.fill("dialog [name=password]", "demo-owner-1")
    p.click("dialog .ends .go")
    address = p.inner_text("dialog .key").replace("NAME", "beer-1").replace("VALUE", "4.5")
    assert p.evaluate("a => fetch(a).then(r => r.json())", address)["ok"] is True
    p.click("dialog .ends .go")
    p.wait_for_selector(".big:has-text('4.5')")
    p.evaluate("""async () => { const post = (u, b) => fetch('/api' + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json()); const l = await (await fetch('/api/products')).json(); await post('/stock/adjust', { productId: l.find(x => x.name.startsWith('Merlot')).id, reason: 'theft', qty: 3 }); }""")
    p.click("[data-tab=cameras]")
    p.click("[data-act=camerasSet]")
    p.fill("[name=address]", "http://192.168.1.50/play?cam={camera}&start={start}")
    p.fill("[name=n0]", "Wine aisle")
    p.fill("[name=i0]", "ch 2")
    one.save()
    p.click("tr:has-text('stolen') [data-act=watch]")
    p.evaluate("() => { window.open = u => { window.went = u; }; }")
    p.click("dialog [data-pick='0']")
    p.wait_for_function("() => window.went")
    assert re.fullmatch(r"http://192\.168\.1\.50/play\?cam=ch%202&start=\d{10}", p.evaluate("() => window.went"))
    p.click("[data-tab=claim]")
    p.wait_for_selector("h2:has-text('1 product lost')")
    p.fill("[name=words]", "Two people took wine.")
    with p.expect_download() as got:
        p.click("form.claim .go")
    assert Path(got.value.path()).read_bytes().startswith(b"%PDF")
    assert f"{datetime.now():%Y}" in got.value.suggested_filename


def test_legal_pages_and_the_launch_list(person):
    """Anybody can read the terms, which say they are a draft. A lead ticks what only a person can say."""
    them, lead = person(), person()
    v = them.open("#legal")
    v.click("text=Terms of service")
    v.wait_for_selector(".draft")
    assert "{{" not in v.inner_text("main")
    them.open("#status")
    v.reload()
    v.wait_for_selector("h1:has-text('Everything is running')")
    open_desk(lead)
    d = lead.page
    d.click("[data-place=people]")
    d.click("#launch")
    d.click("tr:has-text('insurance') .go")
    d.fill("dialog [name=note]", "Policy 123")
    d.click("dialog .ends .go")
    d.wait_for_selector("tr:has-text('insurance'):has-text('Policy 123')")
