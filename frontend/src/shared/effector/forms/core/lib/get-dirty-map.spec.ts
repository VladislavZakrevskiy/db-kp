/**
 * Источник: @tplatform/effector/src/forms/core/lib/get-dirty-map.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: базовая модель формы закреплена тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; ~/forms/__mocks__ → относительный путь.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {describe, expect, it} from "vitest";

import {getDirtyMap} from './get-dirty-map';

describe('getDirtyMap', () => {
    it('should remove a path when its value matches initial value', () => {
        expect(getDirtyMap({name: 'initial'}, {name: 'initial'}, {name: true})).toStrictEqual({});
    });

    it('should replace dirty paths inside a changed array with its path', () => {
        const values = {items: [{name: 'changed'}]};
        const initialValues = {items: [{name: 'initial'}]};

        expect(getDirtyMap(values, initialValues, {'items.0.name': true}, 'items.0.name')).toStrictEqual({items: true});
    });

    it('should distinguish an absent field from an undefined field', () => {
        expect(getDirtyMap({optional: undefined}, {}, {}, 'optional')).toStrictEqual({optional: true});
    });
});
