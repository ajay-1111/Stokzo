"""The web side of the advice service. One question, asked only by the Node.js server, with a signature that lasts seconds."""
import hashlib
import hmac
import json
import os
import sys
import time
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from threading import Lock
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from psycopg import OperationalError
from psycopg_pool import PoolTimeout
from pydantic import BaseModel, ConfigDict, Field

from advice import forecast, settings, tips
from advice.store import Store


def log(level: str, event: str, **more) -> None:
    """One line of JSON, the same shape as the Node.js server's log. Never any figures or names."""
    print(json.dumps({"at": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"), "level": level, "event": event, "service": "advice", **more}), file=sys.stdout, flush=True)


class Question(BaseModel):
    """Which shop, and when it was asked."""

    model_config = ConfigDict(extra="forbid", strict=True)
    org: int = Field(gt=0)
    shop: int = Field(gt=0)
    at: int


def answer(store: Store, rules: dict, org: int, shop: int, now: datetime | None = None) -> dict:
    """The week ahead and the tips for one shop."""
    now = now or datetime.now(UTC)
    with store.shop(org, shop) as read:
        place = read("SELECT timezone FROM shops WHERE id=%s", shop)
        if not place:
            raise LookupError("No such shop")
        today = now.astimezone(ZoneInfo(place[0]["timezone"])).date()
        rule = rules["insights"]
        first = today - timedelta(weeks=rule["forecastWeeks"], days=rule["forecastTestDays"])
        sold = {r["day"]: r["total"] for r in read("SELECT local_date AS day, SUM(total)::int AS total FROM sales WHERE local_date>=%s AND local_date<%s GROUP BY 1", first, today)}
        ahead = forecast.week_ahead(sold, today, rule)
        return {"forecast": ahead, "tips": tips.all_tips(tips.Shop(read, rules, now, today, ahead))}


def create_app(url: str | None = None, key: str | None = None, rules: dict | None = None) -> FastAPI:
    """Build the service."""
    url, key, rules = url or os.environ.get("ADVICE_DATABASE_URL"), key or os.environ.get("ADVICE_KEY"), rules or settings.load()
    if not url or not key or len(key) < 32:
        raise RuntimeError("Set ADVICE_DATABASE_URL and ADVICE_KEY (32 characters or more). See .env.example")
    limits, store, kept, lock = rules["advice"], Store(url, rules["advice"]), {}, Lock()

    @asynccontextmanager
    async def life(_: FastAPI):
        """Connect at the start, let go at the end. A database that is still waking up is tried again at the first question."""
        try:
            await run_in_threadpool(store.open)
        except (OperationalError, PoolTimeout) as e:
            log("warn", "database_not_ready", reason=type(e).__name__)
        log("info", "started")
        yield
        store.close()
        log("info", "stopped")

    app = FastAPI(title="Stokzo advice", lifespan=life, docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(Exception)
    async def broken(_: Request, e: Exception) -> JSONResponse:
        """Write the kind of fault in the log and tell the caller nothing about it."""
        log("error", "failed", reason=type(e).__name__)
        return JSONResponse({"error": "failed"}, 500)

    @app.get("/healthz")
    def alive() -> dict:
        """Is the service running?"""
        return {"ok": True}

    @app.get("/readyz")
    def ready() -> dict:
        """Can it reach the database?"""
        return {"ok": store.ready()}

    def trusted(body: bytes, signature: str) -> Question:
        """Only a recent question signed with our shared key is read at all."""
        ours = hmac.new(key.encode(), body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(ours.encode(), signature.encode()):
            raise HTTPException(401, "not allowed")
        try:
            question = Question.model_validate_json(body)
        except ValueError:
            raise HTTPException(400, "not understood") from None
        if abs(time.time() * 1000 - question.at) > limits["signatureSeconds"] * 1000:
            raise HTTPException(401, "too old")
        return question

    @app.post("/advice")
    async def advise(request: Request) -> dict:
        """The tips and the week ahead for one shop. An answer is kept for a little while, because a busy till asks after every sale."""
        body = b""
        async for part in request.stream():
            body += part
            if len(body) > 1000:
                raise HTTPException(413, "too long")
        q = trusted(body, request.headers.get("x-stokzo-signature", ""))
        with lock:
            until, said = kept.get((q.org, q.shop), (0, None))
        if time.monotonic() < until:
            return said
        try:
            said = await run_in_threadpool(answer, store, rules, q.org, q.shop)
        except LookupError:
            raise HTTPException(404, "no such shop") from None
        with lock:
            now = time.monotonic()
            for old in [k for k, (end, _) in kept.items() if end < now]:
                del kept[old]
            kept[(q.org, q.shop)] = (now + limits["keepSeconds"], said)
        return said

    return app
