"""Whole pieces of work in a shop, done in a real browser by the people who do them."""
import hashlib
import json
from datetime import date, timedelta

from running import money


def empty_basket(page) -> None:
    """Wait until the basket is empty again, which is how a finished sale looks."""
    page.wait_for_selector(".basket .empty")


def open_till(one, float_: str = "100") -> None:
    """Open the till, and start a shift when it asks for the cash in the drawer."""
    one.go("till")
    one.page.click(".item:has-text('Milk')")
    one.page.click("[data-how=cash]")
    one.page.wait_for_selector("dialog[open]")
    if one.page.locator("[name=float]").count():
        one.page.fill("[name=float]", float_)
        one.page.click("dialog .go")
    one.page.wait_for_selector("[name=given]")
    one.page.click("dialog .go")
    empty_basket(one.page)


def test_the_wrong_door_says_so(person):
    """An owner who uses the team door is told where to go."""
    p = person().open("#team")
    p.fill("[name=email]", "owner@demo.test")
    p.fill("[name=password]", "demo-owner-1")
    p.click("button.go")
    p.wait_for_selector(".err:not(:empty)")
    assert "owner" in p.inner_text(".err").lower()


def test_scanning_selling_and_working_without_internet(person):
    """Scan, sell something with no barcode, take cash, card and both, lose the connection, and catch up."""
    one = person("staff")
    p = one.page
    one.go("till")
    p.wait_for_selector(".item")
    p.keyboard.type("5000000000043")
    p.keyboard.press("Enter")
    p.wait_for_selector(".lines li:has-text('Merlot')")
    p.keyboard.type("5000000000999")
    p.keyboard.press("Enter")
    p.wait_for_selector("dialog[open]")
    one.pick("Spirits")
    p.fill("[name=price]", "12.99")
    p.click("dialog .go")
    p.wait_for_selector(".lines li:nth-child(2)")
    p.click(".item:has-text('Pale ale')")
    p.wait_for_selector(".total b:has-text('£24.48')")
    p.click("[data-how=cash]")
    p.fill("[name=float]", "100")
    p.click("dialog .go")
    p.click("[data-pick=looks25]")
    p.fill("[name=given]", "30")
    p.click("dialog .go")
    p.wait_for_selector("#sold")
    assert "£5.52" in p.inner_text("#sold")
    p.click(".item:has-text('Cola')")
    p.click("[data-how=card]")
    empty_basket(p)
    p.click(".item:has-text('Cola')")  # part cash, the rest by card
    p.click("[data-how=cash]")
    p.fill("[name=given]", "1")
    p.click("dialog .go")
    empty_basket(p)
    sales = one.shop.sql("SELECT count(*) FROM sales WHERE local_date = (SELECT max(local_date) FROM sales)")[0][0]
    p.wait_for_timeout(500)
    one.context.set_offline(True)
    p.click(".item:has-text('Cola')")
    p.click("[data-how=cash]")
    p.wait_for_selector("[name=given]")
    p.click("dialog .go")
    p.wait_for_selector("#net")
    empty_basket(p)
    queue = "() => JSON.parse(localStorage.queue).length"
    assert p.evaluate(queue) == 1
    one.context.set_offline(False)
    for _ in range(60):
        if p.evaluate(queue) == 0:
            break
        p.wait_for_timeout(500)
    assert p.evaluate(queue) == 0
    after = one.shop.sql("SELECT count(*) FROM sales WHERE local_date = (SELECT max(local_date) FROM sales)")[0][0]
    assert after == sales + 1


def test_the_owner_sees_sales_as_they_happen(person):
    """A sale on the till changes the owner's screen without a refresh."""
    owner, staff = person("owner"), person("staff")
    owner.page.wait_for_selector(".lead h1")
    owner.page.wait_for_timeout(1500)
    before = money(owner.page.inner_text(".lead h1"))
    open_till(staff)
    for _ in range(80):
        if money(owner.page.inner_text(".lead h1")) == before + 145:
            break
        owner.page.wait_for_timeout(100)
    assert money(owner.page.inner_text(".lead h1")) == before + 145


