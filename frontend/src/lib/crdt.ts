export interface CRDTChar {
  id: string;         // Format: "userID:logicalClock"
  char: string;       // Character value (can support multi-byte characters/emojis)
  after_id: string;   // ID of the preceding character
  is_deleted: boolean; // Tombstone marker
}

export interface Op {
  id: string;
  doc_id: string;
  user_id: string;
  op_type: "insert" | "delete";
  char_id: string;
  char: string;
  after_id: string;
  is_deleted: boolean;
  vector_clock?: Record<string, number>;
  created_at?: string;
}

const MAX_PENDING_OPS = 10000;
const MAX_PENDING_DELETES = 10000;
const V2_PREFIX = "v2:";

function parseV2ID(id: string): { siteID: string; counter: number } | null {
  if (!id.startsWith(V2_PREFIX)) return null;
  const rest = id.slice(V2_PREFIX.length);
  const lastColon = rest.lastIndexOf(":");
  if (lastColon <= 0) return null;
  const counterStr = rest.slice(lastColon + 1);
  if (!/^\d+$/.test(counterStr)) return null;
  return {
    siteID: rest.slice(0, lastColon),
    counter: Number(counterStr),
  };
}

export function compareCharID(a: string, b: string): number {
  if (a === b) return 0;
  const pa = parseV2ID(a);
  const pb = parseV2ID(b);
  if (pa && pb) {
    if (pa.counter !== pb.counter) return pa.counter > pb.counter ? 1 : -1;
    if (pa.siteID !== pb.siteID) return pa.siteID > pb.siteID ? 1 : -1;
    return 0;
  }
  if (pa && !pb) return 1;
  if (!pa && pb) return -1;
  return a > b ? 1 : -1;
}

export function parseCharCounter(id: string): number {
  const v2 = parseV2ID(id);
  if (v2) return v2.counter;
  const lastColon = id.lastIndexOf(":");
  if (lastColon <= 0) return 0;
  const counterStr = id.slice(lastColon + 1);
  return /^\d+$/.test(counterStr) ? Number(counterStr) : 0;
}

export function maxCounterFromChars(chars: CRDTChar[]): number {
  let max = 0;
  for (const c of chars) {
    const n = parseCharCounter(c.id);
    if (n > max) max = n;
  }
  return max;
}

export function makeCharID(siteID: string, counter: number): string {
  return `${V2_PREFIX}${siteID}:${counter}`;
}

export class CRDTDoc {
  docID: string;
  chars: CRDTChar[];
  private pendingOps: Op[] = [];
  private pendingDeletes: Set<string> = new Set();

  constructor(docID: string, chars: CRDTChar[] = []) {
    this.docID = docID;
    this.chars = chars;
  }

  getActiveChars(): CRDTChar[] {
    return this.chars.filter(c => !c.is_deleted);
  }

  toText(): string {
    return this.chars
      .filter(c => !c.is_deleted)
      .map(c => c.char)
      .join("");
  }

  apply(op: Op) {
    if (op.op_type === "insert") {
      this.insert(op);
    } else if (op.op_type === "delete") {
      this.delete(op);
    }
  }

  insert(op: Op) {
    if (!this.insertSingle(op)) {
      if (!this.pendingOps.some(p => p.char_id === op.char_id)) {
        if (this.pendingOps.length >= MAX_PENDING_OPS) {
          this.pendingOps.shift();
        }
        this.pendingOps.push(op);
      }
      return;
    }
    this.drainPending();
  }

