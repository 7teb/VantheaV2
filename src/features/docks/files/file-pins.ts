import { base_name, parent_dir } from "../../../state/files-tree.ts";

export type FilePins = { paths: Set<string>; collapsed: boolean };

const storage_key = (root: string) => "vx:file-pins:" + root;

const relative_file = (path: unknown): path is string =>
  typeof path === "string" && !/^[a-z]:/i.test(path) && !path.includes("\\") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

export const load_file_pins = (root: string): FilePins => {
  try {
    const raw = root ? localStorage.getItem(storage_key(root)) : null;
    const value = raw ? JSON.parse(raw) : null;
    if (Array.isArray(value?.paths)) {
      return { paths: new Set<string>(value.paths.filter(relative_file)), collapsed: value.collapsed === true };
    }
  } catch (error) {
    console.error(`[files] reading the favorites of ${root} failed`, error);
  }
  return { paths: new Set(), collapsed: false };
};

export const save_file_pins = (root: string, { paths, collapsed }: FilePins) => {
  if (!root) {
    return;
  }
  try {
    if (paths.size === 0) {
      localStorage.removeItem(storage_key(root));
      return;
    }
    localStorage.setItem(storage_key(root), JSON.stringify({ paths: [...paths], collapsed }));
  } catch (error) {
    console.error(`[files] saving the favorites of ${root} failed`, error);
  }
};

const suffixes = (path: string): string[] => {
  const parts = path.split("/");
  return parts.map((_, index) => parts.slice(parts.length - 1 - index).join("/"));
};

export const pin_labels = (paths: Set<string>): { path: string; name: string; hint: string }[] => {
  const counts = new Map<string, number>();
  for (const suffix of [...paths].flatMap(suffixes)) {
    counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
  }
  return [...paths].map((path) => {
    const unique = suffixes(path).find((suffix) => counts.get(suffix) === 1);
    return { path, name: base_name(path), hint: unique ? parent_dir(unique) : `./${parent_dir(path)}` };
  });
};
