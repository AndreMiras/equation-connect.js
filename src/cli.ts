#!/usr/bin/env node
import { Command, InvalidArgumentError, Option } from "commander";
import { deleteApp, getApps } from "firebase/app";

import { createClient } from "./library";
import type { Client } from "./library";
import type { DailyEnergyHistoryType } from "./types";
import { DeviceMode, DeviceStatus, FirebaseConfig } from "./types";

const { version } = require("../package.json") as { version: string };

const addAuthOptions = (command: Command): Command =>
  command
    .requiredOption("-e, --email <email>", "Account email")
    .requiredOption("-p, --password <password>", "Account password");

const addConfigOption = (command: Command): Command =>
  command.addOption(
    new Option("-c, --config <config>", "Firebase config (equation or rointe)")
      .choices(["equation", "rointe"])
      .default("equation"),
  );

const addDeviceIdOption = (command: Command): Command =>
  command.requiredOption("-d, --device-id <deviceId>", "Device ID");

const addInstallationIdOption = (command: Command): Command =>
  command.requiredOption(
    "-i, --installation-id <installationId>",
    "Installation ID",
  );

const addZoneIdOption = (command: Command): Command =>
  command.requiredOption("-z, --zone-id <zoneId>", "Zone ID");

const parseConfig = (config: string): FirebaseConfig =>
  config === "rointe"
    ? FirebaseConfig.RointeConnect
    : FirebaseConfig.EquationConnect;

const parseTemperature = (value: string): number => {
  const temperature = Number(value);
  // Compare the entire match because "$" also matches before a final newline.
  if (
    /^[+-]?\d+(?:\.\d+)?$/.exec(value)?.[0] !== value ||
    !Number.isFinite(temperature)
  ) {
    throw new InvalidArgumentError(
      "Expected a finite temperature in plain decimal format (for example 20 or -21.5)",
    );
  }
  return temperature;
};

const parseCalendarDate = (value: string): Date => {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date.getTime()) ||
    date.getUTCFullYear() < 1 ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new InvalidArgumentError(
      "Expected a valid calendar date in YYYY-MM-DD format (year 0001-9999)",
    );
  }
  return date;
};

const runCommand = async (
  options: { email: string; password: string; config: string },
  action: (
    client: Client,
    user: Awaited<ReturnType<Client["login"]>>,
  ) => Promise<unknown>,
): Promise<void> => {
  const existingApps = new Set(getApps());
  let client: Client;
  try {
    client = createClient(parseConfig(options.config));
  } catch (error) {
    // The synchronous factory can throw after registering its default app.
    const app = getApps().find(
      (app) => app.name === "[DEFAULT]" && !existingApps.has(app),
    );
    if (app) {
      try {
        await deleteApp(app);
      } catch {
        // Preserve the acquisition failure if rollback also fails.
      }
    }
    throw error;
  }

  let uid: string;
  try {
    const user = await client.login(options.email, options.password);
    uid = user.uid;
    const result = await action(client, user);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    try {
      // Failed work skips database-dependent push-token maintenance.
      await client.logout();
    } catch {
      // Login, operation, and output failures take precedence over cleanup.
    }
    throw error;
  }
  await client.logout(uid);
};

