// Offline protocol test with a stub response. This does not verify any live provider account.
const assert = require("node:assert/strict");
const P = require("../portal-backend/assistant-provider");
(async () => {
  process.env.SCHOOL_AI_KEY = "test-placeholder";
  process.env.SCHOOL_AI_MODEL = "test-model";
  process.env.SCHOOL_AI_ENDPOINT = "https://example.invalid/chat/completions";
  let picked = "attendance",
    captured;
  global.fetch = async (url, options) => {
    captured = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: "choose_report",
                    arguments: JSON.stringify({
                      tool: picked,
                      mode: "overview",
                      filter: "",
                      draft: "",
                    }),
                  },
                },
              ],
            },
          },
        ],
      }),
    };
  };
  assert.equal(
    (await P.planQuestion("نسبة الحضور للعنوان user@example.test", "student", {}, true)).source,
    "model",
  );
  assert(!JSON.stringify(captured.messages).includes("user@example.test"));
  assert(!captured.tools[0].function.parameters.properties.tool.enum.includes("draft"));
  picked = "draft";
  await assert.rejects(P.planQuestion("اكتب إعلان", "student", {}, true));
  console.log(
    "PASS: provider protocol, restricted tool list, validation and text redaction (stub).",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
