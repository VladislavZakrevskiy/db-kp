/**
 * Источник: @tplatform/effector/src/forms/core/create-form.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: базовая модель формы закреплена тестами (V-10, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; ~/forms/__mocks__ → относительный путь.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {allSettled, createEvent, createStore, createWatch, sample} from 'effector';
import {describe, expect, it, vi} from "vitest";

import {createTestScope} from '../__mocks__/create-test-scope.mock';
import {createForm} from './create-form';

type TestValues = {a: string; b?: string};
type ComplexValues = {
    nested: {value: string};
    items: {name: string}[];
    optional?: string;
};
type OptionalArrayValues = {items?: {name: string}[]};

describe('createForm', () => {
    it('createForm() should create form', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        expect(form).toBeDefined();
    });

    it('createForm() should set initial values by plain object', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'bar'});
    });

    it('createForm() should set initial values by store', async () => {
        const changeB = createEvent<string>();

        const $store = createStore<TestValues>({a: 'foo', b: 'bar'});

        sample({
            clock: changeB,
            source: $store,
            fn: (state, payload) => ({...state, b: payload}),
            target: $store,
        });

        const form = createForm<TestValues>({
            initialValues: $store,
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: 'bar'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'bar'});

        await allSettled(changeB, {scope, params: 'baz'});

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: 'baz'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'bar'});
    });

    it('createForm() should set initial values by function', () => {
        const form = createForm<TestValues>({
            initialValues: () => ({a: 'foo', b: 'bar'}),
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'bar'});
    });

    it('reset() should reset values by initial plain object', async () => {
        const form = createForm<TestValues>({
            initialValues: () => ({a: 'foo', b: 'bar'}),
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'baz'}});

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: 'bar'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'baz', b: 'bar'});

        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: 'bar'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'bar'});
    });

    it('reset() should reset values by initial store', async () => {
        const changeB = createEvent<string>();

        const $store = createStore<TestValues>({a: 'foo', b: 'bar'});

        sample({
            clock: changeB,
            source: $store,
            fn: (store, payload) => ({...store, b: payload}),
            target: $store,
        });

        const form = createForm<TestValues>({
            initialValues: $store,
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'b', value: 'baz'}});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'baz'});

        await allSettled(changeB, {scope, params: 'foo'});

        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: 'foo'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'foo'});
    });

    it('reset() should reset values by initial function', async () => {
        let i = 0;
        const initialValueFactory = vi.fn(() => {
            i++;
            return {a: 'foo', b: i.toString()};
        });

        const form = createForm<TestValues>({
            initialValues: initialValueFactory,
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'b', value: 'bar'}});

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: '1'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'bar'});
        expect(initialValueFactory).toHaveBeenCalledTimes(1);

        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'foo', b: '2'});
        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: '2'});
        expect(initialValueFactory).toHaveBeenCalledTimes(2);
    });

    it('reset() should reset $dirty', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'b', value: 'bar'}});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('reset() should reset $errors', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.$errors, {scope, params: {a: [{name: 'error', type: '', message: '', params: {}}]}});

        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$errors)).toStrictEqual({});
    });

    it('reset() should reset $focused', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.focused, {scope, params: {path: 'b'}});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$focused)).toBe(null);
    });

    it('reset() should reset $submitCount', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.submit, {scope});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$submitCount)).toBe(0);
    });

    it('reset() should reset $validationsCount', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.validate, {scope});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$validationsCount)).toBe(0);
    });

    it('reset() should reset $touched', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.blured, {scope, params: {path: 'b'}});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$touched)).toStrictEqual({});
    });

    it('patch() should patch form values', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.patch, {scope, params: {b: 'baz'}});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'foo', b: 'baz'});
    });

    it('patch() should patch form array values', async () => {
        const form = createForm<{a: string[]}>({
            initialValues: {a: ['foo']},
        });

        const {scope} = createTestScope();

        await allSettled(form.patch, {scope, params: {a: ['baz']}});

        expect(scope.getState(form.$values)).toStrictEqual({a: ['baz']});
    });

    it('put() should put values to form', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.put, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'baz'});
    });

    it('load() should put vaues to form', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'baz'});
    });

    it('load() should reset $dirty', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'b', value: 'bar'}});
        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('load() should use loaded values as the dirty baseline', async () => {
        const form = createForm<TestValues>({initialValues: {a: 'initial'}});
        const {scope} = createTestScope();

        await allSettled(form.load, {scope, params: {a: 'loaded'}});
        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});

        expect(scope.getState(form.$isDirty)).toBe(true);

        await allSettled(form.change, {scope, params: {path: 'a', value: 'loaded'}});

        expect(scope.getState(form.$isDirty)).toBe(false);
        expect(scope.getState(form.$initialValues)).toStrictEqual({a: 'initial'});
    });

    it('load() should replace the dirty baseline on every load', async () => {
        const form = createForm<TestValues>({initialValues: {a: 'initial'}});
        const {scope} = createTestScope();

        await allSettled(form.load, {scope, params: {a: 'first'}});
        await allSettled(form.load, {scope, params: {a: 'second'}});
        await allSettled(form.change, {scope, params: {path: 'a', value: 'first'}});

        expect(scope.getState(form.$isDirty)).toBe(true);

        await allSettled(form.change, {scope, params: {path: 'a', value: 'second'}});

        expect(scope.getState(form.$isDirty)).toBe(false);
    });

    it('load() should allow reverting loaded array items', async () => {
        const form = createForm<{items: string[]}>({initialValues: {items: []}});
        const {scope} = createTestScope();

        await allSettled(form.load, {scope, params: {items: ['loaded']}});
        await allSettled(form.change, {scope, params: {path: 'items.0', value: 'changed'}});

        expect(scope.getState(form.$isDirty)).toBe(true);

        await allSettled(form.change, {scope, params: {path: 'items.0', value: 'loaded'}});

        expect(scope.getState(form.$isDirty)).toBe(false);
    });

    it('load() should support a derived initial values store without modifying it', async () => {
        const $source = createStore({a: 'initial'});
        const $initialValues = $source.map(values => values);
        const form = createForm<TestValues>({initialValues: $initialValues});
        const {scope} = createTestScope();

        await allSettled(form.load, {scope, params: {a: 'loaded'}});
        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.change, {scope, params: {path: 'a', value: 'loaded'}});

        expect(scope.getState(form.$isDirty)).toBe(false);
        expect(scope.getState($source)).toStrictEqual({a: 'initial'});
        expect(scope.getState($initialValues)).toStrictEqual({a: 'initial'});
    });

    it.each([
        {name: 'object', initialValues: {a: 'initial'}},
        {name: 'factory', initialValues: () => ({a: 'initial'})},
        {name: 'store', initialValues: createStore({a: 'initial'})},
    ])('reset() should restore values and dirty baseline after load with $name', async ({initialValues}) => {
        const form = createForm<TestValues>({initialValues});
        const {scope} = createTestScope();

        await allSettled(form.load, {scope, params: {a: 'loaded'}});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'initial'});

        await allSettled(form.change, {scope, params: {path: 'a', value: 'loaded'}});

        expect(scope.getState(form.$isDirty)).toBe(true);

        await allSettled(form.change, {scope, params: {path: 'a', value: 'initial'}});

        expect(scope.getState(form.$isDirty)).toBe(false);
    });

    it('load() should reset $errors', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.$errors, {scope, params: {a: [{name: 'error', type: '', message: '', params: {}}]}});

        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$errors)).toStrictEqual({});
    });

    it('load() should reset $focused', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.focused, {scope, params: {path: 'b'}});
        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$focused)).toBe(null);
    });

    it('load() should reset $submitCount', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.submit, {scope});
        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$submitCount)).toBe(0);
    });

    it('load() should reset $validationsCount', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.validate, {scope});
        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$validationsCount)).toBe(0);
    });

    it('load() should reset $touched', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.blured, {scope, params: {path: 'b'}});
        await allSettled(form.load, {scope, params: {a: 'baz'}});

        expect(scope.getState(form.$touched)).toStrictEqual({});
    });

    it('set() should set form value by path', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.set, {scope, params: {path: 'a', value: 'baz'}});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'baz', b: 'bar'});
    });

    it('set() should not call changed event', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        const watcher = vi.fn();
        createWatch({unit: form.changed, fn: watcher});

        await allSettled(form.set, {scope, params: {path: 'a', value: 'baz'}});

        expect(watcher).not.toHaveBeenCalled();
    });

    it('set() should not set field dirty', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.set, {scope, params: {path: 'a', value: 'baz'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('change() should change form value by path', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'baz'}});

        expect(scope.getState(form.$values)).toStrictEqual({a: 'baz', b: 'bar'});
    });

    it('change() should call changed event', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        const watcher = vi.fn();
        createWatch({unit: form.changed, fn: watcher});

        await allSettled(form.change, {scope, params: {path: 'a', value: 'baz'}});

        expect(watcher).toHaveBeenCalled();
        expect(watcher).toHaveBeenCalledWith({path: 'a', value: 'baz'});
    });

    it('change() should set field dirty', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'baz'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({a: true});
    });

    it('change() should clear dirty when value returns to initial value', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'baz'}});
        await allSettled(form.change, {scope, params: {path: 'a', value: 'foo'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
        expect(scope.getState(form.$isDirty)).toBe(false);
    });

    it('change() should clear nested dirty when object returns to initial value', async () => {
        const form = createForm<ComplexValues>({
            initialValues: {nested: {value: 'initial'}, items: []},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'nested.value', value: 'changed'}});
        await allSettled(form.change, {scope, params: {path: 'nested', value: {value: 'initial'}}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('change() should track array changes by array path and clear them after revert', async () => {
        const form = createForm<ComplexValues>({
            initialValues: {
                nested: {value: 'initial'},
                items: [{name: 'first'}, {name: 'second'}],
            },
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'items.0.name', value: 'changed'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({items: true});

        await allSettled(form.change, {scope, params: {path: 'items.0.name', value: 'first'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('change() should use the closest nested array as dirty path', async () => {
        const form = createForm<{matrix: string[][]}>({
            initialValues: {matrix: [['top-left', 'top-right']]},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'matrix.0.1', value: 'changed'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({'matrix.0': true});
    });

    it('change() should keep numeric object keys as field paths', async () => {
        const form = createForm<{steps: {'0': {name: string}}}>({
            initialValues: {steps: {'0': {name: 'initial'}}},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'steps.0.name', value: 'changed'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({'steps.0.name': true});
    });

    it('change() should normalize a field inside an optional array that was initially absent', async () => {
        const form = createForm<OptionalArrayValues>({initialValues: {}});
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'items.0.name', value: 'changed'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({items: true});
    });

    it('change() should remove stale dirty paths inside a changed array', async () => {
        const form = createForm<ComplexValues>({
            initialValues: {nested: {value: 'initial'}, items: [{name: 'initial'}]},
        });
        const {scope} = createTestScope([[form.$dirty, {'items.0.name': true}]]);

        await allSettled(form.change, {scope, params: {path: 'items', value: [{name: 'changed'}]}});

        expect(scope.getState(form.$dirty)).toStrictEqual({items: true});
    });

    it('set(), put() and patch() should clear an existing dirty path without creating new ones', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.set, {scope, params: {path: 'a', value: 'foo'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.patch, {scope, params: {a: 'foo'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.put, {scope, params: {a: 'foo', b: 'bar'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('change() should keep absent optional field dirty when its value is undefined', async () => {
        const form = createForm<ComplexValues>({
            initialValues: {nested: {value: 'initial'}, items: []},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'optional', value: undefined}});

        expect(scope.getState(form.$dirty)).toStrictEqual({optional: true});
    });

    it('should recalculate dirty paths when initial values store changes', async () => {
        const updateInitialValues = createEvent<string>();
        const $initialValues = createStore<TestValues>({a: 'foo', b: 'bar'});

        sample({
            clock: updateInitialValues,
            source: $initialValues,
            fn: (values, a) => ({...values, a}),
            target: $initialValues,
        });
        const form = createForm<TestValues>({initialValues: $initialValues});
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(updateInitialValues, {scope, params: 'changed'});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('resetErrors() should preserve dirty and interaction state', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.focused, {scope, params: {path: 'a'}});
        await allSettled(form.blured, {scope, params: {path: 'a'}});
        await allSettled(form.submit, {scope});
        await allSettled(form.validate, {scope});
        await allSettled(form.$errors, {scope, params: {a: [{type: 'error', message: 'error'}]}});
        await allSettled(form.resetErrors, {scope});

        expect(scope.getState(form.$errors)).toStrictEqual({});
        expect(scope.getState(form.$dirty)).toStrictEqual({a: true});
        expect(scope.getState(form.$touched)).toStrictEqual({a: true});
        expect(scope.getState(form.$submitCount)).toBe(1);
        expect(scope.getState(form.$validationsCount)).toBe(1);
    });

    it('load() and reset() should clear dirty state', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.load, {scope, params: {a: 'loaded', b: 'bar'}});

        expect(scope.getState(form.$dirty)).toStrictEqual({});

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.reset, {scope});

        expect(scope.getState(form.$dirty)).toStrictEqual({});
    });

    it('should hide validation when the last dirty path is cleared', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
            showValidationOn: ['dirty'],
        });
        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'changed'}});
        await allSettled(form.change, {scope, params: {path: 'a', value: 'foo'}});

        expect(scope.getState(form.$shouldShowValidation)).toBe(false);
    });

    it('$focused should be null by default', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$focused)).toBe(null);
    });

    it('focused() should focus form value by path', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.focused, {scope, params: {path: 'a'}});

        expect(scope.getState(form.$focused)).toStrictEqual('a');
    });

    it('$isFocused should be true if form field is focused', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.focused, {scope, params: {path: 'a'}});

        expect(scope.getState(form.$isFocused)).toBe(true);
    });

    it('$touched should be empty by default', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$touched)).toStrictEqual({});
    });

    it('blured() should resed focus', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.focused, {scope, params: {path: 'a'}});
        await allSettled(form.blured, {scope, params: {path: 'a'}});

        expect(scope.getState(form.$focused)).toStrictEqual(null);
    });

    it('blured() should set field touched', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.blured, {scope, params: {path: 'a'}});

        expect(scope.getState(form.$touched)).toStrictEqual({a: true});
    });

    it('$isTouched should be true if form field is touched', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.blured, {scope, params: {path: 'a'}});

        expect(scope.getState(form.$isTouched)).toBe(true);
    });

    it('$isSubmited should be false by default', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$isSubmitted)).toBe(false);
    });

    it('submit() should increment $submitCount', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.submit, {scope});

        expect(scope.getState(form.$submitCount)).toStrictEqual(1);
    });

    it('validate() should increment $validationsCount', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.validate, {scope});

        expect(scope.getState(form.$validationsCount)).toStrictEqual(1);
    });

    it('$isSubmitted should be true if form is submitted', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.submit, {scope});

        expect(scope.getState(form.$isSubmitted)).toBe(true);
    });

    it('$isValidated should be true if form is validated', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.validate, {scope});

        expect(scope.getState(form.$isValidated)).toBe(true);
    });

    it('$isValid should be true by default', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$isValid)).toBe(true);
    });

    it('$errors should be empty by default', () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        expect(scope.getState(form.$errors)).toStrictEqual({});
    });

    it('$isValid should be false if form has errors', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
        });

        const {scope} = createTestScope();

        await allSettled(form.$errors, {scope, params: {a: [{name: 'error', type: '', message: '', params: {}}]}});

        expect(scope.getState(form.$isValid)).toBe(false);
    });

    it('$shouldShowValidation should be true after dirty when showValidationOn containts Dirty', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
            showValidationOn: ['dirty'],
        });

        const {scope} = createTestScope();

        await allSettled(form.change, {scope, params: {path: 'a', value: 'baz'}});

        expect(scope.getState(form.$shouldShowValidation)).toBe(true);
    });

    it('$shouldShowValidation should be true after touch when showValidationOn containts Touch', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
            showValidationOn: ['touched'],
        });

        const {scope} = createTestScope();

        await allSettled(form.blured, {scope, params: {path: 'a'}});

        expect(scope.getState(form.$shouldShowValidation)).toBe(true);
    });

    it('$shouldShowValidation should be true after submit when showValidationOn containts Submitted', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
            showValidationOn: ['submitted'],
        });

        const {scope} = createTestScope();

        await allSettled(form.submit, {scope});

        expect(scope.getState(form.$shouldShowValidation)).toBe(true);
    });

    it('$shouldShowValidation should be true after validate when showValidationOn containts Validated', async () => {
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
            showValidationOn: ['validated'],
        });

        const {scope} = createTestScope();

        await allSettled(form.validate, {scope});

        expect(scope.getState(form.$shouldShowValidation)).toBe(true);
    });

    it('validateOn should call validate on external events', async () => {
        const externalEvent = createEvent();
        const form = createForm<TestValues>({
            initialValues: {a: 'foo', b: 'bar'},
            validateOn: [externalEvent],
        });

        const {scope} = createTestScope();

        await allSettled(externalEvent, {scope});

        expect(scope.getState(form.$validationsCount)).toStrictEqual(1);
        expect(scope.getState(form.$isValidated)).toBe(true);
        expect(scope.getState(form.$shouldShowValidation)).toBe(true);
    });
});
