import { useState, useMemo } from "react";
import {
  ArrowRight,
  ChevronRight,
  Crosshair,
  GitCompareArrows,
  Users,
  Link2,
} from "lucide-react";
import { type Entity, type Network, type Overlap } from "./model";
import { Avatar, Row, tone, quantity, type View, colors } from "./ui";

export function EntityList({
  net,
  ids,
  open,
  sample,
  sub,
}: {
  net: Network;
  ids: string[];
  open: (id: string) => void;
  sample: boolean;
  sub?: (e: Entity) => string;
}) {
  const [limit, setLimit] = useState(30);
  if (!ids.length)
    return <p className="muted">None recorded in this network.</p>;
  return (
    <>
      {ids.slice(0, limit).map((id) => {
        const p = net.get(id);
        return (
          <Row
            key={id}
            item={p}
            sample={sample}
            open={open}
            sub={
              sub
                ? sub(p)
                : p.kind === "server"
                  ? quantity(net.size(p), "member")
                  : quantity(p.servers.size, "server") +
                    " · " +
                    quantity(p.people.size, "friend")
            }
          />
        );
      })}
      {ids.length > limit && (
        <button className="text" onClick={() => setLimit(limit + 50)}>
          Show more ({ids.length - limit})
        </button>
      )}
    </>
  );
}

function Discover({
  net,
  open,
  pair,
  sample,
  clusters,
}: {
  net: Network;
  open: (id: string) => void;
  pair: (a: string, b: string) => void;
  sample: boolean;
  clusters: Record<string, number>;
}) {
  const [metric, setMetric] = useState("Shared members");
  const sorted = useMemo(
    () =>
      metric === "Similarity"
        ? [...net.overlaps].sort((a, b) => b.similarity - a.similarity)
        : net.overlaps,
    [net, metric],
  );
  const bridges = useMemo(
    () =>
      net.people
        .filter((p) => p.id !== net.viewer && p.servers.size > 1)
        .sort((a, b) => b.servers.size - a.servers.size)
        .slice(0, 8),
    [net],
  );
  const groups = useMemo(() => {
    const groups = new Map<number, string[]>();
    for (const [id, group] of Object.entries(clusters)) {
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(id);
    }
    return [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, 12);
  }, [clusters]);
  return (
    <>
      <h2>Discover</h2>
      <p className="muted">
        Patterns in this snapshot, based on recorded connections.
      </p>
      <section>
        <h3>Server overlap</h3>
        <div className="seg small">
          {["Shared members", "Similarity"].map((m) => (
            <button
              key={m}
              aria-pressed={metric === m}
              onClick={() => setMetric(m)}
            >
              {m}
            </button>
          ))}
        </div>
        {metric === "Similarity" && (
          <p className="muted">
            Shared members divided by all unique members of both servers.
          </p>
        )}
        {!sorted.length && <p className="muted">No shared members recorded.</p>}
        {sorted.slice(0, 8).map(({ a, b, similarity, shared }) => (
          <button
            className="rank"
            key={JSON.stringify([a.id, b.id])}
            onClick={() => pair(a.id, b.id)}
          >
            <span>
              {a.name} <span className="faint"> + </span> {b.name}
            </span>
            <b>
              {metric === "Similarity"
                ? Math.round(similarity * 100) + "%"
                : shared.length}
            </b>
            <ChevronRight size={14} />
          </button>
        ))}
      </section>
      <section>
        <h3>People in multiple servers</h3>
        <EntityList
          net={net}
          open={open}
          sample={sample}
          ids={bridges.map((p) => p.id)}
        />
      </section>
      <section>
        <h3>Detected communities</h3>
        <p className="muted">
          Louvain groups densely connected people and servers. Colours match
          Universe.
        </p>
        {groups.map(([n, ids]) => (
          <details key={n}>
            <summary>
              <i style={{ background: colors[n % colors.length] }} /> Group{" "}
              {n + 1} · {ids.length}
            </summary>
            <EntityList ids={ids} net={net} open={open} sample={sample} />
          </details>
        ))}
      </section>
    </>
  );
}

