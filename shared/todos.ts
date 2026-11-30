import type { Message, Step, Todo } from "./chat.ts";

export type TodoSource = { todos: Todo[]; streaming: boolean };

export const latest_todos = (messages: Message[], cache: WeakMap<Step[], Step | null> | undefined = undefined): TodoSource | null => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant") {
      continue;
    }
    let step = cache?.get(message.steps);
    if (step === undefined) {
      step = message.steps.findLast((entry) => entry.kind === "tool" && entry.view?.kind === "todos") ?? null;
      cache?.set(message.steps, step);
    }
    if (step?.kind === "tool" && step.view?.kind === "todos") {
      return { todos: step.view.todos, streaming: message.status === "streaming" };
    }
  }
  return null;
};

export const open_todos = (todos: Todo[]): Todo[] => todos.filter((todo) => todo.status !== "done");
