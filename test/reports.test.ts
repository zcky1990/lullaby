import { equal, ok } from "node:assert/strict";

const daily = await import("../src/server/reports/daily.ts");
const timeline = await import("../src/server/reports/timeline.ts");

Deno.test("reports: timestamp SQLite dinormalkan ke ISO UTC", () => {
  equal(timeline.toIsoTimestamp("2025-01-31 09:12:03"), "2025-01-31T09:12:03.000Z");
  equal(timeline.toIsoTimestamp("2025-01-31T09:12:03.500Z"), "2025-01-31T09:12:03.500Z");
  equal(timeline.toIsoTimestamp(""), null);
  equal(timeline.toIsoTimestamp(null), null);
  equal(timeline.toIsoTimestamp("bukan tanggal"), null);
});

Deno.test("reports: describeEvent mengambil judul + status dari payload", () => {
  equal(
    timeline.describeEvent({ title: "Tiket A", status: "In Progress" }),
    "Tiket A · In Progress",
  );
  equal(timeline.describeEvent({ workflow_name: "nightly" }), "nightly");
  equal(timeline.describeEvent({ path: "/tmp/a.json", scope: "global" }), "/tmp/a.json · global");
  equal(timeline.describeEvent({}), null);
  equal(timeline.describeEvent(null), null);
});

Deno.test("reports: timeline menyaring noise, tipe, project, since, dan limit", () => {
  const rows = [
    {
      id: 1,
      type: "ticket.transitioned",
      payload: JSON.stringify({ projectId: "p1", title: "Tiket A", status: "Done" }),
      created_at: "2025-01-31 08:00:00",
    },
    {
      id: 2,
      type: "workflow.step.log",
      payload: JSON.stringify({ projectId: "p1" }),
      created_at: "2025-01-31 08:05:00",
    },
    {
      id: 3,
      type: "backup.exported",
      payload: JSON.stringify({ scope: "global", path: "/data/backups/a.json" }),
      created_at: "2025-01-31 09:00:00",
    },
    {
      id: 4,
      type: "workflow.run.finished",
      payload: JSON.stringify({ projectId: "p2", status: "success", workflowName: "nightly" }),
      created_at: "2025-01-31 10:00:00",
    },
    { id: 5, type: "hello", payload: "null", created_at: "2025-01-31 10:05:00" },
  ];

  const all = timeline.buildTimeline(rows);
  equal(all.total, 3);
  equal(all.entries[0].id, 4);
  equal(all.entries[0].label, "nightly · success");
  equal(all.entries[1].id, 3);
  equal(all.entries[1].projectId, null);
  equal(all.entries[2].id, 1);

  const tickets = timeline.buildTimeline(rows, { types: ["ticket"] });
  equal(tickets.entries.length, 1);
  equal(tickets.entries[0].type, "ticket.transitioned");

  const project = timeline.buildTimeline(rows, { projectId: "p2" });
  equal(project.entries.length, 1);
  equal(project.entries[0].id, 4);

  const since = timeline.buildTimeline(rows, { since: "2025-01-31T09:30:00.000Z" });
  equal(since.entries.length, 1);
  equal(since.total, 1);

  const limited = timeline.buildTimeline(rows, { limit: 1 });
  equal(limited.entries.length, 1);
  equal(limited.total, 3);

  const noisy = timeline.buildTimeline(rows, { includeNoise: true });
  equal(noisy.total, 4);
});

Deno.test("reports: limit timeline dibatasi 1..500", () => {
  equal(timeline.clampTimelineLimit(undefined), timeline.TIMELINE_DEFAULT_LIMIT);
  equal(timeline.clampTimelineLimit("0"), 1);
  equal(timeline.clampTimelineLimit(9000), timeline.TIMELINE_MAX_LIMIT);
  equal(timeline.clampTimelineLimit("25"), 25);
  equal(timeline.clampTimelineLimit("abc"), timeline.TIMELINE_DEFAULT_LIMIT);
});

