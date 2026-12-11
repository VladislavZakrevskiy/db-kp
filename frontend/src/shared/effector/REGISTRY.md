# Реестр вендоринга `shared/effector`

Правило: код из `@tplatform/*` не подключается зависимостью, а копируется сюда с шапкой
`Источник / upstream / reason / cut / changed / sync`. `@tplatform/*` в `frontend/package.json`
запрещён; проверка — `bash scripts/check-vendor.sh` (шапки, ячейки этого реестра, запрет импортов).

Все копии сняты с `arcadia/taxi/frontend/packages/tplatform-effector` @ 2026-12-11
(зеркало: `/Users/vladzakrevski/arcadia/taxi/frontend/packages/tplatform-effector`).
Задачи — FE-03 (примитивы) и FE-04 (forms, dialogs); `query` и `async-select` здесь не вендорятся.
Нумерация: карточка FE-04 просит «V-04 (forms) / V-06 (dialogs)», но V-04 уже занят abortable из FE-03,
поэтому forms получил свободный V-10, dialogs — V-06 (как в `plan.md`).

## Модули

| ID | Источник | Куда | Что взято | Отличия от upstream | Синхронизация |
|---|---|---|---|---|---|
| V-01 | `@tplatform/effector/src/factories/{use-factory-instance,use-destroyable-factory-instance,create-destroyable-factory}.ts`, `factories/index.ts` | `shared/effector/factories` | `useFactoryInstance`, `useDestroyableFactoryInstance`, `createDestroyableFactory`; `createDomain` + `clearNode`, `withRegion`, `useMemo`-стабильность ссылки | README не копировался; импорты объединены (`no-duplicate-imports`); в `useDestroyableFactoryInstance` `destroy` вызывается из выделенной переменной вместо `instance.destroy` (поведение то же) | ручной diff; контракт `{destroy}` и семантика размонтирования не меняются |
| V-02 | `@tplatform/effector/src/pagination/create-paginated-list.ts`, `pagination/index.ts` | `shared/effector/pagination` | `createPaginatedList`: `$items/$isPending/$error/$hasNext`, `next/retry`, hard/soft reset, `getUniqKey`, `$sessionToken` | `uniqBy` из `@tplatform/common` → `../lib/uniq-by`; импорты объединены; явные типы параметров двух `sample()` — TS 5.9 не выводит их через patronum `and/not`; JSDoc и README не менялись | ручной diff; контракт `options` и режимы reset не меняются |
| V-03 | `@tplatform/effector/src/create-pending-effects-map/create-pending-effects-map.ts`, `create-failed-effects-map/create-failed-effects-map.ts`, их `index.ts` | `shared/effector/pending`, `shared/effector/failed` | `createPendingEffectsMap`, `createFailedEffectsMap`: map по ключу, обновление на `effectFx`/`finally`/`fail`, `reset` | `objectKeys` из `@tplatform/common` → `Object.keys`; `~/lib/create-updates-map` → `../lib/create-updates-map` | ручной diff; форма карт и ключи не меняются |
| V-04 | `@tplatform/effector/src/create-abortable-effect/create-abortable-effect.ts`, `index.ts` | `shared/effector/abortable` | `createAbortableEffect`: abort предыдущего запроса, отсев устаревших `latestDoneData/latestFailData/latestPending`, reset | README не копировался; импорты объединены; JSDoc сохранён; поведение идентично | ручной diff; контракт `{effectFx, reset}` стабилен |
| V-05 | `@tplatform/effector/src/invoke-fx/invoke-fx.ts`, `index.ts` | `shared/effector/invoke-fx` | `invokeFx` — побочный эффект внутри scope | Ничего, кроме шапки | ручной diff; сигнатура callback не меняется |
| V-07 | `@tplatform/effector/src/lib/create-updates-map.ts` | `shared/effector/lib/` | `createUpdatesMap` | Форматирование под code style проекта | ручной diff; сигнатура `keys/value` не меняется |
| V-08 | `@tplatform/common/src/uniq-by/uniq-by.ts` | `shared/effector/lib/` | `uniqBy`: первый элемент на ключ, `Map`-порядок | Только форматирование и явные типы; спека upstream не копировалась | ручной diff; порядок и выбор первого значения не меняются |
| V-09 | `@tplatform/common/src/create-promise-with-resolvers/create-promise-with-resolvers.ts` | `shared/effector/lib/` | `createPromiseWithResolvers` с polyfill, если `Promise.withResolvers` недоступен | Feature-detect вынесен в named const; локальный тип `PromiseWithResolvers` (Node 20, lib ES2022) | ручной diff; контракт `{promise, resolve, reject}` не меняется |
| V-10 | `@tplatform/effector/src/forms/{core,react}` (без `apply-schema-validation`, `lib/translate-*`, `lib/resolve-translations-map`) | `shared/effector/forms` | `createForm`, `useForm`, `useField`, `useDirty`, `$values/$errors/$dirty/$touched/$shouldShowValidation`, `change/patch/load/reset/submit`, `resetOn/validateOn`; `getPathValue`, `getDirtyMap`, `getArrayDirtyPath`, `normalizeErrorPath` | `deepmerge` → `lib/deep-merge`; `object-path-immutable.set` → `lib/set-path`; `DeepPartial`, `isArray/isObject/isDefined`, `deepEqual`, `objectKeys/objectValues` → локальные; `i18n`/`Translations*`/`stripUnknown`/`debounce` убраны; `resetOn/validateOn` типизированы `Unit<unknown>[]` (TS 5.9 не сводит union-массив к `sample.clock`); README не копировался | ручной diff; контракт `FormModel` (stores/events/methods) не меняется; поведение закреплено 109 кейсами |
| V-06 | `@tplatform/effector/src/dialogs/*` | `shared/effector/dialogs` | `createDialogsModel`, `createDialogId`, типы `DialogId/DialogProps/DialogsMap`, HOC `dialog(id, Component)` | HOC рендерит Gravity `Dialog` (`hasCloseButton=false`, `maxWidth="m"`, `aria-label` из `id.description`), а не голый `Cmp`; закрытие из самого диалога идёт через `invokeFx` (V-05), Esc/подложка закрывают модель; README не копировался | ручной diff; контракт `args`/`api.close` не меняется; 22 кейса |
| V-12 | — (оригинальный код FE-05; вендоренной копии `createQuery` в upstream нет) | `shared/effector/query` | `createQuery` поверх V-03/V-04 | не вендоринг: строка фиксирует ячейку для `check-vendor.sh`; детали — в шапках модуля и карточке FE-05 | владелец FE-05; синхронизация с upstream не требуется |

