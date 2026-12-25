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
    p.fill("[data-pickfor=productId]", "cola")
    p.click("[data-choose]:has-text('Cola')")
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
    owner.pick("Full payslip")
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


def test_the_basket_beside_the_till(person):
    """Scanned and typed-in items show at the side with Cash and Card under them, and any line can come out."""
    p = person("staff").page
    p.click("[data-act=go][data-view=till]")
    p.click(".item:has-text('Cola')")
    p.click("[data-act=manual]")
    p.click("dialog .choices label:has-text('Snacks')")
    p.fill("[name=price]", "1.10")
    p.locator("dialog fieldset").nth(1).locator("label").first.click()
    p.click("dialog .go")
    p.wait_for_selector(".lines .newest .hand")
    assert "1 typed in" in p.inner_text(".basket h2")
    side, pay, last = (p.locator(x).bounding_box() for x in (".basket", ".pay", ".lines li >> nth=-1"))
    assert side["x"] > 600 and pay["y"] > last["y"], "the bag is at the side, and paying is under it"
    p.click(".lines .newest [data-act=drop]")
    p.wait_for_selector(".hand", state="detached")
    p.wait_for_selector(".total b:has-text('£1.85')")


def test_editing_everything(person, shop):
    """Change prices in the big table and in bulk, see where a price came from, and be stopped when somebody else got there first."""
    one = person("owner")
    p = one.page
    one.go("manage")
    p.fill("[name=find]", "cola")
    p.fill("[aria-label^='Price'][aria-label*='Cola']", "1.99")
    p.fill("[aria-label^='In stock of Cola']", "77")
    p.wait_for_selector(".savebar:has-text('1 product changed')")
    p.click("#saveall")
    p.wait_for_selector(".savebar", state="detached")
    assert shop.sql("SELECT price FROM products WHERE name LIKE 'Cola%'")[0][0] == 199
    p.click("[data-act=history]")
    p.wait_for_selector("dialog:has-text('£1.85 to £1.99')")
    p.keyboard.press("Escape")
    p.fill("[name=find]", "")
    p.click("[data-act=manyPrices]")
    p.fill("[name=by]", "10")
    p.click("dialog .go")
    p.wait_for_selector(".savebar")
    assert shop.sql("SELECT price FROM products WHERE name LIKE 'Cola%'")[0][0] == 199, "nothing is saved until Save"
    shop.sql("UPDATE products SET price=150 WHERE name LIKE 'Cola%'")
    p.click("#saveall")
    p.wait_for_function("() => document.querySelector('#toast').textContent.includes('Somebody else')")
    assert p.locator(".savebar").count() == 1, "nothing typed is lost"
    for tab, words in {"offers": "Offers", "suppliers": "Suppliers", "categories": "Categories", "people": "People", "shop": "Shop"}.items():
        p.click(f"[data-tab={tab}]")
        p.wait_for_selector(f".panel h2:has-text('{words}')")
    p.click("[data-tab=suppliers]")
    p.click(".panel [data-act=supplier][data-id]")
    p.fill("[name=leadDays]", "5")
    p.click("dialog .go")
    p.wait_for_selector("dialog[open]", state="detached")
    assert shop.sql("SELECT count(*) FROM suppliers WHERE lead_days=5")[0][0] == 1


def test_connecting_devices(person):
    """Every device has its own step, and the scanner step notices a real scan."""
    one = person("owner")
    p = one.page
    one.go("devices")
    p.click("[data-step='1']")
    box = p.locator(".guide input")
    box.click()
    p.keyboard.type("5000000000043")
    p.keyboard.press("Enter")
    p.wait_for_selector("[data-step='1'] .yes")
    p.click("[data-step='2']")
    p.click(".kinds button:has-text('Epson')")
    p.click("[data-step='3']")
    p.click(".kinds button:has-text('Worldpay')")
    p.wait_for_selector(".guide:has-text('Type that amount into the card machine')")
    p.click(".kinds button:has-text('SumUp')")
    p.click(".guide [data-act=connect]")
    p.wait_for_selector("dialog [name=merchant]")
    p.keyboard.press("Escape")


