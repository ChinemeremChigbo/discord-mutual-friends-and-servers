import { common, type Entity, type Network } from "./model";

export function reportServers(net: Network, sample: boolean) {
  const raw = net.data.serverInfo;
  if (raw) return Object.keys(raw).map((name) => net.get("s:" + name));
  return net.viewer || sample ? net.servers : [];
}

export function memberReport(net: Network, server: Entity, viewer: Entity) {
  const raw = net.data.serverInfo?.[server.name];
  const rows = raw
    ? Object.entries(raw).map(([name, details]) => ({
        person: net.get("p:name:" + name),
        friend: details.is_friend,
        friends: [...new Set(details.mutual_friends)],
        servers: [...new Set(details.mutual_servers)].filter(
          (s) => s !== server.name,
        ),
      }))
    : Array.from(server.people)
        .filter((id) => id !== viewer.id)
        .map((id) => {
          const person = net.get(id);
          return {
            person,
            friend: viewer.people.has(id),
            friends: common(viewer.people, person.people).map(
              (i) => net.get(i).name,
            ),
            servers: common(viewer.servers, person.servers)
              .filter((i) => i !== server.id)
              .map((i) => net.get(i).name),
          };
        });
  const byName = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    a.person.name.localeCompare(b.person.name);
  const ranked = (key: "friends" | "servers") =>
    rows
      .filter((row) => row[key].length)
      .sort((a, b) => b[key].length - a[key].length || byName(a, b));
  return {
    total: rows.length,
    members: rows,
    friends: rows.filter((row) => row.friend).sort(byName),
    mutualFriends: ranked("friends"),
    mutualServers: ranked("servers"),
  };
}
