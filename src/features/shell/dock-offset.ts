const consumers = new Set<HTMLElement>();

let height = 0;

const apply = (node: HTMLElement) => node.style.setProperty("--composer-dock-height", `${height}px`);

export const set_dock_height = (value: number) => {
  if (value === height) {
    return;
  }
  height = value;
  for (const node of consumers) {
    apply(node);
  }
};

export const dock_offset = (node: HTMLElement | null) => {
  if (!node) {
    return;
  }
  consumers.add(node);
  apply(node);
  return () => {
    consumers.delete(node);
  };
};
