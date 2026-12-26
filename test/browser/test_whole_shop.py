"""Money, daily checks, stock helpers, tabs, deposits, orders placed ahead, self-checkout, help and languages, done by the people who use them."""
import re

import pytest
from running import Shop, empty_basket, open_till


@pytest.fixture(scope="module")
def shop():
    """A shop on a day when bottle deposits have started. No error may be in the server's log at the end."""
    s = Shop(STOKZO__deposit__from="2020-01-01")
    s.sql("INSERT INTO settings (shop_id,key,value) VALUES (1,'deposit','{\"returns\":true}')")
    s.start()
    yield s
    errors = s.errors()
    s.close()
    assert not errors, errors


def tab(page, name: str) -> None:
    """Open one part of a screen."""
    page.click(f"main [data-tab={name}]")
    page.wait_for_selector(f"main [data-tab={name}][aria-pressed=true]")


def pay_cash(page) -> None:
    """Take the exact cash, with an age check if the till asks for one."""
    page.click("[data-how=cash]")
    page.wait_for_selector("dialog[open]")
    if page.locator("[data-pick=looks25]").count():
        page.click("[data-pick=looks25]")
    page.wait_for_selector("[name=given]")
    page.click("dialog .go")
    empty_basket(page)


def scan(page, code: str) -> None:
    """Type a code the way a scanner does."""
    page.fill("#scan", code)
    page.press("#scan", "Enter")


def test_where_the_money_goes(person):
    """Bills, losses, the bank balance ahead, a price tried out, and the accountant's figures."""
    one = person("owner")
    p = one.page
    one.go("money")
    p.wait_for_selector("text=Nothing was lost")
    tab(p, "bills")
    p.click("[data-act=bill].go")
    p.fill("[name=name]", "Water company")
    p.select_option("[name=category]", "water")
    p.fill("[name=amount]", "61.20")
    p.fill("[name=vat]", "0")
    assert "saved" in one.save()
    late = p.locator("tr", has_text="Shop insurance")
    assert "Late" in late.inner_text()
    late.locator("button", has_text="Paid").click()
    p.wait_for_selector("tr:has-text('Shop insurance') >> text=/Paid \\w/")
    tab(p, "ahead")
    p.wait_for_selector("text=/for the next|may run out/")
    p.click("[data-act=cashSet]")
    p.fill("[name=balance]", "-50")
    one.save()
    p.wait_for_selector("text=Money may run out")
    tab(p, "try")
    p.fill("main [role=combobox], main form input", "Merlot")
    p.click("[role=option]:has-text('Merlot')")
    p.fill("[name=price]", "9.49")
    p.click("main form button.go")
    p.wait_for_selector("main [role=status]:has-text('a month')")
    p.click("[data-try=wage]")
    p.click("main form button.go")
    p.wait_for_selector("main [role=status]:has-text('Ella Evening')")
    p.click("[data-try=hour]")
    p.click("main form button.go")
    p.wait_for_selector("main [role=status]:has-text('hour')")
    tab(p, "books")
    p.wait_for_selector("text=Profit before tax")
    with p.expect_download() as d:
        p.click("a:has-text('Tax totals')")
    assert d.value.suggested_filename.endswith(".csv")
    p.click("[data-act=booksCodes]")
    p.fill("[name=sales]", "4000") if p.locator("[name=sales]").count() else None
    one.save()


