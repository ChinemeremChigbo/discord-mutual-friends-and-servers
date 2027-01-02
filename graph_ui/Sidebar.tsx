import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  GitCompareArrows,
  Search,
  X,
} from "lucide-react";
import type { Entity, Network } from "./model";
import { Avatar, quantity, Row, type View } from "./ui";

function EntityList({
  net,
  ids,
  open,
}: {
  net: Network;
  ids: string[];
  open: (id: string) => void;
}) {
  const [limit, setLimit] = useState(30);
  const items = ids.filter((id) => id !== net.viewer).map(net.get);
  if (!items.length) return <p className="muted">None recorded.</p>;
  return (
    <>
      {items.slice(0, limit).map((item) => (
        <Row
          key={item.id}
          item={item}
          open={open}
          sub={
            item.kind === "server"
              ? quantity(net.size(item), "member")
              : [...item.servers].map((id) => net.get(id).name).join(", ")
          }
        />
      ))}
      {items.length > limit && (
        <button className="text" onClick={() => setLimit(limit + 50)}>
          Show more ({items.length - limit})
        </button>
      )}
    </>
  );
}

type Props = {
  net: Network;
  v: View;
  open: (id: string) => void;
  pair: (a: string, b: string) => void;
  compare: () => void;
  search: () => void;
  filter: (friendsOnly: boolean) => void;
  close: () => void;
  back?: () => void;
  forward?: () => void;
};

/** Details of the selected person or server, or of the two being compared. */
export default function Sidebar(props: Props) {
  const { net, v, close, back, forward } = props;
  const a = net.get(v.id!),
    b = v.other ? net.get(v.other) : undefined;
  return (
    <aside aria-label="Details">
      <div className="panel-tools">
        <button
          className="icon"
          aria-label="Back"
          disabled={!back}
          onClick={back}
        >
          <ArrowLeft />
        </button>
        <button
          className="icon"
          aria-label="Forward"
          disabled={!forward}
          onClick={forward}
        >
          <ArrowRight />
        </button>
        <button className="icon" aria-label="Close details" onClick={close}>
          <X />
        </button>
      </div>
      {b ? <Pair {...props} a={a} b={b} /> : <One {...props} a={a} />}
    </aside>
  );
}

function One({
  net,
  v,
  a,
  open,
  pair,
  compare,
  search,
}: Props & { a: Entity }) {
  const person = a.kind === "person";
  const friend = !!net.viewer && a.people.has(net.viewer);
  const overlaps = useMemo(
    () => net.overlaps.filter((o) => o.a === a || o.b === a).slice(0, 8),
    [net, a],
  );
  const people = [...a.people].filter((id) => id !== net.viewer);
  return (
    <>
      <div className="who-head">
        <Avatar item={a} size={72} />
        <div>
          <h1>{a.name}</h1>
          <p className="muted">
            {person
              ? friend
                ? "Your friend"
                : quantity(a.servers.size, "server") + " in common"
              : quantity(net.size(a), "member")}
          </p>
        </div>
      </div>
      {v.comparing ? (
        <div className="hint">
          <p>
            Select {person ? "someone" : "another server or person"} in the
            graph to compare with {a.name}.
          </p>
          <button className="outline" onClick={search}>
            <Search /> Search instead
          </button>
        </div>
      ) : (
        <button className="outline wide" onClick={compare}>
          <GitCompareArrows /> Compare
        </button>
      )}
      {person && (
        <section>
          <h2>
            Servers <em>{a.servers.size}</em>
          </h2>
          <EntityList net={net} ids={[...a.servers]} open={open} />
        </section>
      )}
      {!person && overlaps.length > 0 && (
        <section>
          <h2>Shares members with</h2>
          {overlaps.map((o) => {
            const other = o.a === a ? o.b : o.a;
            return (
              <Row
                key={other.id}
                item={other}
                open={() => pair(a.id, other.id)}
                sub={quantity(o.shared.length, "shared member")}
              />
            );
          })}
        </section>
      )}
      <section>
        <h2>
          {person ? "Friends" : "Members"} <em>{people.length}</em>
        </h2>
        <EntityList net={net} ids={people} open={open} />
      </section>
    </>
  );
}

function Pair({
  net,
  v,
  a,
  b,
  open,
  filter,
}: Props & { a: Entity; b: Entity }) {
  const { shared, servers, path, bothServers } = useMemo(
    () => net.compare(a, b, v.friendsOnly),
    [net, a, b, v.friendsOnly],
  );
  const people = a.kind === "person" && b.kind === "person";
  return (
    <>
      <div className="who-head">
        <span className="stack">
          <Avatar item={a} size={56} />
          <Avatar item={b} size={56} />
        </span>
      </div>
      <h1>
        {a.name} and {b.name}
      </h1>
      {bothServers && (
        <p className="muted">
          {[a, b]
            .map((s) => `${shared.length} of ${net.size(s)} in ${s.name}`)
            .join(" · ")}
        </p>
      )}
      <section>
        <div className="heading">
          <h2>Shortest path</h2>
          {people && (
            <label className="check">
              <input
                type="checkbox"
                checked={!!v.friendsOnly}
                onChange={(e) => filter(e.target.checked)}
              />
              Friends only
            </label>
          )}
        </div>
        {path ? (
          <ol className="steps">
            {path.map((id, i) => {
              const item = net.get(id);
              const last = i > 0 && net.get(path[i - 1]);
              return (
                <li key={id}>
                  {last && (
                    <small>
                      {item.kind === last.kind
                        ? "friends with"
                        : item.kind === "server"
                          ? "is in"
                          : "has"}
                    </small>
                  )}
                  <button onClick={() => open(id)}>
                    <Avatar item={item} size={28} />
                    {item.name}
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="muted">No path recorded between these two.</p>
        )}
      </section>
      <section>
        <h2>
          {bothServers
            ? "Shared members"
            : people
              ? "Friends in common"
              : "Friends in this server"}{" "}
          <em>{shared.length}</em>
        </h2>
        <EntityList net={net} ids={shared} open={open} />
      </section>
      {people && (
        <section>
          <h2>
            Shared servers <em>{servers.length}</em>
          </h2>
          <EntityList net={net} ids={servers} open={open} />
        </section>
      )}
    </>
  );
}
