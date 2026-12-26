export const suggestion_request = [
  "[Internal app event, not a user message. Your turn is over and the user has your answer. Do not continue the work and do not call a tool. The app shows a suggestion for the user's next message in their empty input field, and you write it now. The user can take it over, edit it or ignore it. This request and your reply are not kept in the conversation.]",
  "",
  "Write the message this user would most likely send you next:",
  "- Write as the user speaking to you, in the language they write in and in their tone, but without typos, insults or filler.",
  "- Take it only from this conversation: problems you reported and did not fix, a question you asked, the next step of what they are working toward, or the step they usually ask for at this point. Never add a requirement, a finding or a preference that is not in it.",
  "- Make it a complete instruction. Name the concrete things it is about instead of \"fix it\" or \"continue\", and repeat the rules the user gave that matter for this step. Use one to three sentences, or a short numbered list when it covers several separate items.",
  "- When you asked the user something, answer it the way they most likely would, going by what they decided before.",
  "- Do not suggest what you already did in this turn, and do not suggest thanks or praise.",
  "",
  "If no next message is clearly likely, reply with exactly NONE. Otherwise reply with the message text alone, without quotes, a heading or an introduction.",
].join("\n");

export const parse_suggestion = (reply: string): string | null => {
  const text = reply.trim();
  return !text || /^none\.?$/i.test(text) ? null : text;
};
