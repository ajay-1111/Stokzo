"""Measures every screen and every pop-up on every size of device, and fails if anything is out of line."""
from pathlib import Path

import pytest
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from running import open_desk

MEASURE = (Path(__file__).parent / "measure.js").read_text(encoding="utf8")
TOUCH = {  # phones, tablets and touch tills
    "small phone": (320, 568), "Android phone": (360, 740), "iPhone": (390, 844), "large phone": (430, 932), "phone on its side": (844, 390),
    "small tablet": (600, 960), "tablet": (768, 1024), "large tablet": (1024, 1366), "small till": (800, 600), "wide small till": (1024, 600),
    "till": (1024, 768), "wide till": (1366, 768), "upright till": (768, 1366), "full HD till": (1920, 1080),
}
MOUSE = {  # laptops and monitors, including a laptop zoomed in to 200%
    "zoomed laptop": (683, 384), "small laptop": (1280, 720), "laptop": (1366, 768), "large laptop": (1536, 864), "square monitor": (1280, 1024),
    "monitor": (1920, 1080), "large monitor": (2560, 1440), "very wide monitor": (3440, 1440), "4K monitor": (3840, 2160),
}
VIEWS = {
    "owner": ["dashboard", "till", "stock", "orders", "reports", "team", "rota", "fix", "log", "shops", "privacy", "devices", "manage", "customers", "money", "care", "helpers", "online", "neighbours", "plan", "setup", "mine", "support"],
    "staff": ["home", "till", "online", "stock", "helpers", "care", "rota", "mine", "support"],
}
# Buttons that act straight away instead of opening a pop-up, or leave the page.
NOT_POPUPS = {"go", "reload", "logout", "clock", "week", "weekCopy", "leaveYes", "leaveNo", "leaveStop", "requestSeen", "everyoneOut", "shopOpen", "copyOrder", "orderFile", "checkRecords", "test", "tap", "add", "more", "less", "drop", "findPrinters", "drawer", "clear", "park", "points", "noCustomer", "unpark", "jump", "save", "inviteAgain", "sent"} | {
    "billPaid", "booksConnect", "booksSend", "lawDone", "copyLink", "orderState", "orderSell", "noOrder", "groupClose", "groupAnswer", "cutEnd", "askDone", "askedDone", "tripOrder", "tripPrint", "tripAsk", "claimKind", "planManage"}
PARTED = ("customers", "money", "care", "helpers")  # each part has its own buttons
# Something waiting on the screens that are empty in a new shop.
BUSY = """async who => { const send = async (path, body) => { const r = await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(path + ': ' + await r.text()); return r.json(); };
  await send('/shop/corner-cellar/orders', { id: crypto.randomUUID(), name: 'Jo Green', phone: '07700900222', lines: [{ productId: 9, qty: 2 }] });
  if (who === 'owner') { await send('/groups', { name: 'High Street shops ' + Math.random(), contact: 'Priya' }); const g = (await (await fetch('/api/groups')).json()).list.at(-1); await send('/groups/post', { circleId: g.id, kind: 'bulk', name: 'Crisps, one whole pallet', qty: 100, price: 60, until: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) }); } }"""
# A sensor, wholesalers' prices, a write-off and a shelf, so the newer screens have something on them.
FULL = """DELETE FROM shelf_photos;
  INSERT INTO check_items (shop_id,name,part,kind,low,high,sensor,last_value,last_at) SELECT 1,'Beer fridge by the back door','open','temperature',0,8,'beer-1',11.2,now() WHERE NOT EXISTS (SELECT 1 FROM check_items WHERE sensor='beer-1');
  INSERT INTO sensor_readings (shop_id,item_id,value,at) SELECT 1,(SELECT id FROM check_items WHERE sensor='beer-1'),4+(g%5),now()-g*interval '2 hours' FROM generate_series(1,30) g;
  UPDATE products SET safety_stock=150 WHERE name LIKE 'Merlot%' OR name LIKE 'London gin%';
  INSERT INTO supplier_prices SELECT 1,s.id,p.id,6,greatest(p.cost,50)*6+((s.id*7+p.id)%3)*40,current_date-p.id,'typed' FROM suppliers s, products p WHERE p.sold_by='each' ON CONFLICT DO NOTHING;
  INSERT INTO stock_movements (shop_id,product_id,qty,reason,user_id,at) SELECT 1,id,-2,'theft',1,now() FROM products WHERE name LIKE 'Merlot%'"""
KINDS = pytest.mark.parametrize("touch,sizes", [(True, TOUCH), (False, MOUSE)], ids=["touch", "mouse"])


def check(page, touch: bool, sizes: dict, where: str) -> list[str]:
    """Measure what is on the screen at every size and return what is wrong, with the place it was found."""
    wrong = []
    for device, (width, height) in sizes.items():
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(40)
        wrong += [f"{where}, {device} {width}x{height}: {problem}" for problem in page.evaluate(MEASURE, {"touch": touch})]
    return wrong


