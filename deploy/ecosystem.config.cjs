const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "pinyunbao",
      cwd: path.resolve(__dirname, ".."),
      script: "node_modules/next/dist/bin/next",
      args: "start -p 3000",
      instances: 1,
      exec_mode: "fork",
      max_memory_restart: "800M",
      env: { NODE_ENV: "production" },
      out_file: "/var/log/pinyunbao/out.log",
      error_file: "/var/log/pinyunbao/error.log",
      merge_logs: true,
      time: true,
    },
  ],
};
