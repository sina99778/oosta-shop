/* eslint-disable @next/next/no-img-element */
// Minimal, dependency-free, XSS-safe Markdown renderer. Supports headings
// (# … ####), unordered (- / *) and ordered (1.) lists, blockquotes (>),
// horizontal rules (---), bold (**x**), italic (*x*), inline code (`x`),
// links ([t](url)), images (![alt](url)), and video embeds (`!video <url>` —
// YouTube / Aparat / .mp4). All text is rendered as React nodes; only
// http(s)/root-relative URLs are accepted, so no HTML injection is possible.

import type { ReactNode } from "react";
import Link from "next/link";
import { safeReturnPath } from "@/lib/navigation";

function safeUrl(url: string): string | null {
  if (/^https?:\/\//i.test(url)) return URL.canParse(url) ? url : null;
  const path = safeReturnPath(url, "");
  return path && !path.startsWith("//") ? path : null;
}

function markdownLink(href: string, label: string, key: string) {
  const className = "text-primary hover:underline";
  return href.startsWith("/") ? (
    <Link href={href} key={key} prefetch={false} className={className}>
      {label}
    </Link>
  ) : (
    <a href={href} key={key} target="_blank" rel="noopener noreferrer" className={className}>
      {label}
    </a>
  );
}

const INLINE_SPLIT =
  /(!\[[^\]]*\]\([^)]+\)|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;

function inline(text: string, keyPrefix: string, preview: boolean): ReactNode[] {
  // Split on ![image](url), [link](url), **bold**, *italic*, `code`
  return text.split(INLINE_SPLIT).map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={key} className="rounded bg-surface px-1.5 py-0.5 font-mono text-[0.9em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    const img = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    const imageUrl = img && safeUrl(img[2]);
    if (img && imageUrl) {
      if (preview && !/^\/(?:api\/)?blog-media\/[a-z0-9-]+$/i.test(imageUrl)) {
        return <span key={key}>{img[1] || img[2]}</span>;
      }
      return (
        <img
          key={key}
          src={imageUrl}
          alt={img[1]}
          loading="lazy"
          decoding="async"
          className="my-3 inline-block max-h-[28rem] rounded-xl border border-border"
        />
      );
    }
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    const href = link && safeUrl(link[2]);
    if (link && href) {
      if (preview)
        return (
          <span key={key} className="text-primary">
            {link[1]}
          </span>
        );
      return markdownLink(href, link[1], key);
    }
    return part;
  });
}