## Тесты

Спеки перенесены рядом с модулями и переведены на Vitest 3 (`@rstest/core` → `vitest`,
`rs.fn` → `vi.fn`). `waitFor` из `@tplatform/common` заменён на `node:timers/promises`;
`createPromiseWithResolvers` вендорен (`lib/promise-with-resolvers.ts`, V-09) — в Node 20 нет
`Promise.withResolvers`; `expect-type` заменён на `expectTypeOf` из Vitest. Кейсы не сокращались.

| Спека | Источник | Кейсов |
|---|---|---|
| `factories/create-destroyable-factory.spec.ts` | `factories/__specs__/create-destroyable-factory.spec.ts` | 3 |
| `factories/use-factory-instance.spec.tsx` | `factories/__specs__/use-factory-instance.spec.tsx` | 12 |
| `factories/use-destroyable-factory-instance.spec.tsx` | `factories/__specs__/use-destroyable-factory-instance.spec.tsx` | 12 |
| `pagination/create-paginated-list.spec.ts` | `pagination/create-paginated-list.spec.ts` | 43 |
| `pending/create-pending-effects-map.spec.ts` | `create-pending-effects-map/__specs__/create-pending-effects-map.spec.ts` | 5 |
| `failed/create-failed-effects-map.spec.ts` | `create-failed-effects-map/__specs__/create-failed-effects-map.spec.ts` | 6 |
| `abortable/create-abortable-effect.spec.ts` | `create-abortable-effect/create-abortable-effect.spec.ts` | 11 |
| `invoke-fx/invoke-fx.spec.ts` | `invoke-fx/__specs__/invoke-fx.spec.ts` | 4 |
| F-04: `forms/core/create-form.spec.ts` | `forms/core/create-form.spec.ts` | 69 |
| F-04: `forms/core/lib/*.spec.ts` (4 файла) | `forms/core/lib/*.spec.ts` | 14 |
| F-04: `forms/react/hooks/{use-form,use-field,use-dirty}.spec.ts` | `forms/react/hooks/*.spec.ts` | 26 |
| F-04: `forms/react/lib/get.spec.ts` | `forms/react/lib/get.spec.ts` | 7 |
| F-04: `dialogs/__specs__/{create-dialogs-model,create-dialog-id}.spec.ts` | те же | 15 |
| F-04: `dialogs/__specs__/create-dialog-hoc.spec.tsx` | тот же | 7 |

Диалоговые спеки мокают только `@gravity-ui/uikit`: в Vitest uikit приходит внешним ESM и тянет `.css`,
который Node не грузит. HOC проверяется по контракту (`render/args/api.close`); сам Gravity `Dialog`
(фокус, Esc, портал) проверяется e2e/визуалом. Когда FE-01 добавит `server.deps.inline: ["@gravity-ui/uikit"]`,
моки можно снять.

## Что не копировалось и почему

| Модуль | Причина |
|---|---|
| `forms-yup`, `forms-valibot`, `apply-schema-validation` | Схем-валидаторов в проекте нет; ядро `createForm` от них не зависит |
| `forms/core/lib/resolve-translations-map`, `translate-field-error-message` | i18n сообщений не используется: тексты ошибок живут в UI-слое |
| `async-select` | Кандидат на следующий поток: серверный поиск пациентов/сотрудников |
| `create-abortable-effect` README, `pagination` README, `forms` README, `dialogs` README | Документация upstream не является кодом; контракт описан в шапках |
| `@tplatform/common` целиком | Взяты только `uniqBy` и `createPromiseWithResolvers`; `waitFor` заменён `node:timers/promises`, остальные helpers — локальные |

## Откат

Удалить `shared/effector/{factories,pagination,abortable,pending,failed,invoke-fx,lib,forms,dialogs}` и этот файл.
Зависимости FE-01 (`patronum`, `effector`, `effector-react`, `@gravity-ui/uikit`) не меняются: пагинация
использует `patronum` (`and/not`), HOC диалогов — Gravity `Dialog`.

## Индекс модулей

Ячейка «Куда» для каждого каталога `shared/effector/*` — то, что сверяет `scripts/check-vendor.sh`.
Строка `lib` намеренно последняя: guard читает реестр потоком, и совпадение в конце не рвёт пайп.

| Каталог | Куда |
|---|---|
| `factories` | `shared/effector/factories` |
| `pagination` | `shared/effector/pagination` |
| `pending` | `shared/effector/pending` |
| `failed` | `shared/effector/failed` |
| `abortable` | `shared/effector/abortable` |
| `invoke-fx` | `shared/effector/invoke-fx` |
| `forms` | `shared/effector/forms` |
| `dialogs` | `shared/effector/dialogs` |
| `query` | `shared/effector/query` |
| `lib` | `shared/effector/lib` |
