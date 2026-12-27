import { useState } from "react";
import type { Todo } from "../../../shared/chat.ts";
import { TaskDoneIcon, TaskOpenIcon } from "../../components/icons.tsx";
import { use_t } from "../../i18n/index.ts";
import { running_runs } from "../../state/agents-reduce.ts";
import { agents_store } from "../../state/agents.ts";
import { entry_streaming } from "../../state/chat-view-reduce.ts";
import { chat_view_store } from "../../state/chat-view.ts";
import { use_store } from "../../state/use-store.ts";
import { workflows_store } from "../../state/workflows.ts";
import { chat_todos } from "../composer/composer-hooks.ts";
import { TaskSpinner } from "./TaskSpinner.tsx";
import { shown_todos, type ShownTodos } from "./todos-shown.ts";
import "./TaskCard.css";

const TaskMark = ({ status, live }: { status: Todo["status"]; live: boolean }) => {
  switch (status) {
    case "done":
      return <TaskDoneIcon plain />;
    case "in_progress":
      return <TaskSpinner turning={live} />;
    case "pending":
      return <TaskOpenIcon plain />;
  }
};

export const TaskCard = ({ chat_id }: { chat_id: string }) => {
  const t = use_t();
  const todos = use_store(chat_view_store, (state) => chat_todos(state, chat_id)?.todos ?? null);
  const turn_running = use_store(chat_view_store, (state) => entry_streaming(state.entries[chat_id]) ?? false);
  const agent_running = use_store(agents_store, (state) => state.chat_id === chat_id && running_runs(state.agents) > 0);
  const workflow_running = use_store(workflows_store, (state) => state.chat_id === chat_id && Object.values(state.runs).some((run) => run.status === "running"));
  const live = turn_running || agent_running || workflow_running;
  const [shown, set_shown] = useState<ShownTodos>(() => shown_todos(todos, null));
  const next = shown_todos(todos, shown);
  if (next !== shown) {
    set_shown(next);
  }
  if (!next) {
    return null;
  }

  return (
    <section
      className="task-card enter-fade-up"
      data-leaving={next.leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.animationName === "task-card-out") {
          set_shown(null);
        }
      }}
    >
      <h3 className="task-card-title">{t("tools.todo_tasks")}</h3>
      <ul className="task-card-rows">
        {next.todos.map((todo) => (
          <li key={todo.id} data-status={todo.status} aria-current={todo.status === "in_progress" ? "step" : undefined}>
            <TaskMark status={todo.status} live={live} />
            <span>{todo.text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
};
