import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/Encoding";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { T3ProjectFile } from "@t3tools/contracts";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import { T3ProjectFileFromJson } from "@t3tools/shared/t3ProjectFile";

import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectIconWriter from "./ProjectIconWriter.ts";
import * as T3ProjectFileLoader from "./T3ProjectFileLoader.ts";

const TestLayer = Layer.empty.pipe(
  Layer.provideMerge(ProjectIconWriter.layer.pipe(Layer.provide(WorkspacePaths.layer))),
  Layer.provideMerge(
    ProjectFaviconResolver.layer.pipe(
      Layer.provide(WorkspacePaths.layer),
      Layer.provide(T3ProjectFileLoader.layer),
    ),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const encodeProjectFilePretty = Schema.encodeEffect(fromJsonStringPretty(T3ProjectFile));
const decodeProjectFile = Schema.decodeEffect(T3ProjectFileFromJson);

const makeTempDir = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.makeTempDirectoryScoped({
    prefix: "t3code-project-icon-",
  });
});

const writeProjectFile = Effect.fn("writeProjectFile")(function* (
  cwd: string,
  projectFile: T3ProjectFile,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contents = yield* encodeProjectFilePretty(projectFile);
  yield* fileSystem.writeFileString(path.join(cwd, "t3.json"), contents).pipe(Effect.orDie);
});

const readProjectFile = Effect.fn("readProjectFile")(function* (cwd: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contents = yield* fileSystem.readFileString(path.join(cwd, "t3.json")).pipe(Effect.orDie);
  return yield* decodeProjectFile(contents).pipe(Effect.orDie);
});

const svgBytes = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
const svgBase64 = Encoding.encodeBase64(svgBytes);

it.layer(TestLayer)("ProjectIconWriter", (it) => {
  describe("setIcon", () => {
    it.effect("writes a managed icon, updates t3.json, and is resolved as the favicon", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const resolver = yield* ProjectFaviconResolver.ProjectFaviconResolver;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* makeTempDir;

        yield* writeProjectFile(cwd, {
          $schema: "https://t3.codes/schema/t3.json",
          scripts: [{ name: "Dev", command: "pnpm dev" }],
        });
        yield* fileSystem.writeFileString(path.join(cwd, "favicon.svg"), "<svg>other</svg>");

        const result = yield* writer.setIcon({
          cwd,
          image: { mimeType: "image/svg+xml", dataBase64: svgBase64 },
        });

        expect(result.iconPath).toBe(".t3/icon.svg");
        const persistedIcon = yield* fileSystem.readFileString(path.join(cwd, ".t3", "icon.svg"));
        expect(persistedIcon).toContain("<svg");
        const projectFile = yield* readProjectFile(cwd);
        expect(projectFile.iconPath).toBe(".t3/icon.svg");
        expect(projectFile.scripts).toEqual([{ name: "Dev", command: "pnpm dev" }]);

        const resolved = yield* resolver.resolvePath(cwd);
        expect(resolved).toBe(path.join(cwd, ".t3", "icon.svg"));
      }),
    );

    it.effect("creates t3.json when missing", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const cwd = yield* makeTempDir;

        const result = yield* writer.setIcon({
          cwd,
          image: { mimeType: "image/svg+xml", dataBase64: svgBase64 },
        });

        expect(result.iconPath).toBe(".t3/icon.svg");
        const projectFile = yield* readProjectFile(cwd);
        expect(projectFile.iconPath).toBe(".t3/icon.svg");
        expect(projectFile.$schema).toBe("https://t3.codes/schema/t3.json");
      }),
    );

    it.effect("replaces a previous managed icon extension", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* makeTempDir;
        const pngBase64 = Encoding.encodeBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));

        yield* writer.setIcon({
          cwd,
          image: { mimeType: "image/svg+xml", dataBase64: svgBase64 },
        });
        yield* writer.setIcon({
          cwd,
          image: { mimeType: "image/png", dataBase64: pngBase64 },
        });

        const svgExists = yield* fileSystem.exists(path.join(cwd, ".t3", "icon.svg"));
        const pngExists = yield* fileSystem.exists(path.join(cwd, ".t3", "icon.png"));
        expect(svgExists).toBe(false);
        expect(pngExists).toBe(true);
        const projectFile = yield* readProjectFile(cwd);
        expect(projectFile.iconPath).toBe(".t3/icon.png");
      }),
    );

    it.effect("clears only a managed iconPath and deletes managed files", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* makeTempDir;

        yield* writer.setIcon({
          cwd,
          image: { mimeType: "image/svg+xml", dataBase64: svgBase64 },
        });
        const cleared = yield* writer.setIcon({ cwd, image: null });

        expect(cleared.iconPath).toBeNull();
        const iconExists = yield* fileSystem.exists(path.join(cwd, ".t3", "icon.svg"));
        expect(iconExists).toBe(false);
        const projectFile = yield* readProjectFile(cwd);
        expect(projectFile.iconPath).toBeUndefined();
        expect(projectFile.$schema).toBe("https://t3.codes/schema/t3.json");
      }),
    );

    it.effect("leaves an unrelated iconPath alone when clearing", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* makeTempDir;

        yield* writeProjectFile(cwd, { iconPath: "assets/logo.svg" });
        yield* fileSystem.makeDirectory(path.join(cwd, ".t3"), { recursive: true });
        yield* fileSystem.writeFileString(path.join(cwd, ".t3", "icon.svg"), "<svg></svg>");

        const cleared = yield* writer.setIcon({ cwd, image: null });

        expect(cleared.iconPath).toBeNull();
        const projectFile = yield* readProjectFile(cwd);
        expect(projectFile.iconPath).toBe("assets/logo.svg");
        const managedExists = yield* fileSystem.exists(path.join(cwd, ".t3", "icon.svg"));
        expect(managedExists).toBe(false);
      }),
    );

    it.effect("rejects invalid base64 payloads", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const cwd = yield* makeTempDir;

        const result = yield* writer
          .setIcon({
            cwd,
            image: { mimeType: "image/png", dataBase64: "%%%not-base64%%%" },
          })
          .pipe(Effect.result);

        expect(Result.isFailure(result)).toBe(true);
        if (Result.isFailure(result)) {
          expect(result.failure._tag).toBe("ProjectSetIconError");
          expect(result.failure.failure).toBe("invalid_image_data");
        }
      }),
    );

    it.effect("rejects oversized images", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const cwd = yield* makeTempDir;
        const oversized = Encoding.encodeBase64(new Uint8Array(2 * 1024 * 1024 + 1));

        const result = yield* writer
          .setIcon({
            cwd,
            image: { mimeType: "image/png", dataBase64: oversized },
          })
          .pipe(Effect.result);

        expect(Result.isFailure(result)).toBe(true);
        if (Result.isFailure(result)) {
          expect(result.failure.failure).toBe("image_too_large");
        }
      }),
    );

    it.effect("fails when t3.json exists but is invalid", () =>
      Effect.gen(function* () {
        const writer = yield* ProjectIconWriter.ProjectIconWriter;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cwd = yield* makeTempDir;
        yield* fileSystem.writeFileString(path.join(cwd, "t3.json"), "{ not json");

        const result = yield* writer
          .setIcon({
            cwd,
            image: { mimeType: "image/svg+xml", dataBase64: svgBase64 },
          })
          .pipe(Effect.result);

        expect(Result.isFailure(result)).toBe(true);
        if (Result.isFailure(result)) {
          expect(result.failure.failure).toBe("project_file_invalid");
        }
      }),
    );
  });
});