Deno.test("reports: parseDay menolak tanggal tidak valid", () => {
  const day = daily.parseDay("2025-01-31");
  ok(day);
  equal(new Date(day!.start).toISOString(), "2025-01-31T00:00:00.000Z");
  equal(new Date(day!.end).toISOString(), "2025-02-01T00:00:00.000Z");

  equal(daily.parseDay("2025-02-30"), null);
  equal(daily.parseDay("31-01-2025"), null);
  equal(daily.parseDay(""), null);
  equal(daily.todayUtc(new Date("2025-07-04T23:00:00Z")), "2025-07-04");
});

Deno.test("reports: ringkasan harian menghitung tiket, workflow, dan event", () => {
  const report = daily.buildDailyReport({
    date: "2025-01-31",
    events: [
      { type: "ticket.transitioned", ts: "2025-01-31T08:00:00.000Z", projectId: "p1" },
      { type: "ticket.transitioned", ts: "2025-01-31T08:10:00.000Z", projectId: "p1" },
      { type: "backup.exported", ts: "2025-01-31T09:00:00.000Z" },
      { type: "ticket.created", ts: "2025-01-30T23:59:59.000Z", projectId: "p1" },
    ],
    projects: [
      { id: "p1", name: "Alpha" },
      { id: "p2", name: "Beta" },
    ],
    tickets: [
      {
        projectId: "p1",
        id: "t1",
        title: "Selesai",
        status: "Done",
        updatedAt: "2025-01-31T10:00:00.000Z",
      },
      {
        projectId: "p1",
        id: "t2",
        title: "Jalan",
        status: "In Progress",
        updatedAt: "2025-01-31T11:00:00.000Z",
      },
      {
        projectId: "p2",
        id: "t3",
        title: "Kemarin",
        status: "Done",
        updatedAt: "2025-01-30T11:00:00.000Z",
      },
    ],
    runs: [
      {
        projectId: "p1",
        workflowName: "nightly",
        status: "success",
        startedAt: "2025-01-31T02:00:00.000Z",
      },
      {
        projectId: "p2",
        workflowName: "deploy",
        status: "failed",
        startedAt: "2025-01-31T03:00:00.000Z",
      },
      {
        projectId: "p2",
        workflowName: "deploy",
        status: "success",
        startedAt: "2025-01-29T03:00:00.000Z",
      },
    ],
    highlights: [
      { type: "backup.exported", ts: "2025-01-31T09:00:00.000Z", label: "global" },
      { type: "ticket.transitioned", ts: "2025-01-31T08:10:00.000Z", label: "Tiket A · Done" },
      { type: "app.started", ts: "2025-01-28T08:10:00.000Z", label: null },
    ],
  });

  equal(report.date, "2025-01-31");
  equal(report.totals.events, 3);
  equal(report.totals.ticketsDone, 1);
  equal(report.totals.ticketsTouched, 2);
  equal(report.totals.workflowRuns, 2);
  equal(report.totals.workflowFailed, 1);

  equal(report.byType[0].type, "ticket.transitioned");
  equal(report.byType[0].count, 2);

  const alpha = report.projects.find((project) => project.id === "p1");
  equal(alpha?.events, 2);
  equal(alpha?.ticketsDone, 1);
  equal(alpha?.workflowRuns, 1);
  const beta = report.projects.find((project) => project.id === "p2");
  equal(beta?.ticketsTouched, 0);
  equal(beta?.workflowFailed, 1);

  equal(report.highlights.length, 2);
  equal(report.highlights[0].type, "backup.exported");
});

Deno.test("reports: ringkasan harian untuk hari kosong tetap punya bentuk valid", () => {
  const report = daily.buildDailyReport({
    date: "2025-03-01",
    events: [],
    projects: [{ id: "p1", name: "Alpha" }],
    tickets: [],
    runs: [],
  });
  equal(report.totals.events, 0);
  equal(report.byType.length, 0);
  equal(report.highlights.length, 0);
  equal(report.projects.length, 1);
  equal(report.projects[0].events, 0);
});