const createProgram = (): Command => {
  const program = new Command();
  program
    .name("equation-connect")
    .description("CLI tool for controlling Equation/Rointe WiFi radiators")
    .version(version);

  // Command: login
  addConfigOption(
    addAuthOptions(
      program.command("login").description("Sign in and retrieve user info"),
    ),
  ).action(async (options) => {
    await runCommand(options, async (client, user) => {
      const userInfo = await client.getUser(user.uid);
      return { uid: user.uid, ...userInfo };
    });
  });

  // Getter commands that only need auth
  [
    {
      commandName: "getInstallations",
      description: "List all installations for the authenticated user",
      getter: async (client: ReturnType<typeof createClient>, uid: string) =>
        client.getInstallations(uid),
    },
  ].forEach(({ commandName, description, getter }) => {
    addConfigOption(
      addAuthOptions(program.command(commandName).description(description)),
    ).action(async (options) => {
      await runCommand(options, (client, user) => getter(client, user.uid));
    });
  });

  // Getter commands that need a device ID
  [
    {
      commandName: "getDevice",
      description: "Retrieve device information",
      getter: (client: ReturnType<typeof createClient>, deviceId: string) =>
        client.getDevice(deviceId),
    },
  ].forEach(({ commandName, description, getter }) => {
    addConfigOption(
      addDeviceIdOption(
        addAuthOptions(program.command(commandName).description(description)),
      ),
    ).action(async (options) => {
      await runCommand(options, (client) => getter(client, options.deviceId));
    });
  });

  // Command: getDeviceEnergy
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("getDeviceEnergy")
          .description(
            "Retrieve detailed energy history for an inclusive calendar date range",
          ),
      )
        .requiredOption(
          "--from <date>",
          "First date, inclusive (YYYY-MM-DD)",
          parseCalendarDate,
        )
        .requiredOption(
          "--to <date>",
          "Last date, inclusive (YYYY-MM-DD)",
          parseCalendarDate,
        ),
    ),
  ).action(async (options, command: Command) => {
    if (options.from > options.to) {
      command.error("--from must be on or before --to", {
        code: "commander.invalidArgument",
      });
    }

    await runCommand(options, async (client) => {
      const history: Record<string, DailyEnergyHistoryType | null> = {};
      for (
        const date = new Date(options.from.getTime());
        date <= options.to;
        date.setUTCDate(date.getUTCDate() + 1)
      ) {
        history[date.toISOString().slice(0, 10)] =
          await client.getDeviceDailyEnergy(
            options.deviceId,
            date.getUTCFullYear(),
            date.getUTCMonth() + 1,
            date.getUTCDate(),
          );
      }
      return history;
    });
  });

  // Getter commands that need installation + zone IDs
  [
    {
      commandName: "getZone",
      description: "Retrieve zone information",
      getter: (
        client: ReturnType<typeof createClient>,
        installationId: string,
        zoneId: string,
      ) => client.getZone(installationId, zoneId),
    },
    {
      commandName: "getZonePreset",
      description: "Retrieve the current zone preset",
      getter: (
        client: ReturnType<typeof createClient>,
        installationId: string,
        zoneId: string,
      ) => client.getZonePreset(installationId, zoneId),
    },
  ].forEach(({ commandName, description, getter }) => {
    addConfigOption(
      addZoneIdOption(
        addInstallationIdOption(
          addAuthOptions(program.command(commandName).description(description)),
        ),
      ),
    ).action(async (options) => {
      await runCommand(options, (client) =>
        getter(client, options.installationId, options.zoneId),
      );
    });
  });

  // Command: setDevicePower
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program.command("setDevicePower").description("Turn device on or off"),
      ).addOption(
        new Option("-v, --value <boolean>", "Power state (true or false)")
          .choices(["true", "false"])
          .makeOptionMandatory(),
      ),
    ),
  ).action(async (options) => {
    await runCommand(options, async (client) => {
      const power = options.value === "true";
      await client.setDevicePower(options.deviceId, power);
      return { power };
    });
  });

  // Command: setDevicePreset
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("setDevicePreset")
          .description("Set device preset (comfort, eco, ice)"),
      ).addOption(
        new Option("-v, --value <preset>", "Preset (comfort, eco, ice)")
          .choices([DeviceStatus.Comfort, DeviceStatus.Eco, DeviceStatus.Ice])
          .makeOptionMandatory(),
      ),
    ),
  ).action(async (options) => {
    await runCommand(options, async (client) => {
      const status = options.value as DeviceStatus;
      await client.setDevicePreset(options.deviceId, status);
      return { status };
    });
  });

  // Command: setDeviceTemperature
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("setDeviceTemperature")
          .description("Set device target temperature"),
      ).requiredOption(
        "-v, --value <number>",
        "Temperature in degrees (finite plain decimal, e.g. 20 or -21.5)",
        parseTemperature,
      ),
    ),
  ).action(async (options) => {
    await runCommand(options, async (client) => {
      await client.updateDeviceTemperature(options.deviceId, options.value);
      return { temp: options.value };
    });
  });

  // Command: setDeviceMode
  addConfigOption(
    addDeviceIdOption(
      addAuthOptions(
        program
          .command("setDeviceMode")
          .description("Set device mode (manual or auto)"),
      ).addOption(
        new Option("-v, --value <mode>", "Mode (manual or auto)")
          .choices([DeviceMode.Manual, DeviceMode.Auto])
          .makeOptionMandatory(),
      ),
    ),
  ).action(async (options) => {
    await runCommand(options, async (client) => {
      const mode = options.value as DeviceMode;
      await client.setDeviceMode(options.deviceId, mode);
      return { mode };
    });
  });

  return program;
};

const main = async (): Promise<void> => {
  const program = createProgram();
  await program.parseAsync(process.argv);
};

const describeError = (error: unknown): string => {
  try {
    const description = String(error instanceof Error ? error.message : error);
    return description || "Unknown error";
  } catch {
    return "Unknown error";
  }
};

const reportError = (error: unknown): void => {
  process.exitCode = 1;
  console.error(`error: ${describeError(error)}`);
};

if (require.main === module) {
  main().catch(reportError);
}

export { createProgram, main, reportError };
