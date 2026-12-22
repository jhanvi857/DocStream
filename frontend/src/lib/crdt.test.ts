import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CRDTDoc,
  diffAndGenerateOps,
  maxCounterFromChars,
  parseCharCounter,
// @ts-expect-error Node --experimental-strip-types requires explicit .ts extension
} from "./crdt.ts";

describe("CRDT v2 ordering and diffing", () => {
  it("1. digit boundary: v2:u:10 ranks above v2:u:9 (ab -> aXb)", () => {
    const doc = new CRDTDoc("d1");
    let clock = 7;
    const ops1 = diffAndGenerateOps(doc, "", "ab", "u", () => ++clock, "u");
    for (const op of ops1) doc.apply(op);

    const ops2 = diffAndGenerateOps(doc, "ab", "aXb", "u", () => ++clock, "u");
    for (const op of ops2) doc.apply(op);

    assert.equal(doc.toText(), "aXb");
  });

  it("2. two users across digit boundary converge regardless of arrival order", () => {
    const root = {
      id: "0",
      doc_id: "d2",
      user_id: "u1",
      op_type: "insert" as const,
      char_id: "v2:u1:1",
      char: "a",
      after_id: "",
      is_deleted: false,
    };
    const opU1 = {
      id: "1",
      doc_id: "d2",
      user_id: "u1",
      op_type: "insert" as const,
      char_id: "v2:u1:9",
      char: "b",
      after_id: "v2:u1:1",
      is_deleted: false,
    };
    const opU2 = {
      id: "2",
      doc_id: "d2",
      user_id: "u2",
      op_type: "insert" as const,
      char_id: "v2:u2:10",
      char: "X",
      after_id: "v2:u1:1",
      is_deleted: false,
    };

    const docA = new CRDTDoc("d2");
    docA.apply(root);
    docA.apply(opU1);
    docA.apply(opU2);

    const docB = new CRDTDoc("d2");
    docB.apply(root);
    docB.apply(opU2);
    docB.apply(opU1);

    assert.equal(docA.toText(), "aXb");
    assert.equal(docB.toText(), "aXb");
  });

  it("3. emoji diff uses code points (😀abc -> 😀aXbc)", () => {
    const doc = new CRDTDoc("d3");
    let clock = 0;
    const ops1 = diffAndGenerateOps(doc, "", "😀abc", "u", () => ++clock, "tab1");
    for (const op of ops1) doc.apply(op);

    const ops2 = diffAndGenerateOps(doc, "😀abc", "😀aXbc", "u", () => ++clock, "tab1");
    for (const op of ops2) doc.apply(op);

    assert.equal(doc.toText(), "😀aXbc");
  });

  it("4. two tabs of the same user with distinct siteIDs do not drop inserts", () => {
    const tab1 = new CRDTDoc("d4");
    const tab2 = new CRDTDoc("d4");
    let clock1 = maxCounterFromChars(tab1.chars);
    let clock2 = maxCounterFromChars(tab2.chars);

    const ops1 = diffAndGenerateOps(tab1, "", "A", "u1", () => ++clock1, "tab1");
    const ops2 = diffAndGenerateOps(tab2, "", "B", "u1", () => ++clock2, "tab2");

    for (const op of [...ops1, ...ops2]) {
      tab1.apply(op);
      clock1 = Math.max(clock1, parseCharCounter(op.char_id));
    }
    for (const op of [...ops2, ...ops1]) {
      tab2.apply(op);
      clock2 = Math.max(clock2, parseCharCounter(op.char_id));
    }

    assert.equal(tab1.toText(), "BA");
    assert.equal(tab2.toText(), "BA");
  });
});
