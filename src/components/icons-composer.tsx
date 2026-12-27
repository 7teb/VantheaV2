import { Icon, phosphor, type IconProps } from "./icons-base.tsx";

export const MicBoldIcon = (props: IconProps) => (
  <Icon {...phosphor} viewBox="0 0 256 256" {...props}>
    <path d="M128,180a52.06,52.06,0,0,0,52-52V64A52,52,0,0,0,76,64v64A52.06,52.06,0,0,0,128,180ZM100,64a28,28,0,0,1,56,0v64a28,28,0,0,1-56,0Zm40,155.22V240a12,12,0,0,1-24,0V219.22A92.14,92.14,0,0,1,36,128a12,12,0,0,1,24,0,68,68,0,0,0,136,0,12,12,0,0,1,24,0A92.14,92.14,0,0,1,140,219.22Z" />
  </Icon>
);

export const QueuedIcon = (props: IconProps) => (
  <Icon strokeWidth={1.3} {...props}>
    <path d="M1.75 3.2h9M1.75 7h5.1M1.75 10.8h3.1" />
    <circle cx="10.9" cy="10.3" r="3.55" />
    <path d="M10.9 8.6v1.85l1.18.74" />
  </Icon>
);

export const TaskDoneIcon = (props: IconProps) => (
  <Icon strokeWidth={1.4} {...props}>
    <circle cx="8" cy="8" r="7" fill="currentColor" stroke="none" />
    <path d="M5 8.3l2 2 4-4.3" className="task-check" />
  </Icon>
);

const task_dots = Array.from({ length: 8 }, (_, index) => {
  const angle = (index * Math.PI) / 4;
  return { index, x: (8 + 6 * Math.cos(angle)).toFixed(3), y: (8 + 6 * Math.sin(angle)).toFixed(3) };
});

export const TaskOpenIcon = (props: IconProps) => (
  <Icon stroke="none" {...props}>
    {task_dots.map((dot) => (
      <circle key={dot.index} cx={dot.x} cy={dot.y} r="1" fill="currentColor" />
    ))}
  </Icon>
);
