import { isCancelled } from "../../../entities/appointment";
import type { Model } from "../../../shared/api/mis";
import { bounds, local } from "../../../shared/lib";

type Course = Model<"Course">;
type Step = Model<"CourseStep">;
type Visit = Model<"Appointment">;
const minute = 60_000;

export function permitsStep(course: Course, step: Step, start: number, end: number) {
  if (!(
    start >= Date.parse(step.window?.startsAt ?? "") && end <= Date.parse(step.window?.endsAt ?? "")
  )) {
    return false;
  }
  return course.steps?.every((other) => {
    if (!other.startsAt || other.name === step.name || other.status === "CANCELLED") {
      return true;
    }
    const offset = (other.ordinal ?? 0) - (step.ordinal ?? 0);
    if (Math.abs(offset) !== 1) {
      return true;
    }
    const gap = ((Date.parse(other.startsAt) - start) / minute) * Math.sign(offset);
    return (
      gap >= (course.minIntervalMinutes ?? 0) &&
      (!course.maxIntervalMinutes || gap <= course.maxIntervalMinutes)
    );
  });
}

export function serviceSlots({
  date,
  doctors,
  schedules,
  visits,
  availability,
  moving,
  patient,
  course,
  step,
}: {
  date: string;
  doctors: Model<"Staff">[];
  schedules: Model<"Schedule">[];
  visits: Visit[];
  availability: Model<"ServiceAvailability">;
  moving?: Visit;
  patient?: string;
  course?: Course;
  step?: Step;
}) {
  const duration = moving?.service?.durationMinutes ?? availability.terms?.price?.durationMinutes;
  const day = bounds(date);
  const from = Date.parse(day.startsAt ?? "");
  const until = Date.parse(day.endsAt ?? "");
  const slots = [];
  if (!duration || duration <= 0 || duration % 15) {
    return [];
  }
  const occupied = visits.filter(
    (v) => !isCancelled(v.status) && !(moving?.name && v.name === moving.name),
  );
  for (const publicDoctor of availability.items ?? []) {
    // Staff does not expose publicKey. Never pick the first namesake.
    if (!publicDoctor.fullName) {
      continue;
    }
    const matches = doctors.filter(
      (d) =>
        d.active !== false &&
        d.fullName === publicDoctor.fullName &&
        d.specialty === publicDoctor.specialty,
    );
    const doctor = matches.length === 1 && matches[0]?.name;
    if (!doctor) {
      continue;
    }
    const shifts = schedules.filter((s) => s.doctor === doctor);
    for (const iso of publicDoctor.startsAt ?? []) {
      const at = Date.parse(iso);
      const finish = at + duration * minute;
      if (at < from || finish > until || at % minute || at <= Date.parse(availability.asOf ?? "")) {
        continue;
      }
      const shift = shifts.find((s) => {
        const origin = Date.parse(s.startsAt ?? "");
        return (
          origin <= at &&
          (at - origin) % (15 * minute) === 0 &&
          finish <= Date.parse(s.endsAt ?? "")
        );
      });
      if (!shift?.name || (moving?.doctor === doctor && Date.parse(moving.startsAt ?? "") === at)) {
        continue;
      }
      if (course && step && !permitsStep(course, step, at, finish)) {
        continue;
      }
      if (
        occupied.some(
          (v) =>
            (v.doctor === doctor || (patient && v.patient === patient)) &&
            Date.parse(v.startsAt ?? "") < finish &&
            Date.parse(v.endsAt ?? "") > at,
        )
      ) {
        continue;
      }
      const start = local(iso);
      slots.push({
        key: `${doctor}-${start}`,
        doctor,
        schedule: shift.name,
        start,
        end: local(new Date(finish).toISOString()),
        time: start.slice(11),
        status: "free" as const,
      });
    }
  }
  return slots.sort((a, b) => a.start.localeCompare(b.start) || a.doctor.localeCompare(b.doctor));
}

export function describeTerms(price?: Model<"ServicePrice">, version?: string) {
  const amount = price?.priceKopecks;
  const cost = amount ? `${(Number(amount) / 100).toLocaleString("ru-RU")} ₽` : "цена не указана";
  return `${price?.durationMinutes} мин · ${cost} · версия ${version}`;
}
