/**
 * ProjectIconWriter - writes a user-selected project icon under `.t3/` and
 * keeps `t3.json` `iconPath` in sync so ProjectFaviconResolver can find it.
 *
 * @module ProjectIconWriter
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/Encoding";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  ProjectSetIconError,
  type ProjectSetIconInput,
  type ProjectSetIconResult,
  T3_PROJECT_FILE_NAME,
  T3_PROJECT_FILE_SCHEMA_URL,
  T3ProjectFile,
} from "@t3tools/contracts";
import {
  extensionForProjectIconMimeType,
  isManagedProjectIconPath,
  managedProjectIconRelativePath,
  managedProjectIconRelativePaths,
  PROJECT_ICON_MAX_BYTES,
} from "@t3tools/shared/projectFavicon";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import { T3ProjectFileFromJson } from "@t3tools/shared/t3ProjectFile";

import { writeFileStringAtomically } from "../atomicWrite.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";

const decodeT3ProjectFileJson = Schema.decodeEffect(T3ProjectFileFromJson);
const encodeT3ProjectFilePrettyJson = Schema.encodeEffect(fromJsonStringPretty(T3ProjectFile));

const ignoreNotFound = <A, R>(
  effect: Effect.Effect<A, PlatformError.PlatformError, R>,
): Effect.Effect<Option.Option<A>, PlatformError.PlatformError, R> =>
  effect.pipe(
    Effect.map(Option.some),
    Effect.catchTags({
      PlatformError: (error) =>
        error.reason._tag === "NotFound" ? Effect.succeed(Option.none<A>()) : Effect.fail(error),
    }),
  );

export class ProjectIconWriter extends Context.Service<
  ProjectIconWriter,
  {
    readonly setIcon: (
      input: ProjectSetIconInput,
    ) => Effect.Effect<ProjectSetIconResult, ProjectSetIconError>;
  }
>()("t3/project/ProjectIconWriter") {}

const isWorkspaceRootNotExistsError = Schema.is(WorkspacePaths.WorkspaceRootNotExistsError);
const isWorkspaceRootNotDirectoryError = Schema.is(WorkspacePaths.WorkspaceRootNotDirectoryError);

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspacePaths = yield* WorkspacePaths.WorkspacePaths;

  const mapWorkspaceError = (cwd: string, cause: unknown): ProjectSetIconError => {
    if (isWorkspaceRootNotExistsError(cause)) {
      return new ProjectSetIconError({
        cwd,
        failure: "workspace_root_not_found",
        cause,
      });
    }
    if (isWorkspaceRootNotDirectoryError(cause)) {
      return new ProjectSetIconError({
        cwd,
        failure: "workspace_root_not_directory",
        cause,
      });
    }
    return new ProjectSetIconError({
      cwd,
      failure: "operation_failed",
      cause,
    });
  };

  const normalizeWorkspace = (cwd: string) =>
    workspacePaths
      .normalizeWorkspaceRoot(cwd)
      .pipe(Effect.mapError((cause) => mapWorkspaceError(cwd, cause)));

  const readProjectFile = Effect.fn("ProjectIconWriter.readProjectFile")(function* (
    workspaceRoot: string,
  ) {
    const filePath = path.join(workspaceRoot, T3_PROJECT_FILE_NAME);
    const raw = yield* ignoreNotFound(fileSystem.readFileString(filePath)).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectSetIconError({
            cwd: workspaceRoot,
            failure: "operation_failed",
            detail: "read-project-file",
            cause,
          }),
      ),
    );
    if (Option.isNone(raw)) {
      return Option.none<T3ProjectFile>();
    }
    return yield* decodeT3ProjectFileJson(raw.value).pipe(
      Effect.map(Option.some),
      Effect.mapError(
        (cause) =>
          new ProjectSetIconError({
            cwd: workspaceRoot,
            failure: "project_file_invalid",
            detail: "decode-project-file",
            cause,
          }),
      ),
    );
  });

  const writeProjectFile = Effect.fn("ProjectIconWriter.writeProjectFile")(function* (
    workspaceRoot: string,
    projectFile: T3ProjectFile,
  ) {
    const filePath = path.join(workspaceRoot, T3_PROJECT_FILE_NAME);
    const contents = yield* encodeT3ProjectFilePrettyJson(projectFile).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectSetIconError({
            cwd: workspaceRoot,
            failure: "operation_failed",
            detail: "encode-project-file",
            cause,
          }),
      ),
    );
    yield* writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) =>
          new ProjectSetIconError({
            cwd: workspaceRoot,
            failure: "operation_failed",
            detail: "write-project-file",
            cause,
          }),
      ),
    );
  });

  const removeManagedIcons = Effect.fn("ProjectIconWriter.removeManagedIcons")(function* (
    workspaceRoot: string,
    keepRelativePath?: string,
  ) {
    for (const relativePath of managedProjectIconRelativePaths()) {
      if (keepRelativePath !== undefined && relativePath === keepRelativePath) {
        continue;
      }
      const absolutePath = path.join(workspaceRoot, relativePath);
      yield* ignoreNotFound(fileSystem.remove(absolutePath)).pipe(
        Effect.mapError(
          (cause) =>
            new ProjectSetIconError({
              cwd: workspaceRoot,
              failure: "operation_failed",
              detail: "remove-managed-icon",
              cause,
            }),
        ),
        Effect.asVoid,
      );
    }
  });

  const setManagedIcon = Effect.fn("ProjectIconWriter.setManagedIcon")(function* (
    workspaceRoot: string,
    image: NonNullable<ProjectSetIconInput["image"]>,
  ) {
    const extension = extensionForProjectIconMimeType(image.mimeType);
    if (extension === null) {
      return yield* new ProjectSetIconError({
        cwd: workspaceRoot,
        failure: "unsupported_mime_type",
        detail: image.mimeType,
      });
    }

    const decoded = Encoding.decodeBase64(image.dataBase64);
    if (Result.isFailure(decoded)) {
      return yield* new ProjectSetIconError({
        cwd: workspaceRoot,
        failure: "invalid_image_data",
        cause: decoded.failure,
      });
    }
    const bytes = decoded.success;
    if (bytes.byteLength > PROJECT_ICON_MAX_BYTES) {
      return yield* new ProjectSetIconError({
        cwd: workspaceRoot,
        failure: "image_too_large",
        detail: String(bytes.byteLength),
      });
    }
    if (bytes.byteLength === 0) {
      return yield* new ProjectSetIconError({
        cwd: workspaceRoot,
        failure: "invalid_image_data",
        detail: "empty",
      });
    }

    const relativePath = managedProjectIconRelativePath(extension);
    const absolutePath = path.join(workspaceRoot, relativePath);
    // Validate/merge t3.json before mutating the icon on disk so a bad project
    // file cannot leave a half-applied icon behind.
    const existing = yield* readProjectFile(workspaceRoot);
    const nextProjectFile: T3ProjectFile = Option.match(existing, {
      onNone: () => ({
        $schema: T3_PROJECT_FILE_SCHEMA_URL,
        iconPath: relativePath,
      }),
      onSome: (projectFile) => ({
        ...projectFile,
        $schema: projectFile.$schema ?? T3_PROJECT_FILE_SCHEMA_URL,
        iconPath: relativePath,
      }),
    });

    yield* fileSystem.makeDirectory(path.dirname(absolutePath), { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectSetIconError({
            cwd: workspaceRoot,
            failure: "operation_failed",
            detail: "make-icon-directory",
            cause,
          }),
      ),
    );
    yield* fileSystem.writeFile(absolutePath, bytes).pipe(
      Effect.mapError(
        (cause) =>
          new ProjectSetIconError({
            cwd: workspaceRoot,
            failure: "operation_failed",
            detail: "write-icon-file",
            cause,
          }),
      ),
    );
    yield* removeManagedIcons(workspaceRoot, relativePath);
    yield* writeProjectFile(workspaceRoot, nextProjectFile);
    return relativePath;
  });

  const clearManagedIcon = Effect.fn("ProjectIconWriter.clearManagedIcon")(function* (
    workspaceRoot: string,
  ) {
    const existing = yield* readProjectFile(workspaceRoot);
    yield* removeManagedIcons(workspaceRoot);
    if (Option.isNone(existing)) {
      return null;
    }
    const projectFile = existing.value;
    if (projectFile.iconPath === undefined || !isManagedProjectIconPath(projectFile.iconPath)) {
      return null;
    }

    const { iconPath: _removed, ...rest } = projectFile;
    yield* writeProjectFile(workspaceRoot, rest);
    return null;
  });

  const setIcon: ProjectIconWriter["Service"]["setIcon"] = Effect.fn("ProjectIconWriter.setIcon")(
    function* (input) {
      const workspaceRoot = yield* normalizeWorkspace(input.cwd);
      if (input.image === null) {
        yield* clearManagedIcon(workspaceRoot);
        return { iconPath: null };
      }
      const iconPath = yield* setManagedIcon(workspaceRoot, input.image);
      return { iconPath };
    },
  );

  return ProjectIconWriter.of({ setIcon });
});

export const layer = Layer.effect(ProjectIconWriter, make);