function OverlapStats({
  data,
  net,
  sample,
}: {
  data: Overlap;
  net: Network;
  sample: boolean;
}) {
  const { a, b, shared } = data;
  return (
    <>
      <div className="pair-icons">
        <Avatar item={a} sample={sample} size={44} />
        <Link2 size={18} />
        <Avatar item={b} sample={sample} size={44} />
      </div>
      <h2>
        {a.name} <span className="faint">&amp;</span> {b.name}
      </h2>
      <div className="metrics">
        {[a, b].map((e) => (
          <div className="metric" key={e.id}>
            <div>
              <span>{e.name}</span>
              <b>
                {shared.length} of {net.size(e)}
              </b>
            </div>
            <div className="track">
              <i
                style={{
                  background: tone(e),
                  width: (100 * shared.length) / Math.max(net.size(e), 1) + "%",
                }}
              />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

type Props = {
  net: Network;
  v: View;
  sample: boolean;
  clusters: Record<string, number>;
  open: (id: string, focus?: boolean) => void;
  pair: (a: string, b: string) => void;
  compare: (a?: string, b?: string) => void;
  pick: (index: 0 | 1) => void;
  filter: (value: boolean) => void;
};
export default function Sidebar({
  net,
  v,
  sample,
  clusters,
  open,
  pair,
  compare,
  pick,
  filter,
}: Props) {
  const a = v.id ? net.get(v.id) : undefined,
    b = v.other ? net.get(v.other) : undefined;
  const result = useMemo(
    () => (a && b ? net.compare(a, b, v.friendsOnly) : null),
    [net, a, b, v.friendsOnly],
  );
  const focus = (id: string) => open(id, true);
  const listProps = { net, sample, open: focus };
  if (v.tab === "Discover")
    return (
      <Discover
        net={net}
        sample={sample}
        clusters={clusters}
        open={focus}
        pair={pair}
      />
    );
  const comparing = v.tab === "Compare";
  const picker = comparing && (
    <>
      <h2>Compare connections</h2>
      <div className="picks">
        {([a, b] as const).map((e, i) => (
          <button
            className="pick"
            key={i}
            onClick={() => pick(i === 0 ? 0 : 1)}
          >
            {e ? (
              <Avatar item={e} sample={sample} size={30} />
            ) : (
              <Users size={17} />
            )}
            <span>{e?.name || "Select a person or server"}</span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
    </>
  );
  if (a && b && result) {
    const { shared, servers, bothServers, path } = result;
    return (
      <>
        {picker}
        {bothServers &&
          (!comparing ? (
            <OverlapStats data={result} net={net} sample={sample} />
          ) : (
            <p className="muted">
              {Math.round(result.similarity * 100)}% of unique members appear in
              both servers.
            </p>
          ))}
        {comparing && (
          <section>
            <h3>Shortest known path</h3>
            {a.kind === "person" && b.kind === "person" && (
              <div className="seg small">
                <button
                  aria-pressed={!v.friendsOnly}
                  onClick={() => filter(false)}
                >
                  All links
                </button>
                <button
                  aria-pressed={!!v.friendsOnly}
                  onClick={() => filter(true)}
                >
                  Friends only
                </button>
              </div>
            )}
            {path ? (
              <div className="steps">
                {path.map((id, i) => {
                  const e = net.get(id);
                  return (
                    <div key={id}>
                      {i > 0 && (
                        <small>
                          {e.kind === "person" &&
                          net.get(path[i - 1]).kind === "person"
                            ? "Friends"
                            : "Membership"}
                        </small>
                      )}
                      <button onClick={() => focus(id)}>
                        <Avatar item={e} sample={sample} size={26} />
                        {e.name}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="muted">No path recorded between these two.</p>
            )}
          </section>
        )}
        <section>
          <h3>
            {bothServers
              ? "Shared members"
              : a.kind === b.kind
                ? "Mutual friends"
                : "Friends in this server"}{" "}
            <em>{shared.length}</em>
          </h3>
          <EntityList
            {...listProps}
            ids={shared}
            sub={(p) => {
              const other = [...p.servers].filter(
                (id) => id !== a.id && id !== b.id,
              );
              return bothServers && other.length
                ? "Also in " + other.map((id) => net.get(id).name).join(", ")
                : quantity(p.servers.size, "server") +
                    " · " +
                    quantity(p.people.size, "friend");
            }}
          />
        </section>
        {bothServers ? (
          <section>
            <h3>Explore servers</h3>
            <EntityList {...listProps} ids={[a.id, b.id]} />
          </section>
        ) : (
          a.kind === b.kind && (
            <section>
              <h3>
                Shared servers <em>{servers.length}</em>
              </h3>
              <EntityList {...listProps} ids={servers} />
            </section>
          )
        )}
        {!comparing && (
          <button className="outline wide" onClick={() => compare(a.id, b.id)}>
            <GitCompareArrows />
            Compare connections
          </button>
        )}
      </>
    );
  }
  if (comparing)
    return (
      <>
        {picker}
        <p className="muted">
          Choose two different people or servers to trace the shortest known
          path.
        </p>
      </>
    );
  if (!a)
    return (
      <>
        <h2>Your network</h2>
        <p className="muted">
          Select a person or server to explore its connections.
        </p>
        <EntityList
          {...listProps}
          ids={[...net.servers, ...net.people].map((p) => p.id)}
        />
      </>
    );
  const person = a.kind === "person";
  return (
    <>
      <Avatar item={a} size={52} sample={sample} />
      <h2 className="entity-name">{a.name}</h2>
      <p className="muted">
        {person
          ? "Person · " + quantity(a.servers.size, "server")
          : "Server · " + quantity(net.size(a), "member")}
      </p>
      <div className="btnline">
        {v.mode !== "focus" && (
          <button className="outline" onClick={() => focus(a.id)}>
            <Crosshair />
            Focus
          </button>
        )}
        <button className="outline" onClick={() => compare(a.id)}>
          <GitCompareArrows />
          Compare
        </button>
      </div>
      {person && (
        <section>
          <h3>
            Servers <em>{a.servers.size}</em>
          </h3>
          <EntityList {...listProps} ids={[...a.servers]} />
        </section>
      )}
      {!person && (
        <section>
          <h3>Also connected to</h3>
          {net.overlaps
            .filter((o) => o.a === a || o.b === a)
            .slice(0, 8)
            .map((o) => {
              const other = o.a === a ? o.b : o.a;
              return (
                <button
                  className="rank"
                  key={other.id}
                  onClick={() => pair(a.id, other.id)}
                >
                  <span>{other.name}</span>
                  <b>{o.shared.length} shared</b>
                  <ArrowRight size={15} />
                </button>
              );
            })}
        </section>
      )}
      <section>
        <h3>
          {person ? "Friends" : "Members"} <em>{a.people.size}</em>
        </h3>
        <EntityList {...listProps} ids={[...a.people]} />
      </section>
    </>
  );
}
