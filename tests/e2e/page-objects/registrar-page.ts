import type { Page } from "@playwright/test";

/** Рабочее место регистратора: доступные имена полей, кнопок и диалогов. */
export class RegistrarPage {
  constructor(private readonly page: Page) {}

  async open(day: string): Promise<void> {
    await this.page.goto(`/registrar?date=${day}`);
  }

  get dayField() {
    return this.page.getByLabel("День расписания (МСК)", { exact: true });
  }

  async setDay(day: string): Promise<void> {
    await this.dayField.fill(day);
  }

  get inspector() {
    return this.page.getByRole("region", { name: "Инспектор записи" });
  }

  async pickFreeSlot(time: string): Promise<void> {
    await this.page.getByRole("button", { name: `${time} свободно`, exact: true }).click();
  }

  async findPatient(fullName = ""): Promise<void> {
    await this.page.getByLabel("Поиск по ФИО", { exact: true }).fill(fullName);
    await this.page
      .getByRole("button", { name: "Найти пациента", exact: true })
      .click();
  }

  async pickPatient(fullName: string): Promise<void> {
    await this.page
      .getByRole("button", { name: `Выбрать пациента: ${fullName}` })
      .click();
  }

  async pickAppointment(): Promise<void> {
    await this.page
      .getByRole("region", { name: "Дневной реестр" })
      .getByRole("button", { name: /^Выбрать запись на/ })
      .click();
  }

  async fillSlot(start: string, end: string): Promise<void> {
    await this.page
      .getByLabel("Начало записи (МСК)", { exact: true })
      .fill(start);
    await this.page.getByLabel("Конец записи (МСК)", { exact: true }).fill(end);
  }

  async reschedule(start: string, end: string): Promise<void> {
    await this.fillSlot(start, end);
    await this.page
      .getByRole("button", { name: "Перенести запись", exact: true })
      .click();
  }

  async cancel(reason: string): Promise<void> {
    await this.page
      .getByRole("button", { name: /^Отменить запись/ })
      .click();
    const dialog = this.page.getByRole("dialog");
    await dialog.getByLabel("Причина отмены", { exact: true }).fill(reason);
    await dialog
      .getByRole("button", { name: "Отменить запись", exact: true })
      .click();
  }
}
