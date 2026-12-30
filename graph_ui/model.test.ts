import { describe, expect, it } from "vitest";
import { network, readData } from "./model";
import { demo } from "./demo";
import { memberReport, reportServers } from "./reports";
import example from "../examples/network.json";

describe("relationship model", () => {
  it("merges opposite friendships and repeated memberships without merging people or server names", () => {
    const net = network(
      readData({
        ...example,
        people: example.people.map((p) => ({ ...p, name: "Same name" })),
        servers: example.servers.map((s) => ({ ...s, name: "Same name" })),
        friendships: [...example.friendships, ["102", "101"]],
        memberships: [...example.memberships, ["102", "10"]],
      }),
    );
    expect(net.graph.order).toBe(5);
    expect(net.graph.size).toBe(6);
    expect(net.get("p:102").people.size).toBe(2);
    expect(net.overlaps[0].shared).toEqual(["p:102"]);
    expect(net.overlaps[0].similarity).toBeCloseTo(1 / 3);
  });
  it("does not treat shared membership as friendship", () => {
    const net = network(readData({ ...example, friendships: [] }));
    const c = net.compare(net.people[0], net.people[1]);
    expect(c.shared).toEqual([]);
    expect(c.servers).toEqual(["s:10"]);
    expect(c.path).toEqual(["p:101", "s:10", "p:102"]);
    expect(net.path(net.people[0], net.people[1], true)).toBeNull();
    const friends = network(readData(example));
    expect(friends.path(friends.people[0], friends.people[2], true)).toEqual([
      "p:101",
      "p:102",
      "p:103",
    ]);
  });
  it("handles disconnected graphs, arbitrary names, and unequal ID namespaces", () => {
    const net = network(
      readData({
        ...example,
        people: [...example.people, { id: "10", name: "__proto__" }],
      }),
    );
    expect(net.compare(net.get("s:10"), net.get("p:10")).path).toBeNull();
  });
  it("restores the viewer and de-duplicates the legacy output", () => {
    const a = {
      is_friend: true,
      mutual_servers: ["Two"],
      mutual_friends: ["B"],
    };
    const b = { is_friend: true, mutual_servers: [], mutual_friends: ["A"] };
    const net = network(readData({ One: { A: a, B: b }, Two: { A: a } }));
    expect(net.get("p:name:A").servers.size).toBe(2);
    expect(net.get("p:name:A").people.size).toBe(2);
    expect(net.get(net.viewer!).people.size).toBe(2);
    expect(net.overlaps[0].shared).toEqual(["p:name:A"]);
    expect(net.overlaps[0].similarity).toBe(0.5);
  });
  it("rejects invalid input and dangling IDs", () => {
    for (const value of [
      [],
      {},
      null,
      { One: ["A"] },
      { version: 3 },
      { ...example, people: [{ name: "x", id: 1 }] },
      { ...example, friendships: [["101", "missing"]] },
      { ...example, friendships: [["102", "102"]] },
    ]) {
      expect(() => network(readData(value))).toThrow();
    }
  });
  it("derives all demo totals", () => {
    const net = network(demo());
    expect(net.compare(net.servers[0], net.servers[1]).shared.length).toBe(4);
    expect(net.people.length).toBe(52);
    expect(net.servers.length).toBe(6);
  });
});

describe("server member reports", () => {
  it("uses recorded members and relationships, even if graph links imply others", () => {
    const info = {
      Games: {
        Sky: {
          is_friend: true,
          mutual_friends: [],
          mutual_servers: ["Music", "Music", "Games"],
        },
        Alex: {
          is_friend: false,
          mutual_friends: ["Sam", "Sam"],
          mutual_servers: [],
        },
        Pat: {
          is_friend: false,
          mutual_friends: ["Sam", "Alex"],
          mutual_servers: ["Other"],
        },
      },
      Music: {},
    };
    const net = network(readData(info));
    const viewer = net.get(net.viewer!);
    const [games, music] = reportServers(net, false);
    expect(reportServers(net, false).map((s) => s.name)).toEqual([
      "Games",
      "Music",
    ]);
    const report = memberReport(net, games, viewer);
    expect(report.total).toBe(3);
    expect(report.friends.map((r) => r.person.name)).toEqual(["Sky"]);
    expect(report.mutualFriends.map((r) => [r.person.name, r.friends])).toEqual(
      [
        ["Pat", ["Sam", "Alex"]],
        ["Alex", ["Sam"]],
      ],
    );
    expect(report.mutualServers.map((r) => r.servers)).toEqual([
      ["Other"],
      ["Music"],
    ]);
    expect(memberReport(net, music, viewer).total).toBe(0);
  });
  it("uses the viewer's actual friends and memberships for versioned networks", () => {
    const net = network(readData({ ...example, viewerId: "101" }));
    const report = memberReport(net, net.servers[0], net.get(net.viewer!));
    expect(report.total).toBe(1);
    expect(report.friends[0].person.name).toBe("Elio");
    expect(report.mutualServers).toEqual([]);
    expect(
      memberReport(net, net.servers[1], net.get(net.viewer!)).mutualFriends[0]
        .friends,
    ).toEqual(["Elio"]);
    expect(reportServers(network(readData(example)), false)).toEqual([]);
  });
});
