/** The operators that take a resource, such as a picture or a font, by name. */
const namingOperators = [
  "BDC",
  "DP",
  "Do",
  "SCN",
  "Tf",
  "gs",
  "scn",
  "sh",
] as const;

export type NamingOperator = (typeof namingOperators)[number];

/** A place in content that names a resource. */
export type NamedUse = Readonly<{
  operator: NamingOperator;
  /** As it is written, without the slash. */
  name: string;
  /** Whether all viewers take this as a use. They differ if content is invalid. */
  isCertain: boolean;
}>;

/** A name with its slash, `number`, or `value` for anything else. */
type Operand = string;

/** All operators that content can have, besides those of inline images. */
const operators: ReadonlySet<string> = new Set([
  ...namingOperators,
  ...["b", "B", "b*", "B*", "BMC", "BT", "BX", "c", "cm", "CS", "cs", "d"],
  ...["d0", "d1", "EMC", "ET", "EX", "f", "F", "f*", "G", "g", "h", "i", "j"],
  ...["J", "K", "k", "l", "m", "M", "MP", "n", "q", "Q", "re", "RG", "rg"],
  ...["ri", "s", "S", "SC", "sc", "T*", "Tc", "Td", "TD", "Tj", "TJ", "TL"],
  ...["Tm", "Tr", "Ts", "Tw", "Tz", "v", "w", "W", "W*", "y", "'", '"'],
]);

const space = String.raw`\0\t\n\f\r `;
const delimiter = String.raw`()<>[\]{}/%`;
const spaces = new RegExp(`[${space}]+`, "y");
const comment = /%[^\r\n]*/y;
const hexText = /<[^<>]*>/y;
const regularText = new RegExp(`[^${space}${delimiter}]*`, "y");
/** In text, only these matter: a character after a backslash, and parentheses. */
const textPart = /\\[^]|[()]/g;
const number = /^[-+.\d][-+.\deE]*$/;
const imageEnd = new RegExp(`EI(?=[${space}${delimiter}]|$)`, "g");

/** Content that cannot be divided into commands in a way all viewers agree on. */
class UnreadableContentError extends Error {}

/**
 * Finds out where the content of a page or drawing names a resource. The result is
 * `undefined` if that is impossible to tell.
 *
 * This reads all content from the start by the lexical rules of PDF (ISO 32000-2,
 * 7.2 and 7.8.2), because "/D Do" is a command only between other commands. In a text,
 * a comment, or the data of a picture, it means nothing. Neither PDF library helps:
 * PDF.js does not export its lexer, and pdf-lib's parser reads objects, not commands.
 */
export function findNamedUses(
  content: string,
): readonly NamedUse[] | undefined {
  try {
    return new ContentReader(content).findNamedUses();
  } catch (error) {
    if (error instanceof UnreadableContentError) {
      return undefined;
    }

    throw error;
  }
}

class ContentReader {
  private position = 0;
  private readonly uses: NamedUse[] = [];
  /** What precedes the next operator. */
  private operands: Operand[] = [];
  /**
   * Names that no operator has taken for certain. PDF.js keeps what an operator does
   * not take, and gives it to a later one that has too little in front of it.
   */
  private readonly leftoverNames = new Set<Operand>();
  /** How the arrays and dictionaries end that have been opened. */
  private readonly closings: string[] = [];
  private isInImage = false;
  private imageCount = 0;
  private firstImageData = 0;

  constructor(private readonly content: string) {}

