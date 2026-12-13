import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { version } from "../package.json";

const root = resolve(import.meta.dirname, "..");
let temporaryDirectory: string;

beforeAll(() => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), "equation-connect-cli-"));
  mkdirSync(join(temporaryDirectory, "dist"));
  symlinkSync(
    join(root, "node_modules"),
    join(temporaryDirectory, "node_modules"),
    "junction",
  );
  writeFileSync(
    join(temporaryDirectory, "package.json"),
    JSON.stringify({ version }),
  );
  const { config } = ts.readConfigFile(
    join(root, "tsconfig.json"),
    ts.sys.readFile,
  );
  const { options } = ts.convertCompilerOptionsFromJson(
    config.compilerOptions,
    root,
  );
  for (const name of ["cli", "types"]) {
    const compiled = ts.transpileModule(
      readFileSync(join(root, `src/${name}.ts`), "utf8"),
      { compilerOptions: options },
    );
    writeFileSync(
      join(temporaryDirectory, `dist/${name}.js`),
      compiled.outputText,
    );
  }
});

afterAll(() => {
  if (temporaryDirectory)
    rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe.each(["source", "compiled"])("%s CLI executable", (kind) => {
  const launch = (scenario: string, reason = "error", args?: string[]) => {
    const entry =
      kind === "source"
        ? join(root, "src/cli.ts")
        : join(temporaryDirectory, "dist/cli.js");
    const result = spawnSync(
      process.execPath,
      [
        "--no-warnings",
        ...(kind === "source" ? ["--require", "tsx/cjs"] : []),
        "--require",
        join(root, "test/cli/runtime-preload.cjs"),
        entry,
        ...(args ?? [
          "getDevice",
          "--email",
          "user@example.com",
          "--password",
          "synthetic",
          "--device-id",
          "device-1",
        ]),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          CLI_TEST_ENTRY: entry,
          CLI_TEST_SCENARIO: scenario,
          CLI_TEST_REASON: reason,
        },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe", "pipe"],
        timeout: 10000,
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    const events = JSON.parse(result.output[3] as string);
    expect(events).not.toContain("unhandledRejection");
    return { ...result, events };
  };

  it("completes the operation, output, and UID-aware cleanup successfully", () => {
    const result = launch("success");

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ value: "complete" });
    expect(result.stderr).toBe("");
    expect(result.events).toEqual([
      "createClient",
      "login",
      "operation",
      ["logout", "test-uid"],
    ]);
  });

  it.each(["login", "operation", "logout", "dual"])(
    "owns the %s rejection and reports the primary failure once",
    (scenario) => {
      const result = launch(scenario);

      expect(result.status).toBe(1);
      expect(result.stderr).toBe("error: Runtime failed\n");
      if (scenario === "logout") {
        expect(JSON.parse(result.stdout)).toEqual({ value: "complete" });
      } else {
        expect(result.stdout).toBe("");
      }
      expect(result.events).toEqual([
        "createClient",
        "login",
        ...(scenario === "login" ? [] : ["operation"]),
        ["logout", scenario === "logout" ? "test-uid" : null],
      ]);
    },
  );

  it.each([
    ["string", "Runtime failed"],
    ["noncoercible", "Unknown error"],
  ])("formats a %s rejection safely", (reason, description) => {
    const result = launch("operation", reason);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(`error: ${description}\n`);
  });

  it.each([
    [["--help"], 0, "Usage: equation-connect"],
    [["--version"], 0, version],
    [["getDevice"], 1, "required option"],
    [
      [
        "setDevicePower",
        "--email",
        "synthetic",
        "--password",
        "synthetic",
        "--device-id",
        "device-1",
        "--value",
        "TRUE",
      ],
      1,
      "Allowed choices",
    ],
  ] as const)("retains Commander handling for %j", (args, status, output) => {
    const result = launch("success", "error", [...args]);

    expect(result.status).toBe(status);
    expect(status === 0 ? result.stdout : result.stderr).toContain(output);
    expect(status === 0 ? result.stderr : result.stdout).toBe("");
    expect(result.events).toEqual([]);
  });
});
