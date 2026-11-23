import { describe, expectTypeOf, it } from "vitest";
import type {
  ErrorResponse,
  ErrorResponseJSON,
  FirstErrorStatus,
  GetResponseContent,
  OKStatusUnion,
  SuccessResponse,
  SuccessResponseJSON,
} from "../../src/helpers.js";

/**
 * Every helper that reads a status of a response map reads an optional status (`404?: X`,
 * `Partial<Record<…>>`) or one typed `X | undefined` as the declared status it is, as for a
 * required one. The JSON helpers picked their media types from the required statuses alone, so
 * the error of an optional status kept its `text/plain` body (`string`), and `FirstErrorStatus`
 * skipped an optional status.
 */

type Problem = { title: string };
type Item = { id: string };
type Html = { content: { "text/html": string } };
type Mixed<Body> = { content: { "application/json": Body; "text/plain": string } };

/** One operation per form of a status: required, optional, `X | undefined`, a Partial record. */
type Forms<Success, Failure> = {
  required: { responses: { 200: Success; 404: Failure } };
  optional: { responses: { 200?: Success; 404?: Failure } };
  orUndefined: { responses: { 200: Success | undefined; 404: Failure | undefined } };
};
type PartialForm = { responses: Partial<Record<200 | 404, Mixed<Problem>>> };

type HtmlSuccess = Forms<Html, Mixed<Problem>>;
type JsonSuccess = Forms<Mixed<Item>, Html>;

describe("ErrorResponseJSON with optional statuses", () => {
  it("ErrorResponseJSON of each form of a status is its JSON body alone", () => {
    expectTypeOf<ErrorResponseJSON<HtmlSuccess["required"]>>().toEqualTypeOf<Problem>();
    expectTypeOf<ErrorResponseJSON<HtmlSuccess["optional"]>>().toEqualTypeOf<Problem>();
    expectTypeOf<ErrorResponseJSON<HtmlSuccess["orUndefined"]>>().toEqualTypeOf<Problem>();
  });

  it("ErrorResponseJSON of a Partial record of statuses is its JSON body alone", () => {
    expectTypeOf<ErrorResponseJSON<PartialForm>>().toEqualTypeOf<Problem>();
  });
});

describe("SuccessResponseJSON with optional statuses", () => {
  it("SuccessResponseJSON of each form of a status is its JSON body alone", () => {
    expectTypeOf<SuccessResponseJSON<JsonSuccess["required"]>>().toEqualTypeOf<Item>();
    expectTypeOf<SuccessResponseJSON<JsonSuccess["optional"]>>().toEqualTypeOf<Item>();
    expectTypeOf<SuccessResponseJSON<JsonSuccess["orUndefined"]>>().toEqualTypeOf<Item>();
  });

  it("SuccessResponseJSON of a Partial record of statuses is its JSON body alone", () => {
    expectTypeOf<SuccessResponseJSON<PartialForm>>().toEqualTypeOf<Problem>();
  });
});

