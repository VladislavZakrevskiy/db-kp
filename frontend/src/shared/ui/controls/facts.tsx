import { fmt } from "../../lib";

const labels: Record<string, string> = {
  name: "Идентификатор",
  fullName: "ФИО",
  birthDate: "Дата рождения",
  phone: "Телефон",
  identityRef: "Документ",
  etag: "Версия объекта",
  appointment: "Запись",
  patient: "Пациент",
  responsibleDoctor: "Ответственный врач",
  openedAt: "Начат",
  closedAt: "Завершён",
  encounter: "Приём",
  version: "Версия",
  author: "Автор",
  createdAt: "Создано",
  complaints: "Жалобы",
  history: "Анамнез",
  examination: "Осмотр",
  diagnosis: "Диагноз",
  recommendations: "Рекомендации",
  correctionReason: "Причина исправления",
  text: "Назначение",
  cancelledAt: "Отменено",
  cancelReason: "Причина отмены",
  study: "Исследование",
  referral: "Направление",
  enteredAt: "Внесено",
  performedAt: "Проведено",
  source: "Источник",
  resultText: "Результат",
  result: "Версия результата",
  doctor: "Врач",
  reviewedAt: "Рассмотрено",
  conclusion: "Заключение",
};

const technical = new Set([
  "name",
  "etag",
  "appointment",
  "patient",
  "encounter",
  "referral",
  "result",
  "responsibleDoctor",
  "doctor",
  "author",
]);

export function Facts({ value }: { value: object }) {
  return (
    <dl>
      {Object.entries(value)
        .filter(
          ([k, v]) =>
            !technical.has(k) && v !== undefined && v !== null && v !== "",
        )
        .map(([k, v]) => (
          <div key={k}>
            <dt>{labels[k] ?? k}</dt>
            <dd>{k.endsWith("At") ? fmt(String(v)) : String(v)}</dd>
          </div>
        ))}
    </dl>
  );
}
