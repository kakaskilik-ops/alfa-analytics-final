/** Groq strict output: financial numbers stay in server-rendered facts, never in model prose. */
export function professionalSchema() {
  const prose = { $ref: "#/$defs/prose" };
  const properties = {
    summary: prose,
    interpretations: {
      type: "array",
      minItems: 3,
      maxItems: 3,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["section", "text", "factIds"],
        properties: {
          section: { type: "string", enum: ["dynamics", "trade", "factors"] },
          text: prose,
          factIds: {
            type: "array",
            minItems: 1,
            maxItems: 30,
            items: { type: "string", pattern: "^F[1-9][0-9]*$" },
          },
        },
      },
    },
    risks: { type: "array", minItems: 2, maxItems: 6, items: prose },
    limitations: { type: "array", minItems: 3, maxItems: 8, items: prose },
    conclusion: prose,
  };
  return {
    type: "object",
    additionalProperties: false,
    required: Object.keys(properties),
    properties,
    $defs: {
      prose: {
        type: "string",
        pattern: "^[^0-9]*$",
        description:
          "Russian prose without digits, dates, years, percentages or URLs. The server validates fact ID membership and renders all financial numbers separately.",
      },
    },
  };
}
