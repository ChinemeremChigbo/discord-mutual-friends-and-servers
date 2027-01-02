import { useMemo, useState } from "react";
import { ArrowDown, Check, Download } from "lucide-react";
import type { Entity, Network } from "./model";
import { memberReport, type Member } from "./reports";
import { Avatar, quantity } from "./ui";

type Props = {
  net: Network;
  server?: Entity;
  choices: React.ReactNode;
  open: (id: string) => void;
  pair: (a: string, b: string) => void;
  exportReports?: () => void;
};
type Sort = "name" | "friends" | "servers";

const byName = (a: Member, b: Member) =>
  a.person.name.localeCompare(b.person.name);
const shows: [string, (row: Member) => boolean][] = [
  ["Everyone", () => true],
  ["Friends", (row) => row.friend],
  ["Mutual friends", (row) => row.friends.length > 0],
  ["Mutual servers", (row) => row.servers.length > 0],
];

function Shared({ items }: { items: Entity[] }) {
  if (!items.length) return <span className="faint">–</span>;
  const names = items.map((item) => item.name).join(", ");
  return (
    <span className="shared" title={names}>
      <b>{items.length}</b>
      <span className="stack">
        {items.slice(0, 4).map((item) => (
          <Avatar key={item.id} item={item} size={22} />
        ))}
      </span>
      <span className="names">{names}</span>
    </span>
  );
}

export default function List(props: Props) {
  const { net, server, choices, open, pair, exportReports } = props;
  const [view, setView] = useState<"People" | "Servers">("People");
  return (
    <main className="list">
      <div className="list-head">
        <div className="seg" role="group" aria-label="Show">
          {(["People", "Servers"] as const).map((name) => (
            <button
              key={name}
              aria-pressed={view === name}
              onClick={() => setView(name)}
            >
              {name}
            </button>
          ))}
        </div>
        {view === "People" && choices}
        {exportReports && (
          <button
            className="outline"
            onClick={exportReports}
            title="Save your results as JSON files in a new folder"
          >
            <Download /> Export reports
          </button>
        )}
      </div>
      {view === "People" ? (
        <People key={server?.id} net={net} server={server} open={open} />
      ) : (
        <Overlaps net={net} pair={pair} />
      )}
      {net.data.legacy && (
        <p className="muted">
          Results use saved names, so some memberships may be missing.
        </p>
      )}
    </main>
  );
}

function People({
  net,
  server,
  open,
}: {
  net: Network;
  server?: Entity;
  open: (id: string) => void;
}) {
  const rows = useMemo(() => memberReport(net, server), [net, server]);
  const [show, setShow] = useState(0),
    [sort, setSort] = useState<Sort>("friends"),
    [query, setQuery] = useState(""),
    [limit, setLimit] = useState(100);
  const choices = net.viewer ? shows : shows.slice(0, 1);
  const found = useMemo(() => {
    const text = query.trim().toLowerCase();
    return rows
      .filter(shows[show][1])
      .filter((row) => row.person.name.toLowerCase().includes(text))
      .sort((a, b) =>
        sort === "name"
          ? byName(a, b)
          : b[sort].length - a[sort].length || byName(a, b),
      );
  }, [rows, show, sort, query]);
  const column = (key: Sort, title: string) => (
    <th
      aria-sort={
        sort === key ? (key === "name" ? "ascending" : "descending") : undefined
      }
    >
      <button onClick={() => setSort(key)}>
        {title}
        {sort === key && <ArrowDown size={13} />}
      </button>
    </th>
  );
  return (
    <>
      <div className="list-tools">
        <div className="filters" role="group" aria-label="Filter">
          {choices.map(([name, test], i) => (
            <button
              key={name}
              aria-pressed={show === i}
              onClick={() => setShow(i)}
            >
              {name} <em>{rows.filter(test).length}</em>
            </button>
          ))}
        </div>
        <input
          type="search"
          aria-label="Filter members"
          placeholder="Filter by name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <table>
        <thead>
          <tr>
            {column("name", "Name")}
            {column("friends", net.viewer ? "Mutual friends" : "Friends")}
            {column(
              "servers",
              net.viewer
                ? server
                  ? "Other mutual servers"
                  : "Mutual servers"
                : "Servers",
            )}
          </tr>
        </thead>
        <tbody>
          {found.slice(0, limit).map((row) => (
            <tr key={row.person.id} onClick={() => open(row.person.id)}>
              <td>
                <button
                  className="who"
                  onClick={(e) => {
                    e.stopPropagation();
                    open(row.person.id);
                  }}
                >
                  <Avatar item={row.person} size={30} />
                  <span>{row.person.name}</span>
                  {row.friend && (
                    <small>
                      <Check size={13} /> Friend
                    </small>
                  )}
                </button>
              </td>
              <td>
                <Shared items={row.friends} />
              </td>
              <td>
                <Shared items={row.servers} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!found.length && <p className="muted">Nobody matches.</p>}
      {found.length > limit && (
        <button className="text" onClick={() => setLimit(limit + 200)}>
          Show more ({(found.length - limit).toLocaleString()})
        </button>
      )}
    </>
  );
}

function Overlaps({
  net,
  pair,
}: {
  net: Network;
  pair: (a: string, b: string) => void;
}) {
  const [sort, setSort] = useState<"shared" | "similarity">("shared"),
    [limit, setLimit] = useState(100);
  const rows = useMemo(
    () =>
      sort === "similarity"
        ? [...net.overlaps].sort((a, b) => b.similarity - a.similarity)
        : net.overlaps,
    [net, sort],
  );
  const column = (key: typeof sort, title: string) => (
    <th aria-sort={sort === key ? "descending" : undefined}>
      <button onClick={() => setSort(key)}>
        {title}
        {sort === key && <ArrowDown size={13} />}
      </button>
    </th>
  );
  return (
    <>
      <p className="muted">
        Servers with members in common. Choose a pair to see who they are.
      </p>
      <table>
        <thead>
          <tr>
            <th>Servers</th>
            {column("shared", "Shared members")}
            {column("similarity", "Of everyone in both")}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map(({ a, b, shared, similarity }) => (
            <tr key={a.id + "|" + b.id} onClick={() => pair(a.id, b.id)}>
              <td>
                <button
                  className="who"
                  onClick={(e) => {
                    e.stopPropagation();
                    pair(a.id, b.id);
                  }}
                >
                  <span className="stack">
                    <Avatar item={a} size={30} />
                    <Avatar item={b} size={30} />
                  </span>
                  <span>
                    {a.name} and {b.name}
                  </span>
                </button>
              </td>
              <td>
                <Shared items={shared.map(net.get)} />
              </td>
              <td>{Math.round(similarity * 100)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="muted">No shared members recorded.</p>}
      {rows.length > limit && (
        <button className="text" onClick={() => setLimit(limit + 200)}>
          Show more ({quantity(rows.length - limit, "pair")})
        </button>
      )}
    </>
  );
}
