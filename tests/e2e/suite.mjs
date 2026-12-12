import { setTimeout as delay } from "node:timers/promises";
import { createHmac } from "node:crypto";
import {
  boot,
  finish,
  login,
  api,
  password,
  utc,
  local,
  id,
  one,
  proof,
  assert,
} from "./harness.mjs";
import { registrar } from "./registrar.mjs";
import { clinical } from "./clinical.mjs";
import { administer } from "./admin.mjs";
import { portal } from "./portal.mjs";
import { portalAcceptance } from "./portal-acceptance.mjs";

let passed = false;
try {
  await boot();
  const admin = await login("admin");
  const doctors = [];
  for (const [login, fullName] of [
    ["e2e-doctor", "А Врач Приёмочный"],
    ["e2e-substitute", "Б Врач Замещающий"],
  ]) {
    await api(admin, "staff", {
      resource: { fullName, login, role: "doctor", specialty: "Терапия" },
      password,
    });
    doctors.push(login);
  }
  const [reg, doc, other] = await Promise.all(
    ["registrar", ...doctors].map(login),
  );
  // Exercise expiration independently of a malformed signature. This fixture has always
  // been expired; the isolated Compose key and credential never enter logs or artifacts.
  const encode = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const expired =
    encode({ alg: "HS256", typ: "JWT" }) +
    "." +
    encode({ sub: id(doc.staff.name), aud: ["mis"], iat: 1, exp: 2 });
  await api(
    {
      token:
        expired +
        "." +
        createHmac("sha256", process.env.TOKEN_SECRET)
          .update(expired)
          .digest("base64url"),
    },
    "resultQueue",
    undefined,
    16,
  );
  let now = Date.now();
  const midnight =
    Date.parse(local(now).slice(0, 10) + "T00:00:00+03:00") + 86400000;
  // StartAppointment requires today and booking requires the future. If today's last
  // five minutes cannot fit the booking/start workflow, use the next real clinic day.
  if (midnight - now < 6 * 60000) {
    await delay(midnight - now + 1000);
    now = Date.now();
  }
  const day = Date.parse(local(now).slice(0, 10) + "T00:00:00+03:00"),
    base = Math.ceil((now + 3 * 60000) / 60000) * 60000;
  const shifts = [];
  for (const role of [doc, other])
    shifts.push(
      await api(reg, "schedules", {
        resource: {
          doctor: role.staff.name,
          startsAt: utc(day),
          endsAt: utc(day + 5 * 86400000),
        },
      }),
    );
  const data = await registrar(reg, admin, doc, base, shifts);
  const main = await clinical(reg, admin, doc, other, data);
  await administer(reg, admin, doc, other, shifts[0], main, data.patient);
  const denied = await one(
    "SELECT count(*)::int AS count FROM audit_entry WHERE action='GetChart' AND outcome='DENIED' AND actor_id=$1",
    id(reg.staff.name),
  );
  assert.ok(denied.count >= 1);
  proof("ТК-1: независимый аудит запрета карты регистратору", denied);
  await portal(admin);
  await portalAcceptance(admin);
  passed = true;
} finally {
  await finish(passed);
}
