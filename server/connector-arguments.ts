type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);

export const ARGUMENT_REFUSAL = /Invalid request for [A-Z0-9_]+: Validation error|Validation error: (?:Required|Expected|Invalid)/;

function resolved(node: unknown, root: Obj, hops = 0): Obj | null {
  if (!isObject(node)) return null;
  if (typeof node.$ref !== "string" || hops > 8 || !node.$ref.startsWith("#/")) return node;
  let current: unknown = root;
  for (const part of node.$ref.slice(2).split("/")) {
    current = isObject(current) ? current[part.replaceAll("~1", "/").replaceAll("~0", "~")] : undefined;
  }
  return resolved(current, root, hops + 1);
}

function typeOf(node: Obj | null): string | undefined {
  if (!node) return undefined;
  const type = Array.isArray(node.type) ? node.type.find((entry) => entry !== "null") : node.type;
  if (typeof type === "string") return type;
  if (isObject(node.properties)) return "object";
  if ("items" in node) return "array";
  return undefined;
}

function soleStringField(node: Obj | null, root: Obj): string | null {
  if (typeOf(node) !== "object" || !isObject(node?.properties)) return null;
  const required = Array.isArray(node.required) ? node.required.filter((k): k is string => typeof k === "string") : [];
  const keys = required.length ? required : Object.keys(node.properties);
  return keys.length !== 1 ? null : typeOf(resolved(node.properties[keys[0]], root)) === "string" ? keys[0] : null;
}

function decimalValue(text: string): string | null {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return null;
  const fraction = match[3] ?? "";
  const coefficient = (match[2] + fraction).replace(/^0+/, "");
  if (!coefficient) return "0";
  const digits = coefficient.replace(/0+$/, "");
  const exponent = Number(match[4] ?? "0") - fraction.length + coefficient.length - digits.length;
  return Number.isSafeInteger(exponent) ? `${match[1]}${digits}e${exponent}` : null;
}

export function preservesNumericText(text: string, value: number): boolean {
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return false;
  const original = decimalValue(text);
  return original !== null && original === decimalValue(String(value));
}

const UNSAFE_JSON_NUMBER = Symbol("unsafe-json-number");

function parsedJson(text: string, expectedShape: "array" | "object"): unknown {
  try {
    let unsafe = false;
    const parsed = JSON.parse(text, ((_key: string, value: unknown, context?: { source?: string }) => {
      if (typeof value === "number" && (context?.source === undefined || !preservesNumericText(context.source, value))) {
        unsafe = true;
      }
      return value;
    }) as (this: unknown, key: string, value: unknown) => unknown);
    if (expectedShape === "array" ? !Array.isArray(parsed) : !isObject(parsed)) return undefined;
    return unsafe ? UNSAFE_JSON_NUMBER : parsed;
  } catch {
    return undefined;
  }
}

function coerce(value: unknown, node: Obj | null, root: Obj, pathStr: string, changed: string[]): unknown {
  const type = typeOf(node);
  if (type === "array") {
    const items = resolved(node?.items, root);
    const field = soleStringField(items, root);
    if (typeof value === "string") {
      const parsed = parsedJson(value, "array");
      if (parsed === UNSAFE_JSON_NUMBER) return value;
      if (Array.isArray(parsed)) {
        changed.push(`${pathStr} from text to a list`);
        return coerce(parsed, node, root, pathStr, []);
      }
      if (field) {
        changed.push(`${pathStr} as [{"${field}": \u2026}]`);
        return [{ [field]: value }];
      }
      if (typeOf(items) === "string") {
        changed.push(`${pathStr} as a list of one`);
        return [value];
      }
      return value;
    }
    return Array.isArray(value)
      ? value.map((item, index) => field && typeof item === "string"
        ? (changed.push(`${pathStr}[${index}] as {"${field}": \u2026}`), { [field]: item })
        : coerce(item, items, root, `${pathStr}[${index}]`, changed))
      : value;
  }
  if (type === "object") {
    const parsed = typeof value === "string" ? parsedJson(value, "object") : undefined;
    if (parsed === UNSAFE_JSON_NUMBER) return value;
    if (isObject(parsed)) changed.push(`${pathStr} from text to an object`);
    const obj = isObject(parsed) ? parsed : value;
    if (!isObject(obj) || !isObject(node?.properties)) return obj;
    const properties = node.properties;
    return Object.fromEntries(Object.entries(obj).map(([key, item]) => [
      key,
      key in properties ? coerce(item, resolved(properties[key], root), root, `${pathStr}.${key}`, changed) : item,
    ]));
  }
  if ((type === "number" || type === "integer") && typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) {
    const num = Number(value.trim());
    if (!preservesNumericText(value.trim(), num) || (type === "integer" && !Number.isInteger(num))) return value;
    changed.push(`${pathStr} as a number`);
    return num;
  }
  if (type === "boolean" && (value === "true" || value === "false")) {
    changed.push(`${pathStr} as ${value}`);
    return value === "true";
  }
  return value;
}

