# Scheduled tasks

A scheduled task ("Scheduled tasks" / "Geplante Aufgaben") is a prompt that VantheaX runs again and again on a fixed schedule. Example: "check every hour how hot it gets in Africa and tell me when something changes". The user creates tasks on the Scheduled tasks page, or the model creates them with the save_scheduled_task tool. A run tells the user only when it found something new.

## Where tasks show

- Sidebar: "Scheduled tasks" sits directly under New chat at the top left. It opens the Scheduled tasks page in the main area (the message box is not shown there). On its right a small button shows when the next task runs: the time today, the weekday on a later day, a pause sign when every task is off, the three accent-colored dots while a task runs, or a yellow dot while a run waits for an approval. A click opens "Upcoming runs" ("Nächste Läufe"): every task with its time and day, Run now, "Pause schedule" / "Resume schedule" ("Zeitplan pausieren" / "Zeitplan fortsetzen"), a plus for a new task and "All tasks" ("Alle Aufgaben"). Clicking a task there opens its chat. Without tasks the button is not there.
- Page: the heading "Scheduled tasks" with "New task" ("Neue Aufgabe") and a drawn night train in the accent color. The tasks are sorted by their next run under headings: "Running now" ("Läuft gerade"), "Today" ("Heute"), "Tomorrow" ("Morgen"), the date for later days, and "Paused" ("Pausiert") at the end. Without tasks the page shows "No scheduled tasks" ("Keine geplanten Aufgaben") over a clock dial and a "New task" button. While the list loads, gray placeholder rows show; when it cannot load, "Scheduled tasks could not be loaded" with Retry.
- Each task is a row: the time of its next run on the left (a spinner while it runs, a pause sign when it is off; the task that runs next has its time in the accent color), then the name, and below it the project or "No project" and how often it runs ("Every day" / "Täglich"). "Failed" or "Waiting for approval" stands before the project when it applies, and an accent-colored dot follows the name while a run with new activity is unread. On the right: "Run now" ("Jetzt ausführen", disabled while the task's chat has a turn going), the on/off switch and a "..." menu with Open chat, Edit and Delete.
- Clicking a row opens its details: the full prompt, the model with its effort, "Full auto" ("Voll-Auto") with a red shield only when the task runs in Full mode, the last result, the run trail, and "Open chat" ("Chat öffnen") and Edit. The last result is "Running" with the running time, "Waiting for approval" ("Wartet auf Freigabe"), "New activity" ("Neue Ereignisse"), "No new activity" ("Keine neuen Ereignisse"), "Failed" ("Fehlgeschlagen"), "Stopped" ("Gestoppt") or "Not run yet" ("Noch nicht gelaufen"), with the time it ended; "Failed" is a button that opens the error. The run trail has one mark for each of the last twelve runs, oldest left: gray for a quiet run, accent-colored for new activity, red for a failed one, outlined for a stopped one, and a pulsing white one for the run that is going right now; each has a tooltip with its result and time.
- Each task chat lists in the sidebar like any chat, in its project or under No project, with a small clock mark before its title (dimmer while the task is off). Renaming the chat renames the task.

## Creating and editing in the UI

"New task" opens the dialog with:

- Name ("Name") and Prompt ("Prompt"): both required; Create stays disabled until both are filled.
- Schedule ("Zeitplan"): 1 h, 2 h, 24 h or 7 d (every hour, every 2 hours, every 24 hours, every 7 days). Nothing else is possible.
- Model ("Modell"): the same menu as the model picker of the message box, models and their efforts, plus a Major switch. Default: the current default model and effort with Major off. Pro and Flex of an existing task stay while its model stays the same and are dropped when another model is picked.
- Project ("Projekt"): "No project" or one of the projects. Default: the project open in the window.
- Command permission ("Befehlsfreigabe"): Ask, Choose for me or Full auto. Default: the global permission mode.

"Create task" ("Aufgabe erstellen") creates the task and its chat; Save ("Speichern") stores an edit. The dialog has no on/off switch: a new task starts on, and the switch in its row turns it on and off. Delete asks first ("Delete scheduled task?" / "Geplante Aufgabe löschen?"); the task's chat stays in the sidebar as an ordinary chat with its run history. Deleting the chat deletes its task. When a new task, an edit, the switch or a deletion cannot be saved to disk, the change is undone and the error shows. A paired phone can do the same with tasks as with MCP servers.

## When tasks run

- Only while VantheaX runs, also while it sits in the system tray. Nothing runs while the app is closed.
- The first run starts right away after the task is created; it is the baseline later runs compare against. Later runs follow the schedule counted from the creation time.
- On app start a task whose run time has passed runs once, as soon as the configured MCP servers have started (so the run has their tools); missed runs are never repeated. The same happens after sleep or a clock change: VantheaX compares the clock with the stored time of the next run, and a run that fell due runs once.
- When the task's chat still has a turn going (a previous run, or a message the user sent) when the next run is due, that run is skipped. Run now is unavailable while that chat has a turn going.
- Turning a task on again or changing its schedule puts the next run on the schedule counted from the last run.
- Every run is a new turn in the task's chat with the task's model, effort, Major, Pro or Flex and permission mode, in the task's project. There is no extra round limit, timeout or output limit. Commands inside a run follow the task's permission mode, also in the turns that start by themselves after it when a background task, an agent or a workflow of the run finishes. Ask shows an approval card in the task chat, Choose for me uses automatic review and Full skips command review. Changing a task has its own review rules below.
- An archived task chat stays archived through quiet runs; a run with new activity or a failure brings it back into the sidebar.

## What a run gets and what it answers

The run's message is the task prompt. Before it the model gets a hidden app note: this is an unattended scheduled check, do not ask questions, work quickly with the tools you have, and (when web search is not set up) look things up with the built-in browser. From the second run on the note tells it to compare with the earlier runs in this chat and, when nothing relevant is new, to answer with exactly `NO_NEW_ACTIVITY` and nothing else. When something is new, its answer starts with one plain sentence that says what is new.

## How runs look in the task chat

- A run opens with a divider line "Scheduled task · 14:00" ("Geplante Aufgabe · 14:00"; other days with the weekday or the date) instead of a message bubble. The line does not open; the prompt is in the details of the task on the Scheduled tasks page.
- A run with new activity or a failed run follows as a normal turn with its answer or error.
- A quiet run shrinks to one line "No new activity · 13:00"; clicking it shows the tool calls of that run. Several quiet runs in a row become one line "No new activity · 6 runs since 08:00" ("Keine neuen Ereignisse · 6 Läufe seit 08:00") that opens to the single runs.

## Notifications

- A run with new activity: a Windows notification titled with the task name, its text the first line of the answer. Clicking it brings the window back (also from the tray) and opens the task chat. The task chat gets the accent-colored unread dot and moves up in the sidebar, and while VantheaX is in the background the notification sound plays when it is on (Settings > General > Notifications).
- A quiet run: no notification, no sound, no unread dot, and the chat keeps its place in the sidebar.
- A failed run, or a run that could not start (for example its model is gone or its project folder is missing): one notification with the error. Further failures in a row stay silent until a run succeeds again.
- A run that waits for an approval: a notification that the task waits for the user.
- Windows notifications only show while the VantheaX window is not in front; while it is, the unread dot and the sound do that job. Windows may not show notifications for the unpacked app without a Start menu entry.

## The model's tools

The main agent has list_scheduled_tasks, save_scheduled_task and delete_scheduled_task (not in plan mode and not for sub-agents).

- list_scheduled_tasks lists every task with its id, name, schedule, on or off, model, mode, project, next run and last run.
- save_scheduled_task creates a task (name, prompt and schedule `1h`, `2h`, `24h` or `7d`) or changes one by id (name, prompt, schedule, enabled). A task the model creates takes the model, effort, Major, Pro or Flex, permission mode and project of the chat it is created in (no project for a chat without one). The model cannot change a task's model, permission mode or project; only the user can, in the dialog.
- delete_scheduled_task deletes a task by id; its chat stays.
- Every change goes through the permission mode: in Ask mode a card asks first ("May I create this scheduled task?" / "Darf ich diese geplante Aufgabe erstellen?") with the name, schedule, permission, model, project and prompt; in Choose for me and Full the automatic review decides and may still ask.

## Where the data lives

`%APPDATA%\VantheaX\v2\scheduled-tasks.json` holds the tasks: id, the task chat, prompt, schedule, on or off, model choice, permission mode, the next run time, the last run with its result and error, and the last twelve run results for the trail. The task's name and project are the title and project of its chat in `chats\`.
