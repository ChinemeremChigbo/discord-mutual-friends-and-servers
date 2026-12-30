import type { Dataset, Pair } from "./model";

// A fictional network with stable IDs independent of display names.
export function demo(): Dataset {
  const names = [
    "Game Night",
    "Photo Club",
    "Trail Crew",
    "The Studio",
    "Vinyl Club",
    "Design Lab",
  ];
  const people = [
    "Maya",
    "Jules",
    "Noor",
    "Finn",
    "Wren",
    "Inez",
    "Liv",
    "Ben",
    "Zuri",
    "Arlo",
    "Kai",
    "Tess",
    "Ada",
    "Lena",
    "Owen",
    "Sage",
    "Jo",
    "Indra",
    "River",
    "Emil",
    "Ari",
    "Bea",
    "Kit",
    "Alex",
    "Mina",
    "Theo",
    "Cora",
    "Jamie",
    "Serena",
    "Ash",
    "Morgan",
    "Sam",
    "Dev",
    "Lou",
    "Max",
    "Imani",
    "Ezra",
    "Leah",
    "Cleo",
    "Jin",
    "Liam",
    "Jordan",
    "Mae",
    "Nia",
    "Leo",
    "Luca",
    "Eli",
    "Remy",
    "Bella",
    "Bo",
    "Gray",
    "Erin",
  ];
  const groups = [
    [0, 1, 2, 3, 5, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
    [0, 1, 2, 6, 7, 8, 9, 14, 23, 24, 25, 26, 27, 28, 29, 30, 31],
    [0, 3, 4, 13, 23, 24, 32, 33, 34, 35, 36],
    [6, 7, 8, 9, 10, 11, 25, 37, 38, 39, 40, 41, 42],
    [9, 10, 11, 12, 37, 38, 43, 44, 45, 46],
    [26, 27, 28, 32, 33, 43, 44, 47, 48, 49, 50, 51],
  ];
  const friendships: Pair[] = [
    [0, 1],
    [0, 3],
    [0, 6],
    [1, 2],
    [2, 9],
    [3, 4],
    [4, 5],
    [6, 7],
    [7, 10],
    [8, 9],
    [8, 11],
    [9, 12],
    [10, 11],
    [11, 12],
  ].map(([a, b]) => [String(a), String(b)]);
  for (const group of groups)
    for (let i = 1; i < group.length; i++) {
      if (group[i] >= 13)
        friendships.push([String(group[i - 1]), String(group[i])]);
    }
  const entry = (name: string, i: number) => ({ id: String(i), name });
  return {
    version: 1,
    people: people.map(entry),
    servers: names.map(entry),
    friendships,
    memberships: groups.flatMap((group, i) =>
      group.map((id): Pair => [String(id), String(i)]),
    ),
  };
}
