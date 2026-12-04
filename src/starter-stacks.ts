/**
 * Stack-specific Starter Brains curated from permissive-licensed Open-Source
 * repositories (MIT, Apache-2.0, BSD-3-Clause).
 *
 * Generated deterministically by scripts/kuratiere-starter-brains.mjs.
 * Every lesson includes its upstream repository, license, and PR link in `ctx`.
 */

import type { StarterLesson } from './starter-corpus.js';

export type StarterStackName = 'typescript' | 'python' | 'go' | 'rust' | 'ai-data' | 'devops';

export const STARTER_STACK_NAMES: readonly StarterStackName[] = [
  'typescript',
  'python',
  'go',
  'rust',
  'ai-data',
  'devops',
] as const;

export const STARTER_STACKS: Record<StarterStackName, readonly StarterLesson[]> = {
  "typescript": [
    {
      "topic": "vite:pr-20518",
      "outcome": "success",
      "what_worked": "Cause: The CSS plugin guarded asset emission with a truthiness check on the chunk's CSS string, so an empty string skipped the CSS pipeline and the chunk was treated as plain JS. Fix: In plugins/css.ts the chunkCSS initialization and check were changed to tell apart 'no CSS processed' from 'processed but empty', so CSS entries always go through CSS emission.",
      "what_failed": "Vite build with an empty CSS or SCSS file as a rollup entry emits an empty JS file and a manifest entry pointing to it instead of a CSS asset.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/20518",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "vite:pr-22357",
      "outcome": "success",
      "what_worked": "Cause: convertEsbuildPluginToRolldownPlugin handed onEnd callbacks a proxy object that raised an error on any property access instead of a normal BuildResult. Fix: The converter now passes a minimal valid esbuild BuildResult with empty errors and warnings arrays and the other optional fields undefined, so checks like a missing metafile behave as in esbuild.",
      "what_failed": "An esbuild plugin in optimizeDeps.esbuildOptions.plugins throws when its build.onEnd callback reads result.metafile under Vite's Rolldown compatibility layer.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/22357",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "vite:pr-23295",
      "outcome": "success",
      "what_worked": "Cause: convertTargets returned an empty object when all targets were esnext, and Lightning CSS interprets targets: {} as no browser supporting anything, unlike undefined which means no constraints. Fix: convertTargets now returns undefined rather than an empty object when every entry is esnext or cssTarget is false, and a unit test covers it.",
      "what_failed": "Setting build.target to esnext still lowers CSS during minification with Lightning CSS, and a :open rule disappeared from the minified output.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/23295",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "vite:pr-21668",
      "outcome": "success",
      "what_worked": "Cause: The CLI error handlers in cli.ts logged e.stack, which does not include the nested errors of an AggregateError and is undefined for non-Error throws. Fix: All four catch blocks in cli.ts (dev server, build, optimize deps, preview) now log util.inspect(e), which prints nested errors and tolerates non-Error values.",
      "what_failed": "When vite build or another CLI command fails with an AggregateError, the console shows only the top-level message and stack, hiding the individual errors inside it.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/21668",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "vite:pr-22342",
      "outcome": "success",
      "what_worked": "Cause: doTransformGlobImport in the optimizer scanner called transformSync without the user's configured OXC transform options, so custom JSX settings were ignored. Fix: The scanner's glob-import transform now passes the user-configured OXC transform options into transformSync.",
      "what_failed": "Using import.meta.glob with a custom JSX import source makes the dependency scan fail, trying to resolve react/jsx-runtime despite the configured JSX settings.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/22342",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "vite:pr-22947",
      "outcome": "success",
      "what_worked": "Cause: Dynamic JS dependencies used stable import-map specifiers, but extracted CSS dependencies were still referenced by content-hashed filenames. Fix: Each emitted CSS asset is now tracked back to its chunk, a stable CSS entry is added to the generated import map, and preload rewriting uses that specifier; builds without chunkImportMap are unchanged.",
      "what_failed": "With build.chunkImportMap enabled, a CSS-only change leaves the parent JS chunk's filename the same while its cached preload list now references a different CSS file.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/22947",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "vite:pr-21963",
      "outcome": "success",
      "what_worked": "Cause: resolveBuildEnvironmentOptions defaulted rolldownOptions.platform to node for every server build, ignoring the webworker target. Fix: The already computed isSsrTargetWebworkerEnvironment flag is now used so webworker SSR builds default the platform to browser instead of node.",
      "what_failed": "SSR builds with ssr.target set to webworker emit createRequire(import.meta.url) via Rolldown, which crashes on Cloudflare Workers where import.meta.url is undefined.",
      "ctx": "Merged fix from vitejs/vite (MIT), summarized by cachly — https://github.com/vitejs/vite/pull/21963",
      "tags": [
        "typescript",
        "vite",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-56418",
      "outcome": "success",
      "what_worked": "Cause: The checker's list of permitted object kinds for variance modifiers lacked reference types, which is how generic interfaces are represented. Fix: Added ObjectFlags.Reference to the permitted flags in checker.ts and added tests confirming nested references to object or primitive shapes still error only in the right cases.",
      "what_failed": "TypeScript rejects in/out variance modifiers on a type alias whose body points at a generic interface, although the same modifiers work when the alias points at an object type.",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/56418",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-57403",
      "outcome": "success",
      "what_worked": "Cause: Outer type parameters are projected onto inner expression types, but argument expressions were instantiated with the signature mapper, which over-eagerly instantiated inner calls, rather than the inference context. Fix: The checker now instantiates argument expression types with the inference context's mapper to complete the projected types, with new tests showing the inner-call case.",
      "what_failed": "Nested generic function calls in TypeScript inference leak an unbound type parameter from the outer signature into the inferred result type.",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/57403",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-57871",
      "outcome": "success",
      "what_worked": "Cause: Intersecting many union constituents built a huge cartesian product of members even though most combinations collapse to never. Fix: Intersections with four or more constituents that include unions are now split into two groups, so A & B & C & D is computed as (A & B) & (C & D), creating a few extra temporary types.",
      "what_failed": "TypeScript 5.4 reports error 2590, a union type too complex to represent, when narrowing with large interfaces that worked on 5.3.",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/57871",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-57938",
      "outcome": "success",
      "what_worked": "Cause: The fs.watch event handler filtered events by timestamp even for directories, but a directory can emit change events for many reasons, so valid events were dropped. Fix: In sys.ts the timestamp-based filtering is no longer applied to directory watchers, and the virtual file system test helper was corrected to send realistic timestamps and events.",
      "what_failed": "tsc --watch stops detecting file changes on macOS 14.4 when watching via directory-level fsevents, printing 'found 0 errors' without recompiling.",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/57938",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-53611",
      "outcome": "success",
      "what_worked": "Cause: The compiler in program.ts rejected an explicit isolatedModules value whenever verbatimModuleSyntax was enabled, even though the latter already implies it. Fix: The check in program.ts that errored on the combination was removed, and the related baseline error files were updated.",
      "what_failed": "Setting isolatedModules: true explicitly alongside verbatimModuleSyntax: true triggers a compiler error, which breaks tools like Next.js that force isolatedModules on.",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/53611",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-55851",
      "outcome": "success",
      "what_worked": "Cause: Computing a relation between huge unions added so many entries to the relation cache that the underlying JavaScript Map hit Node's limit of about 16 million entries. Fix: The checker now reports an excessive-complexity error when computing one relation adds more cache entries than one eighth of the cache's current capacity, instead of crashing.",
      "what_failed": "The TypeScript compiler crashes with RangeError: Map maximum size exceeded while checking projects using large type libraries such as antd or fontawesome types.",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/55851",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "TypeScript:pr-57250",
      "outcome": "success",
      "what_worked": "Cause: The coalescing logic in organizeImports compared only module specifiers and ignored import attributes. Fix: Imports are now merged only if their import attributes also match; statements with the same specifier but different attributes are kept apart without being reordered.",
      "what_failed": "Organize Imports merges two imports from the same module into one statement even though they have different import attributes (with/assert clauses).",
      "ctx": "Merged fix from microsoft/TypeScript (Apache-2.0), summarized by cachly — https://github.com/microsoft/TypeScript/pull/57250",
      "tags": [
        "typescript",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prisma:pr-28694",
      "outcome": "success",
      "what_worked": "Cause: The generic constraint Record<string, string | undefined> demands an index signature, which interfaces do not have. Fix: The env signature was simplified and a new EnvKey helper type restricts keys to string-or-undefined values, so both interfaces and type aliases type-check; a type-level test covers both and runtime is untouched.",
      "what_failed": "Prisma's env() helper gives TS2344 when its generic argument is an interface rather than a type alias.",
      "ctx": "Merged fix from prisma/prisma (Apache-2.0), summarized by cachly — https://github.com/prisma/prisma/pull/28694",
      "tags": [
        "typescript",
        "prisma",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prisma:pr-25900",
      "outcome": "success",
      "what_worked": "Cause: With nested select or include, TypeScript loses track of the keys of the argument type and discards the omit key during inference. Fix: In Result.ts the omit key is re-attached at that point with an A & { omit: A['omit'] } intersection, and a functional test for the nested case was added.",
      "what_failed": "Prisma Client infers the wrong result type when omit and include are combined inside a nested include, even though the returned data is correct.",
      "ctx": "Merged fix from prisma/prisma (Apache-2.0), summarized by cachly — https://github.com/prisma/prisma/pull/25900",
      "tags": [
        "typescript",
        "prisma",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prisma:pr-28600",
      "outcome": "success",
      "what_worked": "Cause: The engines field in the root, cli and client package.json files capped the allowed Node versions, blocking anything above the listed range. Fix: The Node version constraints in the three package.json files were loosened so higher Node releases are no longer rejected by engine checks.",
      "what_failed": "Installing Prisma packages on Node 25 fails when strict engine checks are enabled, although newer Node versions are not known to be broken.",
      "ctx": "Merged fix from prisma/prisma (Apache-2.0), summarized by cachly — https://github.com/prisma/prisma/pull/28600",
      "tags": [
        "typescript",
        "prisma",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prisma:pr-29198",
      "outcome": "success",
      "what_worked": "Cause: deepCloneArgs treated the Skip instance as a plain object and cloned it into {}, which later failed the instanceof Skip check in serializeJsonQuery. Fix: deepCloneValue now returns early for Skip instances via isSkip(x), as it already does for ObjectEnumValue and FieldRef, with unit tests for top-level, nested and array cases.",
      "what_failed": "Using Prisma.skip in a query with a $allModels.$allOperations query extension throws a runtime validation error, so strictUndefinedChecks does not work with extensions.",
      "ctx": "Merged fix from prisma/prisma (Apache-2.0), summarized by cachly — https://github.com/prisma/prisma/pull/29198",
      "tags": [
        "typescript",
        "prisma",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prisma:pr-29177",
      "outcome": "success",
      "what_worked": "Cause: jsdom runs in a separate JavaScript realm, so a Uint8Array created there fails instanceof Uint8Array checks performed in Node's realm. Fix: A cross-realm isUint8Array() helper in utils.ts, based on Object.prototype.toString, replaced the instanceof Uint8Array checks in client-engine-runtime files such as data-mapper.ts.",
      "what_failed": "Reading or writing Bytes fields through @prisma/adapter-pg fails under Vitest or Jest with the jsdom environment.",
      "ctx": "Merged fix from prisma/prisma (Apache-2.0), summarized by cachly — https://github.com/prisma/prisma/pull/29177",
      "tags": [
        "typescript",
        "prisma",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prisma:pr-29426",
      "outcome": "success",
      "what_worked": "Cause: The assertNever call in getErrorCode and renderErrorMessage interpolated err.cause, a plain object, into a template literal, which coerces it to [object Object]. Fix: The interpolation was replaced with the existing safeJsonStringify utility, which also handles BigInt and Uint8Array values, so the unknown cause is printed in readable form.",
      "what_failed": "When a driver adapter throws an error Prisma does not recognise, the resulting message reads [object Object], leaving no hint which error kind occurred.",
      "ctx": "Merged fix from prisma/prisma (Apache-2.0), summarized by cachly — https://github.com/prisma/prisma/pull/29426",
      "tags": [
        "typescript",
        "prisma",
        "oss-starter"
      ],
      "confidence": 0.82
    }
  ],
  "python": [
    {
      "topic": "fastapi:pr-10240",
      "outcome": "success",
      "what_worked": "Cause: The endpoint parameter in FastAPI.add_api_route had a narrower type than the downstream APIRouter.add_api_route, get_typed_return_annotation and Starlette's Route, which accept Callable[..., Any]. Fix: The endpoint parameter annotation in applications.py was changed to Callable[..., Any] to match those downstream calls.",
      "what_failed": "Type checkers complain about the endpoint argument of FastAPI.add_api_route because its annotation differs from the one used by related routing calls.",
      "ctx": "Merged fix from fastapi/fastapi (MIT), summarized by cachly — https://github.com/fastapi/fastapi/pull/10240",
      "tags": [
        "python",
        "fastapi",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "fastapi:pr-538",
      "outcome": "success",
      "what_worked": "Cause: include_router rebuilt every included route with the parent router's route_class instead of retaining each route's own class. Fix: include_router in routing.py now keeps the existing class of routes that are APIRoute subclasses when copying them into the parent router; a custom route class test covers it.",
      "what_failed": "Including an APIRouter that uses a custom route_class into another router loses that class, so the parent router's class is applied to the included routes.",
      "ctx": "Merged fix from fastapi/fastapi (MIT), summarized by cachly — https://github.com/fastapi/fastapi/pull/538",
      "tags": [
        "python",
        "fastapi",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "fastapi:pr-437",
      "outcome": "success",
      "what_worked": "Cause: The OpenAPI generator always inserted a hard-coded default 422 definition and did not take the media type from the route's response class for additional responses. Fix: openapi/utils.py now uses a user-supplied 422 response definition when one exists and falls back to the default only otherwise, and it takes the media type of response_class for additional responses.",
      "what_failed": "FastAPI's generated OpenAPI 422 response ignores a custom response_class media type and overwrites a customized validation-error format with the default one.",
      "ctx": "Merged fix from fastapi/fastapi (MIT), summarized by cachly — https://github.com/fastapi/fastapi/pull/437",
      "tags": [
        "python",
        "fastapi",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-13087",
      "outcome": "success",
      "what_worked": "Cause: The implementation deep-copied the whole model first and applied the update dict afterwards, so fields about to be overwritten were copied and then thrown away. Fix: Fields present in update are no longer deep-copied; the remaining fields are copied with one shared memo dict to keep shared references, and extra and private state are handled as before.",
      "what_failed": "Calling model_copy(deep=True, update={...}) in Pydantic wastes time and can crash on fields that cannot be deep-copied, even though update replaces those fields anyway.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/13087",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-12680",
      "outcome": "success",
      "what_worked": "Cause: Discriminator value inference did not look inside a root model, so a model schema flagged as root_model was not recognized as a Literal. Fix: _infer_discriminator_values_for_inner_schema now handles a 'model' schema with the root_model flag by unwrapping it to the inner Literal schema, with tests for single and multiple values.",
      "what_failed": "Using a RootModel[Literal[...]] as a discriminator field in a Pydantic discriminated union raises PydanticUserError saying the field must be of type Literal.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/12680",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-12879",
      "outcome": "success",
      "what_worked": "Cause: The pydantic mypy plugin had no handling for dynamically created classes, so variables assigned from create_model() were not treated as class types. Fix: A get_dynamic_class_hook was added to the mypy plugin so create_model() results become proper class types, including inheriting from the class given in the __base__ keyword.",
      "what_failed": "mypy reports errors when a class built with pydantic's create_model() is used in a type annotation, isinstance check or function parameter, forcing type: ignore comments.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/12879",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-12494",
      "outcome": "success",
      "what_worked": "Cause: In _DefinitionsRemapping.from_prioritized_choices the json_remapping dict mapped only the original key to the final key, not the intermediate simplified names, so identical schemas were not merged. Fix: The remapping now also records the intermediate simplified names, letting identical input and output schemas collapse into one definition.",
      "what_failed": "Pydantic JSON schema generation emits duplicate definitions such as Schema-Input and Schema-Output for deeply nested models whose input and output schemas are identical.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/12494",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-12741",
      "outcome": "success",
      "what_worked": "Cause: The dataclass conversion did not let a per-field Field(kw_only=False) override the class-level kw_only setting when building the signature. Fix: The dataclass handling was updated so Field(kw_only=...) on a single field overrides the decorator's kw_only parameter, with unit tests confirming the resulting signature.",
      "what_failed": "A Pydantic dataclass decorated with kw_only=True shows a wrong constructor signature when a field uses Field(kw_only=False), although positional passing still works.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/12741",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-12760",
      "outcome": "success",
      "what_worked": "Cause: Python hash randomization makes set iteration order vary between processes, and the values were encoded into the schema in that order. Fix: GenerateJsonSchema.default_schema now sorts set and frozenset values before encoding them, so the default list is stable across runs.",
      "what_failed": "Pydantic generates a JSON schema whose default list changes order between runs when a field default is a set or frozenset, breaking reproducible builds.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/12760",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-12846",
      "outcome": "success",
      "what_worked": "Cause: The validate_as overloads only accepted type[T] or an ellipsis, while these aliases are _AnnotatedAlias objects that do not match type[T]. Fix: An overload taking Any was added as a last fallback, after type[_NewOutT] and EllipsisType, returning _Pipeline[_InT, Any] for Annotated aliases and similar type expressions.",
      "what_failed": "Pyright reports no matching overload when passing Pydantic's own Annotated aliases like NewPath or FilePath to validate_as in the experimental pipeline, although it works at runtime.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/12846",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-13452",
      "outcome": "success",
      "what_worked": "Cause: _apply_constraint in pipeline.py tested each Interval bound for truthiness, and 0 is falsy, so zero bounds were skipped. Fix: The four checks for ge, gt, le and lt now use 'is not None', and test_interval_constraints gained cases with a zero bound for each.",
      "what_failed": "In Pydantic's experimental pipeline, an annotated_types.Interval with a bound of 0 is silently ignored, so Interval(ge=0, le=10) accepts -5.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/13452",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pydantic:pr-11759",
      "outcome": "success",
      "what_worked": "Cause: ModelMetaclass.__new__ marked a subclass as complete without verifying that its fields were resolved, unlike model_rebuild, so subclasses of incomplete parents got flagged complete. Fix: The metaclass now performs the same field-completeness check, rebuilding fields to look for unresolved annotations, before marking a new model class as complete.",
      "what_failed": "Calling model_rebuild on a Pydantic subclass whose parent has an unresolved forward reference to it does nothing, because the subclass is wrongly treated as already complete.",
      "ctx": "Merged fix from pydantic/pydantic (MIT), summarized by cachly — https://github.com/pydantic/pydantic/pull/11759",
      "tags": [
        "python",
        "pydantic",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-4461",
      "outcome": "success",
      "what_worked": "Cause: With lazy loading, the default under the reloader, the app factory runs in a separate thread, and Click's context is thread-local. Fix: In cli.py the lazily loaded app is now created so the Click context stays available consistently inside the flask command.",
      "what_failed": "click.get_current_context() returns None inside a Flask app factory when running the flask command with the reloader.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/4461",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-5799",
      "outcome": "success",
      "what_worked": "Cause: The request context created and pushed its own app context, then popped it automatically, and the internal ContextVar became tied to the temporary event loop used by async views. Fix: In helpers.py the generator now stores the app context along with the request context, and both are pushed (app context first) only when iteration begins rather than during setup.",
      "what_failed": "Using stream_with_context in an async Flask view fails, while the same route written as a sync function works.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/5799",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-4642",
      "outcome": "success",
      "what_worked": "Cause: FlaskGroup put its custom setup in main(), which Click does not call when a nested group's subcommands are invoked. Fix: The custom behavior was moved from FlaskGroup.main into __init__ and make_context, so both flask.cli.cli and custom FlaskGroup instances work when nested under another CLI.",
      "what_failed": "A FlaskGroup nested inside a larger click group ignores the create_app factory passed to it and loses other Flask CLI behavior.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/4642",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-3182",
      "outcome": "success",
      "what_worked": "Cause: The static route appends a rule that already starts with a slash, so a prefix ending in a slash produced a doubled slash. Fix: The static URL path handling in app.py and blueprints.py was changed so a trailing slash on static_url_path no longer breaks the route, with a new test in test_basic.py.",
      "what_failed": "Flask fails to serve static files when static_url_path ends with a slash, for example /foo/ or /.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/3182",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-3434",
      "outcome": "success",
      "what_worked": "Cause: Lazy loading was the default whenever the reloader was enabled, including on the very first load. Fix: When neither --eager-loading nor --lazy-loader is given, flask run now loads eagerly on first start so errors show immediately, then loads lazily on reloads so the server stays up.",
      "what_failed": "With the reloader active, flask run hides startup syntax errors until the first request because the app is imported lazily.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/3434",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-3435",
      "outcome": "success",
      "what_worked": "Cause: send_file only works with binary data, and a text-mode file object cannot be streamed correctly. Fix: send_file in helpers.py now raises ValueError when given an io.TextIOBase instance, so the mistake is reported instead of yielding a blank file.",
      "what_failed": "Flask send_file with an io.StringIO object returns 200 OK with an empty body and prints a traceback in the terminal.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/3435",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-4074",
      "outcome": "success",
      "what_worked": "Cause: Blueprints were registered under the name they were created with, not the full dotted name that includes their parent. Fix: Blueprints are now registered under their full nested name, and register_blueprint accepts a name option that changes the registered name.",
      "what_failed": "Flask cannot nest the same blueprint in different places, and url_for fails when one blueprint is registered under several prefixes, because registration uses only the blueprint's own name.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/4074",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "flask:pr-4603",
      "outcome": "success",
      "what_worked": "Cause: AfterRequestCallable was typed to take Werkzeug's base Response, but Flask passes its Response subclass to callbacks. Fix: typing.py introduces a ResponseType type variable bound to Werkzeug's Response and uses it in AfterRequestCallable, with the decorators in app, blueprints, scaffold, ctx and views updated to match.",
      "what_failed": "mypy reports a type error for an after_request function annotated with Flask's own Response, which type-checked fine in Flask 2.0.",
      "ctx": "Merged fix from pallets/flask (BSD-3-Clause), summarized by cachly — https://github.com/pallets/flask/pull/4603",
      "tags": [
        "python",
        "flask",
        "oss-starter"
      ],
      "confidence": 0.82
    }
  ],
  "go": [
    {
      "topic": "caddy:pr-6360",
      "outcome": "success",
      "what_worked": "Cause: SanitizePathJoin's filepath.IsLocal check returned early for a request consisting only of a slash, before the trailing slash that other requests keep was re-added. Fix: SanitizePathJoin now runs the filepath.IsLocal check only when the cleaned request path is non-empty, and its existing tests were updated.",
      "what_failed": "After Caddy 2.8, a try_files based single-page-app setup breaks for requests to the root path because the root request is no longer routed as before.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/6360",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7884",
      "outcome": "success",
      "what_worked": "Cause: The filter hashed the action's Value field, which a hash action never fills, so each value became the hash of an empty string. Fix: The filter now hashes each real query parameter value, matching the cookie filter, and the multi-value test uses distinct inputs to verify different hashes.",
      "what_failed": "The hash action of Caddy's query log filter gives the same hash for every query parameter value, regardless of what was in the request.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7884",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7426",
      "outcome": "success",
      "what_worked": "Cause: An empty response object creates a RespHeaderOps whose embedded *HeaderOps pointer is nil, and calling ApplyTo on it dereferences nil. Fix: ApplyTo was made nil-safe, following the same pattern already applied earlier to Provision.",
      "what_failed": "Caddy panics with SIGSEGV when a header block combines conditional headers (? prefix) with an explicit defer, or when JSON config has an empty response object in headers or reverse_proxy.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7426",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7502",
      "outcome": "success",
      "what_worked": "Cause: Automatic HTTPS groups domains by address in a map, and iterating that map in random order made the order of generated redirect routes unpredictable, so a wildcard route could win. Fix: Added a sort step in autohttps.go over the generated redirect routes so their order is deterministic, with an integration test covering the mixed wildcard and exact host setup.",
      "what_failed": "Caddy redirects plain HTTP requests to an HTTPS address carrying an unexpected custom port instead of the default one, when a wildcard with explicit port and an exact host coexist.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7502",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7772",
      "outcome": "success",
      "what_worked": "Cause: When encodings share the same q-factor, ordering fell back to the left-to-right order in the header, and browsers list gzip first. Fix: encode.AcceptedEncodings now applies a built-in default priority of zstd, then br, then gzip, then deflate to break ties, unless the administrator set a preference order.",
      "what_failed": "Caddy's encode handler always picks gzip for Accept-Encoding: deflate, gzip, br, zstd, even though zstd or br would be preferable.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7772",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7920",
      "outcome": "success",
      "what_worked": "Cause: TLS connection policies are matched in order by server name, so the wildcard policy with client auth catches the specific hostname, which had no policy of its own to match earlier. Fix: The Caddyfile adapter now emits an empty connection policy for such hostnames, placed just above the first client-auth policy whose wildcard covers them, so first-match exempts them.",
      "what_failed": "In Caddy, requiring client certificates for a wildcard hostname also demands them on a more specific subdomain site that never enabled mutual TLS.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7920",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-6608",
      "outcome": "success",
      "what_worked": "Cause: The request_header handler uses ReplaceKnown for placeholders, so a missing response header turned into the literal placeholder string instead of being skipped. Fix: The copy_headers shortcut now adds a 'not vars' matcher that checks the response header placeholder is non-empty before copying, producing more verbose JSON config.",
      "what_failed": "With Caddy's forward_auth and copy_headers, a request header is set to the raw placeholder text when the auth backend does not return that header.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/6608",
      "tags": [
        "go",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-16608",
      "outcome": "success",
      "what_worked": "Cause: The test computed its input and its expected output from separate time.Now() calls, so the two values could differ by a few nanoseconds. Fix: In storage/remote/write_test.go the input and the expected output now use the same timestamp value.",
      "what_failed": "TestOTLPWriteHandler in Prometheus fails intermittently in CI, with expected and actual timestamps differing by one millisecond.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/16608",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-17355",
      "outcome": "success",
      "what_worked": "Cause: The code always created a StaticCredentialsProvider, even with empty access_key and secret_key, and AWS SDK v2 then errors with static credentials are empty instead of falling back. Fix: The static credentials provider is now created only when access_key and secret_key are actually configured, so the SDK's default credential chain applies otherwise.",
      "what_failed": "After upgrading to a Prometheus release on AWS SDK v2, EC2 and Lightsail service discovery returns no targets when using the default credential chain, such as IAM roles.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/17355",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-17952",
      "outcome": "success",
      "what_worked": "Cause: With zero series and some stale series the ratio becomes +Inf and passes the threshold; with zero of both it becomes NaN, which only happens to compare false. Fix: In tsdb/db.go the condition now checks numSeries > 0 first and computes the ratio inside that block; TestStaleSeriesCompactionWithZeroSeries covers an empty head.",
      "what_failed": "The tsdb stale series compaction check can trigger compaction on an empty head because it divides by the head's series count, which can be zero.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/17952",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-17006",
      "outcome": "success",
      "what_worked": "Cause: The WAL directory size is computed asynchronously on scrape, and files removed by concurrent cleanup produce not-exist errors during the directory walk. Fix: DirSize in tsdb/fileutil/dir.go now ignores os.ErrNotExist errors, which are expected during WAL cleanup, while other errors still propagate.",
      "what_failed": "Prometheus logs 'Failed to calculate size of wal dir' errors when WAL cleanup runs at the same moment as a metrics scrape.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/17006",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-18810",
      "outcome": "success",
      "what_worked": "Cause: The two label strings were formatted in the order the duplicate pair arrived from rightSigs, which depends on Go map iteration randomization upstream in rangeEval. Fix: VectorBinop in promql/engine.go now sorts the two label strings before building the error message; the rest of the text and semantics stay unchanged.",
      "what_failed": "The PromQL error 'found duplicate series for the match group' shows its two series in a different order on repeated runs of the same query on the same data.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/18810",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-18229",
      "outcome": "success",
      "what_worked": "Cause: After a label-name position followed by a comma or closing brace, the parser accepted any token as a metric-name shorthand, including bare identifiers that must be followed by an equals sign. Fix: The parsers now treat that position as a metric-name shorthand only when the token is a double-quoted string; bare identifiers must be followed by an equals sign, and tests for such inputs were added.",
      "what_failed": "The Prometheus text-format and OpenMetrics parsers panic on a line like {A}0 with an unquoted name inside braces, which crashes the whole process during a scrape.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/18229",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-19433",
      "outcome": "success",
      "what_worked": "Cause: NewManager installed its no-op logger only once the default FileLoader had been built and had captured a nil logger, and the multi-document warning in rulefmt.Parse later dereferenced it. Fix: The logger defaulting in NewManager was moved earlier, ahead of everything that captures the logger, so the file loader receives a valid logger even when ManagerOptions.Logger is unset.",
      "what_failed": "promtool tsdb create-blocks-from rules panics when the rule file contains a second YAML document.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/19433",
      "tags": [
        "go",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "etcd:pr-17078",
      "outcome": "success",
      "what_worked": "Cause: A member accepted raft messages that were addressed to a different member ID, likely delivered wrongly by faulty network hardware, and then tried to apply their commit index. Fix: The etcd server now discards incoming raft messages whose destination field does not equal the local member ID, in server.go, with a unit test.",
      "what_failed": "Several etcd servers repeatedly crash with a panic saying the commit index is beyond the last log index, after earlier network trouble and reconnects.",
      "ctx": "Merged fix from etcd-io/etcd (Apache-2.0), summarized by cachly — https://github.com/etcd-io/etcd/pull/17078",
      "tags": [
        "go",
        "etcd",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "etcd:pr-17235",
      "outcome": "success",
      "what_worked": "Cause: Unlike SnapshotWithVersion, client.Snapshot does not wait for a first response, so the test could close the connection or stop the server before the server had opened boltdb. Fix: The integration test in maintenance_test.go now reads a few bytes from the snapshot stream first to be sure the server has opened boltdb.",
      "what_failed": "The etcd test TestMaintenanceSnapshotCancel panics in UnsafeRange during shutdown because the backend is already closed.",
      "ctx": "Merged fix from etcd-io/etcd (Apache-2.0), summarized by cachly — https://github.com/etcd-io/etcd/pull/17235",
      "tags": [
        "go",
        "etcd",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "etcd:pr-19836",
      "outcome": "success",
      "what_worked": "Cause: The coverage reporting job stopped on a workflow failure and never uploaded a partial report, a behavior introduced when the job moved from GitHub workflows to Prow. Fix: The Makefile was changed so a partial coverage report is still uploaded when the workflow fails, for example because of flaky tests.",
      "what_failed": "In etcd's post-submit coverage job, flaky test failures prevent any coverage upload, so later pull requests fail Codecov checks on stale reports.",
      "ctx": "Merged fix from etcd-io/etcd (Apache-2.0), summarized by cachly — https://github.com/etcd-io/etcd/pull/19836",
      "tags": [
        "go",
        "etcd",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "etcd:pr-20568",
      "outcome": "success",
      "what_worked": "Cause: The TLS handshake error handler in the logging setup logged every error at warning level, including harmless EOF. Fix: In server/embed/config_logging.go an EOF during the TLS handshake is now logged at debug level only.",
      "what_failed": "etcd logs a warning for every TLS handshake that ends in EOF, flooding logs in deployments where clients routinely close connections early.",
      "ctx": "Merged fix from etcd-io/etcd (Apache-2.0), summarized by cachly — https://github.com/etcd-io/etcd/pull/20568",
      "tags": [
        "go",
        "etcd",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "etcd:pr-21757",
      "outcome": "success",
      "what_worked": "Cause: logInfo() in pkg/traceutil/trace.go put a random number from rand.Int31() into the message, and the same random ID also appeared inside each step string. Fix: The message is now the constant string 'trace' and the random trace identifier is emitted as a separate structured field; trace_test.go was updated.",
      "what_failed": "etcd's trace log entries have a different message string each time, such as trace[12345678] range, which prevents grouping and alerting in log platforms.",
      "ctx": "Merged fix from etcd-io/etcd (Apache-2.0), summarized by cachly — https://github.com/etcd-io/etcd/pull/21757",
      "tags": [
        "go",
        "etcd",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "etcd:pr-16986",
      "outcome": "success",
      "what_worked": "Cause: The HTTP client used for peer communication in cluster_util.go followed redirects returned by the peer. Fix: The change in server/etcdserver/cluster_util.go disables following redirects for peer HTTP requests.",
      "what_failed": "When adding an etcd member with a malicious peer URL, existing members can be redirected to arbitrary internal URLs while fetching the new member's version, a server-side request forgery risk.",
      "ctx": "Merged fix from etcd-io/etcd (Apache-2.0), summarized by cachly — https://github.com/etcd-io/etcd/pull/16986",
      "tags": [
        "go",
        "etcd",
        "oss-starter"
      ],
      "confidence": 0.82
    }
  ],
  "rust": [
    {
      "topic": "tokio:pr-5812",
      "outcome": "success",
      "what_worked": "Cause: The future stores a reference to a Notify-derived Notified value that can outlive its owner, which counts as a possibly dangling reference and is formally undefined behavior. Fix: The Notified holder is now wrapped in a MaybeUninit-based maybe_dangling helper (new util module in tokio-util), and the cancellation token future uses it.",
      "what_failed": "tokio-util's WaitForCancellationFutureOwned is flagged as risky because its self-referential struct could trip stack-protector or aliasing assumptions.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/5812",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tokio:pr-7856",
      "outcome": "success",
      "what_worked": "Cause: The macro expansion left the async block's output type to be inferred from the body, so the compiler reported the mismatch against an inferred type instead of the declared one. Fix: The macro in tokio-macros now passes the block through an identity function, check_output, which pins its output type to the declared return type; it adds no runtime cost.",
      "what_failed": "A conflicting return statement inside a #[tokio::main] function makes rustc blame the wrong return expression in its type mismatch error.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/7856",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tokio:pr-6134",
      "outcome": "success",
      "what_worked": "Cause: Readiness clearing relied on one global driver tick, so a concurrent readiness update could be wiped out between the I/O attempt and the clear call. Fix: Each resource now keeps its own tick value in ScheduledIo instead of comparing against a single shared tick counter in the driver.",
      "what_failed": "Tokio I/O resources can hang forever in rare cases when the driver reports readiness while an I/O operation is still in progress.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/6134",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tokio:pr-7122",
      "outcome": "success",
      "what_worked": "Cause: Windows terminates the process as soon as the console control handler routine returns for those events, so the handler cannot hand work to an async runtime and exit. Fix: The handler thread in signal/windows/sys.rs now never returns for those three events, so the process stays alive until normal Rust exit.",
      "what_failed": "On Windows, a tokio signal handler for ctrl_close, ctrl_logoff or ctrl_shutdown gets no time for async cleanup because the process dies right away.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/7122",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tokio:pr-6647",
      "outcome": "success",
      "what_worked": "Cause: The Sink impl bounded StreamReader<S, E> as if the second generic parameter were an error type, but that parameter is actually the buffer type. Fix: The bound on the buffer type parameter is removed from the passthrough Sink implementation in stream_reader.rs.",
      "what_failed": "tokio_util StreamReader and SinkWriter cannot be used together because the Sink impl of StreamReader demands a matching error type that never fits.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/6647",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tokio:pr-7910",
      "outcome": "success",
      "what_worked": "Cause: During shutdown a woken worker ran an extra inc_num_idle_threads call, so the counter was raised twice but lowered only once when the thread exited. Fix: The duplicate inc_num_idle_threads call in the shutdown branch of the blocking pool worker loop was deleted.",
      "what_failed": "The idle thread count of tokio's blocking pool metrics stays too high after the runtime shuts down.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/7910",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tokio:pr-5803",
      "outcome": "success",
      "what_worked": "Cause: File::try_clone did not notice a background write still running on the blocking pool, so the clone raced with that pending operation. Fix: File::try_clone now waits for any in-flight asynchronous operation on the original file before cloning, so later operations on the clone see the finished write.",
      "what_failed": "Reading from a tokio File clone made with try_clone right after write_all completed sometimes returns empty data, mostly under heavy CPU load.",
      "ctx": "Merged fix from tokio-rs/tokio (MIT), summarized by cachly — https://github.com/tokio-rs/tokio/pull/5803",
      "tags": [
        "rust",
        "tokio",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-15780",
      "outcome": "success",
      "what_worked": "Cause: The bundled Gradle 8.14 cannot run on the newest Java versions, and nothing in the CLI told users about this mismatch. Fix: The Android env setup now detects the active Java version via java -version (JAVA_HOME first) and logs a warning when it exceeds a MAX_SUPPORTED_JAVA constant, without blocking the build.",
      "what_failed": "Android builds with tauri fail with a vague 'Failed to assemble APK' message when a very recent JDK such as 25 or 26 is installed.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/15780",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-1306",
      "outcome": "success",
      "what_worked": "Cause: Maximizing a hidden window applied the maximize immediately, which produced a visible flicker once the window appeared. Fix: In window_state.rs the maximize is deferred while the window is hidden on Windows; as a side effect, size and position queried while hidden return the pre-maximize values.",
      "what_failed": "On Windows, a window created hidden and then maximized flashes briefly on screen when shown.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/1306",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-15344",
      "outcome": "success",
      "what_worked": "Cause: The CLI ignored the NDK_HOME environment variable and always selected the latest installed NDK, or installed a default one if none existed. Fix: The Android mobile setup code now honors NDK_HOME when it is set and uses that NDK, logging the chosen path.",
      "what_failed": "tauri android builds use the newest NDK found under ANDROID_HOME/ndk even when NDK_HOME points at a specific version.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/15344",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-9952",
      "outcome": "success",
      "what_worked": "Cause: The capability file type is an untagged serde enum, which discards the specific inner error and only reports that no variant matched. Fix: Implemented Deserialize for the capability types with the serde_untagged crate, so the parse error now names the actual violated rule and its line and column.",
      "what_failed": "A Tauri build fails with a vague parse error about no matching variant when a capability JSON file contains an invalid plugin name, giving no hint about the real problem.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/9952",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-15422",
      "outcome": "success",
      "what_worked": "Cause: The bundler signed copies of the NSIS plugins in an output folder, but makensis was never told to look there and embedded the unsigned originals. Fix: installer.nsi and the NSIS bundler module now add the folder with the signed stock plugins via !addplugindir, so makensis embeds the signed DLLs.",
      "what_failed": "A Tauri NSIS installer built with signCommand still ships unsigned stock plugin DLLs such as System.dll and nsDialogs.dll, which some antivirus tools block.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/15422",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-1715",
      "outcome": "success",
      "what_worked": "Cause: A single mutex was held for the whole time a custom protocol handler ran on Android, serializing asset requests. Fix: The wry code now clones the underlying handler and releases the mutex earlier, in the Android binding, lib.rs and the wkwebview module.",
      "what_failed": "Loading Vite assets on Android in a Tauri dev session is extremely slow, with stalled connections taking up to 50 seconds.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/1715",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "tauri:pr-1275",
      "outcome": "success",
      "what_worked": "Cause: currentUrl was only assigned in onPageFinished, so IPC calls from scripts running earlier used an outdated URL when checking permissions. Fix: RustWebViewClient.kt now sets currentUrl in onPageStarted so it is current when frontend code starts calling IPC.",
      "what_failed": "On Android, Tauri plugin capabilities are denied for IPC calls made during page load, although the same permissions work on desktop.",
      "ctx": "Merged fix from tauri-apps/tauri (Apache-2.0 OR MIT), summarized by cachly — https://github.com/tauri-apps/tauri/pull/1275",
      "tags": [
        "rust",
        "tauri",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "cargo:pr-16566",
      "outcome": "success",
      "what_worked": "Cause: cargo init had no guard against targeting the home directory, so the whole home folder could become a package root. Fix: cargo_new.rs now makes cargo init fail in the home directory and suggests running cargo init with an explicit path.",
      "what_failed": "Running cargo init inside the home directory silently creates a Cargo.toml there, which later confuses package discovery from every subdirectory.",
      "ctx": "Merged fix from rust-lang/cargo (Apache-2.0 OR MIT), summarized by cachly — https://github.com/rust-lang/cargo/pull/16566",
      "tags": [
        "rust",
        "cargo",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "cargo:pr-16623",
      "outcome": "success",
      "what_worked": "Cause: The message always pointed to the target directory, but intermediate artifacts are stored in the build directory. Fix: The failure message in cargo_install.rs now refers to the configured build-dir path and its matching environment variable.",
      "what_failed": "When cargo install fails and build.build-dir differs from the target directory, the hint about where intermediate artifacts live names the wrong folder.",
      "ctx": "Merged fix from rust-lang/cargo (Apache-2.0 OR MIT), summarized by cachly — https://github.com/rust-lang/cargo/pull/16623",
      "tags": [
        "rust",
        "cargo",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "cargo:pr-15525",
      "outcome": "success",
      "what_worked": "Cause: Workspace publishing treated unpublishable members as errors instead of members to leave out. Fix: When publishing a whole or virtual workspace, cargo now skips packages marked publish = false and publishes the rest, while a direct publish of such a package still errors.",
      "what_failed": "With -Zpackage-workspace, cargo publish --workspace aborts entirely if any member has publish = false.",
      "ctx": "Merged fix from rust-lang/cargo (Apache-2.0 OR MIT), summarized by cachly — https://github.com/rust-lang/cargo/pull/15525",
      "tags": [
        "rust",
        "cargo",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "cargo:pr-16220",
      "outcome": "success",
      "what_worked": "Cause: Non-mergeable list values were resolved with the environment variable taking priority, which was an oversight when that list type was introduced. Fix: The config lookup in util/context/mod.rs now lets the --config CLI value take precedence over the environment variable for non-mergeable lists.",
      "what_failed": "A list-valued cargo setting from an environment variable overrides the same setting passed with --config on the command line.",
      "ctx": "Merged fix from rust-lang/cargo (Apache-2.0 OR MIT), summarized by cachly — https://github.com/rust-lang/cargo/pull/16220",
      "tags": [
        "rust",
        "cargo",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "cargo:pr-16513",
      "outcome": "success",
      "what_worked": "Cause: The flag was not part of the fingerprint, so cached build outputs from the other mode were considered fresh. Fix: The -Zno-embed-metadata value is now mixed into the general config hash in fingerprint/mod.rs.",
      "what_failed": "Switching -Zno-embed-metadata on or off does not trigger a rebuild, and rustc then complains about missing rmeta files.",
      "ctx": "Merged fix from rust-lang/cargo (Apache-2.0 OR MIT), summarized by cachly — https://github.com/rust-lang/cargo/pull/16513",
      "tags": [
        "rust",
        "cargo",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "cargo:pr-14860",
      "outcome": "success",
      "what_worked": "Cause: Cargo removed GIT_DIR before invoking git, and newer git defaults safe.bareRepository to explicit and refuses implicit bare repos. Fix: In sources/git/utils.rs cargo now sets GIT_DIR to the actual repository path for the CLI fetch instead of unsetting it.",
      "what_failed": "cargo with net.git-fetch-with-cli = true fails to clone a git dependency into its cache with 'cannot use bare repository' on recent git.",
      "ctx": "Merged fix from rust-lang/cargo (Apache-2.0 OR MIT), summarized by cachly — https://github.com/rust-lang/cargo/pull/14860",
      "tags": [
        "rust",
        "cargo",
        "oss-starter"
      ],
      "confidence": 0.82
    }
  ],
  "ai-data": [
    {
      "topic": "transformers:pr-36859",
      "outcome": "success",
      "what_worked": "Cause: The modular Gemma3 class inherited from the PaliGemma class, carrying over a position-id adjustment that is specific to PaliGemma input ordering. Fix: The inherited adjustment was removed from the Gemma3 conditional-generation code in modular_gemma3.py and the generated modeling_gemma3.py.",
      "what_failed": "Gemma3ForConditionalGeneration in transformers uses 1-indexed position ids while the reference implementation uses 0-indexed ones.",
      "ctx": "Merged fix from huggingface/transformers (Apache-2.0), summarized by cachly — https://github.com/huggingface/transformers/pull/36859",
      "tags": [
        "ai-data",
        "transformers",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "transformers:pr-35679",
      "outcome": "success",
      "what_worked": "Cause: Static cache setup required extra cache parameters up front, although generate() can infer them at inference time. Fix: The validation in generation/configuration_utils.py was changed so a static cache_implementation alone is accepted.",
      "what_failed": "Creating GenerationConfig(cache_implementation=\"static\") in transformers is rejected unless a full cache config is supplied too.",
      "ctx": "Merged fix from huggingface/transformers (Apache-2.0), summarized by cachly — https://github.com/huggingface/transformers/pull/35679",
      "tags": [
        "ai-data",
        "transformers",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "transformers:pr-40320",
      "outcome": "success",
      "what_worked": "Cause: The factor derived implicitly from the position-embedding values took priority over the explicit factor. Fix: modeling_rope_utils.py now gives the explicit factor precedence and emits warnings when the YaRN parameters are missing or inconsistent.",
      "what_failed": "A user-set YaRN factor in a transformers rope config is ignored when original_max_position_embeddings is also present.",
      "ctx": "Merged fix from huggingface/transformers (Apache-2.0), summarized by cachly — https://github.com/huggingface/transformers/pull/40320",
      "tags": [
        "ai-data",
        "transformers",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "transformers:pr-43513",
      "outcome": "success",
      "what_worked": "Cause: These models use sigmoid or focal loss without a background class, so the argmax-against-last-class check from original DETR has no meaning for them. Fix: Their cardinality calculation now counts a query as an object when the maximum sigmoid score exceeds 0.5; the original DETR loss keeps its softmax logic.",
      "what_failed": "The cardinality error logged during training of Deformable DETR, Grounding DINO, RT-DETR and similar models is wrong.",
      "ctx": "Merged fix from huggingface/transformers (Apache-2.0), summarized by cachly — https://github.com/huggingface/transformers/pull/43513",
      "tags": [
        "ai-data",
        "transformers",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "transformers:pr-46406",
      "outcome": "success",
      "what_worked": "Cause: The key conversion was registered by model type, which other models share, rather than for the specific CLIP text class that Sam3 loads and used to unwrap manually. Fix: The mapping in conversion_mapping.py is now keyed by class name, so the conversion applies only to the model class that needs it.",
      "what_failed": "Loading facebook/sam3 with Sam3Model in transformers 5.10.1 leaves the text encoder weights unloaded and randomly initialized, reported as both missing and unexpected.",
      "ctx": "Merged fix from huggingface/transformers (Apache-2.0), summarized by cachly — https://github.com/huggingface/transformers/pull/46406",
      "tags": [
        "ai-data",
        "transformers",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-20910",
      "outcome": "success",
      "what_worked": "Cause: Binding a table macro caught the exception and unconditionally re-attached the macro reference's query location, overwriting a position already stored in the error. Fix: In BoundStatementBinder::Bind for TableFunctionRef, AddQueryLocation is now called only if the error has no position yet.",
      "what_failed": "The error position in the JSON from errors_as_json via json_execute_serialized_sql() always points to the same wrong character instead of the failing spot.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/20910",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-17302",
      "outcome": "success",
      "what_worked": "Cause: These casts used statistical (round-half-even) rounding. Fix: The cast operators in cast_operators.cpp now use half-up rounding for float and double to decimal conversion.",
      "what_failed": "In DuckDB, casting a float or double to a decimal rounds differently from PostgreSQL and loses precision, e.g. 1.45 to decimal(3,1).",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/17302",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-22177",
      "outcome": "success",
      "what_worked": "Cause: ConstructMapExpression sent non-nested local columns through remap_struct, which accepts only nested sources. Fix: Non-nested local columns are now handled by the ordinary cast path, so NULL-like columns stay readable while real scalar-versus-struct conflicts still give a cast error.",
      "what_failed": "read_parquet with union_by_name=true fails in DuckDB 1.5.1 when some files store an optional nested column as a plain NULL-like scalar type instead of a STRUCT.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/22177",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-15615",
      "outcome": "success",
      "what_worked": "Cause: The suffix added to make colliding names unique could itself collide with a name that already existed. Fix: read_json.cpp now checks the suffixed name against existing columns when resolving collisions; nested JSON with the same issue is still not covered.",
      "what_failed": "Reading several JSON files whose keys differ only by letter case in DuckDB fails with a duplicate column name error such as Image_1.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/15615",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-17259",
      "outcome": "success",
      "what_worked": "Cause: Removing unused group-by columns while several grouping sets exist let the duplicate groups optimizer drop groups generated by rollup and cube. Fix: remove_unused_columns.cpp no longer removes unused group columns when there is more than one grouping set.",
      "what_failed": "A DuckDB query with ROLLUP or CUBE style grouping sets returns wrong results when the duplicate groups optimizer is on.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/17259",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-20706",
      "outcome": "success",
      "what_worked": "Cause: The cast rules rejected any type with a mismatching alias before considering union members. Fix: union_casts.cpp and cast_rules.cpp now try casting the source to a member of the target union when the existing member-to-member route fails, keeping member-to-member casts first.",
      "what_failed": "DuckDB refuses to implicitly or explicitly cast a custom aliased type to a UNION that contains it as a member.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/20706",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-22646",
      "outcome": "success",
      "what_worked": "Cause: Truncating the on-disk file left the CSV writer state and the header dialect option untouched, so the header was written wrongly or skipped in append mode. Fix: Truncation now resets the CSVWriter state and the CSV header option after cutting the file to zero length, before calling Initialize(true).",
      "what_failed": "After CALL truncate_duckdb_logs() on a CSV log file in DuckDB, the file shows a blank line before the header or has no header at all after a restart.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/22646",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "duckdb:pr-23947",
      "outcome": "success",
      "what_worked": "Cause: The EqualOrNullSimplification optimizer rule rewrites the pattern into IS NOT DISTINCT FROM, which is only valid for predicates; in projections it turns NULL into false. Fix: Limited the rewrite in equal_or_null_simplification.cpp to root filter and join predicates, leaving projection expressions unchanged, and added an optimizer test.",
      "what_failed": "A DuckDB select-list expression combining an equality test with an OR over two null checks returns false instead of NULL for rows where only one column is NULL.",
      "ctx": "Merged fix from duckdb/duckdb (MIT), summarized by cachly — https://github.com/duckdb/duckdb/pull/23947",
      "tags": [
        "ai-data",
        "duckdb",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-64605",
      "outcome": "success",
      "what_worked": "Cause: Hashing the categories turned the IntervalIndex into an object array, which then fell back to string conversion in hash_object_array. Fix: CategoricalDtype._hash_categories now passes the extension array itself to hash_array, and IntervalArray gains a _hash_pandas_object that hashes left, right and closed directly.",
      "what_failed": "Indexing with a Categorical built from Interval values in pandas is very slow.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/64605",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-64678",
      "outcome": "success",
      "what_worked": "Cause: Expansion paths disagree on dtype handling: some use concat-like casting, so adding a row can change dtype without notice. Fix: The PR adds a deprecation warning, raised from infer_and_maybe_downcast via _post_expansion_casting, saying dtype will be kept in future, while int-to-float promotion for NaN stays allowed.",
      "what_failed": "In pandas, assigning with loc to a new key silently changes the dtype of the Series or DataFrame, for example int to float or extension dtype to object.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/64678",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-65042",
      "outcome": "success",
      "what_worked": "Cause: Construction went through CategoricalDtype.update_dtype, which revalidated categories that were already validated. Fix: _simple_new and __init__ now check ordered directly and use _from_fastpath, and update_dtype also uses _from_fastpath to skip repeated uniqueness and NA checks.",
      "what_failed": "Creating a pandas Categorical with a huge number of categories is slow because an is_unique check runs repeatedly.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/65042",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-61594",
      "outcome": "success",
      "what_worked": "Cause: boto3 publishes nearly daily, and the huge number of candidate versions slows the solver. Fix: The CI dependency files got a lower version bound of 1.27 on boto3, limiting how many versions the solver must consider.",
      "what_failed": "pandas CI jobs time out because the micromamba solver spends about 25 minutes resolving environments.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/61594",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-61871",
      "outcome": "success",
      "what_worked": "Cause: The per-dtype describe results were concatenated even when the requested dtype matched no columns, leaving nothing to join. Fix: describe.py now raises a ValueError stating that no columns match the given include or exclude dtypes.",
      "what_failed": "DataFrame.describe(include=['datetime']) on a frame without datetime columns raises the unhelpful error 'No objects to concatenate'.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/61871",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-65470",
      "outcome": "success",
      "what_worked": "Cause: pandas.io.common._get_filepath_or_buffer called fsspec.open(...).open() and discarded the OpenFile object, which fsspec requires to stay alive while the handle is used. Fix: The function now keeps the OpenFile alive for as long as the returned file handle is in use, so the temporary fsspec upper pin can be removed.",
      "what_failed": "Reading compressed CSV through fsspec fails with 'ValueError: seek of closed file' on a Tar filesystem after upgrading to fsspec 2026.4.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/65470",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "pandas:pr-61340",
      "outcome": "success",
      "what_worked": "Cause: Combining stacked with subplots computed offsets incorrectly, especially when columns did not all have values at the same positions. Fix: The plotting code now checks for stacked plus subplots in bar plots and computes offsets per subplot.",
      "what_failed": "pandas bar plots with stacked=True and subplots=True stack values differently than expected.",
      "ctx": "Merged fix from pandas-dev/pandas (BSD-3-Clause), summarized by cachly — https://github.com/pandas-dev/pandas/pull/61340",
      "tags": [
        "ai-data",
        "pandas",
        "oss-starter"
      ],
      "confidence": 0.82
    }
  ],
  "devops": [
    {
      "topic": "compose:pr-12014",
      "outcome": "success",
      "what_worked": "Cause: On restart the attached single container briefly has no running containers so compose ended its run, and the Restarting state flag from inspect was reported as false. Fix: The watch code now checks whether the restarted container is actually running instead of relying on that flag, and the previously disabled watch e2e tests were re-enabled.",
      "what_failed": "With docker compose up --watch and a sync+restart rule, log output stops after the container restarts.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/12014",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-9640",
      "outcome": "success",
      "what_worked": "Cause: The network list API with a name filter matches partial names and may return several results, so the lookup in compose misjudged whether the network existed. Fix: create.go and down.go now compare the exact network name before deciding to create or remove it.",
      "what_failed": "docker compose up fails with 'network not found' for a named network that used to be created automatically.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/9640",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-11824",
      "outcome": "success",
      "what_worked": "Cause: A change in how .env files are loaded dropped the undocumented behavior that a local .env beside the compose file could set COMPOSE_* variables and override the other .env. Fix: The loading code in cmd/compose restores that behavior, allowing the local .env to set COMPOSE_* variables and override the other .env file.",
      "what_failed": "Running docker compose from a subdirectory no longer merges a parent .env file the way it did before Compose 2.24.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/11824",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-13023",
      "outcome": "success",
      "what_worked": "Cause: Build resolves the enabled services after the project is loaded, but unused resources such as secrets were already stripped out earlier. Fix: cmd/compose/build.go no longer drops unused resources when loading the project for a build, and an e2e fixture with a profile and secret covers it.",
      "what_failed": "docker compose build with profiles does not mount build secret files into /run/secrets.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/13023",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-13529",
      "outcome": "success",
      "what_worked": "Cause: Compose emitted no event for containers that came back running through a restart policy after being reconnected. Fix: Compose now inspects containers after reconnecting them and emits their real state (running, created or stopped).",
      "what_failed": "After compose recreates a network whose config changed, the terminal UI keeps showing containers as stopped although the engine restarted them.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/13529",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-13669",
      "outcome": "success",
      "what_worked": "Cause: filepath.Join collapsed the double slash of ssh:// into a single slash, breaking the URL. Fix: build_bake.go now returns the Dockerfile name unchanged when the context contains a URL scheme (://), as already done for git and https contexts.",
      "what_failed": "docker compose build with a remote ssh:// build context cannot find the Dockerfile.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/13669",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-10273",
      "outcome": "success",
      "what_worked": "Cause: The dependent container shares the network namespace of the restarted one and keeps pointing to the old namespace. Fix: docker compose restart now restarts dependent services too, with a new --no-deps flag in restart.go to get the old behavior.",
      "what_failed": "A compose service using network_mode: service:<other> loses connectivity after the referenced service is restarted.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/10273",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "compose:pr-8985",
      "outcome": "success",
      "what_worked": "Cause: Calling the plugin with docker root flags caused the word compose to be passed twice. Fix: The command setup in cmd/compose/compose.go and cmd/main.go was changed so the plugin handles those root flags without duplicating the subcommand name; vendoring of the repo was also removed.",
      "what_failed": "docker --context default compose version fails with 'unknown docker command: compose compose' in Compose 2.0.1.",
      "ctx": "Merged fix from docker/compose (Apache-2.0), summarized by cachly — https://github.com/docker/compose/pull/8985",
      "tags": [
        "devops",
        "compose",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-7751",
      "outcome": "success",
      "what_worked": "Cause: Windows archives stored paths with a backslash separator. Fix: pkg/chartutil/save.go now applies filepath.ToSlash to the entry names so archives always use forward slashes.",
      "what_failed": "A chart packaged with helm 3 on Windows unpacks into a flat structure with backslashes in file names on Linux and breaks artifactory.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/7751",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-8188",
      "outcome": "success",
      "what_worked": "Cause: The code checked only for the not-exist error and then called IsDir on a nil FileInfo. Fix: save.go now handles every other stat error and returns it instead of continuing.",
      "what_failed": "helm panics with a nil pointer dereference when saving a chart and the stat call fails with an error other than not-exist.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/8188",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-7942",
      "outcome": "success",
      "what_worked": "Cause: A recent change made the scripts pick up pre-releases along with stable releases when determining the latest tag. Fix: scripts/get and scripts/get-helm-3 were changed so they select only stable releases.",
      "what_failed": "The helm get script installs a release candidate instead of the latest stable version.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/7942",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-2512",
      "outcome": "success",
      "what_worked": "Cause: Relative chart URLs were not resolved against the repository base URL, a regression from around Helm 2.2.0. Fix: The chart downloader now derives the URL prefix from the repository's base URL when the index lists relative paths.",
      "what_failed": "A helm repository index built without --url holds relative chart URLs, and adding the repo works but fetching or installing charts fails.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/2512",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-2790",
      "outcome": "success",
      "what_worked": "Cause: Old subcharts were deleted before the replacements had been downloaded. Fix: Manager.downloadAll now moves old charts to a temp directory first, restoring them if any dependency update fails and deleting the temp directory otherwise.",
      "what_failed": "helm dependency update leaves the charts folder empty when downloading new versions fails.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/2790",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-12019",
      "outcome": "success",
      "what_worked": "Cause: It always ran the create-table-if-not-exists migrations, which less privileged roles cannot execute. Fix: The SQL driver now checks whether migrations were already applied and runs them only when they are missing.",
      "what_failed": "Helm with the PostgreSQL storage driver only works for the owner role and fails for users with just read-write rights.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/12019",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-31185",
      "outcome": "success",
      "what_worked": "Cause: With --debug the original rendering error was suppressed and the later lookup then produced a misleading error. Fix: The original rendering error is now captured and takes priority in the reported message.",
      "what_failed": "helm template --debug --show-only reports 'could not find template' when the selected template has a rendering error.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/31185",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "helm:pr-3514",
      "outcome": "success",
      "what_worked": "Cause: The client's gRPC message size limit stayed at the default 4MB while the server side allowed more. Fix: pkg/helm/client.go now sets the gRPC max message size to match the server's limit.",
      "what_failed": "helm upgrade fails with 'grpc: received message larger than max' for charts that embed many large files.",
      "ctx": "Merged fix from helm/helm (Apache-2.0), summarized by cachly — https://github.com/helm/helm/pull/3514",
      "tags": [
        "devops",
        "helm",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-18020",
      "outcome": "success",
      "what_worked": "Cause: After function signatures switched to concrete types, several functions indexed matrixVal[0] or vectorVals[0][0] without first checking whether those slices were empty. Fix: The affected range functions now check for empty input before indexing, so these queries return no data instead of panicking.",
      "what_failed": "PromQL queries mixing range functions, subqueries and the @ modifier at a timestamp lacking data panic in Prometheus 3.8 and 3.9 with an index-out-of-range error.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/18020",
      "tags": [
        "devops",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "prometheus:pr-18472",
      "outcome": "success",
      "what_worked": "Cause: The table of known file system magic numbers in the runtime utilities was missing newer popular file systems. Fix: The table in statfs_default.go was extended with file system types taken from the Linux magic.h header, including btrfs.",
      "what_failed": "Prometheus TestFsType fails when the tests run on a file system such as a btrfs subvolume that is absent from the FsType table.",
      "ctx": "Merged fix from prometheus/prometheus (Apache-2.0), summarized by cachly — https://github.com/prometheus/prometheus/pull/18472",
      "tags": [
        "devops",
        "prometheus",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7238",
      "outcome": "success",
      "what_worked": "Cause: automaticHTTPSPhase1() kept building TLS automation after handling disabled servers, and the skip_install_trust handling created a default CA regardless of the auto_https setting. Fix: automaticHTTPSPhase1() now returns early when all servers have auto_https disabled and no domains need certificates, and buildPKIApp() in pkiapp.go respects auto_https when handling skip_install_trust.",
      "what_failed": "Caddy still tries to create a local CA and write under /data/caddy/pki at startup, failing on permissions, though auto_https is off and skip_install_trust is set.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7238",
      "tags": [
        "devops",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    },
    {
      "topic": "caddy:pr-7683",
      "outcome": "success",
      "what_worked": "Cause: The matched file path was substituted into the rewrite target unescaped, so a literal question mark looked like a query delimiter and percent sequences were decoded a second time. Fix: The file matcher's path placeholders now stay escaped while the rewrite parses its target URI, and a test covers try_files rewriting to the relative matched path.",
      "what_failed": "Caddy try_files with a rewrite to the matched file breaks requests for files whose names contain a question mark or a percent sign, while plain file_server serves them fine.",
      "ctx": "Merged fix from caddyserver/caddy (Apache-2.0), summarized by cachly — https://github.com/caddyserver/caddy/pull/7683",
      "tags": [
        "devops",
        "caddy",
        "oss-starter"
      ],
      "confidence": 0.82
    }
  ]
};