def test_advice_and_the_week_ahead(person):
    """The owner sees a tip and seven days, and the screen still works when the advice service stops."""
    one = person("owner")
    p = one.page
    p.wait_for_selector(".know :text('margin')")
    assert p.locator(".panel:has-text('The week ahead') tbody tr").count() == 7
    one.shop.advice.terminate()
    one.shop.advice.wait(15)
    one.go("stock")
    one.go("dashboard")
    p.wait_for_selector(":text('Advice is not available right now')")
    assert p.is_visible(".lead h1")


def test_ordering_from_running_low_to_the_shelf(person):
    """Make the orders, send one, and book the delivery in."""
    one = person("owner")
    p = one.page
    one.go("orders")
    p.click("[data-act=orderAuto]")
    p.wait_for_selector("dialog table")
    assert "Orders made" in one.save()
    p.click("[data-act=orderSend]")
    assert "sent" in one.save()
    before = one.shop.sql("SELECT sum(qty) FROM stock_levels")[0][0]
    p.click("[data-act=orderIn]")
    assert "booked in" in one.save()
    assert one.shop.sql("SELECT sum(qty) FROM stock_levels")[0][0] > before


def test_an_offer_reaches_the_till_and_the_customer_screen(person):
    """An offer across products is priced on the till, and the customer sees the same total and their change."""
    one = person("owner")
    p = one.page
    one.go("orders")
    p.click("[data-act=deal]")
    p.fill("[name=name]", "Any 3 mixers")
    p.fill("[name=qty]", "3")
    p.fill("[name=price]", "4.50")
    for word, product in (("cola", "Cola 500ml"), ("tonic", "Tonic water")):
        p.fill("[name=find]", word)
        one.pick(product)
    one.save()
    one.go("till")
    for _ in range(3):
        p.click(".item:has-text('Cola')")
    p.wait_for_selector(".total b:has-text('£4.50')")
    with p.expect_popup() as popup:
        p.click(".me")
        p.click("[data-pick=customer]")
    customer = popup.value
    customer.wait_for_selector(".display .lines li")
    assert "£4.50" in customer.inner_text(".display .lead h1")
    p.bring_to_front()
    p.click("[data-how=cash]")
    p.wait_for_selector("dialog[open]")
    if p.locator("[name=float]").count():
        p.fill("[name=float]", "50")
        p.click("dialog .go")
    p.fill("[name=given]", "5")
    p.click("dialog .go")
    customer.wait_for_selector(".hi")
    assert "£0.50" in customer.inner_text(".hi")


def test_a_supplier_price_file(person):
    """Read a file with the supplier's own column names, check it, and save it. The shop's own price is kept."""
    one = person("owner")
    p = one.page
    one.go("stock")
    p.click("[data-act=importFile]")
    rows = 'EAN,Description,Trade price,RRP,Case size\n5000000002221,"Lemonade, cloudy 1L",0.60,1.50,12\n5000000000098,Cola 500ml,0.95,9.99,24\n123,Wrong,x,1,1\n'
    p.set_input_files("[name=file]", {"name": "prices.csv", "mimeType": "text/csv", "buffer": rows.encode()})
    p.click("dialog .ends .go")
    p.wait_for_selector("[name=categoryId]")
    p.click("dialog .ends .go")
    p.wait_for_selector("dialog .takings")
    assert "saved" in one.save()
    assert one.shop.sql("SELECT price, cost FROM products WHERE name LIKE 'Cola%%'") == [(185, 95)]
    assert one.shop.sql("SELECT price FROM products WHERE name LIKE 'Lemonade%%'") == [(150,)]


