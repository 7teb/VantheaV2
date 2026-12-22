import { failed, guarded } from "../fs/common.ts";
import { define_tool } from "../types.ts";
import { read_text } from "./common.ts";

export const message_lead_tool = define_tool<{ text: string }>({
  spec: {
    name: "message_lead",
    description:
      "Only for the members of a lead's team; no other agent can call it. Send a short message to your lead while you keep working. Your lead works in parallel and cannot see your transcript, so this is how it learns your findings early and avoids redoing your work. Send one as soon as you know something it can use: right away when something your task assumes turns out wrong (a named file, symbol or target is missing or elsewhere), when you are blocked, when you need a decision only the user can make, and when you have found a cause or the central answer, before you start fixing it. On longer tasks send what you confirmed since your last message: where something lives, what causes a behavior, what you ruled out and why. Which files you edited, which commands you ran or that you are done is not a finding; your final report carries that, so mention an edit or a test result only when it changes what your lead does next. It arrives at the start of your lead's next round and you get no direct answer, so keep working afterwards; when your lead has something for you, it arrives as a message from your lead. Your final report still reaches your lead automatically.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Self-contained message with the concrete finding, paths and identifiers; your lead does not see your transcript." },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  profiles: ["main", "explore", "worker"],
  parse: (raw) => ({ text: read_text(raw, "text") }),
  run: (ctx, args) =>
    guarded(ctx, "message_lead", async () => {
      if (!ctx.message_main) {
        return failed("Only a running team member can message its lead.");
      }
      if (!ctx.message_main(args.text)) {
        return failed("Your lead is not running or this run is stopping, so the message was not sent. Put it into your final report.");
      }
      return {
        status: "done",
        text: "Sent to your lead. It reads it at the start of its next round. Keep working; your final report still arrives when you finish.",
        view: { kind: "text", text: args.text },
      };
    }),
});
