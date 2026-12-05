// ESLint flat config. Правила собраны по локальному зеркалу TPlatform:
// - tplatform-docs/development/codestyle.md §1, §3, §7, §8;
// - packages/tplatform-eslint-config-effector/src/{effector.ts,rules/no-on.ts,rules/no-restore.ts};
// - packages/tplatform-eslint-config/src/{base.ts,tier1.ts}.
//
// Отличия от исходников и причина:
// - `no-on`/`no-restore` реализованы локально без @typescript-eslint/utils и TypeScript-program:
//   поведение то же для нашего кода (импорт из "effector"), меньше зависимостей и времени линта;
// - `no-undefined-store-state` и `no-non-object-gate-props` не включены: в проекте принят `null`
//   вместо `undefined`, `createGate` не используется (см. libraries.md V-06);
// - `noUncheckedIndexedAccess` отложен до FE-12: 3 ошибки — деструктуризация split("-")
//   в src/app/router.tsx (владелец FE-12), остальные флаги V-08 включены в tsconfig;
// - правила стиля и effector-плагина включены поэтапно: на новом слое (`NEW_CODE`) и на всех
//   файлах, где текущий код уже соответствует. Легаси-файлы с доказанными нарушениями перечислены
//   в `LEGACY_EFFECTOR` и чистятся задачами FE-02/FE-10/FE-11 (владельцы этих файлов).
import boundaries from "eslint-plugin-boundaries";
import effector from "eslint-plugin-effector";
import importPlugin from "eslint-plugin-import";
import reactHooks from "eslint-plugin-react-hooks";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * Запрещает Store.on(): store обновляется через sample с target (codestyle §1.1).
 * Упрощённая копия tplatform-eslint-config-effector/src/rules/no-on.ts.
 */
const noOn = {
  meta: {
    type: "problem",
    docs: { description: "Disallow using .on() to update Effector stores" },
    messages: { noOn: "Do not use .on(). Update stores with sample instead." },
    schema: [],
  },
  create(context) {
    const createStoreNames = new Set();
    const storeNames = new Set();

    // createStore(...) или <domain|namespace>.createStore(...) — единая проверка фабрики.
    const isCreateStore = (node) => {
      if (!node) {
        return false;
      }
      if (node.type === "Identifier") {
        return createStoreNames.has(node.name);
      }
      return (
        node.type === "MemberExpression" &&
        !node.computed &&
        node.property.type === "Identifier" &&
        node.property.name === "createStore"
      );
    };

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "effector") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "createStore"
          ) {
            createStoreNames.add(specifier.local.name);
          }
        }
      },
      VariableDeclarator(node) {
        // const {createStore} = domain / createDomain() — фабрика из домена.
        if (node.id.type === "ObjectPattern" && node.init) {
          for (const property of node.id.properties) {
            if (
              property.type === "Property" &&
              property.key.type === "Identifier" &&
              property.key.name === "createStore" &&
              property.value.type === "Identifier"
            ) {
              createStoreNames.add(property.value.name);
            }
          }
        }
        if (
          node.id.type === "Identifier" &&
          node.init?.type === "CallExpression" &&
          isCreateStore(node.init.callee)
        ) {
          storeNames.add(node.id.name);
        }
        // const {store} = <call createStore()> — стор из результата фабрики.
        if (
          node.id.type === "ObjectPattern" &&
          node.init?.type === "CallExpression" &&
          isCreateStore(node.init.callee)
        ) {
          for (const property of node.id.properties) {
            if (property.type === "Property" && property.value.type === "Identifier") {
              storeNames.add(property.value.name);
            }
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression") {
          return;
        }
        const isOnProperty =
          (!callee.computed &&
            callee.property.type === "Identifier" &&
            callee.property.name === "on") ||
          (callee.computed && callee.property.type === "Literal" && callee.property.value === "on");
        if (!isOnProperty) {
          return;
        }
        const target = callee.object;
        const isStore =
          (target.type === "Identifier" && storeNames.has(target.name)) ||
          (target.type === "CallExpression" && isCreateStore(target.callee)) ||
          isCreateStore(target);
        if (!isStore) {
          return;
        }
        context.report({ node: callee.property, messageId: "noOn" });
      },
    };
  },
};

