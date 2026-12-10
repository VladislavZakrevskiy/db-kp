import type { Page } from "@playwright/test";

export type ProtocolDraft = {
  complaints: string;
  history: string;
  examination: string;
  diagnosis: string;
  recommendations: string;
};

/** Приём: протокол осмотра и завершение. Поля — только label. */
export class EncounterPage {
  constructor(private readonly page: Page) {}

  async saveProtocol(draft: ProtocolDraft): Promise<void> {
    await this.page.getByLabel("Жалобы", { exact: true }).fill(draft.complaints);
    await this.page.getByLabel("Анамнез", { exact: true }).fill(draft.history);
    await this.page.getByLabel("Осмотр", { exact: true }).fill(draft.examination);
    await this.page.getByLabel("Диагноз", { exact: true }).fill(draft.diagnosis);
    await this.page
      .getByLabel("Рекомендации", { exact: true })
      .fill(draft.recommendations);
    await this.page
      .getByRole("button", { name: "Сохранить протокол", exact: true })
      .click();
  }

  async complete(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Завершить приём", exact: true })
      .first()
      .click();
    await this.page
      .getByRole("dialog")
      .getByRole("button", { name: "Завершить приём", exact: true })
      .click();
  }
}
