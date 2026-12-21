/**
 * Converts editor HTML content into clean Markdown and triggers a .md file download.
 */
export function exportDocumentAsMarkdown(title: string, html: string) {
  if (typeof window === "undefined") return;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html || "", "text/html");

  const serializeNode = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent || "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const children = Array.from(el.childNodes).map(serializeNode).join("");

    switch (tag) {
      case "h1":
        return `# ${children.trim()}\n\n`;
      case "h2":
        return `## ${children.trim()}\n\n`;
      case "h3":
        return `### ${children.trim()}\n\n`;
      case "p":
        return `${children.trim()}\n\n`;
      case "br":
        return "\n";
      case "strong":
      case "b":
        return `**${children}**`;
      case "em":
      case "i":
        return `*${children}*`;
      case "u":
        return `<u>${children}</u>`;
      case "code":
        return el.parentElement?.tagName.toLowerCase() === "pre" ? children : `\`${children}\``;
      case "pre":
        return `\`\`\`\n${children.trim()}\n\`\`\`\n\n`;
      case "blockquote":
        return `> ${children.trim().replace(/\n/g, "\n> ")}\n\n`;
      case "hr":
        return `---\n\n`;
      case "ul":
        return `${children}\n`;
      case "ol":
        return `${children}\n`;
      case "li": {
        const parentTag = el.parentElement?.tagName.toLowerCase();
        if (parentTag === "ol") {
          const idx = Array.from(el.parentElement!.children).indexOf(el) + 1;
          return `${idx}. ${children.trim()}\n`;
        }
        return `- ${children.trim()}\n`;
      }
      case "figure": {
        const src = el.getAttribute("data-src") || el.querySelector("img")?.getAttribute("src") || "";
        const cap = el.getAttribute("data-caption") || el.querySelector("figcaption")?.textContent || "";
        return `![${cap}](${src})\n\n`;
      }
      case "div": {
        if (el.classList.contains("crdt-checklist")) {
          const checked = (el.querySelector('input[type="checkbox"]') as HTMLInputElement | null)?.checked;
          const labelText = el.textContent?.trim() || "";
          return `- [${checked ? "x" : " "}] ${labelText}\n`;
        }
        return `${children}\n`;
      }
      case "table": {
        const rows = Array.from(el.querySelectorAll("tr"));
        if (rows.length === 0) return "";
        const mdRows = rows.map((tr) => {
          const cells = Array.from(tr.querySelectorAll("th, td")).map((c) => (c.textContent || "").trim());
          return `| ${cells.join(" | ")} |`;
        });
        if (mdRows.length >= 1) {
          const colCount = rows[0].querySelectorAll("th, td").length;
          mdRows.splice(1, 0, `| ${Array(colCount).fill("---").join(" | ")} |`);
        }
        return `${mdRows.join("\n")}\n\n`;
      }
      default:
        return children;
    }
  };

  const bodyMd = Array.from(doc.body.childNodes).map(serializeNode).join("").replace(/\n{3,}/g, "\n\n").trim();
  const fullMd = `# ${title || "Untitled Document"}\n\n${bodyMd}\n`;

  const blob = new Blob([fullMd], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${(title || "document").replace(/[^a-z0-9-_]+/gi, "-").toLowerCase()}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Triggers the browser's print-to-PDF dialog using the @media print stylesheet.
 */
export function exportDocumentAsPDF() {
  if (typeof window !== "undefined") {
    window.print();
  }
}
