import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Unit/component-тесты фронтенда: jsdom + Testing Library.
// Модели тестируются через effector fork/allSettled (см. docs/team-review/frontend/tests.md).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{spec,test}.{ts,tsx}"],
    clearMocks: true,
    restoreMocks: true,
    // Спеки появляются в FE-02+; пустой прогон не должен быть красным.
    passWithNoTests: true,
  },
});
