import { ApiError, createTransport, type Model } from "../../../shared/api";
import { getSessionToken, notifyUnauthorized, withRequestId } from "../../../shared/lib";

const request = createTransport({ getToken: getSessionToken, onUnauthorized: notifyUnauthorized });

export type Terms = Model<"ServiceTerms">;
export type Grant = Model<"DoctorService">;

export function denied(error: unknown) {
  return error instanceof ApiError && error.code === 7;
}

export async function readCatalog(date: string, signal: AbortSignal) {
  try {
    const result = await request<Model<"ListServicesResponse">>(
      "services",
      {
        method: "GET",
        query: { includeInactive: true, date },
      },
      signal,
    );
    return result.canManage ? (result.items ?? []) : null;
  } catch (error) {
    if (denied(error)) {
      return null;
    }
    throw error;
  }
}

export async function readGrants(code: string, signal: AbortSignal) {
  try {
    const result = await request<Model<"ListDoctorServicesResponse">>(
      "doctorServices",
      {
        method: "GET",
        query: { code },
      },
      signal,
    );
    return result.items ?? [];
  } catch (error) {
    if (denied(error)) {
      return null;
    }
    throw error;
  }
}

function command<Input extends object, Output>(path: string) {
  return (input: Input) =>
    withRequestId(path, input, (body) => request<Output>(path, { method: "POST", body }));
}

export const publish = command<Model<"PublishServiceRequest">, Terms>("services:publish");
export const disable = command<Model<"DisableServiceRequest">, Model<"MedicalService">>(
  "services:disable",
);
export const setGrant = command<Model<"SetDoctorServiceRequest">, Grant>("doctorServices:set");

export function rubles(value?: string) {
  if (!value) {
    return "";
  }
  const digits = value.padStart(3, "0");
  return `${digits.slice(0, -2)},${digits.slice(-2)}`;
}

export function kopecks(value: string) {
  if (!/^\d{1,17}([,.]\d{1,2})?$/.test(value)) {
    throw new Error(
      "Укажите цену в рублях, например 1250,50. Не больше двух знаков после запятой.",
    );
  }
  const [whole, fraction = ""] = value.split(/[,.]/);
  const cents = BigInt(`${whole}${fraction.padEnd(2, "0")}`);
  if (cents > 9223372036854775807n) {
    throw new Error("Слишком большая цена.");
  }
  return cents.toString();
}

export function period(data: FormData) {
  const validFrom = String(data.get("validFrom") ?? "");
  const validTo = String(data.get("validTo") ?? "");
  if (!validFrom || (validTo && validTo <= validFrom)) {
    throw new Error(
      "Укажите начало периода и более позднюю дату окончания или оставьте окончание пустым.",
    );
  }
  return { validFrom, validTo };
}

export function publication(data: FormData, etag?: string): Model<"PublishServiceRequest"> {
  const text = (field: string) => String(data.get(field) ?? "").trim();
  const minAge = Number(text("minAge"));
  const maxAge = Number(text("maxAge"));
  const durationMinutes = Number(text("duration"));
  if (!text("code") || !text("displayName") || !text("kind")) {
    throw new Error("Заполните код, название и вид услуги.");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(text("code"))) {
    throw new Error("Для кода используйте латинские буквы, цифры, дефис или подчёркивание.");
  }
  if (maxAge && maxAge < minAge) {
    throw new Error("Верхняя граница возраста меньше нижней.");
  }
  if (durationMinutes <= 0 || durationMinutes > 1440 || durationMinutes % 15) {
    throw new Error("Укажите от 15 до 1440 минут с шагом 15.");
  }
  return {
    service: {
      code: text("code"),
      displayName: text("displayName"),
      kind: text("kind"),
      description: text("description"),
      preparation: text("preparation"),
      requiresReferral: data.has("referral"),
      minAge,
      maxAge,
      active: true,
      etag,
    },
    price: {
      currency: "RUB",
      priceKopecks: kopecks(text("price")),
      durationMinutes,
      ...period(data),
    },
  };
}
