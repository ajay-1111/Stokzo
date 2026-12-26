"""Getting help and giving it: the contact page, live chat, a shop's ticket from start to finish, and installing the app."""
import re

import pytest
from running import open_desk


@pytest.fixture
def lead(person):
    """Somebody on the support desk, signed in."""
    one = person(width=1366, height=860)
    open_desk(one)
    return one


def test_a_message_from_the_contact_page(person, shop):
    """Anybody can write. They get a number, and can add to it from their ticket."""
    p = person(width=390, height=844, touch=True).open("#contact")
    p.wait_for_selector("#contact")
    for name, words in {"name": "Jo Green", "email": "jo@post.test", "shopName": "Green Stores", "shopId": "7", "message": "Does it work on my old till?"}.items():
        p.fill(f"[name={name}]", words)
    p.click("#contact .go")
    p.wait_for_selector("text=Your ticket number is")
    assert re.match(r"ST-\d{4}", p.inner_text(".big"))
    p.click("text=Open my ticket")
    p.wait_for_selector(".talk li:has-text('my old till')")
    p.fill("[name=body]", "It is a Posiflex.")
    p.click(".writer .go")
    p.wait_for_selector(".talk li:has-text('Posiflex')")
    assert shop.sql("SELECT COUNT(*) FROM outbox WHERE subject LIKE '%We have your message%'")[0][0] == 1


def test_a_live_chat_both_ways(person, lead):
    """A visitor starts a chat, the desk answers, and each sees the other's words within seconds."""
    d, c = lead.page, person().open()
    c.click(".chat .go")
    for name, words in {"name": "Sam Visitor", "email": "sam@post.test", "message": "Hello, is anybody there?"}.items():
        c.fill(f".chat [name={name}]", words)
    c.click(".chat form .go")
    c.wait_for_selector(".chat .talk li:has-text('anybody there')")
    d.click("[data-place=tickets]")
    d.click("[data-list=chat]")
    d.click("tr:has-text('Sam Visitor') [data-ticket]")
    d.fill("[name=body]", "Hello Sam! Yes.")
    d.click(".writer .go")
    c.wait_for_selector(".chat .talk li:has-text('Hello Sam! Yes.')")
    c.fill(".chat [name=body]", "Thank you")
    c.click(".chat .writer .go")
    d.wait_for_selector(".talk li:has-text('Thank you')")
    c.reload()
    c.click(".chat .go")
    c.wait_for_selector(".chat .talk li:has-text('Thank you')")


def test_a_ticket_from_a_shop_to_the_end(person, lead, shop):
    """The owner asks, support looks inside and puts it right with permission, and the owner sees every step."""
    one, d = person("owner"), lead.page
    p = one.page
    one.go("support")
    p.click("#ask-help")
    p.fill("[name=subject]", "Cola count is wrong")
    p.fill("[name=message]", "It should be 96.")
    p.click("dialog .go")
    p.wait_for_selector(".ticket .talk")
    d.click("[data-place=tickets]")
    d.click("tr:has-text('Cola count') [data-ticket]")
    d.wait_for_selector(".talk li.facts:has-text('Browser')")
    d.fill("[name=body]", "Is it all right if I correct it for you?")
    d.click(".writer .go")
    p.wait_for_selector(".talk li:has-text('correct it for you')")
    assert p.locator(".talk li.facts").count() == 0, "private lines never reach the shop"
    d.click("#open-shop")
    d.click("#look")
    d.click("dialog .go")
    d.click("[data-part=stock]")
    d.fill("main .panel [type=search]", "colla")
    d.press("main .panel [type=search]", "Enter")
    d.click("tr:has-text('Cola 500ml') [data-product]")
    d.wait_for_selector("button:has-text('has not allowed changes')")
    p.check("[name=allow]")
    one.told()
    d.reload()
    d.click("[data-part=stock]")
    d.click("tr:has-text('Cola 500ml') [data-product]")
    d.click("button:has-text('Put it right')")
    d.fill("[name=stock]", "96")
    d.click("dialog .go")
    d.wait_for_selector("#toast:has-text('to 96')")
    p.wait_for_selector(".talk li.fix:has-text('to 96')")
    assert shop.sql("SELECT l.qty FROM stock_levels l JOIN products p ON p.id=l.product_id WHERE p.name='Cola 500ml'")[0][0] == 96
    d.click("button:has-text('Back to ST-')")
    d.fill("[name=body]", "All done.")
    d.click("#reply-solved")
    p.wait_for_selector(".stars")
    p.click(".stars button >> nth=4")
    p.wait_for_selector(".stars button[aria-pressed=true]")
    p.click("text=I no longer need help")
    p.click("dialog .go")
    p.wait_for_selector("text=This ticket is closed")
    p.click("text=All tickets")
    p.wait_for_selector("text=Ticket ST-")


def test_a_message_to_every_shop(person, lead):
    """The desk tells shops about planned work. A till shows it until somebody hides it."""
    d = lead.page
    d.click("[data-place=words]")
    d.click("button:has-text('Message to shops')")
    d.select_option("[name=kind]", "work")
    d.fill("[name=title]", "Short pause tonight")
    d.click("dialog .go")
    d.wait_for_selector("td:has-text('Short pause tonight')")
    p = person("staff").page
    p.wait_for_selector(".note-bar:has-text('Short pause tonight')")
    p.click(".note-bar button")
    p.wait_for_selector(".note-bar", state="detached")
    d.click("button:has-text('End now')")


def test_the_install_guide(person):
    """The Devices screen says how to install it on this kind of till, and on the others."""
    one = person("owner")
    p = one.page
    one.go("devices")
    p.wait_for_selector(".install .howto")
    p.click("button:has-text('iPad')")
    p.wait_for_selector(".install .howto:has-text('Add to Home Screen')")
    m = p.request.get(f"{one.shop.url}/app.webmanifest").json()
    for icon in m["icons"]:
        assert p.request.get(one.shop.url + icon["src"]).ok
