"""Things worth knowing, worked out from the shop's own figures. Each one says why it appeared.

Patterns about people are a reason to ask, never proof of anything.
"""
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from math import floor

DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
ORDER = {"act": 0, "look": 1, "info": 2}
Read = Callable[..., list[dict]]


@dataclass(frozen=True)
class Shop:
    """One shop at one moment: how to read its figures, its rules, and what time it is there."""

    read: Read
    settings: dict
    now: datetime
    today: date
    forecast: dict

    @property
    def rules(self) -> dict:
        """The part of the settings about advice."""
        return self.settings["insights"]

    def ago(self, days: int) -> datetime:
        """A moment some days ago."""
        return self.now - timedelta(days=days)


def tip(level: str, title: str, why: str, view: str) -> dict:
    """One piece of advice. Level: act (do something), look (worth a check) or info. View: the screen that helps."""
    return {"level": level, "title": title, "why": why, "view": view}


def money(pence: int, settings: dict) -> str:
    """Pence as text, such as £4.50."""
    return f"{'-' if pence < 0 else ''}{settings['app']['currencySign']}{abs(pence) / 100:.2f}"


def names(products: list[dict], most: int = 5) -> str:
    """The first few product names in one line."""
    return ", ".join(p["name"] for p in products[:most])


def plural(n: int, word: str) -> str:
    """'1 day' or '3 days'."""
    return f"{n} {word}{'' if n == 1 else 's'}"


def amount(p: dict, n: float) -> str:
    """How much of a product, in kilograms when it is sold by weight."""
    return f"{n / 1000:g} kg" if p["sold_by"] == "weight" else f"{n:g}"


def products(shop: Shop) -> list[dict]:
    """Every product on sale, with its stock and how many are sold a day."""
    rules = shop.settings["stock"]
    rows = shop.read(
        """SELECT p.name, p.sold_by, p.price, p.cost, c.vat_rate, COALESCE(s.lead_days,%s) AS lead_days, COALESCE(l.qty,0) AS stock, l.first_at,
             COALESCE((SELECT SUM(d.sold) FROM product_days d WHERE d.product_id=p.id AND d.day>=%s),0)::int AS sold
           FROM products p JOIN categories c ON c.id=p.category_id LEFT JOIN suppliers s ON s.id=p.supplier_id LEFT JOIN stock_levels l ON l.product_id=p.id
           WHERE p.active=1 ORDER BY p.name""",
        rules["leadDays"],
        shop.now.astimezone(UTC).date() - timedelta(days=rules["demandDays"]),
    )
    for p in rows:
        known = (shop.now - p["first_at"]).total_seconds() / 86400 if p["first_at"] else 0
        days = min(rules["demandDays"], max(rules["minimumDemandDays"], known))
        p["per_day"] = floor(max(0, p["sold"]) / days * 10 + 0.5) / 10
    return rows


def tomorrow(shop: Shop) -> list[dict]:
    """What tomorrow usually brings, and its busiest hour."""
    first, day = shop.forecast["days"][0], shop.today + timedelta(days=1)
    if first["expected"] is None:
        return []
    same = [day - timedelta(weeks=i) for i in range(1, shop.rules["forecastWeeks"] + 1)]
    busy = shop.read("SELECT local_hour AS hour FROM sales WHERE local_date=ANY(%s) GROUP BY 1 ORDER BY SUM(total) DESC LIMIT 1", same)
    off = shop.forecast["off"]
    close = f" Lately this has been about {off}% out." if off is not None else ""
    return [tip("info", f"Expect about {money(first['expected'], shop.settings)} tomorrow", f"That is the average of your last {first['from']} {DAYS[day.weekday()]}s. The busiest hour is usually {busy[0]['hour']}:00.{close} Holidays and weather are not included.", "reports")]


def stock(shop: Shop) -> list[dict]:
    """Running out, counts that cannot be right, money sitting on the shelf, and prices that barely pay."""
    out, rules, every = [], shop.rules, products(shop)
    soon = [p for p in every if p["per_day"] > 0 and p["stock"] > 0 and p["stock"] / p["per_day"] < p["lead_days"]]
    if soon:
        why = ". ".join(f"{p['name']}: {amount(p, p['stock'])} left, sells {amount(p, p['per_day'])} a day, {plural(p['lead_days'], 'day')} to deliver" for p in soon[:5])
        out.append(tip("act", f"{soon[0]['name'] if len(soon) == 1 else plural(len(soon), 'product')} will run out before a delivery can arrive", f"{why}.", "stock"))
    below = [p for p in every if p["stock"] < 0]
    if below:
        out.append(tip("act", f"Stock is below zero for {plural(len(below), 'product')}", f"Usually a delivery was not booked in: {names(below)}.", "stock"))
    still = [p for p in every if p["stock"] > 0 and p["cost"] > 0 and not p["sold"] and p["first_at"] < shop.ago(rules["deadStockDays"])]
    if still:
        tied = round(sum(p["stock"] * p["cost"] / (1000 if p["sold_by"] == "weight" else 1) for p in still))  # a weighed product costs so much a kilogram
        out.append(tip("info", f"{money(tied, shop.settings)} is tied up in stock that has not sold in {shop.settings['stock']['demandDays']} days", f"Consider an offer on {names(still)}.", "stock"))
    thin = [p for p in every if p["cost"] > 0 and (net := p["price"] / (1 + p["vat_rate"] / 100)) > 0 and (net - p["cost"]) / net < rules["thinMarginPercent"] / 100]
    if thin:
        out.append(tip("act", f"{plural(len(thin), 'product')} {'makes' if len(thin) == 1 else 'make'} less than {rules['thinMarginPercent']}% margin", f"Check the price or cost of {names(thin)}.", "stock"))
    return out


