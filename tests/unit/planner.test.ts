import { describe, expect, it } from "vitest";
import { ZONE, type Entry, type Task, type WorkHours } from "@/domain/model";
import { planSchedule, type PlanInput } from "@/domain/planner";

const time = (hm: string, day = 15) =>
  new Date(`2027-03-${day}T${hm}+07:00`).toISOString();
const meta = {
  version: 1,
  created_at: time("07:00"),
  updated_at: time("07:00"),
  note_id: null,
};
const hours: WorkHours = Array.from({ length: 7 }, (_, i) =>
  i < 5
    ? [
        ["08:30", "12:00"],
        ["13:30", "17:30"],
      ]
    : [],
);
const task = (
  id: string,
  duration_min: number,
  due?: string,
  priority = 2,
): Task => ({
  ...meta,
  id,
  title: id,
  duration_min,
  priority,
  due_at: due ? time(due) : null,
  status: "open",
  completed_at: null,
});
const slot = (start: string, end: string) => ({
  starts_at: time(start),
  ends_at: time(end),
});
const busy = (
  start: string,
  end: string,
  task_id: string | null = null,
): Entry => ({
  ...meta,
  id: `entry-${start}`,
  title: task_id ?? "Họp",
  task_id,
  kind: task_id ? "block" : "event",
  ...slot(start, end),
  locked: false,
  cancelled_at: null,
  dismissed_at: null,
});
const input = (
  tasks: Task[],
  entries: Entry[] = [],
  options: Partial<PlanInput> = {},
): PlanInput => ({
  tasks,
  entries,
  workHours: hours,
  days: 1,
  mode: "new",
  timezone: ZONE,
  now: time("08:10"),
  taskIds: tasks.map((t) => t.id),
  ...options,
});
const meeting = busy("09:00", "10:00");
const slide = task("A", 60, "12:00");
const old = busy("10:00", "11:00", "A");
const draft = { title: "Cuộc gọi", note_id: null, ...slot("10:00", "10:30") };
const replan = { mode: "replan" as const, draft };
const change = (task_id: string | null, start: string, end: string) => ({
  task_id,
  ...slot(start, end),
});

const fixtures: [string, PlanInput, object][] = [
  [
    "S01",
    input([slide], [meeting]),
    { additions: [change("A", "10:00", "11:00")], canApply: true },
  ],
  [
    "S02",
    input([task("A", 30, "09:00")], [meeting]),
    { additions: [change("A", "08:30", "09:00")] },
  ],
  [
    "S03",
    input([task("A", 60, "15:00")], [busy("08:30", "11:30")]),
    { additions: [change("A", "13:30", "14:30")] },
  ],
  [
    "S04",
    input([task("A", 45, "11:00")], [], { now: time("10:07") }),
    { additions: [change("A", "10:15", "11:00")] },
  ],
  [
    "S05",
    input([task("A", 60, "10:45")], [meeting]),
    {
      additions: [],
      unscheduled: [
        { task_id: "A", reason: expect.stringContaining("45 phút") },
      ],
    },
  ],
  [
    "S06",
    input([task("A", 30, "11:00", 1), task("B", 30, "09:00", 3)]),
    {
      additions: [change("B", "08:30", "09:00"), change("A", "09:00", "09:30")],
    },
  ],
  [
    "S07",
    input([task("A", 30, "11:00", 3), task("B", 30, "11:00", 1)]),
    {
      additions: [change("B", "08:30", "09:00"), change("A", "09:00", "09:30")],
    },
  ],
  [
    "S08",
    input([slide], [meeting, old], replan),
    {
      moves: [
        { ...change("A", "10:30", "11:30"), from: slot("10:00", "11:00") },
      ],
      additions: [change(null, "10:00", "10:30")],
      canApply: true,
    },
  ],
  [
    "S09",
    input([slide], [meeting, { ...old, locked: true }], replan),
    { moves: [], conflicts: [{ entryId: old.id }], canApply: false },
  ],
  [
    "S10",
    input([task("A", 60, "11:00")], [meeting, old], replan),
    { moves: [], unscheduled: [{ task_id: "A" }], canApply: false },
  ],
  [
    "S11",
    input([task("A", 30, "08:00", 1), task("B", 30)]),
    {
      unscheduled: [
        { task_id: "A", reason: expect.stringMatching(/quá hạn/i) },
      ],
      additions: [change("B", "08:30", "09:00")],
      canApply: true,
    },
  ],
  [
    "S12",
    input([task("A", 15)], [busy("08:30", "12:00"), busy("13:30", "17:30")]),
    { additions: [], unscheduled: [{ task_id: "A" }], canApply: false },
  ],
];

