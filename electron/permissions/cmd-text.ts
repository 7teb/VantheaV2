const joined_switches = /(^|[\s;&|(])(rd|rmdir|del|erase|format|cipher)((?:\s*\/[a-z?](?:[a-z]*:[^\s/]*)?(?=[\s/]|$))+)/gi;

const quiet_command = /(\s)@+(?=(?:rd|rmdir|del|erase|format|cipher|diskpart|bcdedit)(?:\.exe|\.com)?(?:\s|\/[a-z?](?![\w-])|$))/gi;

const every_file = /(^|[\s"\\/])\*\.\*(?=[\s"]|$)/g;

const plain_part = (part: string): string =>
  part
    .replace(/\^(\r?\n|[^])?/g, (_, escaped: string | undefined) => (escaped === undefined || escaped.endsWith("\n") ? "" : escaped))
    .replace(/(^|[;&|(\n]|\b(?:do|else)(?=[ \t]))([ \t]*)@+/gi, "$1$2")
    .replace(quiet_command, "$1")
    .replace(joined_switches, (_, lead: string, verb: string, switches: string) => lead + verb + switches.replace(/\s*\//g, " /"));

export const plain_cmd = (text: string): string =>
  text
    .split(/("[^"]*")/)
    .map((part, index) => (index % 2 ? part : plain_part(part)))
    .join("")
    .replace(every_file, "$1*");
