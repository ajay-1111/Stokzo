"""The sums behind the week ahead."""
from datetime import date, timedelta

from advice import forecast, settings
from advice.tips import money, plural, stands_out

RULES = settings.load({})["insights"]
TODAY = date(2026, 9, 16)  # a Wednesday, well away from Christmas


def steady(days: int, taking=lambda d: 1000 + 100 * d.weekday()) -> dict:
    """A shop that takes the same every week."""
    return {(d := TODAY - timedelta(days=i)): taking(d) for i in range(1, days + 1)}


def test_a_steady_shop_is_guessed_exactly():
    """The same every week means the guess is right, the range is tight, and the error is nothing."""
    ahead = forecast.week_ahead(steady(60), TODAY, RULES)
    assert [d["date"] for d in ahead["days"]] == [(TODAY + timedelta(days=i)).isoformat() for i in range(1, 8)]
    assert ahead["days"][0] == {"date": "2026-09-17", "expected": 1300, "low": 1300, "high": 1300, "from": 4, "quiet": False}
    assert ahead["off"] == 0


def test_the_average_and_the_range():
    """Four different Thursdays give their average, lowest and highest."""
    sold = {TODAY + timedelta(days=1, weeks=-i): t for i, t in enumerate((1000, 2000, 3000, 4001), 1)}
    assert forecast.guess(sold, TODAY + timedelta(days=1), RULES) == {"date": "2026-09-17", "expected": 2500, "low": 1000, "high": 4001, "from": 4, "quiet": False}


def test_no_guess_from_too_little():
    """A new shop is told nothing instead of something wrong."""
    ahead = forecast.week_ahead(steady(14), TODAY, RULES)
    assert all(d["expected"] is None for d in ahead["days"]) and ahead["off"] is None
    assert forecast.week_ahead({}, TODAY, RULES)["days"][6]["from"] == 0


def test_no_ordinary_guess_around_christmas():
    """Christmas and New Year are never guessed from ordinary weeks."""
    sold = {date(2026, 12, 20) - timedelta(days=i): 1000 for i in range(60)}
    said = {d["date"]: d["expected"] for d in forecast.week_ahead(sold, date(2026, 12, 20), RULES)["days"]}
    assert [d["date"][-2:] for d in forecast.week_ahead(sold, date(2026, 12, 20), RULES)["days"] if d["quiet"]] == ["24", "25", "26"]
    assert said["2026-12-24"] is said["2026-12-25"] is said["2026-12-26"] is None and said["2026-12-23"] == 1000


def test_the_error_is_honest():
    """A shop that suddenly doubles is reported as a poor guess."""
    sold = steady(60)
    for d in sold:
        if d > TODAY - timedelta(days=7):
            sold[d] *= 2
    assert 20 <= forecast.week_ahead(sold, TODAY, RULES)["off"] <= 40


def test_words_and_fairness():
    """Money, plurals, and only comparing people when there is enough to compare."""
    config = settings.load({})
    assert (money(450, config), money(-5, config), plural(1, "day"), plural(3, "day")) == ("£4.50", "-£0.05", "1 day", "3 days")
    usual, high = {"name": "A", "n": 1, "of": 100}, {"name": "B", "n": 12, "of": 100}
    assert stands_out([usual, high], 3) == [high]
    assert stands_out([high], 3) == [] and stands_out([usual, {"name": "C", "n": 4, "of": 10}], 3) == []


def test_settings_are_the_same_as_the_servers(tmp_path):
    """A change in the shop's own file or in the environment reaches this service too."""
    own = tmp_path / "own.json"
    own.write_text('{"insights":{"show":3,"peopleRatio":5}}')
    s = settings.load({"CONFIG_FILE": str(own), "STOKZO__insights__show": "2", "STOKZO__app__title": "My shop"})
    assert (s["insights"]["show"], s["insights"]["peopleRatio"], s["insights"]["forecastWeeks"], s["app"]["title"]) == (2, 5, 4, "My shop")
