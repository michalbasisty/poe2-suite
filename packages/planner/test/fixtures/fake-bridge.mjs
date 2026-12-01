// Stands in for luajit + bridge.lua in tests: same line protocol, canned answers.
import { createInterface } from "node:readline";
const out = (o) => process.stdout.write("@@RPC " + JSON.stringify(o) + "\n");
process.stdout.write("PoB says hello on stdout\n");
process.stderr.write("PoB log line\n");
out({ id: 0, result: { ready: true } });
createInterface({ input: process.stdin }).on("line", (line) => {
  const req = JSON.parse(line);
  if (req.method === "ping") out({ id: req.id, result: { ok: true } });
  else if (req.method === "minions") out({ id: req.id, result: { minions: {} } });
  else if (req.method === "echo") out({ id: req.id, result: req.params });
  else if (req.method === "hang") {}
  else out({ id: req.id, error: "unknown method " + req.method });
});
