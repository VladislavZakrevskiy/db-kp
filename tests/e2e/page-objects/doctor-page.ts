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

  async startEncounter(): Promise<void> {
    await this.page
      .getByRole("button", { name: /^Начать приём по записи/ })
      .click();
    await this.page
      .getByRole("dialog")
      .getByRole("button", { name: "Начать приём", exact: true })
      .click();
  }

  async openEncounter(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Открыть приём", exact: true })
      .click();
  }

  async reviewResult(version: number): Promise<void> {
    await this.page
      .getByRole("button", {
        name: `Рассмотреть результат версии ${version}`,
      })
      .click();
  }
}
