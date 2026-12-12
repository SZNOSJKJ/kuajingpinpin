import { existsSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

const port = 55432;
const user = "pinyunbao";
const password = "pinyunbao";
const database = "pinyunbao";

const pg = new EmbeddedPostgres({
  databaseDir: "./.pgdata",
  port,
  user,
  password,
  persistent: true,
  authMethod: "password",
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  autoRehydrateSymlinks: true,
  onLog: (message) => {
    if (/ready to accept connections/i.test(message)) {
      console.log(`READY postgres://${user}:${password}@localhost:${port}/${database}`);
    }
  },
});

// 数据目录已初始化时跳过 initdb，避免重启本地数据库时报错
if (!existsSync("./.pgdata/PG_VERSION")) {
  await pg.initialise();
}
await pg.start();

try {
  await pg.createDatabase(database);
  console.log(`CREATED database ${database}`);
} catch (error) {
  console.log(`DATABASE_EXISTS ${database}`);
}

console.log(`LISTENING ${port}`);
process.stdin.resume();

async function shutdown() {
  try {
    await pg.stop();
  } finally {
    process.exit(0);
  }
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
