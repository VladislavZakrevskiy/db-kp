import boundaries from "eslint-plugin-boundaries";
import effector from "eslint-plugin-effector";
import importPlugin from "eslint-plugin-import";
import reactHooks from "eslint-plugin-react-hooks";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

const modelFiles = [
  "src/shared/api/mis/**/*.{ts,tsx}",
  "src/shared/api/**/*.spec.ts",
  "src/entities/**/*.{ts,tsx}",
  "src/features/*/model/**/*.{ts,tsx}",
  "src/pages/*/model/**/*.{ts,tsx}",
  "src/test/**/*.{ts,tsx}",
];

const withFiles = (configs, files) =>
  (Array.isArray(configs) ? configs : [configs]).map((config) => ({ ...config, files }));

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**", "src/shared/api/schema.ts"],
  },
  ...withFiles(tseslint.configs.recommended, ["**/*.{ts,tsx}"]),
  ...withFiles(effector.flatConfigs.future, modelFiles),
  ...withFiles(effector.flatConfigs.recommended, modelFiles),
  ...withFiles(effector.flatConfigs.react, modelFiles),
  ...withFiles(effector.flatConfigs.scope, modelFiles),
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { ...globals.browser, ...globals.es2022 },
    },
    plugins: {
      effector,
      "react-hooks": reactHooks,
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-useless-escape": "error",
      "no-debugger": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-exports": "error",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "separate-type-imports" },
      ],
      "effector/mandatory-scope-binding": "off",
      "effector/no-units-spawn-in-render": "error",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { boundaries },
    settings: {
      "boundaries/elements": [
        { type: "app", pattern: "src/app/**" },
        { type: "pages", pattern: "src/pages/*" },
        { type: "features", pattern: "src/features/*" },
        { type: "entities", pattern: "src/entities/**" },
        { type: "shared", pattern: "src/shared/**" },
        { type: "test", pattern: "src/test/**" },
      ],
      "boundaries/files": [{ pattern: "src/pages/*.tsx", category: "page-entry" }],
      "boundaries/ignore": ["**/*.spec.ts", "**/*.spec.tsx", "**/*.test.ts", "**/*.test.tsx"],
      // Без резолвера boundaries не сопоставляет extensionless-импорты Vite/TS с элементами.
      "import/resolver": {
        typescript: { project: ["./tsconfig.json"] },
        node: true,
      },
    },
    rules: {
      "boundaries/no-unknown": "off",
      "boundaries/no-unknown-files": "off",
      "boundaries/no-unknown-dependencies": "off",
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          policies: [
            {
              from: { element: { type: "app" } },
              allow: {
                to: { element: { types: ["app", "pages", "features", "entities", "shared"] } },
              },
            },
            {
              from: { element: { type: "app" } },
              allow: { to: { file: { categories: "page-entry" } } },
            },
            {
              // Верхнеуровневые файлы страниц (Doctor.tsx, AdminPage.tsx…) — не папки,
              // поэтому описаны category и живут над своими подпапками.
              from: { file: { categories: "page-entry" } },
              allow: {
                to: { element: { types: ["pages", "features", "entities", "shared"] } },
              },
            },
            {
              from: { file: { categories: "page-entry" } },
              allow: { to: { file: { categories: "page-entry" } } },
            },
            {
              from: { element: { type: "pages" } },
              allow: {
                to: { element: { types: ["features", "entities", "shared"] } },
              },
            },
            {
              from: { element: { type: "features" } },
              allow: { to: { element: { types: ["entities", "shared"] } } },
            },
            {
              from: { element: { type: "entities" } },
              allow: { to: { element: { types: ["entities", "shared"] } } },
            },
            {
              from: { element: { type: "shared" } },
              allow: { to: { element: { types: ["shared"] } } },
            },
            {
              from: { element: { type: "test" } },
              allow: {
                to: {
                  element: { types: ["test", "app", "pages", "features", "entities", "shared"] },
                },
              },
            },
          ],
        },
      ],
    },
  },
  {
    files: [...modelFiles, "*.config.ts", "eslint.config.js"],
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      import: importPlugin,
      "simple-import-sort": simpleImportSort,
    },
    rules: {
      curly: "error",
      "no-console": ["error", { allow: ["warn", "error", "info"] }],
      "no-duplicate-imports": "error",
      "simple-import-sort/exports": "error",
      "simple-import-sort/imports": [
        "error",
        {
          groups: [
            ["^\\u0000"],
            ["^@?\\w"],
            ["^~/*", "^#/*", "^@client/*", "^@server/*", "^@shared/*", "^static/*", "^lib/*"],
            ["^\\.\\.(?!/?$)", "^\\.\\./?$", "^\\./(?=.*/)(?!/?$)", "^\\.(?!/?$)", "^\\./?$"],
            ["^.+\\.svg$"],
            ["^.+\\.(s?)css$"],
          ],
        },
      ],
    },
  },
  {
    files: ["eslint.config.js", "vitest.config.ts", "vite.config.ts"],
    languageOptions: { globals: { ...globals.node } },
  },
);
