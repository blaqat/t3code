import {
  FORK_FEATURE_MANIFEST_PATH,
  ForkFeatureManifest,
  ForkUpdateError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * Reads the checked-in fork feature manifest. It is deliberately a file in the
 * repository rather than server state: the manifest describes what this
 * checkout is, so it has to travel with the checkout and be reviewable in a
 * pull request alongside the features it claims.
 */

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(ForkFeatureManifest));

const encodeManifest = Schema.encodeEffect(ForkFeatureManifest);

export interface ForkFeatureManifestStoreShape {
  readonly load: (input: {
    readonly repoRoot: string;
  }) => Effect.Effect<ForkFeatureManifest, ForkUpdateError>;
  readonly write: (input: {
    readonly repoRoot: string;
    readonly manifest: ForkFeatureManifest;
  }) => Effect.Effect<void, ForkUpdateError>;
  readonly exists: (input: { readonly repoRoot: string }) => Effect.Effect<boolean>;
  /** Absolute paths of the declared patches that exist on disk. */
  readonly existingPatchPaths: (input: {
    readonly repoRoot: string;
    readonly manifest: ForkFeatureManifest;
  }) => Effect.Effect<ReadonlyArray<string>>;
}

export class ForkFeatureManifestStore extends Context.Service<
  ForkFeatureManifestStore,
  ForkFeatureManifestStoreShape
>()("t3/forkUpdate/ForkFeatureManifestStore") {}

export const layer: Layer.Layer<
  ForkFeatureManifestStore,
  never,
  FileSystem.FileSystem | Path.Path
> = Layer.effect(
  ForkFeatureManifestStore,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return ForkFeatureManifestStore.of({
      exists: ({ repoRoot }) =>
        fileSystem
          .exists(path.join(repoRoot, FORK_FEATURE_MANIFEST_PATH))
          .pipe(Effect.orElseSucceed(() => false)),
      write: ({ repoRoot, manifest }) =>
        Effect.gen(function* () {
          const encoded = yield* encodeManifest(manifest).pipe(
            Effect.mapError(
              (cause) =>
                new ForkUpdateError({
                  failure: {
                    code: "manifest_invalid",
                    message: "Could not encode fork-features.json.",
                    remediation: `Correct the manifest and try again. Details: ${cause}`,
                    stepOrdinals: [],
                  },
                }),
            ),
          );
          yield* fileSystem
            .writeFileString(
              path.join(repoRoot, FORK_FEATURE_MANIFEST_PATH),
              // Pretty-print so the committed manifest stays reviewable.
              // @effect-diagnostics-next-line preferSchemaOverJson:off
              `${JSON.stringify(encoded, null, 2)}\n`,
            )
            .pipe(
              Effect.mapError(
                (cause) =>
                  new ForkUpdateError({
                    failure: {
                      code: "manifest_invalid",
                      message: "Could not write fork-features.json.",
                      remediation: `Check that the scratch worktree is writable. Details: ${cause}`,
                      stepOrdinals: [],
                    },
                  }),
              ),
            );
        }),
      load: ({ repoRoot }) =>
        Effect.gen(function* () {
          const manifestPath = path.join(repoRoot, FORK_FEATURE_MANIFEST_PATH);
          const raw = yield* fileSystem.readFileString(manifestPath).pipe(
            Effect.mapError(
              () =>
                new ForkUpdateError({
                  failure: {
                    code: "manifest_missing",
                    message: `No fork feature manifest at ${manifestPath}.`,
                    remediation: `Create ${FORK_FEATURE_MANIFEST_PATH} describing the features this fork retains, then start the update again.`,
                    stepOrdinals: [],
                  },
                }),
            ),
          );
          return yield* decodeManifest(raw).pipe(
            Effect.mapError(
              (cause) =>
                new ForkUpdateError({
                  failure: {
                    code: "manifest_invalid",
                    message: `${FORK_FEATURE_MANIFEST_PATH} is not valid JSON or does not match the manifest schema.`,
                    remediation: `Correct the manifest and start the update again. Details: ${cause}`,
                    stepOrdinals: [],
                  },
                }),
            ),
          );
        }),

      existingPatchPaths: ({ repoRoot, manifest }) =>
        Effect.forEach(
          manifest.features.flatMap((feature) =>
            feature.source.type === "patch" ? [feature.source.path] : [],
          ),
          (patchPath) =>
            fileSystem.exists(path.join(repoRoot, patchPath)).pipe(
              Effect.orElseSucceed(() => false),
              Effect.map((exists) => (exists ? [patchPath] : [])),
            ),
          { concurrency: 8 },
        ).pipe(Effect.map((results) => results.flat())),
    });
  }),
);
