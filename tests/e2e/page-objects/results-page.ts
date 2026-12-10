import type { Page } from "@playwright/test";

export type ResultDraft = {
  performed: string;
  source: string;
  text: string;
  correctionReason: string;
};

/** Результаты исследования: регистрация версии и заключение врача. */
export class ResultsPage {
  constructor(private readonly page: Page) {}

  async saveResult(draft: ResultDraft): Promise<void> {
    await this.page
      .getByLabel("Время исследования (МСК)", { exact: true })
      .fill(draft.performed);
    await this.page
      .getByLabel("Источник результата", { exact: true })
      .fill(draft.source);
    await this.page
      .getByLabel("Содержание результата", { exact: true })
      .fill(draft.text);
    await this.page
      .getByLabel("Причина исправления результата", { exact: true })
      .fill(draft.correctionReason);
    await this.page
      .getByRole("button", { name: "Сохранить результат", exact: true })
      .click();
  }

  async review(conclusion: string): Promise<void> {
    await this.page
      .getByLabel("Заключение врача", { exact: true })
      .fill(conclusion);
    await this.page
      .getByRole("button", { name: "Рассмотреть результат", exact: true })
      .click();
  }
}
