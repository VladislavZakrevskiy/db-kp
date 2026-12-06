/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-dirty.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки форм закреплены тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf из vitest.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {renderHook} from '@testing-library/react';
import {allSettled} from 'effector';
import {describe, expect, it} from "vitest";

import {createTestScope} from '../../__mocks__/create-test-scope.mock';
import {createForm} from '../../core';
import {useDirty} from './use-dirty';

describe('useDirty', () => {
    it('should return array dirty state for a nested array field', async () => {
        const form = createForm<{items: {name: string}[]}>({
            initialValues: {items: [{name: 'initial'}]},
        });
        const {scope, wrapper} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'items.0.name', value: 'changed'}});

        const {result} = renderHook(() => useDirty(form, 'items.0.name'), {wrapper});

        expect(result.current).toBe(true);
    });

    it('should return dirty state for a field inside an optional array', async () => {
        const form = createForm<{items?: {name: string}[]}>({initialValues: {}});
        const {scope, wrapper} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'items.0.name', value: 'changed'}});

        const {result} = renderHook(() => useDirty(form, 'items.0.name'), {wrapper});

        expect(result.current).toBe(true);
    });

    it('should return dirty state for a numeric object key', async () => {
        const form = createForm<{steps: {'0': {name: string}}}>({
            initialValues: {steps: {'0': {name: 'initial'}}},
        });
        const {scope, wrapper} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'steps.0.name', value: 'changed'}});

        const {result} = renderHook(() => useDirty(form, 'steps.0.name'), {wrapper});

        expect(result.current).toBe(true);
    });
});
