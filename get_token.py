"""Sign in on Discord's own page in Chrome and read the account's token.

It has to be Chrome: the Discord library also presents itself as Chrome, and Discord ends a session
within seconds if it starts in another browser. Edge and a Mac's built-in web view both failed. Chrome
runs with a temporary profile, deleted when it closes. The password goes only to Discord's page.
"""
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager, suppress

from account_collection import ChromeMissing, TokenNeeded, TokenRefused

LOGIN_URL = "https://discord.com/login"

# Discord's page has several webpack runtimes and each one calls back, so gather the modules of all
# of them. Some modules answer to any name, so accept only a value that looks like a token.
READ_TOKEN = r"""return (function () {
  if (location.origin !== "https://discord.com") return {};
  const answer = { signedIn: location.pathname.startsWith("/channels/") };
  const modules = [];
  try {
    webpackChunkdiscord_app.push([[Symbol()], {}, (runtime) => {
      for (const id in runtime.c) modules.push(runtime.c[id]);
    }]);
  } catch { return answer; }
  for (const module of modules) {
    try {
      for (const item of Object.values(module.exports)) {
        try {
          const value = item.getToken();
          if (typeof value === "string" && /^(mfa\.[\w-]{20,}|[\w-]{18,}\.[\w-]{5,}\.[\w-]{25,})$/.test(value))
            return { ...answer, token: value };
        } catch {}
      }
    } catch {}
  }
  return answer;
})()"""


def _quiet():
    # Without this, Windows shows a console window for each program.
    return 0x08000000 if sys.platform == "win32" else 0


def _download(folder, check_cancel):
    """Put the current Chrome and its driver in a folder and return their paths."""
    from selenium.webdriver.common.selenium_manager import SeleniumManager

    # Selenium's own downloader. Running it here, not through Selenium, lets Cancel stop it.
    find = getattr(SeleniumManager, "_get_binary", None) or SeleniumManager.get_binary
    # _open forbids downloads for the whole process, but the user has agreed to this one.
    env = {**os.environ, "SE_AVOID_STATS": "true"}
    env.pop("SE_AVOID_BROWSER_DOWNLOAD", None)
    process = subprocess.Popen(
        [str(find()), "--browser", "chrome", "--force-browser-download", "--cache-path", folder,
         "--output", "json"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=_quiet(),
        env=env,
    )
    try:
        while process.poll() is None:
            check_cancel()
            time.sleep(0.25)
        result = json.loads(process.stdout.read())["result"]
        if process.returncode or not result["browser_path"]:
            raise ValueError
        return result["browser_path"], result["driver_path"]
    except (ValueError, KeyError) as exc:
        raise ValueError("Could not download Chrome. Check your network and disk space, then retry.") from exc
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()
        process.stdout.close()


def _open(browser=None, driver_path=None):
    from selenium.common.exceptions import WebDriverException
    from selenium.webdriver.chrome.options import Options
    from selenium.webdriver.chrome.service import Service
    from selenium.webdriver.chrome.webdriver import WebDriver

    # Selenium finds Chrome and its driver. Without Chrome it would download one unasked, so tell it not to.
    os.environ["SE_AVOID_BROWSER_DOWNLOAD"] = "true"
    os.environ.setdefault("SE_AVOID_STATS", "true")
    options = Options()
    if browser:
        options.binary_location = browser
    try:
        driver = WebDriver(options=options, service=Service(driver_path, popen_kw={"creation_flags": _quiet()}))
    except WebDriverException as exc:
        if browser:
            raise TokenNeeded("The downloaded Chrome could not open. Paste a token instead.") from exc
        raise ChromeMissing("Could not open Chrome. Install or update it, or use a token.") from exc
    try:
        driver.set_script_timeout(5)
        # A new copy of Chrome sometimes drops the first request and stays on its blank page.
        for attempt in range(5):
            driver.get(LOGIN_URL)
            if not driver.current_url.startswith("data:"):
                return driver
            logging.info("Chrome stayed on a blank page. Trying again (%s).", attempt + 1)
            time.sleep(1)
        raise WebDriverException("Chrome stayed on a blank page")
    except WebDriverException as exc:
        _close(driver)
        raise ValueError("Could not open Discord in Chrome. Check your network and retry.") from exc


@contextmanager
def _chrome(download, check_cancel):
    """Chrome on Discord's sign-in page. A downloaded copy is deleted afterwards."""
    folder = tempfile.mkdtemp(prefix="mutuals-chrome-") if download else None
    driver = None
    try:
        driver = _open(*_download(folder, check_cancel)) if download else _open()
        yield driver
    finally:
        if driver:
            _close(driver)
        # Windows may hold on to the files for a moment after Chrome closes.
        for _ in range(10):
            if not folder or not os.path.exists(folder):
                break
            shutil.rmtree(folder, ignore_errors=True)
            time.sleep(0.2)


def _close(driver):
    # Chrome may already be gone.
    with suppress(Exception):
        driver.quit()


def _ask(driver):
    """What the page answers, {} while it can't, or None once its window is closed."""
    from selenium.common.exceptions import NoSuchWindowException, WebDriverException

    try:
        return driver.execute_script(READ_TOKEN) or {}
    except NoSuchWindowException:
        return None
    except WebDriverException:
        # Either the page is loading or Chrome has quit.
        with suppress(WebDriverException):
            if driver.window_handles:
                return {}
        return None


def _settled_token(driver, check_cancel, attempts=20, hold=3):
    """Wait for the account's token, and until it has stopped changing.

    Discord can replace a new token while its page finishes signing in, which cancels the first.
    """
    token = None
    since = 0.0
    while attempts:
        check_cancel()
        time.sleep(0.5)
        page = _ask(driver)
        if page is None:
            raise ValueError("Chrome closed before sign-in finished. Try again.")
        if page.get("token") != token:
            token, since = page.get("token"), time.monotonic()
        # Outside a channel the page may still be loading, so give it longer.
        if token and time.monotonic() - since >= (hold if page.get("signedIn") else 3 * hold):
            return token
        attempts -= bool(page.get("signedIn") and not token)
    raise TokenNeeded("Signed in, but could not read the token. Paste it instead.")


def sign_in_with(use, check_cancel=lambda: None, download=False):
    """Sign in and return (token, use(token)). Chrome stays open until Discord has accepted the token."""
    with _chrome(download, check_cancel) as driver:
        token = _settled_token(driver, check_cancel)
        try:
            return token, use(token)
        except TokenRefused:
            latest = _settled_token(driver, check_cancel)
            if latest == token:
                raise
            return latest, use(latest)


def get_token():
    """Sign in for main.py --get_token."""
    def sign_in(download=False):
        return sign_in_with(lambda token: None, download=download)[0]

    try:
        try:
            return sign_in()
        except ChromeMissing:
            answer = input("Could not open Chrome. Download a temporary copy (about 220 MB)? [y/N] ")
            if answer.strip().lower() not in ("y", "yes"):
                raise
            return sign_in(download=True)
    except ValueError as error:
        raise SystemExit(str(error)) from error
