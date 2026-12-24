
import { list, object, own, parsePasted, validateBundle } from "./validator.mjs";
import { inspect, searchDirectory } from "./publication.mjs";

export function validatePasted(input) {
  const bundle = parsePasted(input);
  return { report: validateBundle(bundle), inspection: inspect(bundle) };
}

const text = (maxLength = 500) => ({ type: "string", minLength: 1, maxLength });
const numeric = { type: "number", minimum: -1e8, maximum: 1e8 };
export const params = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });

export const validationInput = params({ request: text(512 * 1024) });
export const queryInput = params({ query: text() });
export const lookupInput = params({ target: text(2048) });
export const dispatchInput = params({ target: text(2048), arguments: { type: "object" } });
const units = { m: 1, km: 1000, cm: 0.01, mi: 1609.344, ft: 0.3048, in: 0.0254 };
const unit = { type: "string", enum: Object.keys(units) };
export const unitInput = params({ value: numeric, from: unit, to: unit });
export const recipeInput = params({
  ingredient: text(100), amount: { type: "number", minimum: 0, maximum: 1e8 },
  originalServings: { type: "number", exclusiveMinimum: 0, maximum: 1e6 },
  targetServings: { type: "number", exclusiveMinimum: 0, maximum: 1e6 }
});
const trailLeg = { type: "number", minimum: 0, maximum: 5e7 };
const trailInput = params({ outboundMiles: trailLeg, returnMiles: trailLeg });

const round = value => {
  if (!Number.isFinite(value)) throw new Error("The result is outside the supported numeric range.");
  return Number(value.toPrecision(12));
};

export const sharedActions = {
  validate_network: { description: "Check pasted network JSON and return cited structural findings.", inputSchema: validationInput,
    execute: ({ request }) => validatePasted(request) },
  convert_units: { description: "Convert a length between metric and imperial units.", inputSchema: unitInput,
    execute: ({ value, from, to }) => ({ value: round(value * units[from] / units[to]), unit: to }) },
  sum_trail_legs: { description: "Add two trail legs in miles and prepare a conversion to kilometers.", inputSchema: trailInput,
    execute: ({ outboundMiles, returnMiles }) => ({ value: outboundMiles + returnMiles, from: "mi", to: "km" }) },
  scale_recipe: { description: "Scale an ingredient quantity for a different number of servings.", inputSchema: recipeInput,
    execute: ({ ingredient, amount, originalServings, targetServings }) => ({ ingredient, amount: round(amount * targetServings / originalServings), servings: targetServings }) }
};

export function localActions(records, bundleProvider, peerCall) {
  return {
    ...sharedActions,
    inspect_publication: { inputSchema: lookupInput, execute: async ({ target }, ctx) => inspect(await bundleProvider(target, ctx)) },
    search_directory: { inputSchema: queryInput, execute: ({ query }) => searchDirectory(records(), query) },
    call_peer: {
      description: "Call a partner by its exact network URL with visitor approval. Set arguments to an object with a plain-text request field, or provide the fields required by the partner's parameters. If those parameters are returned with an input error, use them to correct the fields and retry.",
      inputSchema: dispatchInput,
      execute: ({ target, arguments: args }, ctx, mode) => peerCall(target, args, ctx, mode)
    }
  };
}

const annotations = new Set(["$schema", "$id", "$comment", "title", "description", "default", "examples", "readOnly", "writeOnly", "deprecated"]);
const supported = new Set(["type", "properties", "required", "additionalProperties", "enum", "const", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "items", "minItems", "maxItems"]);

export function assertInput(schema, value, path = "arguments", depth = 0) {
  const fail = reason => { throw new Error(path + " " + reason); };
  if (depth > 24) fail("exceeds schema nesting limits.");
  if (schema === true) return;
  if (schema === false) fail("is forbidden.");
  if (!object(schema)) fail("has no supported schema.");
  for (const key of Object.keys(schema)) {
    if (!supported.has(key) && !annotations.has(key)) fail("uses an unsupported schema keyword: " + key + ".");
  }
  const matching = {
    object: object(value), array: Array.isArray(value), string: typeof value === "string",
    number: Number.isFinite(value), integer: Number.isInteger(value), boolean: typeof value === "boolean", null: value === null
  };
  if (schema.type && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some(type => matching[type] === true)) fail("must be " + schema.type + ".");
  const equal = candidate => JSON.stringify(candidate) === JSON.stringify(value);
  if (schema.enum && (!Array.isArray(schema.enum) || !schema.enum.some(equal))) fail("must be one of the allowed values.");
  if (own(schema, "const") && !equal(schema.const)) fail("does not equal the required constant.");
  if (matching.object) {
    for (const prop of list(schema.required)) if (!own(value, prop)) fail("requires " + prop + ".");
    for (const [prop, child] of Object.entries(value)) {
      if (own(schema.properties, prop)) assertInput(schema.properties[prop], child, path + "." + prop, depth + 1);
      else if (schema.additionalProperties !== undefined) assertInput(schema.additionalProperties, child, path + "." + prop, depth + 1);
    }
  }
  if (matching.array) {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) fail("has an invalid item count.");
    if (schema.items !== undefined) value.forEach((child, i) => assertInput(schema.items, child, path + "[" + i + "]", depth + 1));
  }
  if (matching.string && ([...value].length < (schema.minLength ?? 0) || [...value].length > (schema.maxLength ?? Infinity))) fail("has an invalid length.");
  if (matching.number && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity) ||
    value <= (schema.exclusiveMinimum ?? -Infinity) || value >= (schema.exclusiveMaximum ?? Infinity))) fail("is outside its allowed range.");
}