def test_daily_checks_recalls_and_the_inspection_pack(person):
    """Staff do the checks. A recall stops the till at once. The pack downloads."""
    staff, owner = person("staff"), person("owner")
    s, p = staff.page, owner.page
    staff.go("care")
    s.locator("li", has_text="Drinks fridge").locator("[data-act=check]").click()
    s.fill("[name=value]", "14")
    s.click("dialog .go")
    s.wait_for_selector("dialog >> text=/did you do/i")
    s.fill("[name=note]", "Moved the milk and called the engineer")
    assert "owner" in staff.save()
    s.locator("li", has_text="Way out").locator("[data-act=check]").click()
    staff.save()
    s.wait_for_selector("text=2 of 7 done")
    owner.go("care")
    p.wait_for_selector("text=called the engineer")
    tab(p, "recalls")
    p.click("[data-act=recall]")
    p.fill("dialog [role=combobox], dialog input", "Tonic")
    p.click("[role=option]:has-text('Tonic')")
    p.fill("[name=reason]", "Glass found in some bottles")
    assert "no longer be sold" in owner.save()
    staff.go("till")
    s.wait_for_selector(".item:has-text('Cola')")
    s.wait_for_load_state("networkidle")
    scan(s, "5000000000104")
    assert "recalled" in staff.told()
    assert s.locator(".basket .lines li").count() == 0
    p.click("[data-act=recallEnd]")
    owner.save()
    tab(p, "staff")
    p.click("[data-act=staffRecord]")
    p.fill("[name=name]", "Fire extinguishers")
    owner.save()
    p.wait_for_selector("tr:has-text('Fire extinguishers')")
    tab(p, "laws")
    p.locator("[data-act=lawDone]").first.click()
    p.wait_for_selector("text=Dealt with")
    tab(p, "pack")
    with p.expect_download() as d:
        p.click("button:has-text('Get the pack')")
    assert d.value.suggested_filename.endswith(".pdf")


def test_deposits_and_a_tab_at_the_till(person, shop):
    """A deposit is added to a bottle, the goods go on a tab, the tab is paid off, and empties come back."""
    one = person("owner")
    p = one.page
    open_till(one)
    p.click(".item:has-text('Cola')")
    p.wait_for_selector(".checkout >> text=Bottle and can deposits")
    due = 185 + 20  # a cola and its deposit
    p.click("[data-how=tab]")
    p.click("dialog .go")
    empty_basket(p)
    assert shop.sql("SELECT balance FROM tabs WHERE id=1")[0][0] == 1840 + due
    p.click("[data-act=tabPay]")
    p.fill("[name=amount]", "20")
    p.click("dialog .go")
    p.wait_for_selector(".lines li:has-text('Paid off a tab')")
    pay_cash(p)
    assert shop.sql("SELECT balance FROM tabs WHERE id=1")[0][0] == 1840 + due - 2000
    p.click("[data-act=bottles]")
    p.fill("[name=count]", "3")
    p.click("dialog .go")
    p.wait_for_selector(".lines li:has-text('Containers returned')")
    p.click("[data-how=cash]")
    p.click("dialog .go")
    empty_basket(p)
    p.click("[data-act=asked]")
    p.fill("[name=name]", "oat milk")
    p.click("dialog .go")
    p.wait_for_selector("#toast:has-text('5 times')")
    one.go("customers")
    tab(p, "deposits")
    p.wait_for_selector("tr:has-text('3 containers') >> text=£0.60")
    tab(p, "tabs")
    p.locator("tr", has_text="Tom Baker").locator("[data-act=tabStory]").click()
    p.wait_for_selector("dialog >> text=Bought")


def test_a_photo_of_an_invoice(person, tmp_path):
    """The photo is made smaller in the browser, read on the server, and matched to the shop's products."""
    paper, one = person(width=1400, height=700), person("owner")
    paper.page.set_content("<body style='font:44px Arial;background:#fff;color:#000;padding:40px'><p>Demo Wholesale<p>Invoice 902<p>Cola 500ml &nbsp; 24 &nbsp; 0.99 &nbsp; 23.76<p>Pale ale 500ml &nbsp; 12 &nbsp; 1.35 &nbsp; 16.20</body>")
    photo = tmp_path / "invoice.png"
    paper.page.screenshot(path=str(photo))
    p = one.page
    one.go("helpers")
    tab(p, "deliveries")
    p.click("[data-act=invoice]")
    p.set_input_files("[name=file]", str(photo))
    p.click("dialog .go")
    p.wait_for_selector("dialog >> text=Is it all here?", timeout=40000)
    words = p.inner_text("dialog")
    assert "Cola 500ml" in words and "Pale ale 500ml" in words
    assert p.input_value("[name=b0]") == "24"
    p.keyboard.press("Escape")


