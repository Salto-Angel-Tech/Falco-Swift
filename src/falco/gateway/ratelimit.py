"""Per-token rate limiting: an in-memory token bucket per API token.

Each bucket holds up to ``per_minute`` requests and refills at ``per_minute / 60`` per
second, so a client may burst to the limit and then sustain it. The buckets live in the
process: behind several `falco serve` workers each worker limits on its own.
"""

import os
import threading
import time
from collections.abc import Callable

from falco.gateway.domain import RateLimited

RATE_ENV = "FALCO_GATEWAY_RATE_LIMIT"
DEFAULT_PER_MINUTE = 60
MAX_BUCKETS = 10_000


class RateLimiter:
    def __init__(
        self, per_minute: int = DEFAULT_PER_MINUTE, clock: Callable[[], float] = time.monotonic
    ):
        if per_minute < 1:
            raise ValueError("per_minute must be at least 1")
        self.per_minute = per_minute
        self.clock = clock
        self._buckets: dict[str, tuple[float, float]] = {}  # key -> (tokens, last refill)
        self._lock = threading.Lock()

    @classmethod
    def from_env(cls) -> "RateLimiter":
        raw = os.environ.get(RATE_ENV)
        if raw is None:
            return cls()
        try:
            value = int(raw)
        except ValueError:
            value = 0
        if value < 1:
            raise ValueError(f"{RATE_ENV} must be a positive integer, got {raw!r}")
        return cls(per_minute=value)

    def check(self, key: str) -> None:
        """Spend one request of key's bucket, or raise RateLimited with the wait time."""
        rate = self.per_minute / 60.0
        with self._lock:
            now = self.clock()
            tokens, last = self._buckets.get(key, (float(self.per_minute), now))
            tokens = min(float(self.per_minute), tokens + (now - last) * rate)
            if tokens < 1.0:
                self._buckets[key] = (tokens, now)
                raise RateLimited(retry_after=(1.0 - tokens) / rate)
            if key not in self._buckets and len(self._buckets) >= MAX_BUCKETS:
                self._prune(now, rate)
            self._buckets[key] = (tokens - 1.0, now)

    def _prune(self, now: float, rate: float) -> None:
        """Forget buckets that have refilled completely: they behave like new ones."""
        full = [
            key
            for key, (tokens, last) in self._buckets.items()
            if tokens + (now - last) * rate >= self.per_minute
        ]
        for key in full:
            del self._buckets[key]
