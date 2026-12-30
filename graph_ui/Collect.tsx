import { useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CircleUser,
  LoaderCircle,
  Server,
  Settings2,
} from "lucide-react";
import type { Entry } from "./model";
import { Dialog, errorMessage, quantity } from "./ui";
import type { CollectionOptions, Desktop, Loading } from "./storage";
import "./collect.css";

const steps = ["Connect", "Servers", "Options"];

// The original app paused for five minutes after every 100 members.
const BATCH = 100,
  PAUSE = 300;
function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return (
    (hours ? quantity(hours, "hour") + " " : "") +
    (minutes % 60 || !hours ? quantity(minutes % 60, "minute") : "")
  ).trim();
}
type Props = {
  api: Desktop;
  options: CollectionOptions;
  close: () => void;
  complete: (body: string, message: string, clean: boolean) => void;
};

export default function Collect({ api, options, close, complete }: Props) {
  const { savedToken, output } = options;
  const [sleep, setSleep] = useState("3");
  const [timeout, setTimeoutValue] = useState("0");
  const [maxMembers, setMaxMembers] = useState("");
  const [channels, setChannels] = useState("");
  const [save, setSave] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [step, setStep] = useState(0);
  const [token, setToken] = useState("");
  const [servers, setServers] = useState<Entry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState<Loading>();
  const active = useRef<{ job?: number } | null>(null);
  const visible = servers.filter(
    (s) =>
      s.name.toLowerCase().includes(search.toLowerCase()) || s.id === search,
  );
  const scanning = step === 2 && !!loading;

  function begin(signIn: boolean) {
    if (step === 0) return api.connect_account(token.trim(), signIn);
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

  async function run(signIn = false) {
    if (active.current) return;
    setError("");
    if (step === 1) return go(2);
    if (step === 0 && !signIn && !savedToken && !token.trim())
      return setError("Enter your token or sign in with Chrome.");
    const request: { job?: number } = {};
    active.current = request;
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
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        if (status.state === "error") setError(status.message);
        if (status.state === "ready") {
          setServers(status.servers);
          setSelected(
            selected.filter((id) => status.servers.some((s) => s.id === id)),
          );
          setSearch("");
          go(1);
        }
        if (status.state === "complete")
          complete(status.body, status.message, status.clean);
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
    setLoading(undefined);
    setError("Cancelled. Your previous results are unchanged.");
  }

  const Icon = [CircleUser, Server, Settings2][step];
  return (
    <Dialog title="Collect from Discord" close={dismiss}>
      <div className="collect">
        <ol>
          {steps.map((label, i) => (
            <li key={label} aria-current={step === i ? "step" : undefined}>
              <span>{i < step ? <Check size={13} /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>
        {loading ? (
          <div className="collection-progress" role="status">
            <LoaderCircle className="spin" size={32} />
            <h3>
              {step === 0
                ? "Finding your servers…"
                : loading.server
                  ? "Reading " + loading.server
                  : "Starting scan…"}
            </h3>
            {loading.total ? (
              <>
                <progress
                  aria-label="Completed servers"
                  max={loading.total}
                  value={loading.done}
                />
                <p>
                  {loading.done} of {loading.total} servers complete ·{" "}
                  {loading.of === undefined
                    ? "listing members"
                    : (loading.members ?? 0).toLocaleString() +
                      " of " +
                      quantity(loading.of, "member") +
                      " read here"}
                </p>
                {!!loading.pause && (
                  <p>
                    Pausing for {duration(loading.pause)} to avoid rate limits.
                  </p>
                )}
              </>
            ) : (
              <p>
                {signingIn
                  ? "Sign in to Discord in the Chrome window. It closes when you’re done."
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
            <h3>
              <Icon size={18} />
              {["Connect your account", "Choose servers", "Scan options"][step]}
            </h3>
            {step === 0 && (
              <>
                <p>
                  Reads your friends, mutual friends and mutual servers directly
                  from Discord.
                </p>
                <label>
                  Discord token {savedToken && "(optional)"}
                  <input
                    autoFocus
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={token}
                    placeholder={
                      savedToken ? "Use TOKEN from .env" : "Paste your token"
                    }
                    onChange={(e) => setToken(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="text"
                  onClick={() => void run(true)}
                >
                  Get token by signing in with Chrome
                </button>
                <p className="collect-note">
                  Discord doesn’t allow automated user accounts and may suspend
                  yours. Mutuals keeps the token in memory and sends it only to
                  Discord.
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
                    <label key={s.id}>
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
                        <small>{s.id}</small>
                      </span>
                    </label>
                  ))}
                  {!visible.length && <p>No matching servers.</p>}
                </div>
                <div className="heading">
                  <small>{quantity(selected.length, "server")} selected</small>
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
                  1,000 members take about{" "}
                  {duration(1000 * Number(sleep) + (1000 / BATCH - 1) * PAUSE)},
                  with a {PAUSE / 60}-minute pause after every {BATCH}.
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
                  waits as long as needed.
                </small>
                {output !== null && (
                  <label className="scan-save">
                    <input
                      type="checkbox"
                      checked={save}
                      onChange={(e) => setSave(e.target.checked)}
                    />
                    Save JSON files to {output} when finished
                  </label>
                )}
                <p className="collect-note">
                  Keep Mutuals open while it scans{" "}
                  {quantity(selected.length, "server")}. Results replace the
                  current view
                  {output !== null && save && " and any files in " + output}.
                </p>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <div className="collect-actions">
              <button
                type="button"
                className="outline"
                onClick={() => (step ? go(step - 1) : close())}
              >
                {step ? "Back" : "Cancel"}
              </button>
              <button
                type="submit"
                className="primary"
                disabled={step > 0 && !selected.length}
              >
                {["Connect", "Continue", "Start scan"][step]}
                <ArrowRight />
              </button>
            </div>
          </form>
        )}
      </div>
    </Dialog>
  );
}
