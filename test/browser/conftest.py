"""Starts a real server on a real PostgreSQL with a sample shop, and opens a real browser on it.

STOKZO_BROWSER picks the engine: chromium (Chrome, Edge, Android tills), firefox, or webkit (Safari, iPhone, iPad).
"""
import base64
import os
import re
import secrets
import socket
import subprocess
import time
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import urlopen

import psycopg
import pytest
from playwright.sync_api import Page, sync_playwright
from playwright.sync_api import TimeoutError as PlaywrightTimeout

ROOT = Path(__file__).resolve().parents[2]
ADMIN = os.environ.get("TEST_DATABASE_ADMIN_URL", "postgres://postgres@localhost:5432")
ENGINE = os.environ.get("STOKZO_BROWSER", "chromium")


def free_port() -> int:
    """Ask the computer for a port nothing else is using."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Shop:
    """One running copy of Stokzo with its own database."""

    def __init__(self) -> None:
        """Make the database, fill it with the sample shop and start the server."""
        self.name = f"browser_{os.getpid()}_{secrets.token_hex(3)}"
        self.admin = f"{ADMIN}/{self.name}"
        with psycopg.connect(f"{ADMIN}/postgres", autocommit=True) as db:
            db.execute(f"CREATE DATABASE {self.name}")
        at, port = urlsplit(ADMIN), free_port()
        password = os.environ.get("TEST_APP_PASSWORD", "")
        login = f"stokzo_app:{password}" if password else "stokzo_app"
        self.url = f"http://localhost:{port}"
        env = {
            **os.environ,
            "DATABASE_ADMIN_URL": self.admin,
            "DATABASE_URL": f"postgres://{login}@{at.hostname}:{at.port}/{self.name}",
            "SECRET_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
            "PORT": str(port),
            "APP_URL": self.url,
            "STOKZO__security__checkBreachedPasswords": "false",
            "STOKZO__server__maxRequestsPerMinute": "100000",
            "STOKZO__app__signup": "true",
        }
        subprocess.run(["node", "scripts/setup.js", "--demo"], cwd=ROOT, env=env, check=True, capture_output=True)
        self.sql("UPDATE shops SET alcohol_from='00:00', alcohol_to='00:00'")  # tests can run at any hour
        self.env = env
        self.log = open(ROOT / ".browser-test.log", "w+", encoding="utf8")
        self.start()

    def start(self) -> None:
        """Switch the server on and wait until it answers."""
        self.server = subprocess.Popen(["node", "src/main.js"], cwd=ROOT, env=self.env, stdout=self.log, stderr=self.log)
        for _ in range(100):
            try:
                urlopen(self.url + "/healthz", timeout=1)
                return
            except (URLError, ConnectionError):
                time.sleep(0.2)
        raise RuntimeError("The server did not start. See .browser-test.log")

    def stop(self) -> None:
        """Switch the server off, as a power cut or lost connection would."""
        self.server.terminate()
        self.server.wait(15)

    def sql(self, text: str, *values):
        """Run SQL as the administrator and return the rows, if there are any."""
        with psycopg.connect(self.admin, autocommit=True) as db:
            done = db.execute(text, values or None)
            return done.fetchall() if done.description else []

    def errors(self) -> list[str]:
        """Every error the server wrote to its log."""
        self.log.flush()
        return [line for line in Path(self.log.name).read_text(encoding="utf8").splitlines() if '"level":"error"' in line]

    def close(self) -> None:
        """Stop the server and remove the database."""
        self.stop()
        self.log.close()
        with psycopg.connect(f"{ADMIN}/postgres", autocommit=True) as db:
            db.execute(f"DROP DATABASE {self.name} WITH (FORCE)")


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


def money(text: str) -> int:
    """'£1,234.50' as pence."""
    return round(float(re.sub(r"[^\d.]", "", text)) * 100)
