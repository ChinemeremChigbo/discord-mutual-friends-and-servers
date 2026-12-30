import { useMemo, useState } from "react";
import {
  CircleHelp,
  Download,
  Search,
  UserCheck,
  Users,
  Server,
} from "lucide-react";
import type { Entity, Network } from "./model";
import { memberReport } from "./reports";
import { Avatar, quantity, Row } from "./ui";

type Props = {
  net: Network;
  sample: boolean;
  servers: Entity[];
  server: Entity;
  select: (id: string) => void;
  open: (id: string) => void;
  help: () => void;
  exportReports?: () => void;
};

export default function Members({
  net,
  sample,
  servers,
  server,
  select,
  open,
  help,
  exportReports,
}: Props) {
  const viewer = net.viewer ? net.get(net.viewer) : net.people[0];
  const report = useMemo(
    () => memberReport(net, server, viewer),
    [net, server, viewer],
  );
  const [query, setQuery] = useState("");
  const filter = query.trim().toLowerCase();
  const categories = [
    ["Friends", UserCheck, report.friends, null],
    ["Mutual friends", Users, report.mutualFriends, "friends"],
    ["Mutual servers", Server, report.mutualServers, "servers"],
  ] as const;
  const rosterOnly =
    report.total > 0 && categories.every(([, , rows]) => !rows.length);
  const lists = rosterOnly
    ? ([["All members", Users, report.members, null]] as const)
    : categories;
  return (
    <main className="members">
      <div className="report-header">
        <Avatar item={server} sample={sample} size={48} />
        <div>
          <h1>Server members</h1>
          <small>
            {quantity(report.total, "member")} ·{" "}
            {sample
              ? "Demo as " + viewer.name
              : net.data.legacy
                ? "Your connections"
                : "Viewing as " + viewer.name}
          </small>
        </div>
        <select
          aria-label="Server"
          value={server.id}
          onChange={(e) => select(e.target.value)}
        >
          {servers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <label className="member-search">
          <Search size={16} />
          <input
            type="search"
            aria-label="Filter members"
            placeholder="Filter members"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {exportReports && (
          <button
            className="outline"
            onClick={exportReports}
            title="Save all four JSON files in a new folder"
          >
            <Download /> Export reports
          </button>
        )}
        <button className="icon" aria-label="Help" onClick={help}>
          <CircleHelp />
        </button>
      </div>
      <div className={rosterOnly ? "lists roster" : "lists"}>
        {lists.map(([title, Icon, rows, key]) => {
          const matches = filter
            ? rows.filter(({ person }) =>
                person.name.toLowerCase().includes(filter),
              )
            : rows;
          return (
            <section key={title} aria-label={title}>
              <h3>
                <Icon size={18} />
                {title} <em>{matches.length}</em>
              </h3>
              <MemberList key={filter} rows={matches} field={key} open={open} />
              {!matches.length && (
                <p className="muted">
                  {filter
                    ? "No matching members."
                    : "None recorded in this server."}
                </p>
              )}
            </section>
          );
        })}
      </div>
      <p className="muted">
        {rosterOnly
          ? "No friendships or other shared servers were recorded for these members."
          : "Mutual servers exclude the selected server."}
        {net.data.legacy && " Results use saved names and may be incomplete."}
      </p>
    </main>
  );
}

function MemberList({
  rows,
  field,
  open,
}: {
  rows: ReturnType<typeof memberReport>["friends"];
  field: "friends" | "servers" | null;
  open: (id: string) => void;
}) {
  const [limit, setLimit] = useState(40);
  return (
    <>
      {rows.slice(0, limit).map((row) => (
        <Row
          key={row.person.id}
          item={row.person}
          open={open}
          sub={
            field && (
              <>
                <b>{row[field].length}</b> · {row[field].join(", ")}
              </>
            )
          }
        />
      ))}
      {rows.length > limit && (
        <button className="text" onClick={() => setLimit(limit + 50)}>
          Show more ({rows.length - limit})
        </button>
      )}
    </>
  );
}
