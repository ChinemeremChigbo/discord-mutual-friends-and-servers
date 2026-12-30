import { useEffect, useRef, useState, useMemo } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ScanSearch,
  ChevronDown,
  Compass,
  Lightbulb,
  GitCompareArrows,
  Search,
  Upload,
  Moon,
  Sun,
  Minus,
  Plus,
  Maximize,
  Download,
  RotateCcw,
  Orbit,
  Network as GraphIcon,
  Users,
  X,
  CircleHelp,
} from "lucide-react";
import logo from "./logo.svg";
import {
  network,
  readData,
  type Positions,
  type Pair,
  type Network,
} from "./model";
import { demo } from "./demo";
import {
  centered,
  Dialog,
  errorMessage,
  overview,
  quantity,
  Row,
  type View,
} from "./ui";
import { exportPNG, type CollectionOptions, type Snapshot } from "./storage";
import Collect from "./Collect";
import Library from "./Library";
import Members from "./Members";
import { reportServers } from "./reports";
import MapView from "./Map";
import Sidebar from "./Sidebar";
import Universe, { type UniverseControl } from "./Universe";

const initial = network(demo());
function startingView(net: Network, sample: boolean): View {
  const first = reportServers(net, sample)[0];
  return first
    ? { tab: "Members", id: first.id, mode: "map", camera: centered }
    : overview(net, sample);
}
type Modal = "search" | "networks" | "help" | "collect" | 0 | 1;
type Analysis = {
  net: Network;
  clusters: Record<string, number>;
  positions?: Positions;
  failed?: boolean;
};
const emptyClusters = {};
function useAnalysis(net: Network) {
  const [state, setState] = useState<Analysis>();
  useEffect(() => {
    const worker = new Worker(
      new URL("./analysis.worker.ts", import.meta.url),
      { type: "module" },
    );
    const payload = {
      ids: [...net.nodes.keys()],
      edges: net.graph.mapEdges((_, __, a, b): Pair => [a, b]),
    };
    worker.onmessage = ({ data }) =>
      setState((old) => ({
        clusters: emptyClusters,
        ...(old?.net === net ? old : {}),
        ...data,
        net,
      }));
    worker.onerror = () =>
      setState({ net, clusters: emptyClusters, failed: true });
    worker.postMessage(payload);
    return () => worker.terminate();
  }, [net]);
  return state?.net === net
    ? state
    : { clusters: emptyClusters, net, positions: undefined, failed: false };
}