def start(person, touch: bool, who: str | None = None):
    """A window with movement turned off, so nothing is measured half way through an animation."""
    one = person(touch=touch, width=1366, height=768)
    one.page.emulate_media(reduced_motion="reduce")
    return one.sign_in(who) if who else one


@KINDS
def test_pages_before_signing_in(person, touch, sizes):
    """The home page, both doors, the privacy notice and the customer screen."""
    one, wrong = start(person, touch), []
    for place, there in {"": ".works", "#owner": "#login", "#team": "#login", "#privacy": ".paper", "#contact": "#contact", "#desk": "#desk-login", "#display": ".face-hi form", "#legal": ".legal", "#legal=terms": ".paper h2", "#status": ".health"}.items():
        one.page.goto("about:blank")
        one.open(place)
        one.page.wait_for_selector(there)
        wrong += check(one.page, touch, sizes, place or "home page")
    assert not wrong, "\n".join(wrong)


@KINDS
@pytest.mark.parametrize("who", ["owner", "staff"])
def test_every_screen_and_popup(person, shop, touch, sizes, who):
    """Open every screen, press every button on it that opens a pop-up, and measure each one at every size."""
    shop.sql("INSERT INTO customers (org_id,shop_id,points) VALUES (1,1,250)")
    shop.sql("INSERT INTO gift_cards (org_id,shop_id,code_hash,last4,balance,expires_on) VALUES (1,1,gen_random_uuid()::text,'1234',2500,now()+interval '2 years')")
    shop.sql(FULL)
    one, wrong, done = start(person, touch, who), [], set()
    page = one.page
    page.evaluate(BUSY, who)

    def popups(place: str) -> None:
        """Press every button that has not been pressed yet and measure the pop-up it opens."""
        page.set_viewport_size({"width": 1366, "height": 768})
        for act in dict.fromkeys(page.eval_on_selector_all(".app [data-act]:not(:disabled)", "all => all.filter(e => e.checkVisibility()).map(e => e.dataset.act)")):
            if act in NOT_POPUPS or act in done:
                continue
            done.add(act)
            page.click(f".app [data-act={act}] >> visible=true")
            try:
                page.wait_for_selector("dialog[open]", timeout=2500)
            except PlaywrightTimeout:
                continue
            page.wait_for_timeout(120)
            wrong.extend(check(page, touch, sizes, f"{place}, {act}"))
            page.set_viewport_size({"width": 1366, "height": 768})
            page.keyboard.press("Escape")
            page.wait_for_selector("dialog[open]", state="detached")

    for view in VIEWS[who]:
        page.set_viewport_size({"width": 1366, "height": 768})
        one.go(view)
        page.wait_for_load_state("networkidle") if view not in ("dashboard",) else page.wait_for_selector(".today")
        page.wait_for_timeout(250)
        if view == "till":  # with something in the basket, as in real use
            for item in ("Pale ale", "Cola", "Merlot"):
                page.click(f".item:has-text('{item}')")
        wrong += check(page, touch, sizes, view)
        for part in page.query_selector_all("[data-step], [data-tab]"):  # the parts of a screen that has several
            page.set_viewport_size({"width": 1366, "height": 768})
            part.click()
            page.wait_for_timeout(80)
            wrong += check(page, touch, sizes, f"{view}, {part.inner_text().splitlines()[0]}")
            if view in PARTED:
                popups(view)
        popups(view)
    assert len(done) >= (30 if who == "owner" else 10), f"only {len(done)} pop-ups were found: {sorted(done)}"
    assert not wrong, f"{len(wrong)} out of line\n" + "\n".join(wrong)


@KINDS
def test_the_order_page_and_self_checkout(person, touch, sizes):
    """The two screens customers use by themselves, empty and with something chosen."""
    them, wrong = start(person, touch), []
    page = them.page
    them.open("#order=corner-cellar")
    page.wait_for_selector(".picks")
    wrong += check(page, touch, sizes, "order page")
    page.set_viewport_size({"width": 1366, "height": 768})
    for name in ("Merlot 75cl", "Cola 500ml"):
        page.click(f"[aria-label='Add {name}']")
    wrong += check(page, touch, sizes, "order page, with a basket")
    one = start(person, touch, "staff")
    page = one.page
    one.go("till")
    if page.locator("[data-act=startShift]").count():
        page.click("[data-act=startShift]")
        page.fill("[name=float]", "100")
        page.click("dialog .go")
    page.click("[data-act=kioskStart]")
    page.fill("[name=pin]", "3333")
    page.click("dialog .go")
    page.wait_for_selector(".self h1")
    wrong += check(page, touch, sizes, "self-checkout")
    page.set_viewport_size({"width": 1366, "height": 768})
    for code in ("5000000000098", "5000000000043", "5000000000111"):
        page.fill(".self form input", code)
        page.press(".self form input", "Enter")
    wrong += check(page, touch, sizes, "self-checkout, with a basket")
    page.set_viewport_size({"width": 1366, "height": 768})
    page.click("[data-act=kioskAge]")
    page.wait_for_selector("dialog[open]")
    wrong += check(page, touch, sizes, "self-checkout, age check")
    assert not wrong, f"{len(wrong)} out of line\n" + "\n".join(wrong)