def test_stock_helpers(person, shop):
    """Count something, sell a reduced item by its sticker, check an invoice, ask for a refund, and do the newspapers."""
    one = person("owner")
    p = one.page
    one.go("helpers")
    p.locator("[data-act=countOne]").first.click()
    p.fill("[name=qty]", "2")
    one.save()
    tab(p, "rescue")
    with p.expect_download() as d:
        p.click("[data-act=cut]")
        p.fill("[name=price]", "1.10")
        p.fill("[name=qty]", "2")
        p.click("dialog .go")
    assert d.value.suggested_filename.endswith(".pdf")
    code = shop.sql("SELECT code FROM reductions ORDER BY id DESC LIMIT 1")[0][0]
    tab(p, "deliveries")
    p.click("[data-act=invoice]")
    p.fill("[name=text]", "Demo Wholesale\nInvoice 881\n5000000000098 Cola 500ml 24 0.99 23.76\nReady salted crisps 150g 12 1.28 15.36")
    p.click("dialog .go")
    p.wait_for_selector("dialog >> text=Is it all here?")
    p.fill("[name=g0]", "20")
    p.click("dialog .go")
    p.wait_for_selector("text=Not asked yet")
    if p.locator("dialog[open]").count():
        p.click("dialog .go")
    p.locator("[data-act=claim]").first.click()
    assert "Cola" in p.input_value("[name=letter]")
    p.click("[data-pick=credited]")
    p.wait_for_selector("td:has-text('Refunded')")
    tab(p, "papers")
    p.click("[data-act=papers]")
    p.locator("dialog input").nth(0).fill("10")
    p.locator("dialog input").nth(1).fill("4")
    one.save()
    p.wait_for_selector("td:has-text('Daily Example') ~ td:has-text('10')")
    tab(p, "asks")
    p.wait_for_selector("td:has-text('gluten free bread')")
    open_till(one)
    for _ in range(3):
        scan(p, code)
    assert "sold" in one.told() or p.locator(".lines li:has-text('reduced')").count() == 1
    p.wait_for_selector(".lines li:has-text('Reduced to clear')")
    pay_cash(p)
    assert shop.sql("SELECT total FROM sales ORDER BY received_at DESC LIMIT 1")[0][0] == 220


def test_an_order_placed_ahead(person, shop):
    """A customer orders on a phone, the shop accepts it, and it is paid for at the till."""
    one, them = person("owner"), person(width=390, height=844, touch=True)
    p, c = one.page, them.page
    them.open("#order=corner-cellar")
    c.wait_for_selector("h1:has-text('Corner Cellar')")
    assert c.locator("text=Daily Example").count() == 0, "newspapers cannot be ordered ahead"
    c.locator("[aria-label='Add Cola 500ml']").click(click_count=1)
    c.locator("[aria-label='Add Cola 500ml']").click()
    c.locator("[aria-label='Add Milk 1L']").click()
    c.fill("[name=name]", "Jo Green")
    c.fill("[name=phone]", "07700 900222")
    c.click("form button.go")
    c.wait_for_selector("text=Your order number is")
    ref = c.inner_text(".shopfront .big")
    one.go("online")
    p.wait_for_selector(f"h2:has-text('{ref}')")
    p.click("[data-status=accepted]")
    c.wait_for_selector("h1:has-text('Accepted')", timeout=15000)
    p.click("[data-act=orderSell]")
    p.wait_for_selector(".member:has-text('Jo Green')")
    assert p.locator(".lines li").count() == 2
    p.click("[data-how=cash]")
    p.wait_for_selector("dialog[open]")
    if p.locator("[name=float]").count():
        p.fill("[name=float]", "100")
        p.click("dialog .go")
    p.wait_for_selector("[name=given]")
    p.click("dialog .go")
    empty_basket(p)
    c.wait_for_selector("h1:has-text('Collected')", timeout=15000)
    assert shop.sql("SELECT status FROM web_orders")[0][0] == "collected"


