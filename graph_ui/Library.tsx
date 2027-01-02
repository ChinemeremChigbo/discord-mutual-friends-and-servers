import { useEffect, useState } from "react";
import {
  FileJson,
  FolderOpen,
  History,
  Trash2,
  ChevronRight,
  Save,
} from "lucide-react";
import { Dialog, errorMessage, quantity } from "./ui";
import { network, readData, type Network } from "./model";
import {
  list,
  save,
  load,
  remove,
  type Results,
  type Saved,
  type Snapshot,
} from "./storage";

function difference(before: Network, after: Network) {
  const membership = (n: Network) =>
    n.servers.reduce((sum, s) => sum + s.people.size, 0);
  const friendships = (n: Network) => n.links.length - membership(n);
  const diff = (a: number, b: number) => (b > a ? "+" : "") + (b - a);
  const newNodes = [...after.nodes.values()].filter(
    (e) => !before.nodes.has(e.id),
  );
  const lost = [...before.nodes.values()].filter((e) => !after.nodes.has(e.id));
  return (
    <>
      <p>What changed since this copy</p>
      <div className="deltas">
        {[
          ["People", before.people.length, after.people.length],
          ["Servers", before.servers.length, after.servers.length],
          ["Memberships", membership(before), membership(after)],
          ["Friendships", friendships(before), friendships(after)],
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
        Compare scans of the same servers, as scanning more or fewer also
        changes these counts.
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
  openResults: (results: Results & { name: string }) => void;
  setup: boolean;
};
export default function Library({
  current,
  net,
  close,
  restore,
  importFile,
  openResults,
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
  const desktop = window.pywebview?.api;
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
  }, []);
  return (
    <Dialog title={setup ? "Open saved results" : "Networks"} close={close}>
      <div className="btnline">
        {desktop && (
          <button
            className="outline"
            title="Open the folder that holds server_info.json"
            onClick={() =>
              run(async () => {
                const results = await desktop.open_folder();
                if (results) openResults(results);
              })
            }
          >
            <FolderOpen />
            Choose folder
          </button>
        )}
        <button className="outline" onClick={importFile}>
          <FileJson />
          Import JSON
        </button>
      </div>
      <p className="muted">
        Open results from another folder, pictures included, or a single file.
      </p>
      {error && <p role="alert">{error}</p>}
      {!setup && (
        <section>
          <h3>Save this network</h3>
          <p className="muted">
            {quantity(net.people.length, "person")} ·{" "}
            {quantity(net.servers.length, "server")} · Saved only on this device
          </p>
          <form
            className="snapshot-tools"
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
              aria-label="Name"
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
          Saved copies <em>{rows.length}</em>
        </h3>
        {!rows.length && (
          <p className="muted">
            No saved copies yet.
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
              <div className="note changes">
                {difference(comparison.before, net)}
              </div>
            )}
          </div>
        ))}
      </section>
    </Dialog>
  );
}
