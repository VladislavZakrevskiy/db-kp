import type { Page } from "@playwright/test";

/** Адресуемые разделы администрирования. */
export class AdminPage {
  constructor(private readonly page: Page) {}

  async open(section: "staff" | "transfers" | "audit" | "snapshots" | "analytics"): Promise<void> {
    await this.page.goto(`/admin/${section}`);
  }

  async selectStaff(fullName: string): Promise<void> {
    await this.page
      .getByRole("button", { name: `Выбрать сотрудника: ${fullName}` })
      .click();
  }

  async fillStaffFullName(fullName: string): Promise<void> {
    await this.page
      .getByLabel("ФИО сотрудника", { exact: true })
      .fill(fullName);
  }

  async fillStaffLogin(login: string): Promise<void> {
    await this.page.getByLabel("Логин сотрудника", { exact: true }).fill(login);
  }

  async saveStaff(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Сохранить сотрудника", exact: true })
      .click();
  }

  async pickTransfer(): Promise<void> {
    await this.page
      .getByRole("button", { name: /^Выбрать для передачи:/ })
      .click();
  }

  async choose(label: string, option: string): Promise<void> {
    await this.page.getByLabel(label, { exact: true }).click();
    await this.page
      .getByRole("listbox")
      .getByRole("option", { name: option, exact: true })
      .click();
  }

  async transfer(reason: string): Promise<void> {
    await this.choose("Новый ответственный", "Врач Второй · Терапия");
    await this.page
      .getByLabel("Организационная причина передачи", { exact: true })
      .fill(reason);
    await this.page
      .getByRole("button", { name: "Передать ответственность", exact: true })
      .click();
  }

  async showAudit(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Показать события", exact: true })
      .click();
  }

  async publishAnalytics(): Promise<void> {
    await this.page
      .getByRole("button", { name: "Обновить витрины", exact: true })
      .click();
    await this.page
      .getByRole("dialog")
      .getByRole("button", { name: "Опубликовать витрины", exact: true })
      .click();
  }
}
