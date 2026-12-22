import type { Page } from "@playwright/test";

export class LoginPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto("/login");
  }

  async signIn(login: string, password: string): Promise<void> {
    await this.page.getByLabel("Логин", { exact: true }).fill(login);
    await this.page.getByLabel("Пароль", { exact: true }).fill(password);
    await this.page
      .getByRole("button", { name: "Войти", exact: true })
      .click();
  }
}