def test_self_checkout(person, shop):
    """Staff start it, a customer pays by card, an age check needs a PIN, and only a PIN closes it."""
    one = person("staff")
    p = one.page
    open_till(one)
    p.click("[data-act=kioskStart]")
    p.fill("[name=pin]", "3333")
    p.click("dialog .go")
    p.wait_for_selector("h1:has-text('Scan your first item')")
    assert p.locator("nav").count() == 0
    p.keyboard.type("5000000000098", delay=5)
    p.keyboard.press("Enter")
    p.wait_for_selector(".self .lines li:has-text('Cola')")
    p.click(".self form input")
    p.keyboard.type("5000000000043", delay=5)
    p.keyboard.press("Enter")
    p.wait_for_selector("text=needs to check your age")
    assert p.locator("[data-how=card]").count() == 0
    p.click("[data-act=kioskAge]")
    p.fill("[name=pin]", "9999")
    p.click("dialog .go")
    p.wait_for_selector("dialog >> text=PIN is not right")
    p.fill("[name=pin]", "3333")
    p.click("dialog .go")
    p.click("[data-how=card]")
    empty_basket(p)
    p.fill(".self form input", "5000000000098")
    p.press(".self form input", "Enter")
    p.wait_for_selector(".self .lines li:has-text('Cola')")
    one.context.set_offline(True)
    p.click("[data-how=card]")
    p.wait_for_selector("#toast:has-text('ask a member of staff')")
    assert p.locator("dialog[open]").count() == 0, "a customer can never say that a payment went through"
    one.context.set_offline(False)
    p.reload()
    p.wait_for_selector(".self h1")
    p.keyboard.press("Control+k")
    assert p.locator("dialog[open]").count() == 0
    p.click("[data-act=kioskEnd]")
    p.fill("[name=pin]", "3333")
    p.click("dialog .go")
    p.wait_for_selector("nav")


def test_a_quiet_call_for_help(person):
    """Staff choose a help PIN and type it in the scan box. The till looks normal and the owner sees a warning."""
    one = person("staff")
    p = one.page
    one.go("mine")
    p.click("[data-act=helpPin]")
    p.fill("[name=pin]", "7391")
    p.fill("[name=password]", "demo-staff-1")
    assert "Saved" in one.save()
    one.go("till")
    scan(p, "7391")
    p.wait_for_timeout(600)
    assert "help" not in (p.inner_text("main") + p.inner_text("#toast")).lower(), "nobody watching can tell"
    owner = person("owner")
    owner.page.wait_for_selector("[role=alert]:has-text('Ella Evening may need help')")


def test_another_language(person):
    """Somebody chooses Hindi. The buttons change, products keep their names, and the choice is remembered."""
    one = person("staff")
    p = one.page
    p.click("[data-act=person_menu]")
    p.click("[data-pick=language]")
    p.click("[data-pick=hi]")
    one.go("till")
    p.wait_for_selector("[data-how=cash]:has-text('नकद')")
    assert p.locator(".item:has-text('Cola')").count() == 1
    assert p.get_attribute("html", "lang") == "hi"
    p.reload()
    p.wait_for_selector("[data-how=cash]:has-text('नकद')")
    p.click("[data-act=person_menu]")
    p.click("[data-pick=language]")
    p.click("[data-pick=en]")
    p.wait_for_selector("[data-how=cash]:has-text('Cash')")


def test_a_group_of_neighbours(person):
    """Start a group, offer spare stock, order together, and close both."""
    one = person("owner")
    p = one.page
    one.go("neighbours")
    p.click("[data-act=groupMake]")
    p.fill("[name=name]", "High Street shops")
    p.fill("[name=contact]", "Priya, 07700 900333")
    p.click("dialog .go")
    assert re.search(r"\w{4,}", p.inner_text("dialog .key"))
    p.click("dialog .go")
    p.click("[data-act=groupPost][data-kind=spare]")
    p.fill("dialog [role=combobox], dialog input", "Cola")
    p.click("[role=option]:has-text('Cola')")
    p.fill("[name=qty]", "10")
    p.fill("[name=price]", "0.80")
    assert "Posted" in one.save()
    p.click("[data-act=groupPost][data-kind=bulk]")
    p.fill("[name=name]", "Crisps, pallet")
    p.fill("[name=qty]", "100")
    p.fill("[name=price]", "0.60")
    one.save()
    p.wait_for_selector("h2:has-text('Order together: Crisps, pallet')")
    p.locator("[data-act=groupClose]").first.click()
    one.told()
    p.wait_for_function("() => document.querySelectorAll('[data-act=groupClose]').length === 1")
