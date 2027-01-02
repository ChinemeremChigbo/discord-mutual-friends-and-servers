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
  PAUSE,
  REQUEST,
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
const steps = ["Connect", "Servers", "Options"];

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
  const [sleep, setSleep] = useState("3");
  const [timeout, setTimeoutValue] = useState("0");
  const [maxMembers, setMaxMembers] = useState("");
  const [channels, setChannels] = useState("");
  const [save, setSave] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [step, setStep] = useState(0);
  const [useToken, setUseToken] = useState(false);
  // Chrome is missing, so the next sign-in downloads a temporary copy if the user agrees.
  const [offer, setOffer] = useState(false);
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
  const visible = servers.filter(
    (s) =>
      s.name.toLowerCase().includes(search.toLowerCase()) || s.id === search,
  );
  const scanning = step === 2 && !!loading;
  // Why each step can't be opened yet, if it can't.
  const blocked = [
    undefined,
    servers.length ? undefined : "Connect first",
    selected.length ? undefined : "Choose a server first",
  ];
  const chosen = servers.filter((s) => selected.includes(s.id));
  const limit = Number(maxMembers) || undefined;
  const each = Number(sleep) + REQUEST;
  const full = estimate(chosen, each);
  const scan = estimate(chosen, each, limit);
  const pauses = scan.members > BATCH;
  const limited = !!limit && (scan.members < full.members || !!full.unknown);

  function begin(signIn: boolean) {
    if (step === 0 && signedIn) return api.reconnect_account();
    if (step === 0) return api.connect_account(token.trim(), signIn, offer);
    return api.scan_account({
      servers: selected,
      channels: channels
        .split(",")
        .map((c) => c.trim().replace(/^#/, ""))
        .filter(Boolean),
      sleep: Number(sleep),
      timeout: Number(timeout),
      maxMembers: maxMembers ? Number(maxMembers) : null,
      save: save && output !== null,
    });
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

  async function run(signIn = false) {
    if (active.current) return;
    setError("");
    if (step === 1) return go(2);
    if (step === 0 && !signedIn && !signIn && !savedToken && !token.trim())
      return setError("Enter your token or sign in to Discord.");
    const request: { job?: number } = {};
    active.current = request;
    const started = performance.now();
    setBar(0);
    try {
      const starting = begin(signIn);
      setSigningIn(signIn);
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
            const left = timeLeft(status, chosen, Number(sleep), limit);
            setBar((previous) => fill(previous, elapsed, left));
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        if (status.state === "error") {
          if (signIn && status.download) setOffer(true);
          else setError(status.message);
          if (signIn && status.token) {
            setOffer(false);
            setUseToken(true);
          } else if (status.token) {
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
                disabled={!!loading || !!blocked[i]}
                title={blocked[i]}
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
            <LoaderCircle className="spin" size={32} />
            <h3>
              {step === 0
                ? signingIn
                  ? offer
                    ? "Downloading Chrome…"
                    : "Sign in with Chrome"
                  : "Finding your servers…"
                : loading.server
                  ? "Reading " + loading.server
                  : "Starting scan…"}
            </h3>
            {loading.total ? (
              <>
                <progress aria-label="Scan progress" value={bar} />
                {/* These change every second, so screen readers shouldn't announce them. */}
                <div aria-live="off">
                  <strong>
                    {leftLabel(timeLeft(loading, chosen, Number(sleep), limit))}
                  </strong>
                  <p>{activity(loading)}</p>
                </div>
              </>
            ) : (
              <p>
                {signingIn
                  ? offer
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
              void run(step === 0 && !signedIn && !useToken);
            }}
          >
            <h3>
              {["Connect your account", "Choose servers", "Scan options"][step]}
            </h3>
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
                  {!useToken &&
                    " You sign in on Discord’s own page, in a new Chrome window."}
                </p>
                {useToken && (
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
                {offer && !useToken && (
                  <p role="alert">
                    <b>Chrome couldn’t open on this computer.</b> Mutuals can
                    download a temporary copy from Google, about 220 MB, and
                    delete it after you sign in.
                  </p>
                )}
                <p className="collect-note">
                  Discord doesn’t allow automated user accounts and may suspend
                  yours. Your {useToken ? "token" : "sign-in"} stays in memory
                  until you quit Mutuals, and is sent only to Discord.
                </p>
              </>
            )}
            {step === 1 && (
              <>
                <p>
                  Choose the servers to scan. Mutual servers cover every server
                  you’re in.
                </p>
                <input
                  aria-label="Find a server"
                  type="search"
                  placeholder="Search by name or ID"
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
                        onClick={() =>
                          setMaxMembers(limited ? "" : String(BATCH))
                        }
                      >
                        {limited
                          ? "Remove limit"
                          : `Limit to ${BATCH} members per server`}
                      </button>
                    </p>
                  )}
                </div>
              </>
            )}
            {step === 2 && (
              <>
                <div className="scan-options">
                  <label>
                    Seconds between members
                    <input
                      type="number"
                      min="0.1"
                      step="0.1"
                      required
                      value={sleep}
                      onChange={(e) => setSleep(e.target.value)}
                    />
                  </label>
                  <label>
                    Members per server
                    <input
                      type="number"
                      min="1"
                      placeholder="No limit"
                      value={maxMembers}
                      onChange={(e) => setMaxMembers(e.target.value)}
                    />
                  </label>
                </div>
                <small>
                  {Number(sleep) < 3
                    ? "Below 3 seconds Discord tends to limit requests, which may lead to a ban. "
                    : ""}
                  {scan.members
                    ? `Takes about ${duration(scan.seconds)} for ${people(scan.members)}`
                    : `1,000 members take about ${duration(estimate([{ id: "", name: "", members: 1000 }], each).seconds)}`}
                  {(!scan.members || pauses) &&
                    `, with a ${PAUSE / 60}-minute pause after every ${BATCH} members`}
                  .
                  {!!scan.members &&
                    !!scan.unknown &&
                    " Servers of unknown size add to this."}{" "}
                  It can take longer if Discord slows the scan down.
                </small>
                <div className="scan-options">
                  <label>
                    Channels (optional)
                    <input
                      value={channels}
                      placeholder="general, help"
                      onChange={(e) => setChannels(e.target.value)}
                    />
                  </label>
                  <label>
                    Member list timeout (s)
                    <input
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={timeout}
                      onChange={(e) => setTimeoutValue(e.target.value)}
                    />
                  </label>
                </div>
                <small>
                  Channels choose where to read the member list. A timeout of 0
                  waits for as long as members keep arriving.
                </small>
                {output !== null && (
                  <label className="scan-save">
                    <input
                      type="checkbox"
                      checked={save}
                      onChange={(e) => setSave(e.target.checked)}
                    />
                    Save results to {output} for next time
                  </label>
                )}
                <p className="collect-note">
                  Keep Mutuals open while it scans{" "}
                  {quantity(selected.length, "server")}.
                  {output !== null &&
                    save &&
                    " Results replace any already saved there."}
                </p>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="collect-actions">
              <button
                type="button"
                className="outline"
                onClick={() => (step ? go(step - 1) : (openSaved ?? close)())}
              >
                {step ? "Back" : openSaved ? "Open saved results" : "Cancel"}
              </button>
              <div className="collect-next">
                <button
                  ref={submit}
                  type="submit"
                  className="primary"
                  disabled={step > 0 && !selected.length}
                >
                  {
                    [
                      signedIn
                        ? error
                          ? "Try again"
                          : "Continue"
                        : useToken
                          ? "Connect"
                          : offer
                            ? "Download Chrome"
                            : "Sign in with Chrome",
                      "Continue",
                      "Start scan",
                    ][step]
                  }
                  <ArrowRight />
                </button>
                {step < 2 && signedIn && (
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
                      setOffer(false);
                      setUseToken(!useToken);
                    }}
                  >
                    {useToken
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
