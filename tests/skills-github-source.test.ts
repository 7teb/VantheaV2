import assert from "node:assert/strict";
import { test } from "node:test";
import { prepare_skill } from "../electron/skills/source.ts";

const skill = "---\nname: External\ndescription: fixture\n---\nInstructions\n";

const requested = async (source: string): Promise<string> => {
  const urls: string[] = [];
  const prepared = await prepare_skill(source, new AbortController().signal, async (url) => {
    urls.push(url);
    return urls.length === 1
      ? JSON.stringify([{ type: "file", name: "SKILL.md", size: skill.length, download_url: "https://raw.githubusercontent.com/o/r/SKILL.md", sha: "abc" }])
      : skill;
  });
  assert.equal(prepared.name, "External");
  return urls[0] ?? "";
};

const contents = "https://api.github.com/repos/o/r/contents";

test("a GitHub address is encoded once, whether it was pasted encoded or not", async () => {
  const expected = `${contents}/skills/My%20Skill?ref=main`;
  assert.equal(await requested("https://github.com/o/r/tree/main/skills/My%20Skill"), expected);
  assert.equal(await requested("https://github.com/o/r/tree/main/skills/My Skill"), expected);
  assert.equal(await requested("https://github.com/o/r/blob/main/skills/My%20Skill/SKILL.md"), expected);
  assert.equal(await requested("https://github.com/o/r/tree/main/Gr%C3%BC%C3%9Fe"), `${contents}/Gr%C3%BC%C3%9Fe?ref=main`);
  assert.equal(await requested("https://github.com/o/r/tree/main/Grüße"), `${contents}/Gr%C3%BC%C3%9Fe?ref=main`);
  assert.equal(await requested("https://github.com/o/r/tree/feature%2Fnew/a%25b"), `${contents}/a%25b?ref=feature%2Fnew`);
});

test("a GitHub address with broken percent encoding is refused with a clear reason", async () => {
  await assert.rejects(requested("https://github.com/o/r/tree/main/100%zz"), /invalid percent encoding/);
});
