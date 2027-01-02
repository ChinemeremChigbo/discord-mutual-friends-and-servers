import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { Dialog, errorMessage, quantity } from "./ui";
import type {
  CollectionOptions,
  CollectionStatus,
  Desktop,
  Loading,
  Server,
} from "./storage";
import {
  BATCH,
  LONG,
  activity,
  duration,
  estimate,
  fill,
  leftLabel,
  people,
  timeLeft,
} from "./estimate";
import tokenPicture from "./token.png";
import "./collect.css";

type Complete = Extract<CollectionStatus, { state: "complete" }>;
const steps = ["Connect", "Servers"];

type Props = {
  api: Desktop;
  options: CollectionOptions;
  /** Note whether the app has a sign-in it can use again. */
  remember: (signedIn: boolean) => void;
  problem?: string;
  /** Set when there are no results yet. Setup then stays open until there are. */
  openSaved?: () => void;
  close: () => void;
  /** Names of the servers in the open results, ticked to start with. */
  scanned: string[];
  complete: (result: Complete) => void;
};

export default function Collect({
  api,
  options,
  remember,
  problem,
  openSaved,
  scanned,
  close,
  complete,
}: Props) {
  const { savedToken, signedIn, output } = options;
  /** Read at most this many members of each server. */
  const [limit, setLimit] = useState<number>();
  const [stopping, setStopping] = useState(false);
  const [step, setStep] = useState(0);
  // "download" means Chrome is missing, so signing in gets a temporary copy if the user agrees.
  const [way, setWay] = useState<"chrome" | "download" | "token">("chrome");
  const [token, setToken] = useState("");
  const [servers, setServers] = useState<Server[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState<Loading | undefined>(
    signedIn ? { state: "running" } : undefined,
  );
  const [bar, setBar] = useState(0);
  const active = useRef<{ job?: number } | null>(null);
  const submit = useRef<HTMLButtonElement>(null);
  // Enter signs in straight away. The outline waits until someone uses the keyboard.
  useEffect(
    () => submit.current?.focus({ focusVisible: false } as FocusOptions),
    [],
  );
  // With a remembered sign-in, setup starts at choosing servers.
  useEffect(() => {
    if (signedIn) void run();
  }, []);
  useEffect(() => {
    if (problem) setError(problem);
  }, [problem]);
  const visible = servers.filter((s) =>
    s.name.toLowerCase().includes(search.toLowerCase()),
  );
  const scanning = step === 1 && !!loading;
  const signingIn = step === 0 && !signedIn && way !== "token";
  const chosen = servers.filter((s) => selected.includes(s.id));
  const full = estimate(chosen);
  const scan = estimate(chosen, limit);
  const limited = !!limit && (scan.members < full.members || !!full.unknown);

  function begin() {
    if (step === 1)
      return api.scan_account({ servers: selected, maxMembers: limit ?? null });
    if (signedIn) return api.reconnect_account();
    return api.connect_account(token.trim(), signingIn, way === "download");
  }

  function go(next: number) {
    setError("");
    setStep(next);
  }

  async function changeAccount() {
    try {
      await api.forget_account();
    } catch (e) {
      return setError(errorMessage(e));
    }
    remember(false);
    setServers([]);
    setSelected([]);
    go(0);
  }

  async function run() {
    if (active.current) return;
    setError("");
    if (step === 0 && !signedIn && !signingIn && !savedToken && !token.trim())
      return setError("Enter your token or sign in to Discord.");
    const request: { job?: number } = {};
    active.current = request;
    const started = performance.now();
    setBar(0);
    try {
      const starting = begin();
      setLoading({ state: "running" });
      request.job = await starting;
      if (active.current !== request)
        return void api.cancel_collection(request.job);
      while (active.current === request) {
        const status = await api.collection_status(request.job);
        if (active.current !== request) return;
        if (status.state === "running") {
          setLoading(status);
          if (status.total) {
            const elapsed = (performance.now() - started) / 1000;
            const left = timeLeft(status, chosen, limit);
            setBar((previous) => fill(previous, elapsed, left));
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        if (status.state === "error") {
          if (status.download) setWay("download");
          else setError(status.message);
          if (signingIn && status.token) setWay("token");
          else if (status.token) {
            // Discord ended the session, so the earlier sign-in is no use any more.
            remember(false);
            setServers([]);
            setStep(0);
          }
        }
        if (status.state === "ready") {
          setServers(status.servers);
          setToken("");
          remember(true);
          const kept = status.servers.filter((s) =>
            selected.length
              ? selected.includes(s.id)
              : // Servers sharing a name are saved with their ID.
                scanned.includes(s.name) ||
                scanned.includes(`${s.name} (${s.id})`),
          );
          setSelected(kept.map((s) => s.id));
          setSearch("");
          go(1);
        }
        if (status.state === "complete") complete(status);
        return;
      }
    } catch (e) {
      if (active.current === request) {
        if (request.job) void api.cancel_collection(request.job);
        setError(errorMessage(e));
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        setLoading(undefined);
        setStopping(false);
      }
    }
  }

  function dismiss() {
    const current = active.current;
    if (!current) return close();
    // A scan can run for hours, so a stray Escape or click must not discard it.
    if (scanning && !stopping) return setStopping(true);
    setStopping(false);
    active.current = null;
    if (current.job) void api.cancel_collection(current.job);
    if (step === 0 && signedIn && !openSaved) return close();
    setLoading(undefined);
    setError(
      openSaved
        ? "Cancelled. Nothing was saved."
        : "Cancelled. Your previous results are unchanged.",
    );
  }

  return (
    <Dialog
      title={openSaved ? "Set up Mutuals" : "Scan your servers"}
      close={openSaved && !loading ? undefined : dismiss}
    >
      <div className="collect">
        <ol>
          {steps.map((label, i) => (
            <li key={label}>
              <button
                type="button"
                aria-current={step === i ? "step" : undefined}
                disabled={!!loading || (i > 0 && !servers.length)}
                title={i > 0 && !servers.length ? "Connect first" : undefined}
                onClick={() => step !== i && go(i)}
              >
                <span>{i < step ? <Check size={13} /> : i + 1}</span>
                {label}
              </button>
            </li>
          ))}
        </ol>
        {loading ? (
          <div className="collection-progress" role="status">
            <LoaderCircle size={32} />
            <h3>
              {signingIn
                ? way === "download"
                  ? "Downloading Chrome…"
                  : "Sign in with Chrome"
                : step === 0
                  ? "Finding your servers…"
                  : loading.server
                    ? "Reading " + loading.server
                    : "Starting scan…"}
            </h3>
            {loading.total ? (
              <>
                <progress aria-label="Scan progress" value={bar} />
                {/* These change every second, so screen readers shouldn't announce them. */}
                <div aria-live="off">
                  <strong>{leftLabel(timeLeft(loading, chosen, limit))}</strong>
                  <p>{activity(loading)}</p>
                </div>
              </>
            ) : (
              <p>
                {signingIn
                  ? way === "download"
                    ? "This can take a few minutes. When Chrome opens, sign in to Discord there."
                    : "Chrome opens in a moment. Sign in to Discord there. It closes when you’re done."
                  : "Waiting for Discord to respond."}
              </p>
            )}
            {stopping ? (
              <div role="alert">
                <p>Stop this scan? Members read so far will be discarded.</p>
                <div className="collect-actions">
                  <button
                    className="outline"
                    onClick={() => setStopping(false)}
                  >
                    Keep scanning
                  </button>
                  <button className="primary" onClick={dismiss}>
                    Stop scan
                  </button>
                </div>
              </div>
            ) : (
              <button className="outline" onClick={dismiss}>
                Cancel
              </button>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
          >
            <h3>{step ? "Choose servers" : "Connect your account"}</h3>
            {step === 0 && signedIn && (
              <p>
                You’re signed in to Discord. Mutuals remembers this until you
                quit.
              </p>
            )}
            {step === 0 && !signedIn && (
              <>
                <p>
                  Reads your friends, mutual friends and mutual servers directly
                  from Discord.
                  {signingIn &&
                    " You sign in on Discord’s own page, in a new Chrome window."}
                </p>
                {way === "token" && (
                  <>
                    <label>
                      Discord token {savedToken && "(optional)"}
                      <input
                        autoFocus
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={token}
                        placeholder={
                          savedToken
                            ? "Use TOKEN from .env"
                            : "Paste your token"
                        }
                        onChange={(e) => setToken(e.target.value)}
                      />
                    </label>
                    <details>
                      <summary>How do I find my token?</summary>
                      <ol>
                        <li>
                          Open{" "}
                          <a
                            href="https://discord.com/app"
                            target="_blank"
                            rel="noreferrer"
                          >
                            discord.com/app
                          </a>{" "}
                          in a browser and sign in.
                        </li>
                        <li>
                          Press <kbd>⌘ ⌥ I</kbd> on a Mac or{" "}
                          <kbd>Ctrl Shift I</kbd> on Windows, then choose{" "}
                          <b>Network</b>.
                        </li>
                        <li>
                          Type <b>api</b> in the filter, then click any channel
                          in Discord.
                        </li>
                        <li>
                          Select a request. Under <b>Request headers</b>, copy
                          the value of <b>Authorization</b>. If it isn’t there,
                          try another request.
                        </li>
                      </ol>
                      <img
                        src={tokenPicture}
                        alt="Chrome’s Network panel, filtered by api, with the Authorization header of a selected request marked"
                      />
                      <p>
                        In Safari, first turn on the features for web developers
                        under Settings, Advanced. Anyone with this token can use
                        your account, so never share it.
                      </p>
                    </details>
                  </>
                )}
                {way === "download" && (
                  <p role="alert">
                    <b>Chrome couldn’t open on this computer.</b> Mutuals can
                    download a temporary copy from Google, about 220 MB, and
                    delete it after you sign in.
                  </p>
                )}
                <p className="collect-note">
                  Discord doesn’t allow automated user accounts and may suspend
                  yours. Your {signingIn ? "sign-in" : "token"} stays in memory
                  until you quit Mutuals, and is sent only to Discord.
                </p>
              </>
            )}
            {step === 1 && (
              <>
                <p>Mutual servers cover every server you’re in.</p>
                <input
                  aria-label="Find a server"
                  type="search"
                  placeholder="Search by name"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="guilds">
                  {visible.map((s) => (
                    <label key={s.id} title={"Server ID " + s.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(s.id)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? [...selected, s.id]
                              : selected.filter((id) => id !== s.id),
                          )
                        }
                      />
                      <span>
                        {s.name}
                        {servers.some(
                          (other) => other !== s && other.name === s.name,
                        ) && <small>{s.id}</small>}
                      </span>
                      <small className="size">
                        {s.members === null
                          ? "size unknown"
                          : people(s.members)}
                      </small>
                    </label>
                  ))}
                  {!visible.length && <p>No matching servers.</p>}
                </div>
                <div className="heading">
                  <small>
                    {quantity(selected.length, "server")} selected
                    {!!full.members &&
                      (full.unknown ? " · at least " : " · ") +
                        people(full.members)}
                  </small>
                  <button
                    type="button"
                    className="text"
                    onClick={() =>
                      setSelected(
                        selected.length ? [] : servers.map((s) => s.id),
                      )
                    }
                  >
                    {selected.length ? "Clear" : "Select all"}
                  </button>
                </div>
                <div aria-live="polite">
                  {(limited || scan.seconds > LONG) && (
                    <p className="collect-note scan-note">
                      {limited
                        ? `Limited to ${quantity(limit!, "member")} per server. Takes about ${duration(scan.seconds)}.`
                        : `This takes about ${duration(scan.seconds)}.`}
                      <button
                        type="button"
                        className="text"
                        onClick={() => setLimit(limited ? undefined : BATCH)}
                      >
                        {limited
                          ? "Remove limit"
                          : `Limit to ${BATCH} members per server`}
                      </button>
                    </p>
                  )}
                </div>
                <small>
                  Saves to {output}, replacing earlier results. Keep Mutuals
                  open while it scans. It can take longer if Discord slows it
                  down.
                </small>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="collect-actions">
              <button
                type="button"
                className="outline"
                onClick={() => (step ? go(0) : (openSaved ?? close)())}
              >
                {step ? "Back" : openSaved ? "Open saved results" : "Cancel"}
              </button>
              <div className="collect-next">
                <button
                  ref={submit}
                  type="submit"
                  className="primary"
                  disabled={step === 1 && !selected.length}
                >
                  {step === 1
                    ? "Start scan"
                    : signedIn
                      ? error
                        ? "Try again"
                        : "Continue"
                      : {
                          token: "Connect",
                          download: "Download Chrome",
                          chrome: "Sign in with Chrome",
                        }[way]}
                  <ArrowRight />
                </button>
                {signedIn && (
                  <button
                    type="button"
                    className="text"
                    onClick={changeAccount}
                  >
                    Use another account
                  </button>
                )}
                {step === 0 && !signedIn && (
                  <button
                    type="button"
                    className="text"
                    onClick={() => {
                      setError("");
                      setWay(way === "token" ? "chrome" : "token");
                    }}
                  >
                    {way === "token"
                      ? "Sign in with Chrome instead"
                      : "Use a token instead"}
                  </button>
                )}
              </div>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
