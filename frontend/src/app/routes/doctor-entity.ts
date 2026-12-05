import { notFound, redirect } from "@tanstack/react-router";

import { requireAccess, type SessionGetter } from "../auth";
import { resourceName, type DoctorSearch } from "./search";

export type DoctorEntityField = "encounter" | "patient" | "referral";

type EntityContext = {
  location: { href: string };
  params: { id: string };
  search: DoctorSearch;
};

export function openDoctorEntity(
  field: DoctorEntityField,
  getSession?: SessionGetter,
) {
  return ({ location, params, search }: EntityContext): void => {
    requireAccess("doctor", getSession)({ location });
    const id = resourceName(params.id);
    if (id === undefined) throw notFound();

    throw redirect({
      to: "/doctor",
      search: { ...search, [field]: id },
      replace: true,
    });
  };
}
