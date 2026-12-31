// SPDX-License-Identifier: GPL-3.0-or-later
// Prototype display ranges use the Meters Designer's default metric units.
// These samples are simulated and do not come from a vehicle.
export const readings = {
  rpm: {
    name: "Engine RPM",
    unit: "rpm",
    min: 0,
    max: 8000,
    sample: 5000,
    decimals: 0,
  },
  speed: {
    name: "Speed",
    unit: "km/h",
    min: 0,
    max: 260,
    sample: 67,
    decimals: 0,
  },
  gear: { name: "Gear", unit: "", min: -1, max: 6, sample: 3, decimals: 0 },
  coolant: {
    name: "Coolant temperature",
    unit: "°C",
    min: 40,
    max: 140,
    sample: 87,
    decimals: 0,
  },
  iat: {
    name: "Intake air temperature",
    unit: "°C",
    min: -20,
    max: 100,
    sample: 27,
    decimals: 0,
  },
  outside: {
    name: "Outside temperature",
    unit: "°C",
    min: -20,
    max: 50,
    sample: 21.5,
    decimals: 1,
  },
  fuel: {
    name: "Fuel level",
    unit: "%",
    min: 0,
    max: 100,
    sample: 62,
    decimals: 0,
  },
  trip: {
    name: "Trip distance",
    unit: "km",
    min: 0,
    max: 500,
    sample: 44.2,
    decimals: 1,
  },
  consumption: {
    name: "Fuel consumption",
    unit: "L/100km",
    min: 0,
    max: 20,
    sample: 6.3,
    decimals: 1,
  },
  gLat: {
    name: "Lateral acceleration",
    unit: "g",
    min: -2,
    max: 2,
    sample: 0.15,
    decimals: 2,
  },
  gLong: {
    name: "Longitudinal acceleration",
    unit: "g",
    min: -2,
    max: 2,
    sample: 0.23,
    decimals: 2,
  },
  throttle: {
    name: "Throttle",
    unit: "%",
    min: 0,
    max: 100,
    sample: 38,
    decimals: 0,
  },
  power: {
    name: "Power",
    unit: "PS",
    min: 0,
    max: 200,
    sample: 41,
    decimals: 0,
  },
  torque: {
    name: "Torque",
    unit: "Nm",
    min: 0,
    max: 250,
    sample: 117,
    decimals: 0,
  },
};
export const readingChoices = [
  ["none", "None"],
  ...Object.entries(readings).map(([key, { name }]) => [key, name]),
];
export const isReading = (key) =>
  typeof key === "string" && Object.hasOwn(readings, key);
export function readingFormat(key, value, withUnit = false) {
  const { unit, decimals } = readings[key];
  const text =
    key === "gear" && value <= 0
      ? value < 0
        ? "R"
        : "N"
      : value.toLocaleString("en-US", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        });
  return withUnit && unit ? `${text} ${unit}` : text;
}
