import { expect, it } from "vitest";

import { getPageTextState } from "./pageTextState";

const page = {
  content: "readable",
  hasPicture: false,
  hasUnmappedFont: false,
  pageNumber: 1,
} as const;
const text = {
  hasRightToLeft: false,
  isGarbled: false,
  pageNumber: 1,
  status: "text",
  text: "words",
} as const;
const noText = { ...text, status: "none", text: "" } as const;

it.each([
  ["reading", {}, undefined],
  ["text", {}, text],
  ["text", { hasPicture: true }, text],
  ["doubtful", {}, { ...text, isGarbled: true }],
  ["doubtful", {}, { ...text, hasRightToLeft: true }],
  ["doubtful", { hasUnmappedFont: true }, text],
  ["incomplete", { content: "unreadable" }, text],
  ["incomplete", { content: "unreadable", hasPicture: true }, text],
  ["doubtful", { content: "unreadable" }, { ...text, isGarbled: true }],
  ["none", {}, noText],
  ["none", { content: "none" }, noText],
  ["picture", { hasPicture: true }, noText],
  ["unreadable", { content: "unreadable" }, noText],
  ["unreadable", { content: "unreadable", hasPicture: true }, noText],
  ["unreadable", {}, { ...noText, status: "failed" }],
] as const)("is %s with %j and %j", (state, changes, pageText) => {
  expect(getPageTextState({ ...page, ...changes }, pageText)).toBe(state);
});
