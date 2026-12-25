"""Measures every screen and every pop-up on every size of device, and fails if anything is out of line."""
from pathlib import Path

import pytest
from playwright.sync_api import TimeoutError as PlaywrightTimeout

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
    "owner": ["dashboard", "till", "stock", "orders", "reports", "team", "rota", "fix", "log", "shops", "privacy", "devices", "manage", "customers", "setup", "mine"],
    "staff": ["home", "till", "stock", "rota", "mine"],
}
# Buttons that act straight away instead of opening a pop-up, or leave the page.
NOT_POPUPS = {"go", "reload", "logout", "clock", "week", "weekCopy", "leaveYes", "leaveNo", "leaveStop", "requestSeen", "everyoneOut", "shopOpen", "copyOrder", "orderFile", "checkRecords", "test", "tap", "add", "more", "less", "drop", "findPrinters", "drawer", "clear", "park", "points", "noCustomer", "unpark", "jump", "save", "inviteAgain", "sent"}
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
    for place, there in {"": ".works", "#owner": "#login", "#team": "#login", "#privacy": ".paper", "#display": ".display"}.items():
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
    one, wrong, done = start(person, touch, who), [], set()
    page = one.page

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
            if view == "customers":  # each part has its own buttons
                popups(view)
        popups(view)
    assert len(done) >= (30 if who == "owner" else 10), f"only {len(done)} pop-ups were found: {sorted(done)}"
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
