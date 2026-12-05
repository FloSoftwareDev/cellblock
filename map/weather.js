// The weather changes every 3 hours and is the same for everyone. The server runs the same formula
// (private.weather in migration 0013), and adds the luck bonus to every cast.

export const WEATHER = {
  sunny: { icon: "☀️", name: "Sunny", luck: 0 },
  cloudy: { icon: "☁️", name: "Cloudy", luck: 5 },
  rain: { icon: "🌧️", name: "Rain", luck: 15 },
  fog: { icon: "🌫️", name: "Fog", luck: 10 },
  storm: { icon: "⛈️", name: "Storm", luck: 35 },
};

const SLOT_MS = 3 * 3600 * 1000;

export function weatherAt(ms) {
  const slot = Math.floor(ms / SLOT_MS);
  const r = (slot * 7919 + 13) % 100;
  const kind = r < 40 ? "sunny" : r < 65 ? "cloudy" : r < 85 ? "rain" : r < 95 ? "fog" : "storm";
  return { kind, ...WEATHER[kind], endsAt: (slot + 1) * SLOT_MS };
}

// Night is 10 PM to 6 AM in Amsterdam, the same clock as the clan bot's night fishing (private.is_night in the database).
const amsterdamHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "numeric", hourCycle: "h23" });

export function isNight(ms) {
  const h = Number(amsterdamHour.format(ms));
  return h >= 22 || h < 6;
}

// The armoured bank truck drives through town on Tuesdays and Fridays, 19:00-19:45 Amsterdam time
// (private.truck_run in the database).
const amsterdamDay = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" });

export function truckInTown(ms) {
  const parts = Object.fromEntries(amsterdamDay.formatToParts(ms).map((p) => [p.type, p.value]));
  return (parts.weekday === "Tue" || parts.weekday === "Fri") && Number(parts.hour) === 19 && Number(parts.minute) < 45;
}
