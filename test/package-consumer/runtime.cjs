const assert = require("node:assert/strict");
const equationConnect = require("equation-connect");

assert.equal(typeof equationConnect.createClient, "function");
assert.equal(equationConnect.FirebaseConfig.EquationConnect, 0);
assert.equal(equationConnect.DeviceMode.Auto, "auto");
assert.equal(equationConnect.DeviceStatus.Comfort, "comfort");
assert.equal(equationConnect.deviceByIdPath("device-1"), "devices/device-1");
assert.equal(
  equationConnect.deviceDailyEnergyPath("device-1", 2026, 1, 2),
  "history_statistics/device-1/daily/2026/01/02/energy",
);
assert.equal(
  equationConnect.deviceMonthlyEnergyPath("device-1", 2026, 1),
  "history_statistics/device-1/totals/energy/2026/01",
);
assert.equal(
  equationConnect.deviceYearlyEnergyPath("device-1", 2026),
  "history_statistics/device-1/totals/energy/2026",
);
