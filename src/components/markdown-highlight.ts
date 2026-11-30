import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import lua from "highlight.js/lib/languages/lua";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const languages = {
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  lua,
  markdown,
  php,
  powershell,
  python,
  ruby,
  rust,
  scss,
  shell,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};

for (const [name, language] of Object.entries(languages)) {
  hljs.registerLanguage(name, language);
}

const highlighted = new Map<string, { html: string; size: number }>();

let highlighted_chars = 0;

const remember = (key: string, html: string, size: number) => {
  if (size > 1_000_000) {
    return;
  }
  for (const [oldest, entry] of highlighted) {
    if (highlighted.size < 128 && highlighted_chars + size <= 1_000_000) {
      break;
    }
    highlighted.delete(oldest);
    highlighted_chars -= entry.size;
  }
  highlighted.set(key, { html, size });
  highlighted_chars += size;
};

export const highlight_code = (code: string, language: string): string | null => {
  if (!hljs.getLanguage(language)) {
    return null;
  }
  const key = `${language.length}:${language}${code}`;
  const hit = highlighted.get(key);
  if (hit) {
    highlighted.delete(key);
    highlighted.set(key, hit);
    return hit.html;
  }
  try {
    const result = hljs.highlight(code, { language, ignoreIllegals: true });
    if (!result.illegal && !result.errorRaised) {
      remember(key, result.value, language.length + code.length + result.value.length);
    }
    return result.value;
  } catch (error) {
    console.error(`[markdown] highlighting ${language} failed for ${code.length} chars`, error);
    return null;
  }
};
