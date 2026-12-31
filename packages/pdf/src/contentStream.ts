import { findInlineImageEnd, readInlineImage } from "./inlineImage";

/** The operators that take a resource, such as a picture or a font, by name. */
const namingOperators = [
  "BDC",
  "DP",
  "Do",
  "SC",
  "SCN",
  "Tf",
  "gs",
  "sc",
  "scn",
  "sh",
] as const;

export type NamingOperator = (typeof namingOperators)[number];

/** How a pattern is selected. Viewers agree only if this suits the pattern. */
export type PatternColor = Readonly<{
  /** The name of the color space set before, without the slash. */
  colorSpace: string;
  /** How many numbers precede the name of the pattern. */
  componentCount: number;
}>;

/** A place in content that names a resource. */
export type NamedUse = Readonly<{
  operator: NamingOperator;
  /** As it is written, without the slash. */
  name: string;
  /** Every certain use of a pattern has it. Whether it suits the pattern is open. */
  color?: PatternColor;
  /**
   * Whether all viewers take this as a use. They differ if content is invalid, or if
   * it has a picture whose end is unclear.
   */
  isCertain: boolean;
}>;

/** What precedes an operator, as it is written. */
type Operand = string;

/** The operators that take no operands, one, two, and so on. */
const operatorsByOperandCount = [
  "b B b* B* BI BT BX EMC ET EX f F f* h n q Q s S T* W W*",
  "BMC CS cs Do g G gs i j J M MP ri sh Tc Tj TJ TL Tr Ts Tw Tz w '",
  "BDC d d0 DP l m Td TD Tf",
  'rg RG "',
  "k K re v y",
  "",
  "c cm d1 Tm",
].map((names) => names.split(" "));
const operandCounts: ReadonlyMap<string, number> = new Map(
  operatorsByOperandCount.flatMap((names, count) =>
    names.map((name) => [name, count] as const),
  ),
);
/** With more in front of an operator, PDF.js stops, and Poppler ignores some of it. */
const maxOperandCount = 33;
const operators: ReadonlySet<string> = new Set([
  ...operandCounts.keys(),
  // A color can have any number of components.
  ...["SC", "SCN", "sc", "scn"],
]);
/** Which colors an operator changes, by the operators that select a pattern as one. */
const changedColors = new Map<string, readonly string[]>([
  ...["CS", "G", "K", "RG", "SC", "SCN"].map(
    (word) => [word, ["SCN"]] as const,
  ),
  ...["cs", "g", "k", "rg", "sc", "scn"].map(
    (word) => [word, ["scn"]] as const,
  ),
  // This brings back the colors that were set before "q".
  ["Q", ["SCN", "scn"]],
]);
/** Only MuPDF takes a pattern from "SC" and "sc", which are for other colors. */
const patternOperator = /^scn?$/i;