PRINTER = """
window.sent = [];
const printer = {
  opened: false, configuration: null,
  async open() { this.opened = true; },
  async selectConfiguration() {
    const endpoints = [{ direction: 'out', type: 'bulk', endpointNumber: 1 }];
    this.configuration = { interfaces: [{ interfaceNumber: 0, claimed: false, alternate: { endpoints } }] };
  },
  async claimInterface() { this.configuration.interfaces[0].claimed = true; },
  async transferOut(n, bytes) { window.sent.push([...bytes]); },
};
Object.defineProperty(navigator, 'usb', { value: { requestDevice: async () => printer, getDevices: async () => [printer] } });
"""


def test_a_printer_plugged_into_the_till(person, shop):
    """The browser's own printer list, a test page, then a cash sale that prints and opens the drawer once."""
    one = person("owner")
    p = one.page
    p.add_init_script(PRINTER)
    p.reload()
    p.wait_for_selector("nav [data-view]")
    one.go("devices")
    p.click("[data-step='2']")
    p.click(".guide button:has-text('USB cable to this till')")
    p.wait_for_function("() => window.sent.length === 1")
    p.wait_for_selector("[data-step='2'] .yes")
    open_till(one)
    p.wait_for_function("() => window.sent.length === 2")
    drawer = p.evaluate("(() => { const b = window.sent[1]; let n = 0; for (let i = 0; i < b.length; i++) if (b[i] === 27 && b[i + 1] === 112) n++; return n; })()")
    assert drawer == 1


def test_back_and_forward(person):
    """Back and Forward go through the screens, close pop-ups first, survive a reload, and never open a screen somebody may not see."""
    one = person("owner")
    p = one.page
    one.go("stock")
    one.go("manage")
    p.click("[data-tab=people]")
    p.wait_for_selector("h2:has-text('People')")
    assert p.url.endswith("#/manage/people")
    p.go_back()
    p.wait_for_selector("#saveall, .grid")
    p.go_back()
    p.wait_for_selector("nav [data-view=stock][aria-current]", state="attached")
    p.go_forward()
    p.wait_for_selector(".grid")
    p.click("[data-act=product]:has-text('Add product')")
    p.wait_for_selector("dialog[open]")
    p.go_back()
    p.wait_for_selector("dialog[open]", state="detached")
    assert p.locator(".grid").count() == 1, "back closed the pop-up and stayed here"
    p.reload()
    p.wait_for_selector(".grid")
    staff = person("staff")
    s = staff.page
    s.goto("about:blank")
    staff.open("#/team")
    s.wait_for_selector("nav [data-view=home][aria-current]", state="attached")
    s.wait_for_function("() => document.querySelector('#toast').textContent.includes('do not have access')")
    p.evaluate("() => scrollTo(0, 0)")
    one.go("log")
    p.wait_for_function("() => document.documentElement.scrollHeight > innerHeight + 20")
    p.evaluate("() => scrollTo(0, 15)")
    p.wait_for_timeout(200)
    # Pressed from inside the page, because the test driver scrolls to the top before it clicks.
    was = p.evaluate("() => { const at = scrollY; document.querySelector('nav [data-view=reports]').click(); return at; }")
    assert was > 10
    p.wait_for_selector("nav [data-view=reports][aria-current]", state="attached")
    p.go_back()
    p.wait_for_selector("nav [data-view=log][aria-current]", state="attached")
    p.wait_for_function(f"() => Math.abs(scrollY - {was}) < 3")