def scanning(shop: Shop) -> list[dict]:
    """A scanner that needs cleaning, and barcodes sold again and again without being on the system."""
    out, rules = [], shop.rules
    bad = shop.read("SELECT COUNT(*) AS n FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE s.kind='sale' AND l.manual_reason IN ('scanner','damaged') AND s.created_at>%s", shop.ago(7))[0]["n"]
    if bad >= rules["scannerFaults"]:
        out.append(tip("act", "The scanner may need attention", f"{bad} sales this week were typed in because it would not read. Clean the glass, then try the scanner test.", "setup"))
    for r in shop.read(
        """SELECT l.barcode, COUNT(*) AS n FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN manual_fixes f ON f.line_id=l.id
           WHERE l.barcode IS NOT NULL AND f.line_id IS NULL AND s.created_at>%s GROUP BY 1 HAVING COUNT(*)>=%s ORDER BY 2 DESC LIMIT 2""",
        shop.ago(30),
        rules["unknownBarcode"],
    ):
        out.append(tip("act", f"Add barcode {r['barcode']} as a product", f"It has been sold {r['n']} times without being on the system.", "fix"))
    return out


def stands_out(rows: list[dict], ratio: float) -> list[dict]:
    """People well above everyone else, and only when there is enough to compare fairly."""
    n, of = sum(r["n"] for r in rows), sum(r["of"] for r in rows)
    fair = [r for r in rows if r["n"] >= 5 and r["of"] >= 20 and of - r["of"] >= 20]
    return [r for r in fair if r["n"] / r["of"] > max(0.02, (n - r["n"]) / max(1, of - r["of"]) * ratio)]


def people(shop: Shop) -> list[dict]:
    """Refunds and drawer openings far above the usual rate. A reason to ask, not a finding."""
    since, ratio = shop.ago(30), shop.rules["peopleRatio"]
    refunds = shop.read("SELECT u.name, COUNT(*) FILTER (WHERE s.kind='refund') AS n, COUNT(*) FILTER (WHERE s.kind='sale') AS of FROM sales s JOIN users u ON u.id=s.user_id WHERE s.created_at>%s GROUP BY u.id, u.name", since)
    drawer = shop.read("SELECT u.name, (SELECT COUNT(*) FROM drawer_events d WHERE d.user_id=u.id AND d.kind='no_sale' AND d.at>%s) AS n, COUNT(*) AS of FROM sales s JOIN users u ON u.id=s.user_id WHERE s.created_at>%s GROUP BY u.id, u.name", since, since)
    return [tip("look", f"More refunds than usual on {r['name']}’s shifts", f"{r['n']} refunds in {r['of']} sales over 30 days, over {ratio:g} times the rate of others. There may be a simple reason, so ask.", "log") for r in stands_out(refunds, ratio)] + [
        tip("look", f"The drawer is opened without a sale more often on {r['name']}’s shifts", f"{r['n']} times in 30 days. It may just be a busy till for giving change.", "log") for r in stands_out(drawer, ratio)]


def drawers(shop: Shop) -> list[dict]:
    """Drawers that keep coming up short."""
    short = shop.read("SELECT COUNT(*) AS n, COALESCE(SUM(expected-counted),0)::int AS total FROM shifts WHERE closed_at>%s AND counted<expected", shop.ago(14))[0]
    if short["n"] < shop.rules["shortDrawers"]:
        return []
    return [tip("look", f"Drawers have been short {short['n']} times in two weeks", f"The total is {money(short['total'], shop.settings)}. Check change-giving and safe drops.", "log")]


# To add a new kind of advice, write a function like the ones above and put it in this list.
CHECKS = [tomorrow, stock, scanning, people, drawers]


def all_tips(shop: Shop) -> list[dict]:
    """Up to a handful of tips, most urgent first."""
    found = [t for check in CHECKS for t in check(shop)]
    return sorted(found, key=lambda t: ORDER[t["level"]])[: shop.rules["show"]]
