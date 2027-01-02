import { useEffect, useState } from "react";
import {
  FileJson,
  FolderOpen,
  RefreshCw,
  History,
  Trash2,
  ChevronRight,
  Save,
} from "lucide-react";
import { Dialog, errorMessage, quantity } from "./ui";
import { network, readData, type Network, type Pictures } from "./model";
import { list, save, load, remove, type Saved, type Snapshot } from "./storage";

function difference(before: Network, after: Network) {
  const membership = (n: Network) =>
    n.servers.reduce((sum, s) => sum + s.people.size, 0);
  const edges = (n: Network) => n.graph.size - membership(n);
  const diff = (a: number, b: number) => (b > a ? "+" : "") + (b - a);
  const newNodes = [...after.nodes.values()].filter(
    (e) => !before.nodes.has(e.id),
  );
  const lost = [...before.nodes.values()].filter((e) => !after.nodes.has(e.id));
  return (
    <>
      <p>Changes from the saved snapshot to the open network</p>
      <div className="deltas">
        {[
          ["People", before.people.length, after.people.length],
          ["Servers", before.servers.length, after.servers.length],
          ["Memberships", membership(before), membership(after)],
          ["Friendships", edges(before), edges(after)],
        ].map(([label, a, b]) => (
          <div key={label}>
            <small>{label}</small>
            <strong>{diff(Number(a), Number(b))}</strong>
          </div>
        ))}
      </div>
      {newNodes.length > 0 && (
        <p>
          Added ·{" "}
          {newNodes
            .slice(0, 8)
            .map((e) => e.name)
            .join(", ")}
          {newNodes.length > 8 ? "…" : ""}
        </p>
      )}
      {lost.length > 0 && (
        <p>
          Absent ·{" "}
          {lost
            .slice(0, 8)
            .map((e) => e.name)
            .join(", ")}
          {lost.length > 8 ? "…" : ""}
        </p>
      )}
      <small>
        Compare files from the same source. Changes in coverage or legacy names
        can affect these counts.
      </small>
    </>
  );
}
type Props = {
  current: Snapshot;
  net: Network;
  close: () => void;
  restore: (s: Snapshot) => void;
  importFile: () => void;
  openDiscord: (text: string, pictures?: Pictures) => void;
  setup: boolean;
};
export default function Library({
  current,
  net,
  close,
  restore,
  importFile,
  openDiscord,
  setup,
}: Props) {
  const [rows, setRows] = useState<Saved[]>([]),
    [name, setName] = useState(current.name);
  const [error, setError] = useState(""),
    [deleting, setDeleting] = useState<number>();
  const [comparison, setComparison] = useState<{
    id: number;
    before: Network;
  }>();
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const desktop = window.pywebview?.api;
  function loadOutput(chooseFolder: boolean) {
    if (!desktop || loading) return;
    setLoading(true);
    void run(async () => {
      if (chooseFolder) {
        const selected = await desktop.discord_folder(true);
        if (selected === null) return;
        setFolder(selected);
      }
      const results = await desktop.discord_output();
      openDiscord(results, (await desktop.discord_pictures?.()) ?? undefined);
    }).finally(() => setLoading(false));
  }
  async function run(action: () => Promise<void>) {
    try {
      setError("");
      await action();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  async function refresh() {
    setRows(await list());
  }
  useEffect(() => {
    void run(refresh);
    if (desktop)
      void run(async () => setFolder(await desktop.discord_folder(false)));
  }, []);
  return (
    <Dialog title={setup ? "Open saved results" : "Networks"} close={close}>
      <div className="btnline">
        <button className="outline" onClick={importFile}>
          <FileJson />
          Import JSON
        </button>
      </div>
      {desktop && (
        <section>
          <h3>Discord output</h3>
          <p className="muted">
            {folder !== null
              ? `Read the latest results from ${folder}/server_info.json.`
              : "Choose the folder containing server_info.json."}
          </p>
          <div className="btnline">
            {folder !== null && (
              <button
                className="outline"
                disabled={loading}
                onClick={() => loadOutput(false)}
              >
                <RefreshCw />
                Open latest
              </button>
            )}
            <button
              className="outline"
              disabled={loading}
              onClick={() => loadOutput(true)}
            >
              <FolderOpen />
              Choose folder
            </button>
          </div>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {!setup && (
        <section>
          <h3>Save this network</h3>
          <p className="muted">
            {quantity(net.people.length, "person")} ·{" "}
            {quantity(net.servers.length, "server")} · Saved only on this device
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await save({ ...current, name: name.trim() });
                setSaved(true);
                await refresh();
              });
            }}
          >
            <input
              aria-label="Snapshot name"
              value={name}
              maxLength={160}
              onChange={(e) => {
                setName(e.target.value);
                setSaved(false);
              }}
            />
            <button disabled={!name.trim() || saved} className="primary">
              <Save />
              {saved ? "Saved" : "Save"}
            </button>
          </form>
        </section>
      )}
      <section>
        <h3>
          Snapshot history <em>{rows.length}</em>
        </h3>
        {!rows.length && (
          <p className="muted">
            No saved snapshots yet.
            {!setup && " Imports stay in memory until you save them."}
          </p>
        )}
        {rows.map((r) => (
          <div key={r.id} className="snapshot">
            <div className="snapshot-tools">
              <button
                className="row"
                onClick={() => run(async () => restore(await load(r.id)))}
              >
                <History size={18} />
                <span className="row-text">
                  <strong>{r.name}</strong>
                  <small>{new Date(r.created).toLocaleString()}</small>
                </span>
                <ChevronRight size={16} />
              </button>
              {!setup && (
                <button
                  className="text"
                  onClick={() =>
                    run(async () =>
                      setComparison(
                        comparison?.id === r.id
                          ? undefined
                          : {
                              id: r.id,
                              before: network(
                                readData((await load(r.id)).data),
                              ),
                            },
                      ),
                    )
                  }
                >
                  {comparison?.id === r.id ? "Hide" : "Changes"}
                </button>
              )}
              <button
                className="icon"
                aria-label={"Delete " + r.name}
                onClick={() => setDeleting(r.id)}
              >
                <Trash2 />
              </button>
            </div>
            {deleting === r.id && (
              <div className="btnline">
                Delete this copy?
                <button className="text" onClick={() => setDeleting(undefined)}>
                  Cancel
                </button>
                <button
                  className="text danger"
                  onClick={() =>
                    run(async () => {
                      await remove(r.id);
                      setDeleting(undefined);
                      await refresh();
                    })
                  }
                >
                  Delete
                </button>
              </div>
            )}
            {comparison?.id === r.id && (
              <div className="changes">
                {difference(comparison.before, net)}
              </div>
            )}
          </div>
        ))}
      </section>
    </Dialog>
  );
}
