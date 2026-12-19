import EmbeddedPostgres from "embedded-postgres";
import { randomBytes } from "node:crypto";
import {
  readFile,
  readdir,
  mkdtemp,
  rm,
  cp,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const mode = process.argv[2] || "demo";
const root = await mkdtemp(join(tmpdir(), "brain-"));
const net = createServer().listen(0, "127.0.0.1");
await once(net, "listening");
const port = net.address().port;
net.close();
const password = randomBytes(32).toString("hex");
const make = (name) =>
  new EmbeddedPostgres({
    port,
    databaseDir: join(root, name),
    authMethod: "scram-sha-256",
    user: "postgres",
    password,
    persistent: true,
    initdbFlags: ["--locale=C", "--encoding=UTF8"],
    postgresFlags: [
      "-h",
      "127.0.0.1",
      "-c",
      "log_min_error_statement=panic",
      "-c",
      "log_error_verbosity=terse",
    ],
    autoRehydrateSymlinks: true,
    onLog() {},
    onError() {},
  });
const pg = make("db");
const demoDir = join(root, "files");
const demoPass = randomBytes(18).toString("hex");
// Only the integration fixtures need to create users directly.
const credentials =
  mode === "test" ? `postgres:${password}` : `brain_server:${demoPass}`;
const connection = `postgres://${credentials}@127.0.0.1:${port}/postgres`;
const env = {
  ...process.env,
  APP_ORIGIN: "",
  DATABASE_URL: connection,
  DEMO_DIR: demoDir,
  DEMO_PASSWORD: demoPass,
  DEMO_NOW: "2027-03-15T01:10:00.000Z",
  VISION_MODE: "mock",
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  OPENAI_API_KEY: "",
  NEXT_TELEMETRY_DISABLED: "1",
};
async function withDB(server, work) {
  const client = server.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
async function drill() {
  await mkdir(demoDir, { recursive: true });
  const image = await (
    await import("sharp")
  )
    .default({
      create: { width: 25, height: 20, channels: 3, background: "teal" },
    })
    .png()
    .toBuffer();
  const { id, owner } = await withDB(pg, async (c) => {
    const { user_id: owner } = (
      await c.query("select user_id from profiles limit 1")
    ).rows[0];
    const { id } = (
      await c.query(
        "insert into notes(user_id,title) values ($1,'Thử phục hồi') returning id",
        [owner],
      )
    ).rows[0];
    const file = crypto.randomUUID(),
      path = owner + "/" + file;
    await mkdir(join(demoDir, "images", owner), { recursive: true });
    await writeFile(join(demoDir, "images", path), image);
    await c.query(
      "insert into attachments(id,user_id,note_id,object_path,mime,byte_size,sha256,state) values ($1,$2,$3,$4,'image/png',$5,$6,'ready')",
      [
        file,
        owner,
        id,
        path,
        image.length,
        (await import("node:crypto"))
          .createHash("sha256")
          .update(image)
          .digest("hex"),
      ],
    );
    return { id, owner };
  });
  await pg.stop();
  started = false;
  // Only the disposable drill can retain a snapshot. Never replace a prior run.
  const keep = process.argv.includes("--keep");
  if (keep) await mkdir(".local", { recursive: true });
  const snapshot = keep
    ? await mkdtemp(join(".local", "restore-"))
    : join(root, "snapshot");
  // Snapshot after a clean stop, then boot a separate copy, not the backup.
  for (const name of ["db", "files"]) {
    const backup = join(snapshot, name);
    await cp(join(root, name), backup, { recursive: true });
    await cp(backup, join(root, "restored", name), { recursive: true });
  }
  const restored = make("restored/db");
  await restored.start();
  try {
    await withDB(restored, async (c) => {
      const row = (
        await c.query(
          "select n.title,a.object_path,a.sha256 from notes n join attachments a on a.note_id=n.id where n.id=$1 and n.user_id=$2",
          [id, owner],
        )
      ).rows[0];
      if (
        row?.title !== "Thử phục hồi" ||
        !image.equals(
          await readFile(join(root, "restored/files/images", row.object_path)),
        )
      )
        throw Error("Phục hồi không khớp");
      console.log(
        "Phục hồi bản sao riêng: ghi chú có dấu và toàn bộ byte ảnh khớp.",
      );
      if (keep) {
        const evidence = {
          checkedAt: new Date().toISOString(),
          synthetic: true,
          restoredTitle: row.title,
          image: "files/images/" + row.object_path,
          sha256: row.sha256,
          matchingBytes: image.length,
        };
        const report = join(snapshot, "result.json");
        await writeFile(report, JSON.stringify(evidence, null, 2) + "\n");
        console.log("Bản sao thử và bằng chứng:", report);
      }
    });
  } finally {
    await restored.stop();
  }
}
let started = false;
try {
  await pg.initialise();
  await pg.start();
  started = true;
  await withDB(pg, async (c) => {
    await c.query(await readFile("scripts/test-db.sql", "utf8"));
    for (const migration of (await readdir("supabase/migrations")).sort())
      await c.query(await readFile("supabase/migrations/" + migration, "utf8"));
    await c.query(
      "insert into auth.users values(gen_random_uuid(),'an@example.test'),(gen_random_uuid(),'binh@example.test'); insert into profiles(user_id) select id from auth.users",
    );
    // The fixed demo identities are not available in a real Supabase project.
    await c.query(
      `alter role brain_server login password '${demoPass}'; grant usage on schema auth to brain_server; grant select(id,email) on auth.users to brain_server`,
    );
    if (mode === "demo" || mode === "preview")
      await c.query(await readFile("scripts/seed.sql", "utf8"));
    if (["demo", "preview", "e2e"].includes(mode))
      await c.query(`insert into telegram_drafts(user_id, bot_id, chat_id, payload)
        select id, 1, 1, '{"kind":"task","title":"Rà lại kế hoạch tuần","duration_min":30,"due_at":null}'
        from auth.users where email='an@example.test'`);
  });
  if (mode === "restore") await drill();
  else {
    const args =
      mode === "test"
        ? [
            require
              .resolve("vitest/package.json")
              .replace(/package.json$/, "vitest.mjs"),
            "run",
            ...(process.argv.slice(3).length
              ? process.argv.slice(3)
              : ["tests/integration"]),
          ]
        : [
            require.resolve("next/dist/bin/next"),
            mode === "demo" ? "dev" : "start",
            "-H",
            "127.0.0.1",
            "-p",
            mode === "e2e" ? "3317" : process.env.PORT || "3000",
          ];
    const child = spawn(process.execPath, args, { stdio: "inherit", env });
    for (const signal of ["SIGINT", "SIGTERM"])
      process.once(signal, () => child.kill(signal));
    const [exit] = await once(child, "exit");
    process.exitCode = exit ?? 1;
  }
} finally {
  if (started) await pg.stop();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
