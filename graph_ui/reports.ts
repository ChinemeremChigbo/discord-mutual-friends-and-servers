import { common, type Entity, type Network } from "./model";

/** The servers you can list: those a scan read, or else every one. */
export function listedServers({ data, servers, get }: Network) {
  return data.serverInfo
    ? Object.keys(data.serverInfo).map((name) => get("s:" + name))
    : servers;
}

export type Member = {
  person: Entity;
  friend: boolean;
  friends: Entity[];
  servers: Entity[];
};

/** What you share with each person in one server, or in every server. */
export function memberReport(net: Network, server?: Entity): Member[] {
  const info = net.data.serverInfo;
  const raw =
    server && info && Object.hasOwn(info, server.name) && info[server.name];
  // Use the recorded rows for one server, as the graph also holds inferred members.
  if (raw)
    return Object.entries(raw).map(([name, details]) => ({
      person: net.get("p:name:" + name),
      friend: details.is_friend,
      friends: [...new Set(details.mutual_friends)].map((n) =>
        net.get("p:name:" + n),
      ),
      servers: [...new Set(details.mutual_servers)]
        .filter((s) => s !== server.name)
        .map((s) => net.get("s:" + s)),
    }));
  const viewer = net.viewer ? net.get(net.viewer) : undefined;
  const all = server ? [...server.people].map(net.get) : net.people;
  // Without a viewer, show each person's own friends and servers instead.
  return all
    .filter((person) => person !== viewer)
    .map((person) => ({
      person,
      friend: !!viewer?.people.has(person.id),
      friends: (viewer
        ? common(viewer.people, person.people)
        : [...person.people]
      ).map(net.get),
      servers: (viewer
        ? common(viewer.servers, person.servers)
        : [...person.servers]
      )
        .filter((id) => id !== server?.id)
        .map(net.get),
    }));
}
