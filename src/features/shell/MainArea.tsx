import { useLayoutEffect, useRef } from "react";
import { ChatSlot } from "../chat/ChatSlot.tsx";
import { ComposerSlot } from "../composer/ComposerSlot.tsx";
import { ScheduledPage } from "../scheduled/ScheduledPage.tsx";
import { set_dock_height } from "./dock-offset.ts";
import { ui_store } from "../../state/ui.ts";
import { use_store } from "../../state/use-store.ts";
import { Hero } from "./Hero.tsx";
import "./MainArea.css";

export const MainArea = () => {
  const chat_id = use_store(ui_store, (state) => state.active_chat_id);
  const project_path = use_store(ui_store, (state) => state.project_path);
  const scheduled_open = use_store(ui_store, (state) => state.scheduled_open);
  const dock = useRef<HTMLDivElement>(null);
  const docked = chat_id !== null && !scheduled_open;

  useLayoutEffect(() => {
    const dock_node = dock.current;
    if (!dock_node) {
      return;
    }
    const observer = new ResizeObserver(() => set_dock_height(dock_node.offsetHeight));
    observer.observe(dock_node);
    return () => {
      observer.disconnect();
      set_dock_height(0);
    };
  }, [docked]);

  if (scheduled_open) {
    return (
      <main className="main-area">
        <ScheduledPage />
      </main>
    );
  }

  if (chat_id === null) {
    return (
      <main className="main-area is-empty">
        <div className="empty-state">
          <Hero />
          <div className="content-column">
            <ComposerSlot chat_id={null} project_path={project_path} placement="hero" />
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="main-area">
      <ChatSlot key={chat_id} chat_id={chat_id} />
      <div ref={dock} className="composer-dock">
        <div className="content-column">
          <ComposerSlot chat_id={chat_id} project_path={project_path} placement="docked" />
        </div>
      </div>
    </main>
  );
};