@KINDS
def test_help_chat_and_the_support_desk(person, shop, touch, sizes):
    """A chat, a ticket, and every place and part of the support desk."""
    lead, them, one = start(person, touch), start(person, touch), start(person, touch, "owner")
    open_desk(lead, f"lead{int(touch)}@desk.test")
    d, c, o, wrong = lead.page, them.page, one.page, []

    def look(page, where: str) -> None:
        """Let a page settle, then measure it."""
        page.wait_for_timeout(350)
        wrong.extend(check(page, touch, sizes, where))
        page.set_viewport_size({"width": 1366, "height": 768})

    them.open()
    c.click(".chat .go")
    look(c, "chat, before it starts")
    for name, words in {"name": "Sam", "email": "sam@post.test", "message": "Do you work with Dojo?"}.items():
        c.fill(f".chat [name={name}]", words)
    c.click(".chat form .go")
    c.wait_for_selector(".chat .talk")
    look(c, "chat")
    one.go("support")
    o.click("#ask-help")
    o.fill("[name=subject]", "The stock of cola is not right after the delivery on Tuesday")
    o.fill("[name=message]", "It says 140 but I count 96.")
    look(o, "ask for help")
    o.click("dialog .go")
    o.wait_for_selector(".talk")
    look(o, "a shop's ticket")
    for place in ("today", "tickets", "shops", "words", "report", "people"):
        d.click(f"[data-place={place}]")
        look(d, f"desk, {place}")
    d.click("#launch")
    look(d, "desk, ready to open")
    d.click("[data-place=tickets]")
    d.click("tr:has-text('cola') [data-ticket]")
    d.wait_for_selector(".deskticket")
    look(d, "desk, a ticket")
    d.click("#open-shop")
    d.click("#look")
    look(d, "desk, look inside")
    d.click("dialog .go")
    d.wait_for_selector(".health")
    for part in ("health", "sales", "stock", "people", "setup", "activity", "messages"):
        d.click(f"[data-part={part}]")
        look(d, f"desk, {part}")
    d.click("[data-part=stock]")
    d.click("[data-product] >> nth=0")
    look(d, "desk, one product")
    assert not wrong, f"{len(wrong)} out of line\n" + "\n".join(wrong)


@KINDS
@pytest.mark.parametrize("lang", ["ta", "pl", "ur"])  # the longest words, and one written from right to left
def test_other_languages_fit(person, shop, touch, sizes, lang):
    """The staff screens stay in line when the words are longer."""
    one, wrong = start(person, touch, "staff"), []
    shop.sql("UPDATE users SET lang=%s WHERE role='staff'", lang)
    one.page.reload()
    one.page.wait_for_function(f"() => document.documentElement.lang === '{lang}'")
    for view in ("till", "care", "mine"):
        one.page.set_viewport_size({"width": 1366, "height": 768})
        one.go(view)
        one.page.wait_for_load_state("networkidle")
        wrong += check(one.page, touch, sizes, f"{lang}, {view}")
    shop.sql("UPDATE users SET lang=NULL")
    assert not wrong, f"{len(wrong)} out of line\n" + "\n".join(wrong)


@pytest.mark.parametrize("height", [768, 800, 900, 1080])
def test_the_till_never_scrolls_as_a_page(person, height):
    """On a till the page fits exactly, with the practice bar showing. Only the basket and a long menu scroll, inside themselves."""
    one = person(width=1366, height=height).sign_in("owner")
    one.go("till")
    one.page.wait_for_selector(".item")
    assert one.page.evaluate("() => document.documentElement.scrollHeight - innerHeight") <= 1
    for _ in range(3):
        for item in one.page.locator(".item").filter(has_not_text="/kg").all():  # a weighed one asks for its weight
            item.click()
    one.page.wait_for_timeout(300)
    assert one.page.evaluate("() => document.documentElement.scrollHeight - innerHeight") <= 1
    basket, pay = one.page.locator(".lines"), one.page.locator(".pay").bounding_box()
    assert height > 900 or basket.evaluate("e => e.scrollHeight > e.clientHeight")
    assert pay["y"] + pay["height"] <= height, "a long basket scrolls, and paying stays in reach"
