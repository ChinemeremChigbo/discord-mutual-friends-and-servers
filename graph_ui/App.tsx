import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  CircleHelp,
  Download,
  Maximize,
  Minus,
  Moon,
  Plus,
  Search,
  Sun,
  X,
} from "lucide-react";
import { network, readData, type Network, type Pictures } from "./model";
import { demo } from "./demo";
import { Dialog, errorMessage, quantity, Row, type View } from "./ui";
import {
  exportPNG,
  keepTheme,
  savedTheme,
  type CollectionOptions,
  type Snapshot,
} from "./storage";
import Collect from "./Collect";
import Library from "./Library";
import List from "./List";
import { reportServers } from "./reports";
import Sidebar from "./Sidebar";
import Graph, { around, between } from "./Graph";
import type { GraphControl } from "./scene";

const initial = network(demo());
const home: View = { tab: "Graph" };
type Modal = "search" | "networks" | "help" | "collect";

export default function App() {
  const [net, setNet] = useState(initial),
    [sample, setSample] = useState(true),
    [name, setName] = useState("Demo network");
  const [v, setView] = useState<View>(home);
  const [past, setPast] = useState<View[]>([]),
    [future, setFuture] = useState<View[]>([]);
  const [within, setWithin] = useState<string>();
  const [dark, setDark] = useState(savedTheme() !== "light");
  /** This computer can't draw the graph, so only the list is offered. */
  const [flat, setFlat] = useState(false);
  const [offline, setOffline] = useState(false),
    [hushed, setHushed] = useState(false);
  const [modal, setModal] = useState<Modal>(),
    [query, setQuery] = useState("");
  const [notice, setNotice] = useState<{
    message: string;
    success?: boolean;
  }>();
  useEffect(() => {
    if (!notice?.success) return;
    const timeout = window.setTimeout(() => setNotice(undefined), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const [collection, setCollection] = useState<CollectionOptions>();
  // Without results the made-up network is only a backdrop, and setup stays open over it.
  const needsSetup = sample && !!collection && !collection.demo;
  const file = useRef<HTMLInputElement>(null);
  const graph = useRef<GraphControl | null>(null);
  const close = () => {
    setModal(undefined);
    setQuery("");
  };
  function visit(view: View) {
    setPast((h) => [...h.slice(-49), v]);
    setFuture([]);
    setView(view);
  }
  function back() {
    if (!past.length) return;
    setFuture((h) => [v, ...h]);
    setView(past[past.length - 1]);
    setPast(past.slice(0, -1));
  }
  function forward() {
    if (!future.length) return;
    setPast((h) => [...h, v]);
    setView(future[0]);
    setFuture(future.slice(1));
  }
  function open(id: string) {
    if (v.comparing && v.id && v.id !== id)
      return visit({ tab: "Graph", id: v.id, other: id });
    if (v.tab === "Graph" && v.id === id && !v.other) return;
    visit({ tab: "Graph", id });
  }
  function pair(a: string, b: string) {
    visit({ tab: "Graph", id: a, other: b });
  }
  function startScan() {
    setNotice(undefined);
    setModal("collect");
  }
  function unselect() {
    if (v.id) visit(home);
  }
  function change(next: Network, title: string, isSample: boolean) {
    setNet(next);
    setName(title);
    setSample(isSample);
    setWithin(undefined);
    setOffline(false);
    setHushed(false);
    setView(flat ? { tab: "List" } : home);
    setPast([]);
    setFuture([]);
    setNotice(undefined);
    close();
  }
  function importText(raw: string, title: string, pictures?: Pictures) {
    const next = network(readData(JSON.parse(raw), pictures));
    change(
      next,
      next.data.legacy ? "Discord output" : title.slice(0, 160),
      false,
    );
    return next;
  }
  function keep(opened: Network) {
    const results = opened.data.serverInfo;
    if (needsSetup && results)
      void attempt(() =>
        window.pywebview!.api.keep_results(
          JSON.stringify(results),
          opened.data.pictures,
        ),
      );
  }
  async function attempt(operation: () => Promise<void>) {
    try {
      setNotice(undefined);
      await operation();
    } catch (e) {
      setNotice({ message: errorMessage(e) });
    }
  }
  useEffect(() => {
    let started = false;
    function ready() {
      // The api is empty until pywebviewready, which can come after the page loads.
      if (started || !window.pywebview?.api?.initial_file) return;
      started = true;
      void attempt(async () => {
        const api = window.pywebview!.api;
        const options = await api.collection_options?.();
        try {
          const text = await api.initial_file();
          const pictures = (await api.initial_pictures?.()) ?? undefined;
          if (text !== null) importText(text, "Local network", pictures);
        } finally {
          // Last, so setup doesn't appear for a moment before saved results open.
          setCollection(options);
        }
      });
    }
    ready();
    window.addEventListener("pywebviewready", ready);
    return () => window.removeEventListener("pywebviewready", ready);
  }, []);
  function importFile() {
    close();
    file.current?.click();
  }
  function readFile(f?: File) {
    if (f)
      void attempt(async () => {
        if (f.size > 32 * 1024 * 1024)
          throw new Error("Choose a network file smaller than 32 MB.");
        keep(
          importText(
            await f.text(),
            f.name.replace(/\.json$/i, "") || "Local network",
          ),
        );
      });
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (modal !== undefined || needsSetup) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setModal("search");
      } else if (e.key === "Escape") {
        if (notice) setNotice(undefined);
        else back();
      } else if (e.key === "Home" && v.tab === "Graph") {
        e.preventDefault();
        graph.current?.reset();
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        back();
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        forward();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...net.servers, ...net.people]
      .filter(
        (i) =>
          i.id !== net.viewer &&
          !(v.comparing && i.id === v.id) &&
          (i.name.toLowerCase().includes(q) ||
            i.id.slice(2).toLowerCase() === q),
      )
      .slice(0, 60);
  }, [query, net, v.comparing, v.id]);
  function choose(id: string) {
    close();
    open(id);
  }
  const lit = useMemo(() => {
    if (!v.id) return undefined;
    const item = net.get(v.id);
    return v.other
      ? between(net, item, net.get(v.other), v.friendsOnly)
      : around(net, item);
  }, [net, v.id, v.other, v.friendsOnly]);
  const details = v.tab === "Graph" && !!v.id;
  const servers = useMemo(() => reportServers(net, sample), [net, sample]);
  const serverChoice = net.servers.length > 1 && (
    <select
      aria-label="Server"
      value={within ?? ""}
      onChange={(e) => {
        setWithin(e.target.value || undefined);
        if (v.id) setView({ tab: v.tab });
      }}
    >
      <option value="">All servers</option>
      {(servers.length ? servers : net.servers).map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
  const snapshot: Snapshot = {
    data: net.data.serverInfo ?? net.data,
    pictures: net.data.pictures,
    name,
    sample,
  };
  return (
    <div
      className={"app" + (dark ? "" : " light")}
      data-source={sample ? "demo" : net.data.legacy ? "discord" : "local"}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (modal === undefined) readFile(e.dataTransfer.files[0]);
      }}
    >
      <header>
        <div className="brand">
          <svg viewBox="-7 -1 110 66" aria-hidden="true">
            <path
              fill="currentColor"
              d="M48 8.5a32 32 0 1 0 0 47 32 32 0 0 1 0-47z"
            />
            <path
              fill="currentColor"
              opacity=".55"
              d="M48 8.5a32 32 0 1 1 0 47 32 32 0 0 0 0-47z"
            />
          </svg>
          Mutuals
        </div>
        <button
          className="source"
          onClick={() => setModal("networks")}
          title="Open networks and snapshot history"
        >
          <span>{name}</span>
          <ChevronDown size={15} />
        </button>
        <nav>
          {(["Graph", "List"] as const).map((tab) => (
            <button
              key={tab}
              aria-current={v.tab === tab ? "page" : undefined}
              disabled={flat && tab === "Graph"}
              title={
                flat && tab === "Graph"
                  ? "This computer can't show 3D graphics."
                  : undefined
              }
              onClick={() => v.tab !== tab && visit({ ...v, tab })}
            >
              {tab}
            </button>
          ))}
        </nav>
        <div className="right">
          <button
            className="search"
            aria-label="Search network"
            onClick={() => setModal("search")}
          >
            <Search />
            <span>Search</span>
            <kbd>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl "}K</kbd>
          </button>
          <button
            className="icon"
            aria-label={dark ? "Light theme" : "Dark theme"}
            title={dark ? "Light theme" : "Dark theme"}
            onClick={() => {
              setDark(!dark);
              keepTheme(dark ? "light" : "dark");
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <button
            className="icon"
            aria-label="Help"
            title="Help"
            onClick={() => setModal("help")}
          >
            <CircleHelp />
          </button>
          {collection && (
            <button className="primary" onClick={startScan}>
              {sample ? "Scan" : "Scan again"}
            </button>
          )}
          <input
            type="file"
            hidden
            ref={file}
            accept=".json,application/json"
            onChange={(e) => {
              readFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </header>
      <div className="stage" hidden={v.tab !== "Graph"}>
        {!flat && (
          <Graph
            net={net}
            dark={dark}
            lit={lit}
            within={within}
            inset={details && window.innerWidth > 800 ? 372 : 0}
            paused={v.tab !== "Graph"}
            select={(id) => (id ? open(id) : unselect())}
            control={graph}
            noPictures={() => setOffline(true)}
            failed={() => {
              setFlat(true);
              setView({ tab: "List" });
              setNotice({
                message:
                  "This computer can't show the 3D graph, so Mutuals opened the list.",
              });
            }}
          />
        )}
        {offline && !hushed && (
          <div className={"banner" + (details ? " beside" : "")} role="status">
            Profile pictures couldn’t load. Check your connection.
            <button
              className="icon"
              aria-label="Dismiss"
              onClick={() => setHushed(true)}
            >
              <X />
            </button>
          </div>
        )}
        {details && (
          <Sidebar
            key={[v.id, v.other].join("|")}
            net={net}
            v={v}
            open={open}
            pair={pair}
            compare={() => visit({ ...v, comparing: true })}
            search={() => setModal("search")}
            filter={(friendsOnly) => setView({ ...v, friendsOnly })}
            close={unselect}
            back={past.length ? back : undefined}
            forward={future.length ? forward : undefined}
          />
        )}
        <div className="stage-foot">
          {serverChoice}
          <span>
            {within
              ? quantity(net.size(net.get(within)), "person")
              : quantity(net.people.length - Number(!!net.viewer), "person") +
                " in " +
                quantity(net.servers.length, "server")}
          </span>
          {net.viewer && (
            <span className="key">
              <i /> Your friends
            </span>
          )}
          <span className="key">
            <i className="server" /> Servers
          </span>
        </div>
        <div className={"tools" + (details ? " beside" : "")}>
          <button
            className="icon"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => graph.current?.zoom(0.75)}
          >
            <Minus />
          </button>
          <button
            className="icon"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => graph.current?.zoom(1.35)}
          >
            <Plus />
          </button>
          <button
            className="icon"
            aria-label="Fit view"
            title="Fit view (Home)"
            onClick={() => graph.current?.reset()}
          >
            <Maximize />
          </button>
          <button
            className="icon"
            aria-label="Save picture"
            title="Save a picture of the graph"
            onClick={() =>
              attempt(async () => {
                if (graph.current) await exportPNG(graph.current.picture());
              })
            }
          >
            <Download />
          </button>
        </div>
      </div>
      {v.tab === "List" && (
        <List
          net={net}
          server={within ? net.get(within) : undefined}
          choices={serverChoice}
          open={open}
          pair={pair}
          exportReports={
            collection && net.data.serverInfo
              ? () =>
                  attempt(async () => {
                    const folder = await window.pywebview!.api.export_reports(
                      JSON.stringify(net.data.serverInfo),
                      net.data.pictures,
                    );
                    if (folder)
                      setNotice({
                        message: "Saved your results in " + folder,
                        success: true,
                      });
                  })
              : undefined
          }
        />
      )}
      {notice && !needsSetup && (
        <div className="notice" role={notice.success ? "status" : "alert"}>
          {notice.message}
          <button
            className="icon"
            aria-label="Dismiss"
            onClick={() => setNotice(undefined)}
          >
            <X />
          </button>
        </div>
      )}
      {modal === "search" && (
        <Dialog title={v.comparing ? "Compare with" : "Search"} close={close}>
          <input
            className="query"
            autoFocus
            placeholder="Find a person or server…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) choose(results[0].id);
            }}
          />
          <div className="results">
            {results.map((item) => (
              <Row
                key={item.id}
                item={item}
                open={choose}
                sub={
                  item.kind === "server"
                    ? quantity(net.size(item), "member")
                    : [...item.servers]
                        .map((id) => net.get(id).name)
                        .join(", ") || undefined
                }
              />
            ))}
            {!results.length && <p>No matching people or servers.</p>}
          </div>
        </Dialog>
      )}
      {collection && (modal === "collect" || (needsSetup && !modal)) && (
        <Collect
          api={window.pywebview!.api}
          options={collection}
          remember={(signedIn) => setCollection({ ...collection, signedIn })}
          scanned={Object.keys(net.data.serverInfo ?? {})}
          problem={needsSetup ? notice?.message : undefined}
          openSaved={needsSetup ? () => setModal("networks") : undefined}
          close={close}
          complete={({ body, pictures, message, clean }) => {
            importText(body, "Discord output", pictures);
            setNotice({ message, success: clean });
          }}
        />
      )}
      {modal === "networks" && (
        <Library
          current={snapshot}
          net={net}
          close={close}
          setup={needsSetup}
          restore={(s) => {
            const next = network(readData(s.data, s.pictures));
            change(next, s.name, s.sample);
            keep(next);
          }}
          importFile={importFile}
          openDiscord={(text, pictures) =>
            keep(importText(text, "Discord output", pictures))
          }
        />
      )}
      {modal === "help" && (
        <Dialog title="Using Mutuals" close={close}>
          <dl>
            <dt>Look around</dt>
            <dd>
              Drag to turn the graph, scroll to zoom and right-click drag to
              move it. Press Home to fit everything in view.
            </dd>
            <dt>Select</dt>
            <dd>
              Select a person or server to see who it connects to. Press{" "}
              {navigator.platform.includes("Mac") ? "⌘" : "Ctrl "}K to find
              anyone, and Escape to go back.
            </dd>
            <dt>Compare</dt>
            <dd>
              Select someone, choose Compare, then select a second person or
              server to see what they share and the path between them.
            </dd>
            <dt>What you see</dt>
            <dd>
              People are round and in colour, and larger with more connections.
              Servers are square and grey until you point at them. A ring marks
              your friends. You aren’t shown, as you connect to everyone.
            </dd>
            <dt>Your results</dt>
            <dd>
              Choose the network name at the top to save, import or open
              results. They stay on this computer.
              {collection &&
                " Choose Scan again to refresh them or scan other servers."}
            </dd>
          </dl>
        </Dialog>
      )}
    </div>
  );
}
