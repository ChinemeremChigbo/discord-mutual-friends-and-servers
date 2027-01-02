"""How fast to ask Discord for profiles. Starts at the usual delay and only ever slows down from it."""
import logging
from collections import deque
from contextlib import suppress

# How the Discord library reports that Discord asked it to wait. It waits and retries by itself.
LIMITED = "We are being rate limited. %s %s responded with 429. Retrying in"

# Seconds between members, and a long pause after every batch. The estimate in estimate.ts matches these.
DELAY = 3
BATCH = 100
PAUSE = 300


class Pace:
    SLOWEST = 60
    # Speed up again, a step at a time, after this many requests without being asked to slow down.
    CLEAN = 50

    def __init__(self, delay, batch, pause):
        self.usual = self.delay = delay
        self.batch, self.pause = batch, pause
        self.asked = 0
        self.limits = 0
        self._clean = 0
        self._waited = 0.0
        self._took = deque(maxlen=20)

    def slow_down(self, seconds):
        """Discord asked for a wait of this many seconds."""
        self.limits += 1
        self._clean = 0
        self._waited += seconds
        self.delay = max(self.delay, min(max(2 * self.delay, 3), self.SLOWEST))

    def answered(self, seconds):
        """A request finished, this long after it was sent."""
        self.asked += 1
        # A wait that Discord asked for says nothing about how long the next member takes.
        self._took.append(max(0.0, seconds - self._waited))
        self._waited = 0.0
        self._clean += 1
        if self._clean >= self.CLEAN:
            self._clean = 0
            self.delay = max(self.usual, self.delay / 2)

    @property
    def pause_due(self):
        """Whether to take the long break before the next request."""
        return self.pause > 0 and self.batch > 0 and self.asked > 0 and self.asked % self.batch == 0

    @property
    def rate(self):
        """Seconds per member at the current speed, or None before the first."""
        return sum(self._took) / len(self._took) + self.delay if self._took else None


class LimitListener(logging.Handler):
    """Hears the library's rate limit warnings, the only place it mentions them."""

    def __init__(self, limited):
        super().__init__(logging.WARNING)
        self.limited = limited
        self.logger = logging.getLogger("discord.http")

    def __enter__(self):
        if not self.logger.isEnabledFor(logging.WARNING):
            self.logger.setLevel(logging.WARNING)
        self.logger.addHandler(self)
        return self

    def __exit__(self, *_):
        self.logger.removeHandler(self)

    def emit(self, record):
        if str(record.msg).startswith(LIMITED):
            # The library calls this in the middle of a request, so nothing here may break it.
            with suppress(Exception):
                self.limited(float(record.args[-1]))
