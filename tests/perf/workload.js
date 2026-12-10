import http from "k6/http";
import exec from "k6/execution";
import crypto from "k6/crypto";
import { Counter, Trend } from "k6/metrics";

const rate = Number(__ENV.RATE),
  warm = Number(__ENV.WARM),
  measure = Number(__ENV.MEASURE);
const root = __ENV.GATEWAY + "/v1";
const sent = new Counter("mis_sent");
const finished = new Trend("mis_response_ms", true);
// Ten staggered arrival streams implement the ten positions of the cycle.
const cycle = [
  "schedule",
  "schedule",
  "patient",
  "patient",
  "chart",
  "resultQueue",
  "resultQueue",
  "monthly",
  "book",
  "protocol",
];
const scenarios = {};
for (const [phase, start, duration] of [
  ["warmup", 0, warm],
  ["measure", warm, measure],
]) {
  for (let lane = 0; lane < cycle.length; lane++) {
    // Sample at the center of each arrival tick, never on a scenario's stop boundary.
    const offset = ((lane + 0.5) * 1000) / rate;
    scenarios[`${phase}_${lane}`] = {
      executor: "constant-arrival-rate",
      rate,
      timeUnit: "10s",
      duration: `${duration * 1000 - offset}ms`,
      startTime: `${start * 1000 + offset}ms`,
      preAllocatedVUs: Math.max(4, Math.ceil(rate / 5)),
      gracefulStop: "7s",
    };
  }
}
export const options = {
  scenarios,
  systemTags: ["scenario", "status", "error_code"],
  maxRedirects: 0,
};

function fixtureId(kind, n) {
  return crypto
    .md5(`${kind}:${n}`, "hex")
    .replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
}
const doctor = "staff/" + fixtureId("doctor", 1);
const doctorPrefix = `${root}/appointments?doctor=${doctor}&startsAt=2023-12-31T21:00:00Z&endsAt=2024-01-01T21:00:00Z`;
const shiftMs = Number(__ENV.SHIFT_MS);
const slotMs = 30 * 60 * 1000;
// One booking slot per arrival tick. Workload.js never derives one from a shared counter:
// setup() materialises the arrays and proves their keys and shift bounds first.
function bookSlots(seconds, base, prefix) {
  const slots = [],
    seen = new Set(),
    n = Math.ceil((rate / 10) * seconds) + 4;
  for (let i = 0; i < n; i++) {
    const index = base + i,
      d = 1 + (index % 100),
      startsAt = shiftMs + Math.floor(index / 100) * slotMs,
      slot = {
        doctor: "staff/" + fixtureId("doctor", d),
        schedule: "schedules/" + fixtureId("perf-write", d),
        patient: "patients/" + fixtureId("patient", d),
        startsAt: new Date(startsAt).toISOString(),
        endsAt: new Date(startsAt + slotMs).toISOString(),
        requestId: `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`,
      };
    const key = `${slot.doctor}|${slot.startsAt}`;
    if (seen.has(key)) throw new Error(`duplicate booking slot ${key}`);
    if (startsAt < shiftMs || startsAt + slotMs > shiftMs + 24 * 60 * 60 * 1000)
      throw new Error(`booking slot ${key} is outside the shift`);
    seen.add(key);
    slots.push(slot);
  }
  return slots;
}

export function setup() {
  const tokens = {};
  const login = (role) => {
    const r = http.post(
      `${root}/sessions:login`,
      JSON.stringify({ login: role, password: __ENV.DEMO_PASSWORD }),
      { headers: { "Content-Type": "application/json" }, timeout: "10s" },
    );
    if (r.status !== 200 || !r.json("token") || r.json("staff.role") !== role)
      throw new Error(`login ${role}: HTTP ${r.status}`);
    tokens[role] = r.json("token");
  };
  login("doctor");
  login("registrar");
  login("admin");
  const auth = { headers: { Authorization: `Bearer ${tokens.doctor}` } };
  // GetChart is authorized for the patient whose open encounter belongs to this doctor.
  const encounters = [];
  let page = "";
  const needed = Math.ceil((rate / 10) * (warm + measure)) + 8;
  do {
    const query = `/encounters?doctor=${doctor}&pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`;
    const r = http.get(root + query, auth);
    if (r.status !== 200) throw new Error(`list encounters: HTTP ${r.status}`);
    const body = r.json();
    for (const item of body.items || [])
      if (!item.closedAt) encounters.push({ encounter: item.name, patient: item.patient });
    page = body.nextPageToken || "";
  } while (page && encounters.length < needed);
  const nWarm = Math.ceil((rate / 10) * warm) + 4;
  const protocol = { warmup: encounters.slice(0, nWarm), measure: encounters.slice(nWarm, nWarm + needed) };
  if (protocol.measure.length < needed - nWarm)
    throw new Error(`protocol fixture has ${encounters.length} open encounters, need ${needed}`);
  if (!protocol.measure[0]) throw new Error("chart fixture has no open encounter");
  return {
    tokens,
    book: { warmup: bookSlots(warm, 0, "fefe0001"), measure: bookSlots(measure, 1000, "fefe0002") },
    protocol,
    patientName: "Демо Пациент 500",
    chartPatient: protocol.measure[0].patient,
  };
}

