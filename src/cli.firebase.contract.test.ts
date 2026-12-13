import { deleteApp, getApps } from "firebase/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProgram } from "./cli";
import { createClient } from "./library";

const run = (config: string) =>
  createProgram().parseAsync([
    "node",
    "equation-connect",
    "getDevice",
    "--email",
    "synthetic@example.com",
    "--password",
    "synthetic",
    "--device-id",
    "synthetic",
    "--config",
    config,
  ]);

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(getApps().map(deleteApp));
});

describe("CLI acquisition with the real Firebase SDK", () => {
  it.each(["equation", "rointe"])(
    "rolls back a newly introduced %s app after service initialization fails",
    async (config) => {
      vi.stubEnv("FIREBASE_DATABASE_EMULATOR_HOST", "127.0.0.1:9000/not-root");
      expect(getApps()).toEqual([]);

      await expect(run(config)).rejects.toThrow("must point to the root");

      expect(getApps()).toEqual([]);
    },
  );

  it("preserves a preexisting app when conflicting provider acquisition fails", async () => {
    const client = createClient();
    const app = client.auth.app;

    await expect(run("rointe")).rejects.toMatchObject({
      code: "app/duplicate-app",
    });
    expect(getApps()).toEqual([app]);
    expect(app.name).toBe("[DEFAULT]");
  });
});
