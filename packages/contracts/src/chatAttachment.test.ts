import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  ChatImageAttachment,
  McpChatImageAttachment,
  SnapShotAccessibilityNode,
} from "./chatAttachment.ts";

const decodeMcpImage = Schema.decodeUnknownSync(McpChatImageAttachment);

const snapShotSource = {
  kind: "snap-shot",
  capturedAt: "2026-08-24T11:00:00.000Z",
  appName: "Editor",
  windowTitle: "main.ts",
  accessibility: {
    format: "element-tree",
    coordinateSpace: "captured-image",
    imageSize: { width: 800, height: 600 },
    truncated: false,
    root: {
      role: "window",
      name: "main.ts",
      bounds: { x: 0, y: 0, width: 800, height: 600 },
      children: [
        {
          role: "text",
          value: "const answer = 42;",
          bounds: { x: 20, y: 40, width: 180, height: 20 },
          children: [],
        },
      ],
    },
  },
} as const;

const imageAttachment = {
  type: "image",
  id: "shot-1",
  name: "window.png",
  mimeType: "image/png",
  sizeBytes: 12,
  source: snapShotSource,
};

function jsonSchemaOf(schema: Schema.Top) {
  const document = Schema.toJsonSchemaDocument(schema);
  return Object.keys(document.definitions).length > 0
    ? { ...document.schema, $defs: document.definitions }
    : document.schema;
}

function jsonSchemaHasRecursiveRef(schema: unknown): boolean {
  const defs = new Map<string, unknown>();
  const collectDefs = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const entry of node) collectDefs(entry);
      return;
    }
    const record = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(record.$defs ?? record.definitions ?? {})) {
      defs.set(key, value);
      defs.set(`#/$defs/${key}`, value);
      defs.set(`#/definitions/${key}`, value);
    }
    for (const value of Object.values(record)) collectDefs(value);
  };
  collectDefs(schema);

  const visiting = new Set<string>();
  const walk = (node: unknown): boolean => {
    if (!node || typeof node !== "object") return false;
    if (Array.isArray(node)) return node.some(walk);
    const record = node as Record<string, unknown>;
    if (typeof record.$ref === "string") {
      if (visiting.has(record.$ref)) return true;
      visiting.add(record.$ref);
      const target =
        defs.get(record.$ref) ?? defs.get(record.$ref.replace(/^#\/(?:\$defs|definitions)\//, ""));
      const cyclic = target !== undefined && walk(target);
      visiting.delete(record.$ref);
      return cyclic;
    }
    return Object.values(record).some(walk);
  };
  return walk(schema);
}

function findProperty(schema: unknown, name: string): unknown {
  if (!schema || typeof schema !== "object") return undefined;
  if (Array.isArray(schema)) {
    for (const entry of schema) {
      const found = findProperty(entry, name);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  const record = schema as Record<string, unknown>;
  const properties = record.properties;
  if (properties && typeof properties === "object" && name in properties) {
    return (properties as Record<string, unknown>)[name];
  }
  return [record.anyOf, record.oneOf, record.allOf, ...Object.values(record)].reduce<unknown>(
    (found, entry) => found ?? findProperty(entry, name),
    undefined,
  );
}

describe("MCP image attachment parameters", () => {
  it("still decodes a recursive SnapShot accessibility tree", () => {
    const decoded = decodeMcpImage(imageAttachment);
    expect(decoded).toEqual(Schema.decodeUnknownSync(ChatImageAttachment)(imageAttachment));
    expect(decoded.source?.accessibility).toMatchObject({
      format: "element-tree",
      root: { role: "window", children: [{ role: "text", children: [] }] },
    });
  });

  it("rejects a snapshot source that is not an object", () => {
    expect(() => decodeMcpImage({ ...imageAttachment, source: "not-an-object" })).toThrow();
  });

  it("advertises source as a non-recursive object while the product schema stays recursive", () => {
    expect(jsonSchemaHasRecursiveRef(jsonSchemaOf(SnapShotAccessibilityNode))).toBe(true);
    expect(jsonSchemaHasRecursiveRef(jsonSchemaOf(ChatImageAttachment))).toBe(true);

    const mcpSchema = jsonSchemaOf(McpChatImageAttachment);
    expect(jsonSchemaHasRecursiveRef(mcpSchema)).toBe(false);

    const source = findProperty(mcpSchema, "source");
    const sourceText = JSON.stringify(source);
    expect(sourceText).toContain('"type":"object"');
    expect(sourceText).not.toContain("$ref");
    expect(sourceText).not.toContain("children");
  });
});