export default function (data) {
  const [phase, lane] = exec.scenario.name.split("_"),
    k = Number(lane),
    op = cycle[k],
    i = exec.scenario.iterationInTest;
  let role = "doctor",
    url = doctorPrefix,
    body = null,
    resource,
    slot;
  if (op === "patient") {
    role = "registrar";
    url = `${root}/patients?query=${encodeURIComponent(data.patientName)}&pageSize=1`;
  }
  if (op === "chart") url = `${root}/${data.chartPatient}/chart`;
  if (op === "resultQueue") url = `${root}/resultQueue`;
  if (op === "monthly") {
    role = "admin";
    url = `${root}/monthlyWorkloads?month=2024-01`;
  }
  if (op === "book") {
    role = "registrar";
    slot = data.book[phase][i];
    if (!slot) throw new Error(`missing booking slot ${phase}/${i}`);
    url = `${root}/appointments`;
    resource = {
      doctor: slot.doctor,
      schedule: slot.schedule,
      patient: slot.patient,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
    };
    body = JSON.stringify({ resource, requestId: slot.requestId });
  }
  if (op === "protocol") {
    slot = data.protocol[phase][i];
    if (!slot) throw new Error(`missing protocol slot ${phase}/${i}`);
    url = `${root}/records`;
    body = JSON.stringify({ resource: { encounter: slot.encounter, diagnosis: "Нагрузочный протокол" }, etag: "0" });
  }
  const tags = { phase, op };
  const params = {
    tags,
    timeout: "5s",
    headers: {
      Authorization: `Bearer ${data.tokens[role]}`,
      "Content-Type": "application/json",
    },
  };
  sent.add(1, tags);
  const r = http.request(body === null ? "GET" : "POST", url, body, params);
  let error = "";
  if (r.status !== 200) {
    let grpc;
    try {
      grpc = r.json("code");
    } catch (_) {
      /* Non-JSON proxy/transport error. */
    }
    error = `http:${r.status};k6:${r.error_code || 0};grpc:${Number.isInteger(grpc) ? grpc : "-"}`;
  } else {
    // A login page, an empty fixture, or a stale idempotent reply is not useful work.
    try {
      const p = r.json(),
        items = p.items;
      const valid =
        op === "book"
          ? p.name.startsWith("appointments/") &&
            p.status === "BOOKED" &&
            p.patient === resource.patient &&
            p.schedule === resource.schedule &&
            Date.parse(p.startsAt) === Date.parse(resource.startsAt)
          : op === "protocol"
            ? p.name.startsWith("records/") && p.encounter === slot.encounter && p.version === 1
            : op === "schedule"
              ? items.length === 10 && items[0].doctor === doctor
              : op === "patient"
                ? items.length === 1 && items[0].fullName === data.patientName
                : op === "chart"
                  ? p.patient.name === data.chartPatient && Array.isArray(p.encounters) && p.encounters.length > 0
                  : op === "monthly"
                    ? items[0].month === "2024-01" && items[0].completedCount > 0
                    : items[0].name.startsWith("results/");
      if (!valid) error = "unexpected_payload";
    } catch (_) {
      error = "unexpected_payload";
    }
  }
  finished.add(r.timings.duration, {
    ...tags,
    result: error || "ok",
    timeout: String(r.error_code === 1050 || r.error_code === 1211),
  });
}
