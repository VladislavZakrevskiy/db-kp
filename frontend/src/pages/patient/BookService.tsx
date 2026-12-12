import { Button, Skeleton } from "@gravity-ui/uikit";

import { createTransport, type Model } from "../../shared/api";
import { today, useRead } from "../../shared/lib";
import styles from "./Booking.module.css";

export type Offer = Pick<Model<"BookedService">,
  "code" | "displayName" | "priceKopecks" | "currency" | "durationMinutes" | "version"> &
  Pick<Model<"MedicalService">, "preparation" | "requiresReferral" | "minAge" | "maxAge">;

export const publicCatalog = createTransport({ getToken: () => null, onUnauthorized: () => undefined });

export function offerOf(terms?: Model<"ServiceTerms">): Offer | undefined {
  const service = terms?.service;
  if (!service?.code || service.active === false) return;
  const { code, displayName, preparation, requiresReferral, minAge, maxAge } = service;
  const { priceKopecks, durationMinutes, currency } = terms?.price ?? {};
  return { code, displayName, preparation, requiresReferral, minAge, maxAge,
    version: terms?.version, priceKopecks, durationMinutes, currency };
}

const rubles = new Intl.NumberFormat("ru-RU");
const serviceDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });

export function cost(offer: Offer) {
  const { priceKopecks, currency } = offer;
  if (currency !== "RUB" || !priceKopecks || !/^\d+$/.test(priceKopecks)) return;
  const amount = BigInt(priceKopecks);
  const cents = amount % 100n;
  return `${rubles.format(amount / 100n)}${cents ? `,${String(cents).padStart(2, "0")}` : ""} ₽`;
}

export function termsIssue(offer: Offer | undefined, prescribed: boolean, moving: boolean) {
  if (!offer?.durationMinutes || (!moving && !offer.version) || !cost(offer)) {
    return "Стоимость и длительность не подтверждены. Обновите расписание или обратитесь в регистратуру.";
  }
  if (offer.requiresReferral && !prescribed) {
    return "Нужно назначение врача. Выберите шаг в выданном курсе процедур.";
  }
  return undefined;
}

export function ServiceInfo({ offer }: { offer: Offer }) {
  return <div className={styles.terms}>
    <strong>{offer.displayName || offer.code}</strong>
    <span>{offer.durationMinutes ? `${offer.durationMinutes} мин · ` : ""}{cost(offer) ?? "Стоимость не подтверждена"}</span>
    {Boolean(offer.minAge || offer.maxAge) && <span>Возраст: от {offer.minAge || 0}{offer.maxAge ? ` до ${offer.maxAge}` : ""} лет</span>}
    {offer.requiresReferral && <span>По назначению врача</span>}
    {offer.preparation && <span>Подготовка: {offer.preparation}</span>}
  </div>;
}

export function BookService({ doctor, date, code, self, onSelect }: {
  doctor: string;
  date: string;
  code: string;
  self: boolean;
  onSelect: (code: string) => void;
}) {
  const day = date || today();
  const params = new URLSearchParams({ date: day });
  if (doctor) params.set("publicKey", doctor);
  const path = `services?${params}`;
  const list = useRead(path, (signal) => publicCatalog<Model<"ListServicesResponse">>(
    path, { method: "GET", anonymous: true }, signal,
  ));
  const items = list.data?.items ?? [];
  return <section aria-label="Услуги" className={styles.panel}>
    <div className={styles.row}>
      <h2>{doctor ? "Услуги врача" : "Услуги"}</h2>
      {code && <Button size="l" onClick={() => onSelect("")}>{self ? "Без услуги" : "Сбросить услугу"}</Button>}
    </div>
    <p>{self ? "Можно сразу выбрать врача или сначала указать услугу." : "Для записи близкого выберите услугу."} Условия на {serviceDate.format(new Date(day))}.</p>
    {list.loading && <Skeleton className={styles.filterSkeleton} />}
    {list.error && <p role="alert">Не удалось загрузить услуги. <Button onClick={list.refresh}>Повторить</Button></p>}
    {list.data && !items.length && <p role="status">На эту дату нет доступных услуг.</p>}
    <div className={styles.services}>
      {items.map((terms) => {
        const offer = offerOf(terms);
        if (!offer?.code) return null;
        const key = offer.code;
        return <button key={key} type="button" className={styles.doctor} aria-pressed={key === code}
          onClick={() => onSelect(key)}>
          <ServiceInfo offer={offer} />
          {terms.service?.description && <span>{terms.service.description}</span>}
          {offer.requiresReferral && <span>Для записи откройте назначенный курс.</span>}
        </button>;
      })}
    </div>
  </section>;
}
