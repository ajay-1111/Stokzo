"""Starts real copies of Stokzo for the tests written in Python: PostgreSQL, the Node.js server and the Python advice service."""
import base64
import hashlib
import hmac
import os
import re
import secrets
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import urlopen

import psycopg

ROOT = Path(__file__).resolve().parents[2]
ADMIN = os.environ.get("TEST_DATABASE_ADMIN_URL", "postgres://postgres@localhost:5432")


def free_port() -> int:
    """Ask the computer for a port nothing else is using."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Shop:
    """One copy of Stokzo with its own database, sample shop, server and advice service."""

    def __init__(self, **more: str) -> None:
        """Make the database and fill it with the sample shop. Nothing is running yet. `more` are extra settings for the server."""
        self.name = f"browser_{os.getpid()}_{secrets.token_hex(3)}"
        self.admin = f"{ADMIN}/{self.name}"
        with psycopg.connect(f"{ADMIN}/postgres", autocommit=True) as db:
            db.execute(f"CREATE DATABASE {self.name}")
        at, port = urlsplit(ADMIN), free_port()
        password = os.environ.get("TEST_APP_PASSWORD", "")
        login = f"stokzo_app:{password}" if password else "stokzo_app"
        advice_login = f"stokzo_advice:{password}" if password else "stokzo_advice"
        advice_port = free_port()
        self.url, self.advice_url = f"http://localhost:{port}", f"http://127.0.0.1:{advice_port}"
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
            "ADVICE_DATABASE_URL": f"postgres://{advice_login}@{at.hostname}:{at.port}/{self.name}",
            "ADVICE_KEY": secrets.token_hex(24),
            "ADVICE_PORT": str(advice_port),
            "ADVICE_URL": f"http://127.0.0.1:{advice_port}",
            "STOKZO__advice__keepSeconds": "0",
            **more,
        }
        subprocess.run(["node", "scripts/setup.js", "--demo"], cwd=ROOT, env=env, check=True, stdout=subprocess.DEVNULL)
        self.sql("UPDATE shops SET alcohol_from='00:00', alcohol_to='00:00'")  # tests can run at any hour
        self.env, self.server, self.advice = env, None, None
        self.log = open(ROOT / f".test-{self.name}.log", "w+", encoding="utf8")

    def start_advice(self) -> None:
        """Switch the Python advice service on and wait until it answers."""
        self.advice = subprocess.Popen([sys.executable, "-m", "advice"], cwd=ROOT, env=self.env, stdout=self.log, stderr=self.log)
        self.wait_for(self.advice_url)

    def start(self) -> None:
        """Switch the server on and wait until it answers."""
        self.server = subprocess.Popen(["node", "src/main.js"], cwd=ROOT, env=self.env, stdout=self.log, stderr=self.log)
        self.wait_for(self.url)

    def wait_for(self, url: str) -> None:
        """Wait until a service answers."""
        for _ in range(100):
            try:
                urlopen(url + "/healthz", timeout=1)
                return
            except (URLError, ConnectionError):
                time.sleep(0.2)
        raise RuntimeError(f"{url} did not start:\n{Path(self.log.name).read_text(encoding='utf8')[-2000:]}")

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
        for service in (self.server, self.advice):
            if service and service.poll() is None:
                service.terminate()
                service.wait(15)
        self.log.close()
        Path(self.log.name).unlink()
        with psycopg.connect(f"{ADMIN}/postgres", autocommit=True) as db:
            db.execute(f"DROP DATABASE {self.name} WITH (FORCE)")


def app_code(secret: str) -> str:
    """The six digits an authenticator app would show now."""
    mac = hmac.new(base64.b32decode(secret), struct.pack(">Q", int(time.time() // 30)), hashlib.sha1).digest()
    at = mac[19] & 15
    return str((struct.unpack(">I", mac[at : at + 4])[0] & 0x7FFFFFFF) % 10**6).zfill(6)


def open_desk(one, mail: str = "lead@desk.test") -> None:
    """Add a lead to the support desk with the real command, and take them through their first sign-in."""
    told = subprocess.run(["node", "scripts/support.js", "--name", "Ajay Lead", "--email", mail], cwd=ROOT, env=one.shop.env, check=True, capture_output=True, text=True).stdout
    page, password = one.page, "purple kettle calm river"
    page.goto(re.search(r"http\S+#desk-set=\S+", told)[0])
    page.fill("[name=password]", password)
    page.fill("[name=twice]", password)
    page.click("button.go")
    page.wait_for_selector("#desk-login")
    page.fill("[name=email]", mail)
    page.fill("[name=password]", password)
    page.click("button.go")
    page.wait_for_selector(".key:not(:empty)")
    page.fill("[name=code]", app_code(page.inner_text(".key")))
    page.click("button.go")
    page.wait_for_selector(".codes")
    page.click("button.go")
    page.wait_for_selector(".tiles")


def money(text: str) -> int:
    """'£1,234.50' as pence."""
    return round(float(re.sub(r"[^\d.]", "", text)) * 100)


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
