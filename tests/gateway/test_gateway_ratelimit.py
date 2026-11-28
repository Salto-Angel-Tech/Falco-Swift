"""The per-token token bucket."""

import pytest

from falco.gateway.domain import RateLimited
from falco.gateway.ratelimit import RateLimiter


class Ticker:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


def test_a_full_bucket_allows_a_burst_up_to_the_rate():
    limiter = RateLimiter(per_minute=3, clock=Ticker())

    for _ in range(3):
        limiter.check("t1")
    with pytest.raises(RateLimited) as caught:
        limiter.check("t1")

    assert caught.value.retry_after == pytest.approx(20.0)


def test_the_bucket_refills_over_time():
    ticker = Ticker()
    limiter = RateLimiter(per_minute=60, clock=ticker)
    for _ in range(60):
        limiter.check("t1")

    ticker.t = 1.0  # one more token per second
    limiter.check("t1")
    with pytest.raises(RateLimited):
        limiter.check("t1")


def test_each_token_has_its_own_bucket():
    limiter = RateLimiter(per_minute=1, clock=Ticker())

    limiter.check("a")
    limiter.check("b")
    with pytest.raises(RateLimited):
        limiter.check("a")


def test_the_rate_comes_from_the_environment(monkeypatch):
    monkeypatch.setenv("FALCO_GATEWAY_RATE_LIMIT", "5")

    assert RateLimiter.from_env().per_minute == 5


def test_the_default_rate_is_sixty_per_minute(monkeypatch):
    monkeypatch.delenv("FALCO_GATEWAY_RATE_LIMIT", raising=False)

    assert RateLimiter.from_env().per_minute == 60


def test_the_wait_is_whole_seconds_rounded_up_in_message_and_header():
    error = RateLimited(retry_after=1.2)

    assert error.seconds == 2
    assert str(error) == "rate limit exceeded: retry in 2 s"
