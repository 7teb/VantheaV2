import { Icon } from "./icons-base.tsx";
import { FileIcon } from "./icons-files.tsx";

const test_icon = (
  <Icon plain strokeWidth={1.3} className="file-type-test">
    <path d="M5.5 1.8h5M6.5 2v4.1l-4 6.1c-.6 1 .1 2 1.3 2h8.4c1.2 0 1.9-1 1.3-2l-4-6.1V2M5.1 8.7h5.8" />
  </Icon>
);

const lua_icon = (
  <Icon plain strokeWidth={1.3} className="file-type-lua">
    <circle cx="7.1" cy="8.8" r="5.6" />
    <circle cx="9.05" cy="6.8" r="1.85" stroke="none" fill="currentColor" />
    <circle cx="13.35" cy="2.55" r="1.45" stroke="none" fill="currentColor" />
  </Icon>
);

const code_icon = (
  <Icon plain strokeWidth={1.3} className="file-type-code">
    <path d="m4.5 4.7-3.1 3.3 3.1 3.3M11.5 4.7l3.1 3.3-3.1 3.3M9.6 2.4 6.4 13.6" />
  </Icon>
);

const json_icon = (
  <Icon plain strokeWidth={1.3} className="file-type-json">
    <path d="M6 1.7C2.1 1.7 5.7 8 1.7 8 5.7 8 2.1 14.3 6 14.3M10 1.7c3.9 0 .3 6.3 4.3 6.3-4 0-.4 6.3-4.3 6.3" />
  </Icon>
);

const style_icon = (
  <Icon plain strokeWidth={1.3} className="file-type-style">
    <path d="m6.8 2-2 12M11.2 2l-2 12M2.8 5.6h11M2.2 10.4h11" />
  </Icon>
);

const file_types = [
  { pattern: /\.(test|spec)\.[^.]+$/i, icon: test_icon },
  { pattern: /\.luau?$/i, icon: lua_icon },
  { pattern: /\.([cm]?[jt]sx?|py|rs|go|cs|cpp|hpp|c|h|html)$/i, icon: code_icon },
  { pattern: /\.jsonc?$/i, icon: json_icon },
  { pattern: /\.(css|scss|less)$/i, icon: style_icon },
];

export const file_type_icon = (name: string) => file_types.find((type) => type.pattern.test(name))?.icon ?? <FileIcon />;
