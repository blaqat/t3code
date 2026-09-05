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

const decodeManifest = Schema.decodeUnknownEffect(ForkFeatureManifest);

export interface ForkFeatureManifestStoreShape {
  readonly load: (input: {
    readonly repoRoot: string;
  }) => Effect.Effect<ForkFeatureManifest, ForkUpdateError>;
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
          const parsed = yield* Effect.try(() => JSON.parse(raw) as unknown).pipe(
            Effect.mapError(
              () =>
                new ForkUpdateError({
                  failure: {
                    code: "manifest_invalid",
                    message: `${FORK_FEATURE_MANIFEST_PATH} is not valid JSON.`,
                    remediation: "Fix the syntax error and start the update again.",
                    stepOrdinals: [],
                  },
                }),
            ),
          );
          return yield* decodeManifest(parsed).pipe(
            Effect.mapError(
              (cause) =>
                new ForkUpdateError({
                  failure: {
                    code: "manifest_invalid",
                    message: `${FORK_FEATURE_MANIFEST_PATH} does not match the manifest schema.`,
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
