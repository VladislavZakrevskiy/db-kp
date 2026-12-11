import type { Page } from "@playwright/test";

/** Рабочее место врача: день, старт приёма, переход к результатам из очереди. */
export class DoctorPage {
  constructor(private readonly page: Page) {}

  async open(day: string): Promise<void> {
    await this.page.goto(`/doctor?date=${day}`);
  }

  get dayField() {
    return this.page.getByLabel("День приёма (МСК)", { exact: true });
  }

  get editor() {
    return this.page.getByRole("region", { name: "Рабочая область врача" });
  }

  async startEncounter(): Promise<void> {
    await this.page.getByRole("region", { name: "Мои записи" })
      .getByRole("button", { name: /^Начать приём по записи/ })
      .click();
    await this.page
      .getByRole("dialog", { name: "Начать приём?" })
      .getByRole("button", { name: "Начать приём", exact: true })
      .click();
  }

  async saveProtocol(draft: Record<string, string>): Promise<void> {
    for (const [label, text] of Object.entries(draft)) {
      await this.editor.getByLabel(label, { exact: true }).fill(text);
    }
    await this.editor.getByRole("button", { name: "Сохранить версию" }).click();
  }

  async reviewResult(version: number): Promise<void> {
    await this.page.getByRole("combobox", { name: "Рабочий список" }).click();
    await this.page.getByRole("option", { name: /^На рассмотрении/ }).click();
    await this.page
      .getByRole("region", { name: "Очередь рассмотрения" })
      .getByRole("listitem")
      .filter({ has: this.page.getByText(new RegExp(`версия ${version}$`)) })
      .getByRole("button", { name: "К результатам" })
      .click();
  }
}
