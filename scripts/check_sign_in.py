"""Open the sign-in page in the installed Chrome, then in a temporary copy, without signing in."""
import logging
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from get_token import _ask, _chrome  # noqa: E402

logging.basicConfig(level=logging.INFO)

# A new copy sometimes starts on a blank page, so try a few.
for download in (False, True, True, True):
    started = time.monotonic()
    with _chrome(download, lambda: None) as driver:
        page = _ask(driver)
        while page != {"signedIn": False} and time.monotonic() - started < 120:
            time.sleep(0.5)  # Still loading.
            page = _ask(driver)
        name = "Temporary" if download else "Installed"
        print(f"{name} Chrome {driver.capabilities['browserVersion']} opened after "
              f"{time.monotonic() - started:.0f}s: {page}", flush=True)
        if page != {"signedIn": False}:
            sys.exit(f"Expected Discord's sign-in page, not {driver.current_url}")
left = list(Path(tempfile.gettempdir()).glob("mutuals-chrome-*"))
if left:
    sys.exit(f"The temporary copy is still here: {left}")
print("Temporary copies deleted")
