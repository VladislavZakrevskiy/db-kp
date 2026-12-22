import { createEvent, createStore, type Domain, sample, withRegion } from "effector";

import { type AppointmentApi, createAppointmentModel } from "../../../entities/appointment";
import { sessionChanged } from "../../../shared/contracts";
import { bounds } from "../../../shared/lib";

export type CabinetPageDeps = { appointments: AppointmentApi };

export function createCabinetPageModel(domain: Domain, deps: CabinetPageDeps) {
  return withRegion(domain, () => {
    const gate = createEvent<{ doctor: string; date: string }>();
    const touch = createEvent();
    const $revision = createStore(0);
    sample({ clock: [touch, sessionChanged], source: $revision, fn: (n) => n + 1, target: $revision });

    const appointments = createAppointmentModel(domain, { api: deps.appointments });
    sample({
      clock: gate,
      filter: ({ doctor }) => doctor.length > 0,
      fn: ({ doctor, date }) => ({ doctor, ...bounds(date) }),
      target: appointments.gate,
    });
    sample({
      clock: gate,
      filter: ({ doctor }) => !doctor,
      fn: () => undefined,
      target: appointments.reset,
    });
    sample({ clock: sessionChanged, target: appointments.reset });

    return { gate, touch, $revision, appointments };
  });
}
