/**
 * Источник: @tplatform/effector — контракт примитивов, использованных в createQuery (V-03/V-04);
 * вендоренной копии query в upstream нет (FE-05).
 * reason: публичный API модуля query без глубоких импортов.
 * cut: ничего.
 * changed: только шапка; состав экспортов фиксируется FE-05.
 * sync: расширять экспорты только вместе с моделями FE-07/08.
 */
export type {CreateQueryOptions, LoadParams, QueryModel} from './create-query';
export {createQuery} from './create-query';
