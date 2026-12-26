import { createContext, isValidElement, memo, useContext, useMemo, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type Options, type UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { is_external_url, open_external } from "../state/chat-actions.ts";
import { open_file_link } from "../state/file-links.ts";
import { class_names } from "./class-names.ts";
import { FileIcon } from "./icons.tsx";
import { has_math, live_code, normalize_math, split_blocks, type LiveCode } from "./markdown-blocks.ts";
import { lazy_module, use_lazy_module } from "./markdown-lazy.ts";
import { rehype_table_columns } from "./markdown-table.ts";
import { CodeBlock } from "./MarkdownCode.tsx";
import "./Markdown.css";

const math = lazy_module("math", () => import("./markdown-math.ts"));

const plain_plugins: Options["remarkPlugins"] = [remarkGfm];

const plain_rehype_plugins: Options["rehypePlugins"] = [rehype_table_columns];

const local_image = /^(vx-media:|data:image\/)/i;

const url_transform: UrlTransform = (url, key) => {
  if (key === "src" && local_image.test(url)) {
    return url;
  }
  return key === "href" && !is_external_url(url) ? url : defaultUrlTransform(url);
};

const follow = (event: MouseEvent<HTMLAnchorElement>, href: string | undefined) => {
  event.preventDefault();
  if (!href) {
    return;
  }
  if (is_external_url(href)) {
    open_external(href);
    return;
  }
  void open_file_link(href);
};

const MarkdownLink = ({ href, children }: { href?: string; children?: ReactNode }) => {
  const target = href && is_external_url(href) ? href : null;
  return (
    <a className={class_names("md-link", !target && "md-file-link")} href={target ?? undefined} onClick={(event) => follow(event, href)}>
      {!target && <FileIcon />}
      {children}
    </a>
  );
};

const MarkdownImage = ({ src, alt }: { src?: string | Blob; alt?: string }) => {
  if (typeof src !== "string" || !src) {
    return null;
  }
  if (local_image.test(src)) {
    return <img className="md-image" src={src} alt={alt ?? ""} loading="lazy" />;
  }
  return <MarkdownLink href={src}>{alt || src}</MarkdownLink>;
};

type CodeProps = { className?: string; children?: ReactNode };

const code_language = (class_name: string | undefined) => /language-([\w+#.-]+)/.exec(class_name ?? "")?.[1] ?? "";

const LiveCodeContext = createContext<LiveCode | null>(null);

const MarkdownPre = ({ children }: { children?: ReactNode }) => {
  const written = useContext(LiveCodeContext);
  if (written) {
    return <CodeBlock {...written} live />;
  }
  const props: CodeProps = isValidElement<CodeProps>(children) ? children.props : {};
  const code = typeof props.children === "string" ? props.children : String(props.children ?? "");
  return <CodeBlock language={code_language(props.className)} code={code.replace(/\n$/, "")} />;
};

const components: Components = {
  pre: MarkdownPre,
  code: ({ className, children }) => <code className={class_names("md-inline-code", className)}>{children}</code>,
  a: MarkdownLink,
  img: MarkdownImage,
  table: ({ node, ...props }) => (
    <div className="md-table">
      <table {...props} />
    </div>
  ),
};

const ParsedMarkdown = memo(ReactMarkdown);

const empty_fence = "```\n```";

const MarkdownBlock = memo(({ text, streaming }: { text: string; streaming: boolean }) => {
  const written = useMemo(() => (streaming ? live_code(text) : null), [text, streaming]);
  const source = written ? empty_fence : normalize_math(text);
  const plugins = use_lazy_module(math, has_math(source));
  return (
    <LiveCodeContext value={written}>
      <ParsedMarkdown
        remarkPlugins={plugins?.remark_plugins ?? plain_plugins}
        rehypePlugins={plugins?.rehype_plugins ?? plain_rehype_plugins}
        components={components}
        urlTransform={url_transform}
      >
        {source}
      </ParsedMarkdown>
    </LiveCodeContext>
  );
});

type MarkdownProps = { text: string; className?: string; streaming?: boolean };

export const Markdown = memo(({ text, className, streaming = false }: MarkdownProps) => {
  const blocks = useMemo(() => split_blocks(text), [text]);
  return (
    <div className={class_names("markdown", className)}>
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} text={block} streaming={streaming && index === blocks.length - 1} />
      ))}
    </div>
  );
});