function youtubeId(url: string): string | null {
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}
function aparatHash(url: string): string | null {
  const m = url.match(/aparat\.com\/v\/([A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

function videoEmbed(value: string, key: string): ReactNode {
  const url = safeUrl(value);
  if (!url) return null;
  const yt = youtubeId(url);
  const ap = aparatHash(url);
  if (yt || ap) {
    const src = yt
      ? `https://www.youtube.com/embed/${yt}`
      : `https://www.aparat.com/video/video/embed/videohash/${ap}/vt/frame`;
    return (
      <div key={key} className="my-4 aspect-video overflow-hidden rounded-xl border border-border">
        <iframe
          src={src}
          title="video"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          className="h-full w-full"
        />
      </div>
    );
  }
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) {
    return (
      <video key={key} controls className="my-4 w-full rounded-xl border border-border">
        <source src={url} />
      </video>
    );
  }
  return markdownLink(url, value, key);
}

// Longest prefix first so "### " is not swallowed by "## ".
const HEADINGS: Array<{ prefix: string; cls: string; tag: "h3" | "h4" | "h5" | "h6" }> = [
  { prefix: "#### ", cls: "mt-3 mb-1 text-base font-semibold", tag: "h6" },
  { prefix: "### ", cls: "mt-4 mb-1 text-base font-bold", tag: "h5" },
  { prefix: "## ", cls: "mt-4 mb-1 text-lg font-semibold", tag: "h4" },
  { prefix: "# ", cls: "mt-4 mb-1 text-xl font-bold", tag: "h3" },
];

/** Anchor id for the n-th (1-based) top-level "## " section of an article. */
export const sectionId = (n: number) => `section-${n}`;

/** Table of contents for an article: its "## " sections, in order, as plain text. */
export function markdownOutline(text: string): { id: string; title: string }[] {
  const headings: string[] = [];
  let inCode = false;
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) {
      inCode = !inCode;
      continue;
    }
    if (!inCode && line.startsWith("## ") && !line.startsWith("### ")) {
      headings.push(line);
    }
  }
  return headings
    .map((line, index) => ({
      id: sectionId(index + 1),
      title: line
        .slice(3)
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[*_`]/g, "")
        .trim(),
    }))
    .filter((item) => item.title);
}

function splitTableRow(line: string): string[] {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function isTableRow(line: string): boolean {
  return line.startsWith("|") && line.endsWith("|") && line.length > 2;
}

function isTableSeparator(line: string): boolean {
  return isTableRow(line) && splitTableRow(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

export function Markdown({
  text,
  className,
  preview = false,
  headingOffset = 2,
}: {
  text: string;
  className?: string;
  preview?: boolean;
  headingOffset?: 0 | 2;
}) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let listType: "ul" | "ol" = "ul";
  let tableRows: string[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];
  let sections = 0;

  const flushCodeBlock = () => {
    if (!inCodeBlock && codeLines.length === 0) return;
    const content = codeLines.join("\n");
    codeLines = [];
    inCodeBlock = false;
    blocks.push(
      <pre
        key={`code-${blocks.length}`}
        dir="ltr"
        className="my-4 overflow-x-auto rounded-xl border border-border bg-surface p-4 text-start font-mono text-xs leading-6 text-foreground"
      >
        <code>{content}</code>
      </pre>,
    );
  };

  const flushList = () => {
    if (list.length === 0) return;
    const items = [...list];
    const Tag = listType;
    blocks.push(
      <Tag
        key={`${listType}-${blocks.length}`}
        className={`my-2 space-y-1 ps-5 ${listType === "ul" ? "list-disc" : "list-decimal"}`}
      >
        {items.map((it, i) => (
          <li key={i}>{inline(it, `li-${blocks.length}-${i}`, preview)}</li>
        ))}
      </Tag>,
    );
    list = [];
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const rows = [...tableRows];
    tableRows = [];
    if (rows.length >= 2 && isTableSeparator(rows[1])) {
      const head = splitTableRow(rows[0]);
      const body = rows.slice(2).map(splitTableRow);
      const tableIndex = blocks.length;
      blocks.push(
        <div
          key={`tbl-${tableIndex}`}
          className="my-5 overflow-x-auto rounded-xl border border-border"
        >
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <thead className="bg-surface/80 text-foreground">
              <tr>
                {head.map((cell, ci) => (
                  <th
                    key={ci}
                    className="border-b border-border px-3.5 py-2.5 text-start font-semibold whitespace-nowrap [overflow-wrap:normal]"
                  >
                    {inline(cell, `th-${tableIndex}-${ci}`, preview)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {body.map((row, ri) => (
                <tr key={ri}>
                  {head.map((_, ci) => (
                    <td
                      key={ci}
                      className={`px-3.5 py-2.5 text-start align-top leading-6 [overflow-wrap:normal] ${
                        ci === 0 ? "whitespace-nowrap" : "min-w-[8rem]"
                      }`}
                    >
                      {inline(row[ci] ?? "", `td-${tableIndex}-${ri}-${ci}`, preview)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      return;
    }
    for (const [ri, rowLine] of rows.entries()) {
      blocks.push(
        <p key={`tp-${blocks.length}-${ri}`} className="my-2 leading-relaxed">
          {inline(rowLine, `tp-${blocks.length}-${ri}`, preview)}
        </p>,
      );
    }
  };

  lines.forEach((raw, idx) => {
    const line = raw.trim();

    if (line.startsWith("```")) {
      flushList();
      flushTable();
      if (inCodeBlock) {
        flushCodeBlock();
      } else {
        inCodeBlock = true;
      }
      return;
    }
    if (inCodeBlock) {
      codeLines.push(raw);
      return;
    }

    if (isTableRow(line)) {
      flushList();
      tableRows.push(line);
      return;
    }
    flushTable();

    const video = line.match(/^!video\s+(\S+)$/i);
    if (video) {
      flushList();
      blocks.push(
        preview ? (
          <p key={`v-${idx}`} dir="ltr">
            {video[1]}
          </p>
        ) : (
          videoEmbed(video[1], `v-${idx}`)
        ),
      );
      return;
    }

    // Unordered (- / *) and ordered (1. / 1)) list items accumulate; a type
    // change flushes the previous list.
    if (/^\s*[-*]\s+/.test(raw)) {
      if (listType !== "ul") flushList();
      listType = "ul";
      list.push(raw.replace(/^\s*[-*]\s+/, ""));
      return;
    }
    if (/^\s*\d+[.)]\s+/.test(raw)) {
      if (listType !== "ol") flushList();
      listType = "ol";
      list.push(raw.replace(/^\s*\d+[.)]\s+/, ""));
      return;
    }
    flushList();

    if (/^([-*_])\1{2,}$/.test(line)) {
      blocks.push(<hr key={`hr-${idx}`} className="my-5 border-border" />);
      return;
    }
    if (line.startsWith("> ")) {
      blocks.push(
        <blockquote key={`q-${idx}`} className="my-3 border-s-2 border-primary/60 ps-4 text-muted">
          {inline(line.slice(2), `q-${idx}`, preview)}
        </blockquote>,
      );
      return;
    }
    const heading = HEADINGS.find((h) => line.startsWith(h.prefix));
    if (heading) {
      const Tag =
        headingOffset === 0
          ? (`h${Math.max(2, heading.prefix.trim().length)}` as "h2" | "h3" | "h4" | "h5" | "h6")
          : heading.tag;
      // Article sections get ids so the table of contents can link to them.
      const id =
        headingOffset === 0 && heading.prefix === "## " && !preview
          ? sectionId(++sections)
          : undefined;
      blocks.push(
        <Tag key={`h-${idx}`} id={id} className={heading.cls}>
          {inline(line.slice(heading.prefix.length), `h-${idx}`, preview)}
        </Tag>,
      );
      return;
    }
    if (line === "") return; // spacing handled by block margins

    blocks.push(
      <p key={`p-${idx}`} className="my-2 leading-relaxed">
        {inline(line, `p-${idx}`, preview)}
      </p>,
    );
  });
  flushCodeBlock();
  flushList();
  flushTable();

  return <div className={className}>{blocks}</div>;
}