describe("Sao Mai", () => {
  it.each(fixtures)("%s", (_, args, expected) => {
    const original = structuredClone(args);
    const result = planSchedule(args);
    expect(result).toMatchObject(expected);
    expect(args).toEqual(original);
    expect(planSchedule(args)).toEqual(result);
    expect(
      planSchedule({
        ...args,
        tasks: [...args.tasks].reverse(),
        entries: [...args.entries].reverse(),
        taskIds: [...args.taskIds].reverse(),
      }),
    ).toEqual(result);
  });
});

it("keeps a valid old time even with an earlier gap and schedules existing blocks before new work", () => {
  const b = task("B", 90, "10:00");
  expect(
    planSchedule(input([b, slide], [old], { mode: "replan" })),
  ).toMatchObject({ moves: [], additions: [change("B", "08:30", "10:00")] });
  expect(
    planSchedule(
      input([b, slide], [old], {
        mode: "replan",
        draft: { ...draft, ...slot("10:00", "12:00") },
      }),
    ),
  ).toMatchObject({
    moves: [change("A", "08:30", "09:30")],
    unscheduled: [{ task_id: "B" }],
    canApply: true,
  });
});

it("never displaces in-progress, unselected, out-of-range or fixed entries", () => {
  for (const args of [
    input([slide], [old], { ...replan, now: time("10:00") }),
    input([slide], [old], { ...replan, taskIds: [] }),
    input([slide], [{ ...old, ends_at: time("00:30", 16) }], replan),
    input([slide], [busy("10:15", "10:45")], replan),
  ])
    expect(planSchedule(args)).toMatchObject({
      canApply: false,
      moves: [],
      conflicts: [{ reason: expect.any(String) }],
    });
  expect(planSchedule(input([slide], [old]))).toMatchObject({
    additions: [],
    moves: [],
  });
});

it("respects selection, status, cancellation, exact and fractional quarter boundaries", () => {
  const args = input(
    [
      slide,
      task("B", 15),
      { ...task("C", 15), status: "done" },
      { ...task("D", 15), status: "cancelled" },
    ],
    [{ ...old, cancelled_at: time("08:00") }],
    { taskIds: ["A", "C", "D"], now: time("10:15") },
  );
  expect(planSchedule(args)).toMatchObject({
    additions: [change("A", "10:15", "11:15")],
    unscheduled: [],
  });
  expect(planSchedule({ ...args, now: time("10:15:00.001") })).toMatchObject({
    additions: [change("A", "10:30", "11:30")],
  });
});

it("orders ties by creation and ID, no deadline last", () => {
  const tasks = [
    task("C", 15),
    task("A", 15),
    { ...task("B", 15), created_at: time("06:00") },
    task("D", 15, "17:30", 3),
  ];
  expect(planSchedule(input(tasks)).additions.map((a) => a.task_id)).toEqual([
    "D",
    "B",
    "A",
    "C",
  ]);
});

it("packs seven local days without overlap, overtime, splitting, or crossing deadlines", () => {
  const tasks = Array.from({ length: 40 }, (_, i) => task(String(i), 60));
  tasks[0].due_at = time("09:30", 16);
  const entries = [
    busy("08:30", "12:00"),
    busy("13:30", "17:30"),
    { ...meeting, starts_at: time("09:37", 17), ends_at: time("10:13", 17) },
  ];
  const result = planSchedule(input(tasks, entries, { days: 7 }));
  expect(result.additions[0]).toMatchObject({
    starts_at: time("08:30", 16),
    ends_at: time("09:30", 16),
  });
  expect(result.additions.at(-1)?.ends_at).toBe(time("17:30", 19));
  expect(result.additions.length + result.unscheduled.length).toBe(
    tasks.length,
  );
  const occupied = entries.map(({ starts_at, ends_at }) => ({
    starts_at,
    ends_at,
  }));
  for (const { task_id, starts_at, ends_at } of result.additions) {
    const day = new Date(Date.parse(starts_at) + 7 * 3600000).getUTCDate();
    expect(
      hours[day - 15].some(
        ([a, b]) => time(a, day) <= starts_at && ends_at <= time(b, day),
      ),
    ).toBe(true);
    expect(Date.parse(starts_at) % 900000).toBe(0);
    expect(Date.parse(ends_at) - Date.parse(starts_at)).toBe(3600000);
    const due = tasks[Number(task_id)].due_at;
    if (due) expect(Date.parse(ends_at)).toBeLessThanOrEqual(Date.parse(due));
    expect(
      occupied.some((o) => o.starts_at < ends_at && starts_at < o.ends_at),
    ).toBe(false);
    occupied.push({ starts_at, ends_at });
  }
});