def test_misspelled_words_and_undo(person, shop):
    """Search forgives spelling on the till, in pop-ups and in lists. Names are corrected as they are typed. What was just done can be undone."""
    one = person("owner")
    p = one.page
    one.go("till")
    p.fill("#scan", "PROSEKO")
    p.wait_for_selector(".guess")
    assert "Prosecco" in p.inner_text(".shelf")
    p.keyboard.press("Enter")
    p.wait_for_timeout(200)
    assert p.locator(".lines li").count() == 0, "a guess is never sold without a tap"
    if p.locator("dialog[open]").count():
        p.keyboard.press("Escape")
    p.click(".item:has-text('Prosecco')")
    p.click(".lines [data-act=drop]")
    p.wait_for_selector(".basket .empty")
    p.click("#undo")
    p.wait_for_selector(".lines li:has-text('Prosecco')")
    p.click("[data-act=clear]")
    one.go("stock")
    before = shop.sql("SELECT qty FROM stock_levels l JOIN products p ON p.id=l.product_id WHERE p.name LIKE 'Merlot%'")[0][0]
    p.click("[data-act=adjust]")
    p.fill("[data-pickfor=productId]", "merlott")
    p.click("[data-choose]:has-text('Merlot')")
    one.pick("Broken")
    p.fill("[name=qty]", "2")
    p.click("dialog[open] .ends .go")
    p.wait_for_selector("#toast:has-text('Stock is now')")
    p.click("#undo")
    p.wait_for_function("() => document.querySelector('#toast').textContent.includes('Undone')")
    assert shop.sql("SELECT qty FROM stock_levels l JOIN products p ON p.id=l.product_id WHERE p.name LIKE 'Merlot%'")[0][0] == before
    p.fill(".panel [name=find]", "tonnic")
    p.wait_for_selector(".panel .guess")
    p.click("[data-act=product]:has-text('Add product')")
    p.fill("[name=name]", "Strawbery Cidre 440ml")
    p.fill("dialog [name=price]", "2.50")
    p.wait_for_selector(".fixed:has-text('Strawberry')")
    assert p.input_value("[name=name]") == "Strawberry Cider 440ml"
    p.click("[data-keep]")
    assert p.input_value("[name=name]") == "Strawbery Cidre 440ml"
    p.keyboard.press("Escape")


def test_long_lists_have_pages(person, shop):
    """A shop with hundreds of products gets pages everywhere, and nothing is missing or shown twice."""
    shop.sql("INSERT INTO products (shop_id,name,category_id,price,cost,label_price) SELECT s.id,'Zed '||lpad(g::text,3,'0'),(SELECT min(id) FROM categories),100,50,100 FROM shops s, generate_series(1,130) g")
    one = person("owner")
    p = one.page
    one.go("stock")
    p.fill(".panel [name=find]", "zed")
    p.wait_for_selector(".pager:has-text('1 to 25 of 130')")
    seen: list[str] = []
    while True:
        seen += p.locator(".named button:has-text('Zed')").all_inner_texts()
        following = p.locator("[data-page=next]")
        if following.is_disabled():
            break
        following.click()
    assert len(seen) == 130 and len(set(seen)) == 130
    p.click("[data-page=back]")
    p.wait_for_selector(".pager:has-text('101 to 125')")
    one.go("manage")
    p.fill("[name=find]", "zed")
    p.wait_for_selector(".pager:has-text('of 130')")
    p.fill(".grid input[inputmode=decimal] >> nth=0", "1.50")
    p.click("[data-page=next]")
    p.click("[data-page=back]")
    assert p.input_value(".grid input[inputmode=decimal] >> nth=0") == "1.50", "typing is kept when the page turns"
    one.go("till")
    p.fill("#scan", "zed")
    p.wait_for_selector(".pager:has-text('1 to 60 of 130')")


