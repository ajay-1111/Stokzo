"""What the next days may bring. It is a plain average of the same weekday, so an owner can check it by hand."""
import re
from datetime import date, timedelta


def usual(sold: dict[date, int], day: date, weeks: int) -> list[int]:
    """What was taken on the same weekday in the weeks before a day."""
    return [sold[d] for i in range(1, weeks + 1) if (d := day - timedelta(weeks=i)) in sold]


def guess(sold: dict[date, int], day: date, rules: dict) -> dict:
    """The expected takings for one day, with the lowest and highest of the days it came from. None when there is too little to go on."""
    seen = usual(sold, day, rules["forecastWeeks"])
    quiet = bool(re.search(rules["quietDates"], day.isoformat()))  # no ordinary forecast around Christmas and New Year
    if quiet or len(seen) < rules["forecastNeeds"]:
        return {"date": day.isoformat(), "expected": None, "low": None, "high": None, "from": len(seen), "quiet": quiet}
    return {"date": day.isoformat(), "expected": round(sum(seen) / len(seen)), "low": min(seen), "high": max(seen), "from": len(seen), "quiet": False}


def how_close(sold: dict[date, int], today: date, rules: dict) -> int | None:
    """How far off, in percent, this way of guessing would have been over recent days. None when it cannot be tested yet."""
    misses = []
    for back in range(1, rules["forecastTestDays"] + 1):
        day = today - timedelta(days=back)
        said = guess(sold, day, rules)["expected"]
        if said is not None and sold.get(day):
            misses.append(abs(said - sold[day]) / sold[day])
    return round(100 * sum(misses) / len(misses)) if len(misses) >= rules["forecastTestDays"] / 2 else None


def week_ahead(sold: dict[date, int], today: date, rules: dict) -> dict:
    """The next days, starting tomorrow."""
    return {"days": [guess(sold, today + timedelta(days=i), rules) for i in range(1, rules["forecastDays"] + 1)], "off": how_close(sold, today, rules)}
