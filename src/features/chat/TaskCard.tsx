import { useState } from "react";
import type { Todo } from "../../../shared/chat.ts";
import { TaskActiveIcon, TaskDoneIcon, TaskOpenIcon } from "../../components/icons.tsx";
import { use_t } from "../../i18n/index.ts";
import { chat_view_store } from "../../state/chat-view.ts";
import { use_store } from "../../state/use-store.ts";
import { chat_todos } from "../composer/composer-hooks.ts";
import { shown_todos, type ShownTodos } from "./todos-shown.ts";
import "./TaskCard.css";

const TaskMark = ({ status, live }: { status: Todo["status"]; live: boolean }) => {
  switch (status) {
    case "done":
      return <TaskDoneIcon plain />;
    case "in_progress":
      return <TaskActiveIcon plain className={live ? "spin" : undefined} />;
    case "pending":
      return <TaskOpenIcon plain />;
  }
};

export const TaskCard = ({ chat_id }: { chat_id: string }) => {
  const t = use_t();
  const todos = use_store(chat_view_store, (state) => chat_todos(state, chat_id)?.todos ?? null);
  const live = use_store(chat_view_store, (state) => chat_todos(state, chat_id)?.streaming ?? false);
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