  private insertSingle(op: Op): boolean {
    // Avoid double-insertion
    if (this.chars.some(c => c.id === op.char_id)) {
      return true;
    }

    // 1. Locate the baseline position
    let insertIdx = -1;
    if (op.after_id) {
      insertIdx = this.chars.findIndex(c => c.id === op.after_id);
      if (insertIdx === -1) {
        return false;
      }
    }

    const isDeleted = this.pendingDeletes.has(op.char_id);
    if (isDeleted) {
      this.pendingDeletes.delete(op.char_id);
    }

    const newChar: CRDTChar = {
      id: op.char_id,
      char: op.char,
      after_id: op.after_id,
      is_deleted: isDeleted,
    };

    // 2. Resolve concurrent sibling inserts (RGA scan forward)
    let scanIdx = insertIdx + 1;
    const skipped: Record<string, boolean> = {};

    while (scanIdx < this.chars.length) {
      const curr = this.chars[scanIdx];
      const isSibling = curr.after_id === op.after_id;
      const isDescendant = skipped[curr.after_id];

      if (isSibling || isDescendant) {
        // Tie-break: v2 uses (counter, siteID) descending; legacy uses lexicographical descending
        if (isDescendant || compareCharID(curr.id, op.char_id) > 0) {
          skipped[curr.id] = true;
          scanIdx++;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    // 3. Insert character node at the resolved index
    this.chars.splice(scanIdx, 0, newChar);
    return true;
  }

  private drainPending() {
    while (this.pendingOps.length > 0) {
      let progressed = false;
      const remaining: Op[] = [];
      for (const op of this.pendingOps) {
        if (this.insertSingle(op)) {
          progressed = true;
        } else {
          remaining.push(op);
        }
      }
      this.pendingOps = remaining;
      if (!progressed) {
        break;
      }
    }
  }

  delete(op: Op) {
    const charNode = this.chars.find(c => c.id === op.char_id);
    if (charNode) {
      charNode.is_deleted = true;
      return;
    }
    if (!this.pendingDeletes.has(op.char_id) && this.pendingDeletes.size >= MAX_PENDING_DELETES) {
      throw new Error(`pending deletes buffer full (${MAX_PENDING_DELETES})`);
    }
    this.pendingDeletes.add(op.char_id);
  }
}

// Helper to generate a UUID v4
export function generateUUID(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// Generate insert operations for a position in the active CRDT sequence
export function generateInsertOps(
  doc: CRDTDoc,
  activeIndex: number,
  textToInsert: string,
  userID: string,
  nextClock: () => number
): Op[] {
  const activeChars = doc.getActiveChars();
  let afterID = "";
  if (activeIndex > 0 && activeChars[activeIndex - 1]) {
    afterID = activeChars[activeIndex - 1].id;
  }

  const normalized = textToInsert.replace(/&nbsp;/gi, "\u00A0");
  const runes = Array.from(normalized);
  const ops: Op[] = [];

  for (const r of runes) {
    const charID = `${userID}:${nextClock()}`;
    ops.push({
      id: generateUUID(),
      doc_id: doc.docID,
      user_id: userID,
      op_type: "insert",
      char_id: charID,
      char: r,
      after_id: afterID,
      is_deleted: false,
      created_at: new Date().toISOString()
    });
    afterID = charID;
  }

  return ops;
}

// Generate delete operations for a range of characters in the active CRDT sequence
export function generateDeleteOps(
  doc: CRDTDoc,
  activeIndex: number,
  lengthToDelete: number,
  userID: string
): Op[] {
  const activeChars = doc.getActiveChars();
  const deletedNodes = activeChars.slice(activeIndex, activeIndex + lengthToDelete);
  const ops: Op[] = [];

  for (const charNode of deletedNodes) {
    ops.push({
      id: generateUUID(),
      doc_id: doc.docID,
      user_id: userID,
      op_type: "delete",
      char_id: charNode.id,
      char: "",
      after_id: "",
      is_deleted: true,
      created_at: new Date().toISOString()
    });
  }

  return ops;
}

export interface ImageBlockData {
  type: "image";
  id?: string;
  src: string;
  caption: string;
  width?: number; // percentage 25..100
  align?: "left" | "center" | "right";
}

const IMAGE_BLOCK_REGEX = /<figure\b[^>]*data-crdt-block="image"[^>]*>[\s\S]*?<\/figure>/gi;

/**
 * Serializes an image block into a single atomic CRDT token.
 */
export function serializeImageBlock(block: ImageBlockData): string {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const width = Math.min(100, Math.max(25, block.width ?? 100));
  const align = block.align ?? "center";
  const idAttr = block.id ? ` data-image-id="${esc(block.id)}"` : "";
  const cap = esc(block.caption || "");
  const src = esc(block.src);
  return `<figure data-crdt-block="image"${idAttr} data-src="${src}" data-caption="${cap}" data-width="${width}" data-align="${align}" contenteditable="false" class="crdt-image-block crdt-align-${align}" style="width:${width}%"><img src="${src}" alt="${cap || "Document image"}" draggable="false" /><figcaption>${cap}</figcaption></figure>`;
}

/**
 * Tokenizes editor content so each image block is 1 atomic CRDT node (never split per character).
 */
export function tokenizeCRDTContent(text: string): string[] {
  if (!text.includes('data-crdt-block="image"')) {
    return Array.from(text);
  }
  const tokens: string[] = [];
  let lastIndex = 0;
  IMAGE_BLOCK_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IMAGE_BLOCK_REGEX.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(...Array.from(text.slice(lastIndex, match.index)));
    }
    tokens.push(match[0]);
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    tokens.push(...Array.from(text.slice(lastIndex)));
  }
  return tokens;
}

// Optimized diffing algorithm for instant responsive typing + atomic block nodes
export function diffAndGenerateOps(
  oldDoc: CRDTDoc,
  oldText: string,
  newText: string,
  userID: string,
  nextClock: () => number,
  siteID: string = userID
): Op[] {
  const normalizedOld = oldText.includes("&nbsp;") ? oldText.replace(/&nbsp;/gi, "\u00A0") : oldText;
  const normalizedNew = newText.includes("&nbsp;") ? newText.replace(/&nbsp;/gi, "\u00A0") : newText;

  // Atomic block path when either side contains an image block
  if (normalizedOld.includes('data-crdt-block="image"') || normalizedNew.includes('data-crdt-block="image"')) {
    const activeChars = oldDoc.getActiveChars();
    const oldTokens = activeChars.map((c) => c.char);
    const newTokens = tokenizeCRDTContent(normalizedNew);

    let prefixLen = 0;
    while (prefixLen < oldTokens.length && prefixLen < newTokens.length && oldTokens[prefixLen] === newTokens[prefixLen]) {
      prefixLen++;
    }

    let suffixLen = 0;
    while (
      suffixLen < oldTokens.length - prefixLen &&
      suffixLen < newTokens.length - prefixLen &&
      oldTokens[oldTokens.length - 1 - suffixLen] === newTokens[newTokens.length - 1 - suffixLen]
    ) {
      suffixLen++;
    }

    const deletedCount = oldTokens.length - prefixLen - suffixLen;
    const insertedTokens = newTokens.slice(prefixLen, newTokens.length - suffixLen);
    const ops: Op[] = [];
    const nowIso = new Date().toISOString();

    if (deletedCount > 0) {
      const deletedNodes = activeChars.slice(prefixLen, prefixLen + deletedCount);
      for (const node of deletedNodes) {
        ops.push({
          id: generateUUID(),
          doc_id: oldDoc.docID,
          user_id: userID,
          op_type: "delete",
          char_id: node.id,
          char: "",
          after_id: "",
          is_deleted: true,
          created_at: nowIso,
        });
      }
    }

    if (insertedTokens.length > 0) {
      let afterID = prefixLen > 0 && activeChars[prefixLen - 1] ? activeChars[prefixLen - 1].id : "";
      for (const tok of insertedTokens) {
        const charID = makeCharID(siteID, nextClock());
        ops.push({
          id: generateUUID(),
          doc_id: oldDoc.docID,
          user_id: userID,
          op_type: "insert",
          char_id: charID,
          char: tok,
          after_id: afterID,
          is_deleted: false,
          created_at: nowIso,
        });
        afterID = charID;
      }
    }

    return ops;
  }

  const oldRunes = Array.from(normalizedOld);
  const newRunes = Array.from(normalizedNew);
  const oldLen = oldRunes.length;
  const newLen = newRunes.length;

  // Find common prefix length using Unicode code point comparisons
  let prefixLen = 0;
  while (
    prefixLen < oldLen &&
    prefixLen < newLen &&
    oldRunes[prefixLen] === newRunes[prefixLen]
  ) {
    prefixLen++;
  }

  // Find common suffix length
  let suffixLen = 0;
  while (
    suffixLen < oldLen - prefixLen &&
    suffixLen < newLen - prefixLen &&
    oldRunes[oldLen - 1 - suffixLen] === newRunes[newLen - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const deletedCount = oldLen - prefixLen - suffixLen;
  const insertedRunes = newRunes.slice(prefixLen, newLen - suffixLen);

  const ops: Op[] = [];
  const activeChars = oldDoc.getActiveChars();

  // 1. Delete Operations
  if (deletedCount > 0) {
    const deletedNodes = activeChars.slice(prefixLen, prefixLen + deletedCount);
    const nowIso = new Date().toISOString();
    for (let i = 0; i < deletedNodes.length; i++) {
      ops.push({
        id: generateUUID(),
        doc_id: oldDoc.docID,
        user_id: userID,
        op_type: "delete",
        char_id: deletedNodes[i].id,
        char: "",
        after_id: "",
        is_deleted: true,
        created_at: nowIso
      });
    }
  }

  // 2. Insert Operations
  if (insertedRunes.length > 0) {
    let afterID = "";
    if (prefixLen > 0 && activeChars[prefixLen - 1]) {
      afterID = activeChars[prefixLen - 1].id;
    }

    const nowIso = new Date().toISOString();
    for (let i = 0; i < insertedRunes.length; i++) {
      const r = insertedRunes[i];
      const charID = makeCharID(siteID, nextClock());
      ops.push({
        id: generateUUID(),
        doc_id: oldDoc.docID,
        user_id: userID,
        op_type: "insert",
        char_id: charID,
        char: r,
        after_id: afterID,
        is_deleted: false,
        created_at: nowIso
      });
      afterID = charID;
    }
  }

  return ops;
}