function couldBe(value: unknown, node: Obj | null): boolean {
  const type = typeOf(node);
  if (!type) return true;
  if (type === "array") return typeof value === "string" || Array.isArray(value);
  if (type === "object") return isObject(value) || typeof value === "string";
  if (type === "string") return typeof value === "string";
  if (type === "number" || type === "integer") return typeof value === "number" || typeof value === "string";
  if (type === "boolean") return typeof value === "boolean" || value === "true" || value === "false";
  return true;
}

const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const related = (a: string, b: string) => words(a).some((w) => words(b).includes(w));

export function fitArguments(args: unknown, schema: unknown): { args: unknown; changed: string[] } {
  const root = resolved(schema, isObject(schema) ? schema : {});
  if (!root || typeOf(root) !== "object" || !isObject(root.properties)) return { args, changed: [] };
  const changed: string[] = [];
  const parsed = typeof args === "string" ? parsedJson(args, "object") : args;
  if (parsed === UNSAFE_JSON_NUMBER) return { args, changed: [] };
  if (typeof args === "string" && isObject(parsed)) changed.push("the arguments from text to an object");
  if (!isObject(parsed)) return { args, changed: [] };
  const properties = root.properties;
  const fields: Obj = { ...parsed };
  const missing = (Array.isArray(root.required) ? root.required.filter((k): k is string => typeof k === "string") : []).filter((k) => !(k in fields));
  const unknown = Object.keys(fields).filter((k) => !(k in properties));
  if (missing.length === 1) {
    const target = missing[0];
    const node = resolved(properties[target], root);
    const fitting = unknown.filter((k) => couldBe(fields[k], node));
    const chosen = fitting.length === 1
      ? fitting[0]
      : fitting.filter((k) => related(k, target)).length === 1
        ? fitting.find((k) => related(k, target))
        : undefined;
    if (chosen !== undefined) {
      fields[target] = fields[chosen];
      delete fields[chosen];
      changed.push(`${chosen} as ${target}`);
    }
  }
  const fitted = Object.fromEntries(Object.entries(fields).map(([key, value]) => [
    key,
    key in properties ? coerce(value, resolved(properties[key], root), root, key, changed) : value,
  ]));
  return { args: changed.length ? fitted : args, changed };
}

function skeleton(node: Obj | null, root: Obj, depth = 0): unknown {
  const type = typeOf(node);
  if (depth > 4) return type === "array" ? [] : type === "object" ? {} : "\u2026";
  if (type === "array") return [skeleton(resolved(node?.items, root), root, depth + 1)];
  if (type === "object") {
    const properties = isObject(node?.properties) ? node.properties : {};
    const required = Array.isArray(node?.required) ? node.required.filter((k): k is string => typeof k === "string" && k in properties) : [];
    return Object.fromEntries(required.map((k) => [k, skeleton(resolved(properties[k], root), root, depth + 1)]));
  }
  return type === "number" || type === "integer" ? 0 : type === "boolean" ? false : "\u2026";
}

function exampleCall(schema: unknown): string | null {
  const root = resolved(schema, isObject(schema) ? schema : {});
  const example = skeleton(root, isObject(schema) ? schema : {});
  return isObject(example) && Object.keys(example).length ? JSON.stringify(example) : null;
}

export function argumentRefusalNote(tool: string, schema: unknown, apps: readonly string[]): string {
  const example = schema === undefined ? null : exampleCall(schema);
  const again = example
    ? `Call it again with the arguments its schema names, for example ${example} with your own values. `
    : schema === undefined && !tool.startsWith("COMPOSIO_")
      ? "Read its arguments with COMPOSIO_GET_TOOL_SCHEMAS, then call it again with them. "
      : "Call it again with the arguments its schema names. ";
  return `ORIN note: ${tool} did not run because its arguments did not fit its schema. ${again}This was a mistake in the arguments only: it says nothing about which apps or tools exist, so do not tell the person a tool is missing` +
    (apps.length ? `. Connected apps you can use: ${apps.join(", ")}.` : ".");
}

export function fittedArgumentsNote(tool: string, changed: readonly string[]): string {
  return `ORIN note: ${tool}'s arguments were read with ${changed.join(", ")}. Send them in that shape next time.`;
}