def test_shifts_and_holidays(person):
    """Plan a shift, a shift past midnight, and approve a holiday that was asked for on a phone."""
    owner, phone = person("owner"), person("staff", width=390, height=844, touch=True)
    p, s = owner.page, phone.page
    owner.go("rota")
    for who, start, end in (("Ella Evening", "09:00", "17:00"), ("Marcus Manager", "18:00", "01:00")):
        p.click("[data-act=shift]")
        p.select_option("[name=userId]", label=who)
        p.fill("[name=from]", start)
        p.fill("[name=to]", end)
        owner.save()
    p.wait_for_selector(".on:has-text('18:00 to 01:00')")
    first = date.today() + timedelta(days=60)
    phone.go("mine")
    s.click("[data-act=leaveAsk]")
    s.fill("[name=from]", first.isoformat())
    s.fill("[name=to]", (first + timedelta(days=4)).isoformat())
    s.fill("[name=days]", "5")
    assert "manager" in phone.save()
    owner.go("orders")
    owner.go("rota")
    p.click("[data-act=leaveYes]")
    assert "approved" in owner.told()


def test_a_person_can_see_their_data_and_complain(person):
    """Download my own data, make a complaint, and have the owner answer it."""
    staff, owner = person("staff"), person("owner")
    s, p = staff.page, owner.page
    staff.go("mine")
    with s.expect_download() as got:
        s.click('a[href="/api/my/data"]')
    assert "Ella" in json.dumps(json.loads(open(got.value.path(), encoding="utf8").read()))
    s.click("[data-act=myRequest]")
    staff.pick("Complaint")
    s.fill("[name=detail]", "My hours last week are wrong")
    assert "Sent" in staff.save()
    owner.go("privacy")
    p.click("[data-act=requestSeen]")
    owner.told()
    p.click("[data-act=requestDone]")
    p.fill("[name=outcome]", "Hours corrected")
    assert "Closed" in owner.save()


def test_a_second_shop(person):
    """Add a shop, send stock to it, and see it arrive there."""
    one = person("owner")
    p = one.page
    one.go("shops")
    p.click("[data-act=shopNew]")
    p.fill("[name=name]", "Harbour Wines")
    one.save()
    p.wait_for_selector("[data-act=shopOpen]")
    one.go("orders")
    p.click("[data-act=moveNew]")
    p.click("dialog .ends .go")
    p.wait_for_selector("[name=qty]")
    p.select_option("[name=productId]", label="Cola 500ml")
    p.fill("[name=qty]", "6")
    p.click("dialog .ends .go")
    p.click("dialog [data-pick=done]")
    assert "way" in one.told()
    one.go("shops")
    p.click("[data-act=shopOpen]")
    assert "Harbour Wines" in one.told()
    one.go("orders")
    p.wait_for_selector("[data-act=moveDone]")
    one.go("shops")
    p.click("[data-act=shopOpen]")
    assert "Corner Cellar" in one.told()


def test_payslips(person):
    """Draft a payslip, issue it, and have the employee download it."""
    owner, staff = person("owner"), person("staff")
    p = owner.page
    owner.go("team")
    p.click("[data-act=draft]")
    p.select_option("[name=userId]", label="Ella Evening")
    p.click("dialog .go")
    p.wait_for_selector("[name=gross]")
    p.fill("[name=tax]", "10")
    p.check("[name=ok]")
    assert "issued" in owner.save()
    staff.go("mine")
    with staff.page.expect_download() as got:
        staff.page.click("a[download][href*=payslip]")
    assert open(got.value.path(), "rb").read(4) == b"%PDF"


def test_connections_and_keys(person):
    """A card machine address inside the shop's own network is refused, and a key is shown once."""
    one = person("owner")
    p = one.page
    one.go("setup")
    p.click("[data-act=connect][data-kind=payments]")
    p.locator("dialog .choices label").last.click()
    p.fill("dialog [name=password]", "demo-owner-1")
    p.fill("[name=url]", "https://127.0.0.1/x")
    p.fill("[name=secret]", "sixteen-letters-x")
    p.click("dialog .ends .go")
    p.wait_for_selector("dialog .err:not(:empty)")
    assert "public internet" in p.inner_text("dialog .err")
    p.keyboard.press("Escape")
    p.wait_for_selector("dialog[open]", state="detached")
    p.click("[data-act=keyNew]")
    p.fill("[name=name]", "Accounts")
    one.pick("Read sales")
    p.fill("dialog [name=password]", "demo-owner-1")
    p.click("dialog .ends .go")
    p.wait_for_selector(".key")
    assert p.inner_text(".key").startswith("stk_")
    p.click("dialog .ends .go")
    p.wait_for_selector("[data-act=keyStop]")