  findNamedUses(): readonly NamedUse[] {
    while (this.position < this.content.length) {
      this.readNext();
    }

    if (this.closings.length > 0 || this.isInImage) {
      throw new UnreadableContentError();
    }

    this.assertCertainImageEnds();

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
        this.skipText();
        this.addOperand("value");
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
          this.take(hexText);
          this.addOperand("value");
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
  private skipText(): void {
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
  }

  private open(opening: string, closing: string): void {
    this.position += opening.length;
    this.closings.push(closing);
  }

  private close(): void {
    const closing = this.closings.pop();

    if (
      closing === undefined ||
      !this.content.startsWith(closing, this.position)
    ) {
      throw new UnreadableContentError();
    }

    this.position += closing.length;
    this.addOperand("value");
  }

  /** What is inside an array or a dictionary is part of that operand. */
  private addOperand(operand: Operand): void {
    if (this.closings.length === 0) {
      this.operands.push(operand);
    }
  }

  private readWord(word: string): void {
    if (number.test(word)) {
      this.addOperand("number");
    } else if (["true", "false", "null"].includes(word)) {
      this.addOperand("value");
    } else if (this.closings.length > 0) {
      throw new UnreadableContentError();
    } else if (this.isInImage) {
      this.skipImageData(word);
    } else if (word === "BI") {
      this.keepOperands();
      this.isInImage = true;
    } else if (operators.has(word)) {
      this.readOperator(word);
    } else {
      this.readUnknownWord(word);
    }
  }

  private readOperator(word: string): void {
    const operator = namingOperators.find((item) => item === word);

    if (
      operator !== undefined &&
      hasExpectedOperands(operator, this.operands)
    ) {
      // Before a property list there can be another name, which is only a tag.
      const [operand] = this.operands.slice(operator === "Tf" ? 0 : -1);

      this.addUses(operator, [operand], true);
      this.operands = [];

      return;
    }

    this.keepOperands();

    if (operator !== undefined) {
      this.addUses(operator, this.leftoverNames, false);
    }
  }

  /**
   * Most viewers ignore an unknown word. PDF.js divides it if it starts with an
   * operator, as in "DoQ".
   */
  private readUnknownWord(word: string): void {
    // Part of an inline image, or not a command at all.
    if (/BI|ID|EI|[^!-~]/.test(word)) {
      throw new UnreadableContentError();
    }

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
  ): void {
    for (const operand of operands) {
      if (operand !== undefined && isName(operand)) {
        this.uses.push({ isCertain, name: operand.slice(1), operator });
      }
    }
  }

  /** The entries of an inline image are over. Its data can be any bytes. */
  private skipImageData(word: string): void {
    if (word !== "ID" || !isImageDescription(this.operands)) {
      throw new UnreadableContentError();
    }

    if (this.imageCount === 0) {
      this.firstImageData = this.position;
    }

    imageEnd.lastIndex = this.position;

    if (imageEnd.exec(this.content) === null) {
      throw new UnreadableContentError();
    }

    this.position = imageEnd.lastIndex;
    this.imageCount += 1;
    this.isInImage = false;
    this.operands = [];
  }

  /**
   * The data of an inline image can contain what looks like its end. Then there is
   * one more of these than there are images, and it is unclear which is the end.
   */
  private assertCertainImageEnds(): void {
    if (this.imageCount === 0) {
      return;
    }

    const parts = this.content.slice(this.firstImageData).split(imageEnd);

    if (parts.length - 1 !== this.imageCount) {
      throw new UnreadableContentError();
    }
  }
}

function isName(operand: Operand): boolean {
  return operand.startsWith("/");
}

/**
 * Whether these are the entries of an inline image. If they are not, or do not have
 * its size, some viewers go on in the middle of its data.
 */
function isImageDescription(entries: readonly Operand[]): boolean {
  const hasNumber = (...keys: readonly string[]) =>
    entries.some(
      (entry, index) =>
        index % 2 === 0 &&
        keys.includes(entry) &&
        entries[index + 1] === "number",
    );

  return (
    entries.every((entry, index) => index % 2 === 1 || isName(entry)) &&
    hasNumber("/W", "/Width") &&
    hasNumber("/H", "/Height")
  );
}

/** If not, viewers differ in which of the operands they take, or whether they do. */
function hasExpectedOperands(
  operator: NamingOperator,
  operands: readonly Operand[],
): boolean {
  switch (operator) {
    case "Tf":
      return operands.length === 2 && operands[1] === "number";
    case "BDC":
    case "DP":
      return operands.length === 2 && isName(operands[0]);
    // A color can have a pattern, components, or both.
    case "SCN":
    case "scn":
      return operands.slice(0, -1).every((operand) => operand === "number");
    default:
      return operands.length === 1;
  }
}
