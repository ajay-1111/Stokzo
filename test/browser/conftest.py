"""Opens real browsers on a real, running Stokzo.

STOKZO_BROWSER picks the engine: chromium (Chrome, Edge, Android tills), firefox, or webkit (Safari, iPhone, iPad).
"""
import os

import pytest
from playwright.sync_api import Page, sync_playwright
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from running import Shop

ENGINE = os.environ.get("STOKZO_BROWSER", "chromium")


class Person:
    """Somebody using Stokzo in their own browser window."""

    def __init__(self, browser, shop: Shop, width: int = 1280, height: int = 860, touch: bool = False, offline: bool = False) -> None:
        """Open a window of a certain size. The offline copy of the app is kept only when a test is about it."""
        more = {"has_touch": True} if touch else {}
        if touch and ENGINE != "firefox":
            more["is_mobile"] = True
        self.shop, self.troubles, self.said = shop, [], 0
        self.context = browser.new_context(viewport={"width": width, "height": height}, locale="en-GB", accept_downloads=True, service_workers="allow" if offline else "block", **more)
        self.page: Page = self.context.new_page()
        self.page.set_default_timeout(12000)
        self.page.on("pageerror", lambda e: self.troubles.append(str(e)))

    def open(self, place: str = "") -> Page:
        """Go to a page. Firefox's test driver sometimes loses the first request of a new window, so it is asked again."""
        for last in (False, False, True):
            try:
                self.page.goto(f"{self.shop.url}/{place}", wait_until="commit", timeout=12000 if last else 4000)
                break
            except PlaywrightTimeout:
                if last:
                    raise
        return self.page

    def sign_in(self, who: str) -> "Person":
        """Sign in as owner, manager or staff."""
        p = self.open("#owner" if who == "owner" else "#team")
        p.fill("[name=email]", f"{who}@demo.test")
        p.fill("[name=password]", f"demo-{who}-1")
        p.click("button.go")
        p.wait_for_selector("nav")
        return self

    def go(self, view: str) -> None:
        """Open a screen from the menu, through More on a phone."""
        p, there = self.page, f"nav [data-view={view}]"
        if not p.is_visible(there):
            p.click("[data-act=more_views]")
            p.click(f"dialog [data-pick={view}]")
        else:
            p.click(there)
        p.wait_for_selector(f"nav [data-view={view}][aria-current]", state="attached")
        p.wait_for_selector("main h1, main .shelf")

    def save(self) -> str:
        """Press the main button of the open pop-up and return the message that follows."""
        self.page.click("dialog[open] .ends .go")
        return self.told()

    def told(self) -> str:
        """Wait for the next message at the bottom of the screen."""
        self.page.wait_for_selector("#toast:not(:empty)")
        for _ in range(120):
            now = int(self.page.get_attribute("#toast", "data-n"))
            if now > self.said:
                self.said = now
                return self.page.inner_text("#toast")
            self.page.wait_for_timeout(100)
        raise AssertionError(f"No new message after {self.page.inner_text('#toast')!r}")

    def pick(self, words: str) -> None:
        """Choose something in the open pop-up by the words on it."""
        self.page.click(f"dialog[open] label:has-text('{words}')")


@pytest.fixture(scope="session")
def engines():
    """The program that drives the browsers."""
    with sync_playwright() as p:
        yield p


@pytest.fixture
def browser(engines):
    """A fresh browser for every test, so one test can never disturb the next."""
    b = getattr(engines, ENGINE).launch()
    yield b
    b.close()


@pytest.fixture(scope="module")
def shop():
    """A fresh shop for each file of tests. At the end, no error may be in the server's log."""
    s = Shop()
    s.sql("UPDATE products SET cost=price WHERE name='Tonic water 1L'")  # something for the advice service to notice
    s.start_advice()
    s.start()
    yield s
    errors = s.errors()
    s.close()
    assert not errors, errors


@pytest.fixture
def person(browser, shop):
    """Opens windows for people, and checks no page had a script error."""
    opened = []

    def open_window(who: str | None = None, **size) -> Person:
        """A window, signed in if a role is given."""
        one = Person(browser, shop, **size)
        opened.append(one)
        return one.sign_in(who) if who else one

    yield open_window
    troubles = [t for one in opened for t in one.troubles]
    for one in opened:
        one.context.close()
    assert not troubles, troubles