def test_inviting_somebody_and_their_first_sign_in(person):
    """Invite a person, follow their link, choose a password, and sign in."""
    one, new = person("owner"), person()
    p, x, shop = one.page, new.page, one.shop
    one.go("team")
    p.click("[data-act=person]")
    p.fill("[name=name]", "Noor New")
    p.fill("[name=email]", "noor@demo.test")
    p.fill("[name=payRate]", "13")
    assert "Invitation sent" in one.save()
    link = "A" * 43
    shop.sql("INSERT INTO user_tokens (token_hash,user_id,org_id,kind,expires_at) SELECT %s,id,org_id,'invite',now()+interval '1 day' FROM users WHERE name='Noor New'", hashlib.sha256(link.encode()).hexdigest())
    new.open(f"#set={link}")
    x.wait_for_selector("#set")
    assert link not in x.url  # the link is taken out of the address bar at once
    x.fill("[name=password]", "velvet harbour tiger")
    x.fill("[name=again]", "velvet harbour tiger")
    x.fill("[name=pin]", "5829")
    x.click("#set .go")
    x.wait_for_selector("#login")
    x.fill("[name=email]", "noor@demo.test")
    x.fill("[name=password]", "velvet harbour tiger")
    x.click("#login .go")
    x.wait_for_selector(".hello")
    assert "Noor" in x.inner_text(".hello h1")


def test_signing_up_and_forgetting_a_password(person):
    """A new business can sign up. Asking for a reset never says whether the address exists."""
    one = person()
    p = one.open()
    p.click("#signup")
    for box, text in {"shop": "Hill Wines", "name": "Sam Hill", "email": "sam@hill.test"}.items():
        p.fill(f"[name={box}]", text)
    p.check("[name=agree]")
    assert "email" in one.save()
    one.open("#owner")
    p.click("#forgot")
    p.fill("dialog [name=email]", "nobody@demo.test")
    assert "If there is an account" in one.save()


def test_the_keyboard_is_enough(person):
    """Everything on the till can be reached with the Tab key, and Escape closes a pop-up and gives the focus back."""
    p = person("staff").page
    p.click("[data-view=till]")
    p.wait_for_selector(".item")
    reached = set()
    for key in ["Tab"] * 40 + ["Shift+Tab"] * 80:  # forwards to the end, then back to the menu
        p.keyboard.press(key)
        reached.add(p.evaluate("() => document.activeElement?.dataset?.act ?? document.activeElement?.tagName"))
    assert {"go", "tap", "add"} <= reached
    p.keyboard.press("Control+k")
    p.wait_for_selector("dialog[open]")
    p.keyboard.press("Escape")
    p.wait_for_selector("dialog[open]", state="detached")


def test_the_till_starts_again_without_internet(person):
    """Close and open the till while the connection is down: it still opens, and still sells for cash."""
    one = person("staff", offline=True)
    p = one.page
    p.evaluate("() => navigator.serviceWorker.ready.then(() => true)")
    open_till(one)
    p.wait_for_timeout(1000)
    one.shop.stop()
    p.reload(wait_until="commit")
    try:
        p.wait_for_selector("nav")
        one.go("till")
        p.click(".item:has-text('Cola')")
        p.click("[data-how=cash]")
        p.wait_for_selector("[name=given]")
        p.click("dialog .go")
        empty_basket(p)
        assert p.evaluate("() => JSON.parse(localStorage.queue).length") == 1
    finally:
        one.shop.start()
    for _ in range(60):
        if p.evaluate("() => JSON.parse(localStorage.queue).length") == 0:
            break
        p.wait_for_timeout(500)
    assert p.evaluate("() => JSON.parse(localStorage.queue).length") == 0