describe("the response map helpers with optional statuses", () => {
  type ResponsesOf<Form extends keyof HtmlSuccess> = HtmlSuccess[Form]["responses"];

  it("SuccessResponse and ErrorResponse of each form give the bodies of a required one", () => {
    expectTypeOf<SuccessResponse<ResponsesOf<"optional">>>().toEqualTypeOf<
      SuccessResponse<ResponsesOf<"required">>
    >();
    expectTypeOf<ErrorResponse<ResponsesOf<"optional">>>().toEqualTypeOf<
      ErrorResponse<ResponsesOf<"required">>
    >();
    expectTypeOf<ErrorResponse<ResponsesOf<"orUndefined">>>().toEqualTypeOf<Problem | string>();
    expectTypeOf<GetResponseContent<ResponsesOf<"optional">>>().toEqualTypeOf<string | Problem>();
  });

  it("OKStatusUnion of each form is the Response Object without undefined", () => {
    expectTypeOf<OKStatusUnion<ResponsesOf<"optional">>>().toEqualTypeOf<Html>();
    expectTypeOf<OKStatusUnion<ResponsesOf<"orUndefined">>>().toEqualTypeOf<Html>();
  });

  it("FirstErrorStatus of each form is the Response Object of the first error status", () => {
    expectTypeOf<FirstErrorStatus<ResponsesOf<"required">>>().toEqualTypeOf<Mixed<Problem>>();
    expectTypeOf<FirstErrorStatus<ResponsesOf<"optional">>>().toEqualTypeOf<Mixed<Problem>>();
    expectTypeOf<FirstErrorStatus<ResponsesOf<"orUndefined">>>().toEqualTypeOf<Mixed<Problem>>();
  });

  it("FirstErrorStatus takes a 5XX status before a 4XX one and default last", () => {
    type Statuses = { default: Item; 404?: Problem; 503: Html };

    expectTypeOf<FirstErrorStatus<Statuses>>().toEqualTypeOf<Html>();
    expectTypeOf<FirstErrorStatus<Omit<Statuses, 503>>>().toEqualTypeOf<Problem>();
    expectTypeOf<FirstErrorStatus<{ default?: Item }>>().toEqualTypeOf<Item>();
    expectTypeOf<FirstErrorStatus<{ 200: Item }>>().toBeNever();
  });

  it("FirstErrorStatus of a union of maps is each map's first error status", () => {
    expectTypeOf<FirstErrorStatus<{ 404: Problem } | { 500?: Html }>>().toEqualTypeOf<
      Problem | Html
    >();
  });

  it("FirstErrorStatus of an index signature map is never, of an any map any", () => {
    expectTypeOf<FirstErrorStatus<Record<string, Item>>>().toBeNever();
    expectTypeOf<FirstErrorStatus<Record<number, Item>>>().toBeNever();
    // biome-ignore lint/suspicious/noExplicitAny: the any map itself is under test
    expectTypeOf<FirstErrorStatus<any>>().toBeAny();
  });

  it("FirstErrorStatus reads a status written as a string key", () => {
    expectTypeOf<FirstErrorStatus<{ "404"?: Problem }>>().toEqualTypeOf<Problem>();
  });
});

/** Generic code over an operation whose constraint names its statuses. */
type Generic = { responses: { 200: Mixed<Item>; 404: Mixed<Problem> } };

describe("the rewritten helpers on a type parameter", () => {
  it("FirstErrorStatus of a type parameter gives the Response Object of its constraint", () => {
    function errorBody<T extends Generic["responses"]>(status: FirstErrorStatus<T>): Problem {
      return status.content["application/json"];
    }

    expectTypeOf(errorBody).returns.toEqualTypeOf<Problem>();
  });

  it("the JSON helpers of a type parameter give the bodies of its constraint", () => {
    function bodies<T extends Generic>(
      error: ErrorResponseJSON<T>,
      data: SuccessResponseJSON<T>,
    ): [Problem, Item] {
      return [error, data];
    }

    expectTypeOf(bodies).returns.toEqualTypeOf<[Problem, Item]>();
  });

  it("OKStatusUnion of a type parameter gives the Response Objects of its constraint", () => {
    function successBody<T extends Generic["responses"]>(status: OKStatusUnion<T>): Item {
      return status.content["application/json"];
    }

    expectTypeOf(successBody).returns.toEqualTypeOf<Item>();
  });

  it("OKStatusUnion of a union of maps gives each map's success responses", () => {
    type Maps = { 200: Mixed<Item>; 404: Mixed<Problem> } | { 201: Html };

    expectTypeOf<OKStatusUnion<Maps>>().toEqualTypeOf<Mixed<Item> | Html>();
  });

  it("SuccessResponse and ErrorResponse of a type parameter give the bodies of its constraint", () => {
    function bodies<T extends Generic["responses"]>(
      error: ErrorResponse<T, "application/json">,
      data: SuccessResponse<T, "application/json">,
    ): [Problem, Item] {
      return [error, data];
    }

    expectTypeOf(bodies).returns.toEqualTypeOf<[Problem, Item]>();
  });
});