def test_points_gift_cards_lottery_and_a_receipt_by_email(person, shop):
    """Join, sell, spend points and a gift card, email the receipt, and see it all on the owner's screen."""
    one = person("manager")
    p = one.page
    open_till(one)
    p.click("[data-act=loyalty]")
    p.click("[data-pick=join]")
    p.fill("[name=name]", "Ella Fitz")
    p.fill("[name=phone]", "07700 900123")
    p.fill("[name=email]", "ella@post.test")
    p.click("dialog .go")
    p.wait_for_selector(".member:has-text('Ella 0 points')")
    p.click("[data-act=gift]")
    p.click("[data-new]")
    code = p.input_value("[name=code]")
    assert len(code) == 16
    p.fill("[name=amount]", "20")
    p.click("dialog .go")
    p.click("[data-act=service]")
    p.fill("[name=amount]", "4")
    p.click("dialog .go")
    p.click(".item:has-text('Prosecco')")
    p.wait_for_selector(".total b:has-text('£34.99')")
    p.click("[data-how=cash]")
    p.click("[data-pick=looks25]")
    p.wait_for_selector("[name=given]")
    p.click("dialog .go")
    p.click("#also")
    assert shop.sql("SELECT points FROM customers WHERE name_enc IS NOT NULL")[0][0] == 10
    p.click("dialog .go")
    p.wait_for_selector("#toast:has-text('Receipt on its way'), #toast:has-text('not set up')")
    assert shop.sql("SELECT COUNT(*) FROM outbox WHERE subject LIKE 'Your receipt%'")[0][0] == 1

    shop.sql("UPDATE customers SET points=300")
    p.click("[data-act=loyalty]")
    p.fill("[name=q]", "07700900123")
    p.click("dialog .go")
    p.click(".item:has-text('Bag of ice')")
    p.click(".item:has-text('Bag of ice')")  # not Cola: earlier tests put it on offer
    p.wait_for_selector(".qty span:has-text('2')")
    p.wait_for_timeout(400)
    before = round(float(p.inner_text(".total b").replace("£", "")) * 100)
    p.click("[data-act=points]")
    p.wait_for_selector("[data-act=points][aria-pressed=true]")
    p.wait_for_selector(f".total b:has-text('£{(before - 300) / 100:.2f}')")
    p.click("[data-how=gift]")
    p.fill("[name=code]", code)
    p.click("dialog .go")
    empty_basket(p)
    assert shop.sql("SELECT balance FROM gift_cards")[0][0] == 2000 - (before - 300)

    one.go("customers")
    p.wait_for_selector("main tr:has-text('Ella Fitz')")
    p.fill("[name=find]", "elle fits")  # spelled wrong
    p.wait_for_selector("main tr:has-text('Ella Fitz')")
    p.click("[data-act=customerMore]")
    p.click("[data-pick=points]")
    p.fill("[name=points]", "50")
    p.fill("[name=note]", "A thank you")
    p.click("dialog .go")
    p.wait_for_selector("#toast:has-text('points')")
    p.click("[data-tab=gifts]")
    p.wait_for_selector(f"main tr:has-text('£{(2300 - before) / 100:.2f}')")
    p.click("[data-act=giftStory]")
    p.wait_for_selector("dialog tr:has-text('Topped up'), dialog tr:has-text('Sold')")
    p.keyboard.press("Escape")
    p.click("[data-act=giftBlock]")
    p.click("dialog .go")
    p.wait_for_selector("main tr:has-text('Stopped')")
    p.click("[data-tab=services]")
    p.wait_for_selector("main tr:has-text('Lottery tickets'):has-text('£3.80')")
    p.reload()
    p.wait_for_selector("[data-tab=services][aria-pressed=true]")


SCALE = """
(() => { let ask; const sent = [], port = { getInfo: () => ({ usbVendorId: 1 }), open: async () => {}, close: async () => {},
  get writable() { return { getWriter: () => ({ write: async w => { sent.push(new TextDecoder().decode(w)); const n = sent.length; setTimeout(() => ask?.(n < 3 ? '\\x02?a\\r' : '\\x0200.450\\r'), 350); }, releaseLock() {} }) }; },
  get readable() { return { getReader: () => ({ read: () => new Promise(done => { ask = t => { ask = null; done({ value: new TextEncoder().encode(t), done: false }); }; }), cancel: async () => {}, releaseLock() {} }) }; } };
  Object.defineProperty(navigator, 'serial', { value: { requestPort: async () => port, getPorts: async () => [port], addEventListener() {} } }); })()
"""


def test_a_scale_plugged_into_the_till(person, shop):
    """Connect a scale that is slow and unsteady at first, weigh something, sell it and refund it."""
    one = person()
    p = one.page
    p.add_init_script(SCALE)
    one.sign_in("owner")
    one.go("devices")
    p.click("[data-step]:has-text('Scale')")
    p.click("button:has-text('Mettler Toledo')")
    p.click("button:has-text('Pick it and read the weight')")
    p.wait_for_selector("[role=status]:has-text('0.45 kg')")
    was = shop.sql("SELECT l.qty FROM stock_levels l JOIN products p ON p.id=l.product_id WHERE p.sold_by='weight'")[0][0]
    open_till(one)
    p.click(".item:has-text('Pick and mix')")
    p.wait_for_selector("dialog .big:has-text('£5.40')")
    p.click("dialog .go")
    p.wait_for_selector(".lines li:has-text('0.45 kg at £12.00')")
    p.click("[data-how=cash]")
    p.wait_for_selector("[name=given]")
    p.click("dialog .go")
    empty_basket(p)
    now = shop.sql("SELECT l.qty FROM stock_levels l JOIN products p ON p.id=l.product_id WHERE p.sold_by='weight'")[0][0]
    assert was - now == 450
