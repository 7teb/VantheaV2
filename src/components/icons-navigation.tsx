import { Icon, type IconProps } from "./icons-base.tsx";

const folder = "M1.5 4c0-.83.67-1.5 1.5-1.5h3.15L8.3 4.6H13c.83 0 1.5.67 1.5 1.5V12c0 .83-.67 1.5-1.5 1.5H3c-.83 0-1.5-.67-1.5-1.5Z";

const line = { strokeWidth: 1.3, bright: true } as const;

export const NavBellIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <path d="M8 1.6a4.25 4.25 0 0 0-4.25 4.25c0 3.04-.62 3.54-1.43 4.84-.26.41-.03.81.53.81h10.3c.56 0 .79-.4.53-.81-.81-1.3-1.43-1.8-1.43-4.84A4.25 4.25 0 0 0 8 1.6ZM6.55 13.95a2.1 2.1 0 0 0 2.9 0" />
  </Icon>
);

export const NavSearchIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <circle cx="6.8" cy="6.8" r="5.05" />
    <path d="m10.55 10.55 3.65 3.65" />
  </Icon>
);

export const NavSidebarIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <rect x="1.5" y="2.25" width="13" height="11.5" rx="1.85" />
    <path d="M5.8 2.5v11" />
  </Icon>
);

export const NavTerminalIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <rect x="1.25" y="2" width="13.5" height="12" rx="2.15" />
    <path d="M4.15 5.55 6.7 8l-2.55 2.45M8.8 10.5h3" />
  </Icon>
);

export const NavBrowserIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <circle cx="8" cy="8" r="6.35" />
    <path d="M1.8 8h12.4M8 1.65C4.48 4.25 4.48 11.75 8 14.35c3.52-2.6 3.52-10.1 0-12.7Z" />
  </Icon>
);

export const NavPhoneIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <rect x="3.85" y="1.45" width="8.3" height="13.1" rx="1.8" />
    <path d="M7.25 11.85h1.5" />
  </Icon>
);

export const NavComposeIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <path d="M7 2.6H3.9a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h7.5a2 2 0 0 0 2-2V9" />
    <path d="m6.3 9.7.45-2.3 5.88-5.88a.67.67 0 0 1 .95 0l.9.9a.67.67 0 0 1 0 .95L8.6 9.25Z" />
  </Icon>
);

export const NavScheduledIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <path d="M5.35 13.6h-2a1.8 1.8 0 0 1-1.8-1.8V4.6a1.8 1.8 0 0 1 1.8-1.8H11a1.8 1.8 0 0 1 1.8 1.8v.25M4.55 1.4v2.7m5.4-2.7v2.7M1.75 6.45h4.5" />
    <circle cx="10.9" cy="10.8" r="3.65" />
    <path d="M10.9 9.2v1.65l1.05.68" strokeWidth="1.15" />
  </Icon>
);

export const NavFolderIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <path d={folder} />
  </Icon>
);

export const NavFolderOpenIcon = (props: IconProps) => (
  <Icon {...line} {...props}>
    <path d="M1.55 12V4A1.5 1.5 0 0 1 3 2.5h3L8 4.4h3.5q1.35 0 1.35 1.35" />
    <path d="M1.6 12.15 3.75 7.6a1 1 0 0 1 .91-.57h9.15a.84.84 0 0 1 .78 1.15l-1.85 4.46c-.25.58-.7.86-1.36.86h-9a.9.9 0 0 1-.78-1.35Z" />
  </Icon>
);
