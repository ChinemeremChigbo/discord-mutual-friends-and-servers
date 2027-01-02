"""One cancellable desktop operation. Only completed results cross the bridge."""
import json
import logging
import time
from concurrent.futures import CancelledError
from contextlib import contextmanager
from threading import Event, Lock, Thread

from account_collection import (ChromeMissing, TokenNeeded, TokenRefused, account_servers, saved_token,
                                scan_account)


class Collection:
    def __init__(self, max_bytes):
        self._max_bytes = max_bytes
        self._lock = Lock()
        self._job = 0
        self._stop = Event()
        self._thread = None
        self._status = {"state": "idle"}
        self._changed = 0.0
        # Remembered until the app quits, so scanning again needs no new sign-in. It stays here:
        # it is never saved, and never returns to the web page.
        self._account_token = None

    def connect_account(self, token, sign_in, download=False):
        token = token.strip() or saved_token()
        if not token and not sign_in:
            raise ValueError("Enter your token or sign in with Chrome.")

        def work(progress, check_cancel):
            if sign_in:
                from get_token import sign_in_with

                key, servers = sign_in_with(
                    lambda key: account_servers(key, check_cancel), check_cancel, bool(download))
            else:
                key, servers = token, account_servers(token, check_cancel)
            with self._lock:  # Forgetting the account also stops this, so it can't come back.
                check_cancel()
                self._account_token = key
            return dict(state="ready", servers=servers)

        return self._begin(work)

    def signed_in(self):
        return self._account_token is not None

    def reconnect_account(self):
        """List the servers again with the remembered sign-in."""
        token = self._remembered()

        def work(progress, check_cancel):
            with self._refusal_forgets(token):
                return dict(state="ready", servers=account_servers(token, check_cancel))

        return self._begin(work)

    def forget_account(self):
        self.cancel(self._job)
        with self._lock:
            self._account_token = None

    def _remembered(self):
        token = self._account_token
        if not token:
            raise ValueError("Connect your account first.")
        return token

    @contextmanager
    def _refusal_forgets(self, token):
        """Forget a sign-in that Discord no longer accepts. Other problems, like being offline, keep it."""
        try:
            yield
        except TokenRefused as exc:
            with self._lock:
                if self._account_token == token:
                    self._account_token = None
            raise TokenRefused("Discord ended your session. Check your email and Discord for a security "
                               "notice, then sign in again.") from exc

    def scan_account(self, options, folder):
        token = self._remembered()

        def work(progress, check_cancel):
            with self._refusal_forgets(token):
                info, pictures, message, clean = scan_account(token, options, folder, progress,
                                                              check_cancel)
            return dict(state="complete", body=self._body(info), pictures=pictures, message=message,
                        clean=clean)

        return self._begin(work)

    def _body(self, info):
        body = json.dumps(info, ensure_ascii=False, separators=(",", ":"))
        if len(body.encode()) > self._max_bytes:
            raise ValueError("Results exceed 32 MB. Choose fewer servers and try again.")
        return body

    def _begin(self, work):
        with self._lock:
            if self._status["state"] == "running":
                raise ValueError("A collection is already running.")
            self._job += 1
            self._stop = Event()
            self._status, self._changed = {"state": "running"}, time.monotonic()
            self._thread = Thread(target=self._run, args=(work, self._stop), daemon=True)
            self._thread.start()
            return self._job

    def cancel(self, job):
        with self._lock:
            if job == self._job:
                self._stop.set()
                self._status = {"state": "cancelled"}

    def shutdown(self):
        """The main window closed. Stop, and give Chrome time to close if it's open for sign-in."""
        self.cancel(self._job)
        if self._thread:
            self._thread.join(15)

    def poll(self, job):
        with self._lock:
            if job != self._job:
                return {"state": "cancelled"}
            status = self._status
            if status["state"] != "running":
                self._status = {"state": "idle"}
                return status
            # The page moves the progress bar and counts down pauses between updates.
            return {**status, "age": time.monotonic() - self._changed}

    def _run(self, work, stop):
        def check_cancel():
            if stop.is_set():
                raise CancelledError()

        def publish(status):
            with self._lock:
                if not stop.is_set():
                    self._status, self._changed = status, time.monotonic()

        def progress(server, done, total, members, **details):
            check_cancel()
            publish(dict(state="running", server=server, done=done, total=total, members=members,
                         **details))

        try:
            check_cancel()
            status = work(progress, check_cancel)
            check_cancel()
            publish(status)
        except CancelledError:
            return
        except ValueError as exc:
            publish(dict(state="error", message=str(exc), token=isinstance(exc, TokenNeeded),
                         download=isinstance(exc, ChromeMissing)))
        except ImportError:
            publish(dict(state="error", message="Install the packages in requirements.txt, then restart Mutuals."))
        except OSError:
            publish(dict(state="error", message="Could not reach Discord. Check your connection and retry."))
        except Exception:
            logging.exception("Collection failed")
            publish(dict(state="error", message="Collection failed. Check your settings and retry."))