export default function App() {
  const [net, setNet] = useState(initial),
    [sample, setSample] = useState(true),
    [name, setName] = useState("Demo network");
  const [v, setView] = useState<View>(() => startingView(initial, true));
  const servers = useMemo(() => reportServers(net, sample), [net, sample]);
  const [past, setPast] = useState<View[]>([]),
    [future, setFuture] = useState<View[]>([]);
  const [pins, setPins] = useState<Positions>({});
  const [dark, setDark] = useState(false),
    [people, setPeople] = useState(true);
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
  const file = useRef<HTMLInputElement>(null),
    canvas = useRef<HTMLDivElement>(null);
  const universe = useRef<UniverseControl | null>(null);
  const { clusters, positions, failed } = useAnalysis(net);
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
  function open(id: string, focus = false) {
    const mode = focus
      ? "focus"
      : v.mode === "universe"
        ? "universe"
        : net.get(id).kind === "person"
          ? "focus"
          : "map";
    if (v.id === id && !v.other && v.mode === mode && v.tab === "Explore")
      return;
    visit({
      tab: "Explore",
      mode,
      id,
      camera: v.mode === mode && mode === "map" ? v.camera : centered,
      sigma: v.sigma,
    });
  }
  function pair(a: string, b: string) {
    if (net.get(a).kind !== "server" || net.get(b).kind !== "server")
      return compare(a, b);
    visit({
      tab: "Explore",
      mode: "map",
      id: a,
      other: b,
      camera: v.mode === "map" ? v.camera : centered,
    });
  }
  function compare(a?: string, b?: string) {
    visit({
      tab: "Compare",
      mode:
        a && b ? "path" : a ? "focus" : net.servers.length ? "map" : "universe",
      id: a,
      other: b,
      camera: centered,
    });
  }
  function home() {
    visit(overview(net, sample));
  }
  function zoom(factor: number) {
    if (v.mode === "universe") return universe.current?.zoom(factor);
    const z = Math.max(0.35, Math.min(4.5, v.camera.zoom * factor));
    setView({
      ...v,
      camera: {
        zoom: z,
        x: (v.camera.x * z) / v.camera.zoom,
        y: (v.camera.y * z) / v.camera.zoom,
      },
    });
  }
  function fit() {
    if (v.mode === "universe") return universe.current?.reset();
    setView({ ...v, camera: centered });
  }
  function change(
    next: Network,
    title: string,
    isSample: boolean,
    saved?: Snapshot,
    graphFirst = false,
  ) {
    const start = graphFirst
      ? overview(next, isSample)
      : startingView(next, isSample);
    setNet(next);
    setName(title);
    setSample(isSample);
    setPins(saved?.layout.pins ?? {});
    setView({ ...start, camera: saved?.layout.camera ?? centered });
    setPast([]);
    setFuture([]);
    setNotice(undefined);
    close();
  }
  function importText(raw: string, title: string, graphFirst = false) {
    const next = network(readData(JSON.parse(raw)));
    change(
      next,
      next.data.legacy ? "Discord output" : title.slice(0, 160),
      false,
      undefined,
      graphFirst,
    );
    return next;
  }
  function keep(opened: Network) {
    const results = opened.data.serverInfo;
    if (needsSetup && results)
      void attempt(() =>
        window.pywebview!.api.keep_results(JSON.stringify(results)),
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
          const graphFirst = await api.start_in_graph?.();
          const text = await api.initial_file();
          if (text !== null) importText(text, "Local network", graphFirst);
          else if (graphFirst) setView(overview(initial, true));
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
      } else if (e.key === "Home" && v.tab !== "Members") {
        e.preventDefault();
        fit();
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
    const exclude = modal === 0 ? v.other : modal === 1 ? v.id : undefined;
    return [...net.servers, ...net.people]
      .filter(
        (i) =>
          i.id !== exclude &&
          (i.name.toLowerCase().includes(q) ||
            i.id.slice(2).toLowerCase() === q),
      )
      .slice(0, 60);
  }, [query, net, modal, v.id, v.other]);
  function choose(id: string) {
    close();
    if (modal === 0) compare(id, v.other);
    else if (modal === 1) compare(v.id ?? id, v.id ? id : undefined);
    else open(id, true);
  }
  const isMap = v.mode === "map",
    isUniverse = v.mode === "universe";
  const active = v.id && net.get(v.id);
  const title = isUniverse
    ? "Universe"
    : v.mode === "path"
      ? "Connection path"
      : isMap
        ? "Server map"
        : active
          ? active.name
          : "Connections";
  const tabActions = {
    Members: () => {
      const server = servers.find((s) => s.id === v.id) ?? servers[0];
      visit({ tab: "Members", mode: "map", id: server.id, camera: centered });
    },
    Explore: home,
    Discover: () =>
      visit({
        tab: "Discover",
        mode: net.servers.length ? "map" : "universe",
        camera: centered,
      }),
    Compare: () => compare(v.id, v.other),
  };
  const nav = [Users, Compass, Lightbulb, GitCompareArrows];
  const snapshot = {
    data: net.data.serverInfo ?? net.data,
    name,
    sample,
    layout: { pins, camera: isMap ? v.camera : centered },
  };
  const detailsTitle =
    v.tab === "Explore"
      ? v.other
        ? "Server overlap"
        : active
          ? active.kind + " details"
          : "Network"
      : "Insights";
  return (
    <div
      className={"app" + (dark ? " dark" : "")}
      data-source={sample ? "demo" : net.data.legacy ? "discord" : "local"}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (modal === undefined) readFile(e.dataTransfer.files[0]);
      }}
    >
      <header>
        <div className="brand">
          <img src={logo} alt="" />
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
          {(Object.keys(tabActions) as View["tab"][]).map((tab, i) => {
            if (tab === "Members" && !servers.length) return null;
            const Icon = nav[i];
            return (
              <button
                key={tab}
                aria-current={v.tab === tab ? "page" : undefined}
                onClick={tabActions[tab]}
              >
                <Icon />
                {tab}
              </button>
            );
          })}
        </nav>
        <div className="right">
          <button
            className="search"
            aria-label="Search network"
            onClick={() => setModal("search")}
          >
            <Search />
            <span>Search network</span>
            <kbd>{navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} K</kbd>
          </button>
          <button
            className={collection ? "icon" : "primary"}
            aria-label="Import"
            title="Import JSON"
            onClick={importFile}
          >
            <Upload />
            {!collection && "Import"}
          </button>
          {collection && (
            <button
              className="primary"
              onClick={() => {
                setNotice(undefined);
                setModal("collect");
              }}
            >
              <ScanSearch /> {sample ? "Scan" : "Scan again"}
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
          <button
            className="icon"
            aria-label={dark ? "Light theme" : "Dark theme"}
            onClick={() => setDark(!dark)}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      {v.tab === "Members" && active ? (
        <Members
          key={JSON.stringify([name, active.id])}
          net={net}
          sample={sample}
          servers={servers}
          server={active}
          select={(id) => visit({ ...v, id })}
          open={open}
          help={() => setModal("help")}
          exportReports={
            collection && net.data.serverInfo
              ? () =>
                  attempt(async () => {
                    const folder = await window.pywebview!.api.export_reports(
                      JSON.stringify(net.data.serverInfo),
                    );
                    if (folder)
                      setNotice({
                        message: "Saved four JSON files in " + folder,
                        success: true,
                      });
                  })
              : undefined
          }
        />
      ) : (
        <main>
          <div className="stage">
            <div className="stage-head">
              <div className="history">
                <button
                  className="icon"
                  aria-label="Back"
                  disabled={!past.length}
                  onClick={back}
                >
                  <ArrowLeft />
                </button>
                <button
                  className="icon"
                  aria-label="Forward"
                  disabled={!future.length}
                  onClick={forward}
                >
                  <ArrowRight />
                </button>
              </div>
              <div className="map-title">
                <h1>{title}</h1>
                <span>
                  {quantity(net.servers.length, "server")} ·{" "}
                  {quantity(net.people.length, "person")}
                </span>
              </div>
              <div className="seg">
                <button
                  aria-pressed={isMap}
                  disabled={!net.servers.length}
                  onClick={home}
                >
                  <GraphIcon />
                  Map
                </button>
                <button
                  aria-pressed={isUniverse}
                  onClick={() =>
                    visit({
                      tab: v.tab === "Discover" ? "Discover" : "Explore",
                      mode: "universe",
                      camera: centered,
                    })
                  }
                >
                  <Orbit />
                  Universe
                </button>
              </div>
            </div>
            <div className="canvas" ref={canvas}>
              {isUniverse ? (
                <Universe
                  net={net}
                  positions={positions}
                  clusters={clusters}
                  dark={dark}
                  selected={v.id}
                  failed={!!failed}
                  control={universe}
                  select={(id) => open(id)}
                  camera={v.sigma}
                  onCamera={(sigma) =>
                    setView((old) =>
                      old.mode === "universe" ? { ...old, sigma } : old,
                    )
                  }
                />
              ) : (
                <MapView
                  key={v.mode}
                  net={net}
                  v={v}
                  pins={pins}
                  dark={dark}
                  sample={sample}
                  showPeople={people}
                  camera={(camera) => setView({ ...v, camera })}
                  pin={(id, pos) => setPins({ ...pins, [id]: pos })}
                  open={open}
                  pair={pair}
                />
              )}
            </div>
            <div className="stage-foot">
              <div className="toolset">
                <button
                  className="icon"
                  aria-label="Zoom out"
                  onClick={() => zoom(0.8)}
                >
                  <Minus />
                </button>
                {!isUniverse && (
                  <button className="scale" title="Reset zoom" onClick={fit}>
                    {Math.round(v.camera.zoom * 100)}%
                  </button>
                )}
                <button
                  className="icon"
                  aria-label="Zoom in"
                  onClick={() => zoom(1.25)}
                >
                  <Plus />
                </button>
                <button
                  className="icon"
                  aria-label="Fit view"
                  title="Fit view (Home)"
                  onClick={fit}
                >
                  <Maximize />
                </button>
                {isMap && Object.keys(pins).length > 0 && (
                  <button
                    className="icon"
                    title="Reset server positions"
                    aria-label="Reset server positions"
                    onClick={() => {
                      setPins({});
                      fit();
                    }}
                  >
                    <RotateCcw />
                  </button>
                )}
              </div>
              {isMap ? (
                <div className="legend">
                  <button
                    aria-pressed={people}
                    onClick={() => setPeople(!people)}
                    title="Show or hide member dots"
                  >
                    <Users />
                    Members
                  </button>
                  <span>
                    <i>3</i>Shared members
                  </span>
                </div>
              ) : (
                <span className="legend">
                  {isUniverse
                    ? "Colour by community"
                    : "Solid · membership   /   Dashed · friendship"}
                </span>
              )}
              <div className="toolset">
                {!isUniverse && (
                  <button
                    className="icon"
                    title="Export map image"
                    aria-label="Export PNG"
                    onClick={() =>
                      attempt(async () => {
                        await exportPNG(canvas.current!);
                      })
                    }
                  >
                    <Download />
                  </button>
                )}
                <button
                  className="icon"
                  aria-label="Help"
                  onClick={() => setModal("help")}
                >
                  <CircleHelp />
                </button>
              </div>
            </div>
          </div>
          <aside key={[v.tab, v.mode, v.id, v.other].join("|")}>
            <div className="eyebrow">{detailsTitle}</div>
            <Sidebar
              net={net}
              v={v}
              open={open}
              pair={pair}
              compare={compare}
              pick={setModal}
              sample={sample}
              clusters={clusters}
              filter={(friendsOnly) =>
                setView({ ...v, friendsOnly, camera: centered })
              }
            />
            {net.data.legacy && (
              <p className="muted legacy">
                Legacy data uses names as IDs. Some memberships may be missing.
                Overlap excludes you.
              </p>
            )}
          </aside>
        </main>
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
      {(modal === "search" || typeof modal === "number") && (
        <Dialog
          title={modal === "search" ? "Search network" : "Choose a connection"}
          close={close}
        >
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
                sample={sample}
                open={choose}
                sub={
                  item.kind +
                  " · " +
                  (sample
                    ? quantity(
                        item.people.size,
                        item.kind === "person" ? "friend" : "member",
                      )
                    : item.id.slice(2))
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
          problem={needsSetup ? notice?.message : undefined}
          openSaved={needsSetup ? () => setModal("networks") : undefined}
          close={close}
          complete={(body, message, success) => {
            importText(body, "Discord output");
            setNotice({ message, success });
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
            const next = network(readData(s.data));
            change(next, s.name, s.sample, s);
            keep(next);
          }}
          importFile={importFile}
          openDiscord={(text) => keep(importText(text, "Discord output"))}
        />
      )}
      {modal === "help" && (
        <Dialog title="Exploring Mutuals" close={close}>
          <p>
            In Members, choose a server to see your friends and members who
            share friends or other servers with you. Select a name to explore
            their connections. Press Escape to return.
          </p>
          <p>
            Select a server or an overlap count to see who’s connected. Select a
            person or double-click a server to focus. Drag servers to pin them.
          </p>
          <p>
            Scroll to zoom, drag the background to pan, press Home to reset the
            view, or Escape to go back. Use Ctrl/⌘ K to find anyone.
          </p>
          <p>
            Map previews up to 16 servers and 24 member dots per server. Open
            Universe to see the whole network. Colours there indicate detected
            communities.
          </p>
          <p>
            Import a Mutuals JSON file or server_info.json. On desktop, open the
            network menu to choose a Discord output folder or reload its latest
            results. These actions work offline.
          </p>
          {collection && (
            <p>
              Choose Scan again to refresh your results or scan other servers.
              It reads your friends, mutual friends and mutual servers from
              Discord. Use Export reports to save the latest results in a new
              folder.
            </p>
          )}
          <p>
            Open the network menu beside the logo to save a local snapshot or
            view changes.
          </p>
        </Dialog>
      )}
    </div>
  );
}
