import type { components, operations } from "../schema";

export type * as MisApiTypes from "../schema";

type Schemas = components["schemas"];

export type Model<K extends string> = Schemas[Extract<`v1${K}`, keyof Schemas>];

export type ApiOperation = keyof operations;

export type ApiBody<K extends ApiOperation> = operations[K] extends {
  requestBody: { content: { "application/json": infer T } };
}
  ? T
  : never;

export type ApiQuery<K extends ApiOperation> = NonNullable<
  operations[K]["parameters"]["query"]
>;

export type ApiOutput<K extends ApiOperation> =
  operations[K]["responses"][200]["content"]["application/json"];