/**
 * Запрещает effector.restore(): store создаётся явно (codestyle §1.2).
 * Упрощённая копия tplatform-eslint-config-effector/src/rules/no-restore.ts:
 * проверяется импорт из "effector" по имени, без TypeScript type checker.
 */
const noRestore = {
  meta: {
    type: "problem",
    docs: { description: "Disallow Effector restore()" },
    messages: { noRestore: "Do not use restore(). Create a store explicitly instead." },
    schema: [],
  },
  create(context) {
    const restoreNames = new Set();
    const namespaceNames = new Set();

    return {
      ImportDeclaration(node) {
        if (node.source.value !== "effector") {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            specifier.imported.name === "restore"
          ) {
            restoreNames.add(specifier.local.name);
          }
          if (specifier.type === "ImportNamespaceSpecifier") {
            namespaceNames.add(specifier.local.name);
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === "Identifier" && restoreNames.has(callee.name)) {
          context.report({ node, messageId: "noRestore" });
          return;
        }
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.object.type === "Identifier" &&
          namespaceNames.has(callee.object.name) &&
          callee.property.type === "Identifier" &&
          callee.property.name === "restore"
        ) {
          context.report({ node, messageId: "noRestore" });
        }
      },
    };
  },
};

const tplatformEffector = { rules: { "no-on": noOn, "no-restore": noRestore } };

// Слой, на котором правила действуют сразу: новый код FE-02+ и тесты.
const NEW_CODE = [
  "src/shared/effector/**/*.{ts,tsx}",
  "src/shared/api/mis/**/*.{ts,tsx}",
  "src/shared/api/**/*.spec.ts",
  "src/shared/contracts/**/*.{ts,tsx}",
  "src/entities/**/*.{ts,tsx}",
  "src/features/*/model/**/*.{ts,tsx}",
  "src/pages/*/model/**/*.{ts,tsx}",
  "src/app/auth/model/**/*.{ts,tsx}",
  "src/test/**/*.{ts,tsx}",
];

// Легаси-файлы с доказанными нарушениями effector-правил; чистятся их владельцами.
const LEGACY_EFFECTOR = ["src/shared/api/client.ts", "src/shared/lib/state.ts"];

const withFiles = (configs, files) =>
  (Array.isArray(configs) ? configs : [configs]).map((config) => ({ ...config, files }));

export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**", "src/shared/api/schema.ts"],
  },
  ...withFiles(tseslint.configs.recommended, ["**/*.{ts,tsx}"]),
  ...withFiles(effector.flatConfigs.future, NEW_CODE),
  ...withFiles(effector.flatConfigs.patronum, NEW_CODE),
  ...withFiles(effector.flatConfigs.recommended, NEW_CODE),
  ...withFiles(effector.flatConfigs.react, NEW_CODE),
  ...withFiles(effector.flatConfigs.scope, NEW_CODE),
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
      "tplatform-effector": tplatformEffector,
    },
    rules: {
      // База ESLint/TPlatform: безопасность и предсказуемость без шума легаси.
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-useless-escape": "error",
      "no-debugger": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "tplatform-effector/no-on": "error",
      "tplatform-effector/no-restore": "error",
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
      // Правило требует type information и разрешает создание юнитов внутри фабрик-исключений.
      "effector/no-units-spawn-in-render": [
        "error",
        {
          detectCustomFactories: {
            allowlist: ["useFactoryInstance", "useDestroyableFactoryInstance"],
          },
        },
      ],
    },
  },
  {
    files: LEGACY_EFFECTOR,
    rules: {
      "tplatform-effector/no-on": "off",
      "tplatform-effector/no-restore": "off",
      "effector/no-units-spawn-in-render": "off",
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
    files: [...NEW_CODE, "*.config.ts", "eslint.config.js"],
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
