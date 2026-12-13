// Permanent subprocess fixture for src/cli.executable.test.ts.
// CommonJS allows node --require to preload this for the compiled CLI without
// a TypeScript loader, while keeping the real CLI entry point and Commander.
const { writeSync } = require("node:fs");
const Module = require("node:module");

const events = [];
const scenario = process.env.CLI_TEST_SCENARIO;
const reason = (() => {
  switch (process.env.CLI_TEST_REASON) {
    case "string":
      return "Runtime failed";
    case "noncoercible":
      return Object.create(null);
    default:
      return new Error("Runtime failed");
  }
})();

const client = {
  async login() {
    events.push("login");
    if (scenario === "login") throw reason;
    return { uid: "test-uid" };
  },
  async getDevice() {
    events.push("operation");
    if (scenario === "operation" || scenario === "dual") throw reason;
    return { value: "complete" };
  },
  async logout(uid) {
    events.push(["logout", uid ?? null]);
    if (scenario === "logout") throw reason;
    if (scenario === "dual") throw new Error("Secondary cleanup failure");
  },
};

const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (
    parent?.filename === process.env.CLI_TEST_ENTRY &&
    request === "./library"
  ) {
    return {
      createClient() {
        events.push("createClient");
        return client;
      },
    };
  }
  return load.call(this, request, parent, isMain);
};

// Catch regressions even when an embedding host consumes unhandled rejections.
process.on("unhandledRejection", () => {
  events.push("unhandledRejection");
  process.exitCode = 99;
});
process.on("exit", () => writeSync(3, JSON.stringify(events)));