const space = String.raw`\0\t\n\f\r `;
const delimiter = String.raw`()<>[\]{}/%`;
const isSpace = new RegExp(`[${space}]`);
const spaces = new RegExp(`[${space}]+`, "y");
const comment = /%[^\r\n]*/y;
const hexText = /<[^<>]*>/y;
const regularText = new RegExp(`[^${space}${delimiter}]*`, "y");
/** In text, only these matter: a character after a backslash, and parentheses. */
const textPart = /\\[^]|[()]/g;
const number = /^[-+]?(\d+\.?\d*|\.\d+)$/;
/** A name that is written without codes. */
const plainName = /^\/[!-"$-~]+$/;
/**
 * Some software writes numbers such as "--5", "5-3", or "1e-5", which viewers read in
 * different ways, or not at all.
 */
const invalidNumber =
  /^(?:--?|\+)?(?:\d[-\d]*\.?[-\d]*|\.\d[-\d]*)(?:e[-+]?\d+)?$/i;

/** Content that cannot be divided into commands in a way all viewers agree on. */
class UnreadableContentError extends Error {}

/**
 * Finds out where the content of a page or drawing names a resource. The result is
 * `undefined` if that is impossible to tell.
 *
 * Whoever uses this relies on two things, also for invalid content: the result has
 * every use that any viewer finds, and a use is certain only if all viewers find it. This
 * was compared with PDFium, Poppler, MuPDF, and PDF.js for the content that the tests
 * describe. For a pattern, it also depends on the pattern and its color space, which are
 * not known here.
 *
 * This reads all content from the start by the lexical rules of PDF (ISO 32000-2,
 * 7.2 and 7.8.2), because "/D Do" is a command only between other commands. In a text,
 * a comment, or the data of a picture, it means nothing. Neither PDF library helps:
 * PDF.js does not export its lexer, and pdf-lib's parser reads objects, not commands.
 *
 * The content of a page can be in several streams, which belong together. Viewers put
 * a line break, a space, or nothing between them. This makes no difference between
 * commands, but it does if a stream ends in the middle of something.
 */
export function findNamedUses(
  streams: readonly string[],
): readonly NamedUse[] | undefined {
  const continued = streams.slice(0, -1);

  // Within a text, a backslash applies to what follows it, which differs. After a
  // slash alone, Poppler ignores all other streams.
  if (continued.some((stream) => /[\\/]$/.test(stream))) {
    return undefined;
  }

  // Only a line break ends a comment. If there is none, some viewers go on with it in
  // the next stream.
  const separators = continued.some(endsWithComment) ? ["\n", " "] : ["\n"];

  try {
    return combineReadings(
      separators.map((separator) =>
        new ContentReader(streams, separator).findNamedUses(),
      ),
    );
  } catch (error) {
    if (error instanceof UnreadableContentError) {
      return undefined;
    }

    throw error;
  }
}

/** Whether the last line has a comment, or what looks like one. */
function endsWithComment(stream: string): boolean {
  const lineStart =
    Math.max(stream.lastIndexOf("\n"), stream.lastIndexOf("\r")) + 1;

  return stream.includes("%", lineStart);
}

/** Different ways to read content. What is certain in only some of them is not. */
function combineReadings(
  readings: readonly (readonly NamedUse[])[],
): readonly NamedUse[] {
  if (readings.length === 1) {
    return readings[0];
  }

  const describe = ({ color, name, operator }: NamedUse) =>
    [operator, name, color?.colorSpace, color?.componentCount].join(" ");
  const certainUses = readings.map(
    (uses) => new Set(uses.filter(({ isCertain }) => isCertain).map(describe)),
  );

  return readings.flat().map((use) => ({
    ...use,
    isCertain:
      use.isCertain && certainUses.every((uses) => uses.has(describe(use))),
  }));
}

class ContentReader {
  private readonly content: string;
  /** Where one stream ends and the next one starts, for those not reached yet. */
  private readonly divisions: number[];
  /** The last of those reached that is within something, not between commands. */
  private lastInnerDivision = -1;
  private position = 0;
  private readonly uses: NamedUse[] = [];
  /** What precedes the next operator. */
  private operands: Operand[] = [];
  /**
   * Names that no operator has taken for certain. PDF.js keeps what an operator does
   * not take, and gives it to a later one that has too little in front of it.
   */
  private readonly leftoverNames = new Set<Operand>();
  /** The color spaces that are set for certain, by the operator for patterns. */
  private readonly colorSpaces = new Map<string, string>();
  /** The arrays and dictionaries that have been opened, and how they end. */
  private readonly openings: Readonly<{ closing: string; start: number }>[] =
    [];
  private isInImage = false;
  /** The data of the first inline image whose end is unclear, and all images since. */
  private unclearImages: Readonly<{ count: number; start: number }> | undefined;
  /** Whether some viewers have stopped, or might be at another place by now. */
  private isDoubtful = false;

  constructor(streams: readonly string[], separator: string) {
    let end = -1;

    this.content = streams.join(separator);
    this.divisions = streams
      .slice(0, -1)
      .map((stream) => (end += stream.length + 1));
  }

  findNamedUses(): readonly NamedUse[] {
    while (this.position < this.content.length) {
      const start = this.position;

      this.readNext();
      this.passDivisions(start);
    }

    if (this.openings.length > 0 || this.isInImage) {
      throw new UnreadableContentError();
    }

    this.assertAllContentRead();

    return this.uses;
  }

  private readNext(): void {
    switch (this.content[this.position]) {
      case "\0":
      case "\t":
      case "\n":
      case "\f":
      case "\r":
      case " ":
        this.take(spaces);
        break;
      case "%":
        this.take(comment);
        break;
      case "(":
        this.readText();
        break;
      case "/":
        this.position += 1;
        this.addOperand(`/${this.take(regularText)}`);
        break;
      case "[":
        this.open("[", "]");
        break;
      case "<":
        if (this.content.startsWith("<<", this.position)) {
          this.open("<<", ">>");
        } else {
          this.addOperand(this.take(hexText));
        }
        break;
      case "]":
      case ">":
        this.close();
        break;
      case ")":
      case "{":
      case "}":
        throw new UnreadableContentError();
      default:
        this.readWord(this.take(regularText));
    }
  }

  private passDivisions(start: number): void {
    while (this.divisions[0] < this.position) {
      const division = this.divisions.shift() ?? 0;
      const isBetweenCommands =
        this.openings.length === 0 &&
        !this.isInImage &&
        isSpace.test(this.content[start]);

      if (!isBetweenCommands) {
        this.lastInnerDivision = division;
      }
    }
  }

  private take(pattern: RegExp): string {
    pattern.lastIndex = this.position;

    const text = pattern.exec(this.content)?.[0];

    if (text === undefined) {
      throw new UnreadableContentError();
    }

    this.position += text.length;

    return text;
  }

  /** Text can contain parentheses, if they are in pairs or after a backslash. */
  private readText(): void {
    const start = this.position;
    let depth = 0;

    textPart.lastIndex = this.position;

    do {
      const part = textPart.exec(this.content)?.[0];

      if (part === undefined) {
        throw new UnreadableContentError();
      }

      depth += part === "(" ? 1 : part === ")" ? -1 : 0;
    } while (depth > 0);

    this.position = textPart.lastIndex;
    this.addOperand(this.content.slice(start, this.position));
  }

  private open(opening: string, closing: string): void {
    this.openings.push({ closing, start: this.position });
    this.position += opening.length;
  }

  private close(): void {
    const opening = this.openings.pop();

    if (
      opening === undefined ||
      !this.content.startsWith(opening.closing, this.position)
    ) {
      throw new UnreadableContentError();
    }

    this.position += opening.closing.length;
    this.addOperand(this.content.slice(opening.start, this.position));
  }

  /** What is inside an array or a dictionary is part of that operand. */
  private addOperand(operand: Operand): void {
    if (this.openings.length === 0) {
      this.operands.push(operand);
      this.isDoubtful ||= this.operands.length > maxOperandCount;
    }
  }

  private readWord(word: string): void {
    if (number.test(word) || ["true", "false", "null"].includes(word)) {
      this.addOperand(word);
    } else if (this.openings.length > 0) {
      if (!invalidNumber.test(word)) {
        throw new UnreadableContentError();
      }
    } else if (this.isInImage) {
      this.skipImage(word);
    } else if (word === "BI") {
      this.keepOperands();
      this.isInImage = true;
    } else if (operators.has(word)) {
      this.readOperator(word);
    } else if (invalidNumber.test(word)) {
      // For some viewers it is an operand, and for others an unknown word.
      this.isDoubtful = true;
      this.addOperand(word);
    } else {
      this.readUnknownWord(word);
    }
  }

  private readOperator(word: string): void {
    // Poppler shows nothing after an operator that lacks an operand.
    this.isDoubtful ||= this.operands.length < (operandCounts.get(word) ?? 0);

    this.followColorSpace(word);

    const operator = namingOperators.find((item) => item === word);

    // PDFium takes a text as the name.
    if (
      operator !== undefined &&
      this.operands.slice(operator === "Tf" ? 0 : -1).some(isText)
    ) {
      throw new UnreadableContentError();
    }

    if (
      operator !== undefined &&
      hasExpectedOperands(operator, this.operands)
    ) {
      // Before a property list there can be another name, which is only a tag.
      const [operand] = this.operands.slice(operator === "Tf" ? 0 : -1);
      const colorSpace = this.colorSpaces.get(operator);

      if (colorSpace !== undefined) {
        const componentCount = this.operands.length - 1;

        this.addUses(operator, [operand], true, { colorSpace, componentCount });
      } else {
        this.addUses(operator, [operand], !patternOperator.test(operator));
      }

      this.operands = [];

      return;
    }

    this.keepOperands();

    if (operator !== undefined) {
      this.addUses(operator, this.leftoverNames, false);
    }
  }

  /**
   * Without a color space for patterns, only some viewers show a pattern. The color space
   * is known until any other color is set, and no attempt is made to go back to one.
   */
  private followColorSpace(word: string): void {
    if (/^scn$/i.test(word) && this.operands.some(isName)) {
      return;
    }

    for (const select of changedColors.get(word) ?? []) {
      this.colorSpaces.delete(select);

      if (
        /^cs$/i.test(word) &&
        this.operands.length === 1 &&
        plainName.test(this.operands[0])
      ) {
        this.colorSpaces.set(select, this.operands[0].slice(1));
      }
    }
  }

  /**
   * Most viewers ignore an unknown word. PDF.js divides it if it starts with an
   * operator, as in "DoQ".
   */
  private readUnknownWord(word: string): void {
    // Part of an inline image, not a command at all, or what could be a number without
    // digits, at which PDF.js can stop.
    if (/BI|ID|EI|[^!-~]|[-+.]/.test(word)) {
      throw new UnreadableContentError();
    }

    // Some viewers divide "5g" into a number and an operator.
    this.isDoubtful ||= /^\d/.test(word);
    this.colorSpaces.clear();
    this.keepOperands();
    namingOperators
      .filter((operator) => word.includes(operator))
      .forEach((operator) => this.addUses(operator, this.leftoverNames, false));
  }

  private keepOperands(): void {
    this.operands
      .filter(isName)
      .forEach((name) => this.leftoverNames.add(name));
    this.operands = [];
  }

  private addUses(
    operator: NamingOperator,
    operands: Iterable<Operand | undefined>,
    isCertain: boolean,
    color?: PatternColor,
  ): void {
    for (const operand of operands) {
      if (operand !== undefined && isName(operand)) {
        this.uses.push({
          ...(color && { color }),
          isCertain: isCertain && !this.isDoubtful,
          name: operand.slice(1),
          operator,
        });
      }
    }
  }

  /** The entries of an inline image are over. Its data can be any bytes. */
  private skipImage(word: string): void {
    const image = word === "ID" ? readInlineImage(this.operands) : undefined;

    if (image === undefined) {
      throw new UnreadableContentError();
    }

    const end =
      this.unclearImages === undefined
        ? findInlineImageEnd(this.content, this.position, image)
        : undefined;

    if (end === undefined || !this.isEndForAll(end)) {
      this.skipUnclearImage();
    } else {
      this.position = end;
    }

    // Viewers differ in what they put between the streams, and so in the data.
    if (this.divisions[0] < this.position) {
      throw new UnreadableContentError();
    }

    this.isInImage = false;
    this.operands = [];
  }

  /**
   * After an image with an unclear end, any viewer might go on after any "EI", at the
   * start of any later stream, or not at all. No later use is certain. All of them are
   * found, though, if this reads on at each of these places as well.
   */
  private skipUnclearImage(): void {
    const start = this.position;
    const end = this.content.indexOf("EI", start);
    const next = this.content.charAt(end + 2);

    // PDF.js skips whatever is next, such as the start of a comment.
    if (end === -1 || (next !== "" && !isSpace.test(next))) {
      throw new UnreadableContentError();
    }

    this.position = end + 2;
    this.isDoubtful = true;
    this.unclearImages = {
      count: (this.unclearImages?.count ?? 0) + 1,
      start: this.unclearImages?.start ?? start,
    };
  }

  private assertAllContentRead(): void {
    if (this.unclearImages === undefined) {
      return;
    }

    const { count, start } = this.unclearImages;

    if (
      this.content.slice(start).split("EI").length - 1 !== count ||
      this.lastInnerDivision > start
    ) {
      throw new UnreadableContentError();
    }
  }

  /**
   * PDF.js mostly looks for "EI" and checks whether text with a command follows. If
   * not, it takes a later "EI" as the end, and shows nothing of what is in between.
   */
  private isEndForAll(end: number): boolean {
    const next = this.content.slice(end, end + 76);
    const words = next.split(/[\n\r ]+/).filter((word) => word !== "");
    const operandCount = words.findIndex(
      (word) => !isName(word) && !number.test(word),
    );
    const isCommand = operandCounts.get(words[operandCount]) === operandCount;

    return (
      (isCommand && !/[^\n\r -\x7f]/.test(next.slice(0, 16))) ||
      !/EI(?=[\n\r ]|$)/.test(this.content.slice(end))
    );
  }
}

function isName(operand: Operand): boolean {
  return operand.startsWith("/");
}

function isText(operand: Operand): boolean {
  return /^(?:\(|<(?!<))/.test(operand);
}

/** If not, viewers differ in which of the operands they take, or whether they do. */
function hasExpectedOperands(
  operator: NamingOperator,
  operands: readonly Operand[],
): boolean {
  switch (operator) {
    case "Tf":
      return operands.length === 2 && number.test(operands[1]);
    case "BDC":
    case "DP":
      return operands.length === 2 && isName(operands[0]);
    // A color can have a pattern, components, or both.
    case "SC":
    case "SCN":
    case "sc":
    case "scn":
      return operands.slice(0, -1).every((operand) => number.test(operand));
    default:
      return operands.length === 1;
  }
}
