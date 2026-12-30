import { expect, test, type Locator, type Page } from "playwright/test";

/** The two tools that show the pages of a PDF. Both have to behave the same. */
const tools = [
  { id: "split", name: "Split PDF" },
  { id: "organize", name: "Organize Pages" },
] as const;

type Tool = (typeof tools)[number];

/**
 * A synthetic PDF with a colored square in the lower left corner of every page.
 * Every third page is wider than high, and every fourth is turned by the PDF.
 */
function pdf(name: string, pageCount: number) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pageCount} /Kids [${Array.from(
      { length: pageCount },
      (_, index) => `${index * 2 + 3} 0 R`,
    ).join(" ")}] >>`,
    ...Array.from({ length: pageCount }, (_, index) => {
      const content = "1 0 0 rg 0 0 70 70 re f";
      const [width, height] = index % 3 === 2 ? [400, 200] : [200, 300];

      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}]
          /Rotate ${index % 4 === 3 ? 90 : 0} /Contents ${index * 2 + 4} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }).flat(),
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;

    body += `${index + 1} 0 obj\n${object}\nendobj\n`;

    return offset;
  });
  const xref = body.length;

  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  body += `startxref\n${xref}\n%%EOF`;

  return {
    buffer: Buffer.from(body, "latin1"),
    mimeType: "application/pdf",
    name,
  };
}

/** Width divided by height of a page, as the PDF shows it. */
function getRatio(pageNumber: number): number {
  const ratio = pageNumber % 3 === 0 ? 2 : 2 / 3;

  return pageNumber % 4 === 0 ? 1 / ratio : ratio;
}

async function open(page: Page, tool: Tool, file: ReturnType<typeof pdf>) {
  await page.goto("/");
  await page.locator("#workspace-file-input").setInputFiles(file);
  await page.locator(".tool-option", { hasText: tool.name }).click();
  await expect(tile(page, tool, 1).locator("canvas")).toBeVisible();
}

function tile(page: Page, { id }: Tool, pageNumber: number): Locator {
  return page.locator(
    `#${id} [data-${id === "split" ? "split-page" : "page"}="${pageNumber}"]`,
  );
}

function button(page: Page, { id }: Tool, name: string | RegExp) {
  return page.locator(`#${id}`).getByRole("button", { exact: true, name });
}

function magnifyButton(page: Page, tool: Tool, pageNumber: number) {
  return tile(page, tool, pageNumber).getByRole("button", { name: /^Magnify/ });
}

const dialog = (page: Page) => page.locator("dialog[open]");
const magnified = (page: Page) => dialog(page).locator("canvas");

/** Everything the user could have changed. */
function readState(page: Page, { id }: Tool) {
  return page.locator(`#${id}`).evaluate((element) => ({
    bar: element.querySelector(".organize-bar")!.textContent,
    disabled: [...element.querySelectorAll(".organize-bar button")].map(
      (control) => control.getAttribute("aria-disabled"),
    ),
    pages: [...element.querySelectorAll(".page-tile__page")]
      .slice(0, 4)
      .map((control) => [
        control.getAttribute("aria-label"),
        control.getAttribute("aria-pressed"),
      ]),
  }));
}

function getOverflow(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

/** What is in the grid now, measured once the pictures are there. */
async function readTiles(page: Page, { id }: Tool) {
  await expect(page.locator(`#${id} .page-tile:not(:has(canvas))`)).toHaveCount(
    0,
  );

  return page.locator(`#${id} .page-grid`).evaluate((grid) => {
    const bounds = grid.getBoundingClientRect();
    const boxes = [...grid.querySelectorAll<HTMLElement>(".page-tile")].map(
      (element) => {
        const box = element.getBoundingClientRect();
        const picture = element
          .querySelector("canvas")!
          .getBoundingClientRect();

        return {
          height: box.height,
          left: box.left,
          pageNumber: Number(element.dataset.splitPage ?? element.dataset.page),
          picture: { height: picture.height, width: picture.width },
          right: box.right,
          top: Math.round(box.top),
          width: box.width,
        };
      },
    );
    const firstRow = boxes.filter(({ top }) => top === boxes[0].top);

    return {
      columns: firstRow.length,
      isInside: boxes.every(
        ({ left, right }) =>
          left >= bounds.left - 1 && right <= bounds.right + 1,
      ),
      tiles: boxes,
    };
  });
}

/** Creates something to download, so that there is something to lose. */
async function createResult(page: Page, tool: Tool) {
  if (tool.id === "split") {
    await tile(page, tool, 3).locator(".page-tile__page").click();
    await button(page, tool, "Split PDF").click();
    await expect(
      page.locator("#split").getByRole("button", { name: "Download ZIP" }),
    ).toBeVisible();
  } else {
    await tile(page, tool, 2).locator(".page-tile__page").focus();
    await page.keyboard.press("Delete");
    await page.getByRole("button", { name: /^Create PDF/ }).click();
    await expect(
      page.locator("#organize").getByRole("link", { name: /^Download PDF/ }),
    ).toBeVisible();
  }

  await page.mouse.move(0, 0);
}

for (const tool of tools) {
  test.describe(tool.name, () => {
    test("pages can be made smaller and larger", async ({ page }) => {
      await page.setViewportSize({ height: 900, width: 1280 });
      await open(page, tool, pdf("mixed.pdf", 24));

      const smaller = button(page, tool, "Smaller pages");
      const larger = button(page, tool, "Larger pages");
      const seen: number[] = [];
      const check = async () => {
        const { columns, isInside, tiles } = await readTiles(page, tool);

        seen.push(columns);
        expect(isInside).toBe(true);
        expect(await getOverflow(page)).toBe(0);

        for (const { pageNumber, picture, width } of tiles) {
          expect(picture.width / picture.height).toBeCloseTo(
            getRatio(pageNumber),
            1,
          );
          // As large as the tile, apart from its border.
          expect(Math.max(picture.width, picture.height)).toBeCloseTo(
            width - 16,
            0,
          );
        }
      };

      await check();
      while ((await smaller.getAttribute("aria-disabled")) === "false") {
        await smaller.click();
        await check();
      }
      expect(seen).toEqual([6, 8, 10]);

      while ((await larger.getAttribute("aria-disabled")) === "false") {
        await larger.click();
        await check();
      }
      expect(seen).toEqual([6, 8, 10, 8, 6, 5, 4, 3, 2, 1]);
      await expect(larger).toBeFocused();
      await expect(
        page.locator(`#${tool.id}`).getByText("1 page across"),
      ).toHaveCount(1);

      // Pictures are drawn for the size at which they are shown.
      await expect
        .poll(() =>
          tile(page, tool, 1)
            .locator("canvas")
            .evaluate(
              (canvas: HTMLCanvasElement) =>
                canvas.height / canvas.getBoundingClientRect().height,
            ),
        )
        .toBeGreaterThanOrEqual(1.4);
    });

    test("the size of the pages changes nothing else", async ({ page }) => {
      await open(page, tool, pdf("report.pdf", 12));
      await createResult(page, tool);

      const before = await readState(page, tool);

      await button(page, tool, "Larger pages").click();
      await button(page, tool, "Larger pages").click();
      await button(page, tool, "Smaller pages").click();
      await button(page, tool, "Smaller pages").click();
      expect(await readState(page, tool)).toEqual(before);
    });

    test("a long document keeps its place and few pages at a time", async ({
      page,
    }) => {
      await page.setViewportSize({ height: 860, width: 1280 });
      await open(page, tool, pdf("long.pdf", 2000));

      // Scrolled to, with no page that has the focus.
      await page.evaluate(() => window.scrollTo(0, 40_000));
      await expect(
        page.locator(`#${tool.id} .page-tile:not(:has(canvas))`),
      ).toHaveCount(0);

      const getPlaces = () =>
        page.locator(`#${tool.id} .page-tile`).evaluateAll((elements) =>
          elements
            .filter((element) => {
              const box = element.getBoundingClientRect();

              return box.bottom > 170 && box.top < window.innerHeight - 170;
            })
            .map((element) =>
              Number(
                (element as HTMLElement).dataset.splitPage ??
                  (element as HTMLElement).dataset.page,
              ),
            ),
        );
      const click = async (name: string) => {
        await button(page, tool, name).click();
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
        expect(
          await page.locator(`#${tool.id} .page-tile`).count(),
        ).toBeLessThan(140);
      };
      const start = await getPlaces();

      // The page at which this began is there at every size.
      for (const name of [
        ...Array<string>(5).fill("Larger pages"),
        ...Array<string>(7).fill("Smaller pages"),
        ...Array<string>(2).fill("Larger pages"),
      ]) {
        await click(name);
        expect(
          (await getPlaces()).some((pageNumber) => start.includes(pageNumber)),
          name,
        ).toBe(true);
      }

      const end = await getPlaces();

      expect(Math.abs(end[0] - start[0])).toBeLessThanOrEqual(6);

      // The page that was used last matters more, if it can be seen.
      const last = end[8];

      await tile(page, tool, last).locator(".page-tile__page").focus();
      for (let step = 0; step < 5; step += 1) {
        await click("Larger pages");
      }
      await expect(
        tile(page, tool, last).locator(".page-tile__page"),
      ).toBeInViewport({ ratio: 0.5 });
    });

    test("a page can be magnified without changing anything", async ({
      page,
    }) => {
      await open(page, tool, pdf("report.pdf", 12));
      await createResult(page, tool);

      const before = await readState(page, tool);
      const pages = page.context().pages().length;

      for (const [pageNumber, close] of [
        [1, () => page.keyboard.press("Escape")],
        [3, () => page.mouse.click(8, 400)],
        [4, () => dialog(page).getByRole("button", { name: "Close" }).click()],
        [5, () => page.keyboard.press("Enter")],
      ] as const) {
        // Brings it into view, which the click would do otherwise.
        await magnifyButton(page, tool, pageNumber).hover();

        const scrollY = await page.evaluate(() => window.scrollY);

        await magnifyButton(page, tool, pageNumber).click();
        await expect(magnified(page)).toBeVisible();

        const { box, stage, width } = await magnified(page).evaluate(
          (canvas: HTMLCanvasElement) => ({
            box: canvas.getBoundingClientRect().toJSON() as DOMRect,
            stage: canvas
              .parentElement!.getBoundingClientRect()
              .toJSON() as DOMRect,
            width: canvas.width,
          }),
        );

        // The whole page, as large as it fits, and drawn for that size.
        expect(box.width / box.height).toBeCloseTo(getRatio(pageNumber), 1);
        expect(
          Math.max(box.width / stage.width, box.height / stage.height),
        ).toBeCloseTo(1, 1);
        expect(box.height).toBeLessThanOrEqual(stage.height + 1);
        expect(box.width).toBeLessThanOrEqual(stage.width + 1);
        expect(width / box.width).toBeGreaterThan(1.8);

        // Neither clicks on the page nor the keys of the tool do anything.
        if (pageNumber !== 5) {
          await magnified(page).click();
          for (const key of ["Delete", "Control+z", "ArrowDown", "Space"]) {
            await page.keyboard.press(key);
          }
          await page.mouse.wheel(0, 400);
          await expect(dialog(page)).toHaveCount(1);
        }

        await close();
        await expect(page.locator("dialog")).toHaveCount(0);
        await expect(magnifyButton(page, tool, pageNumber)).toBeFocused();
        expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
      }

      expect(page.context().pages()).toHaveLength(pages);
      await page.mouse.move(0, 0);
      expect(await readState(page, tool)).toEqual(before);
    });

    test("a page can be magnified with the keyboard alone", async ({
      page,
    }) => {
      await open(page, tool, pdf("report.pdf", 6));
      await tile(page, tool, 2).locator(".page-tile__page").focus();

      const button = magnifyButton(page, tool, 2);

      for (let presses = 0; presses < 5; presses += 1) {
        await page.keyboard.press("Tab");

        if (await button.evaluate((element) => element.matches(":focus"))) {
          break;
        }
      }
      await expect(button).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog(page)).toHaveAccessibleName("Page 2");
      await expect(magnified(page)).toBeVisible();

      // The focus cannot get behind the page that is shown.
      const close = dialog(page).getByRole("button", { name: "Close" });

      await expect(close).toBeFocused();
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(
          () => document.activeElement?.closest(".page-tile") ?? null,
        ),
      ).toBeNull();
      await close.focus();
      await page.keyboard.press("Space");
      await expect(page.locator("dialog")).toHaveCount(0);
      await expect(button).toBeFocused();
    });

    test("only the last page asked for is shown, and all pictures are freed", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const create = document.createElement.bind(document);
        const large: HTMLCanvasElement[] = [];

        Object.assign(window, { large });
        document.createElement = ((name: string, options?: never) => {
          const element = create(name, options);

          if (element instanceof HTMLCanvasElement) {
            // Known only once PDF.js has set its size.
            queueMicrotask(() => {
              if (Math.max(element.width, element.height) > 900) {
                large.push(element);
              }
            });
          }

          return element;
        }) as typeof document.createElement;
      });
      await open(page, tool, pdf("report.pdf", 6));

      // Faster than anything can be drawn.
      await page.evaluate(async (id) => {
        const buttons = document.querySelectorAll<HTMLElement>(
          `#${id} .page-tile__magnify`,
        );

        for (const index of [0, 1, 2, 0, 3]) {
          buttons[index].click();
          await new Promise(requestAnimationFrame);
          document.querySelector("dialog")?.close();
          await new Promise((resolve) => setTimeout(resolve, 5));
        }

        buttons[2].click();
      }, tool.id);
      await expect(dialog(page)).toHaveAccessibleName("Page 3");
      await expect(magnified(page)).toBeVisible();
      await page.waitForTimeout(300);
      await expect(magnified(page)).toHaveCount(1);

      const box = (await magnified(page).boundingBox())!;

      expect(box.width / box.height).toBeCloseTo(getRatio(3), 1);

      const countKept = () =>
        page.evaluate(
          () =>
            (window as unknown as { large: HTMLCanvasElement[] }).large.filter(
              ({ width }) => width > 0,
            ).length,
        );

      expect(await countKept()).toBe(1);
      await page.keyboard.press("Escape");
      await expect.poll(countKept).toBe(0);
    });

    test("a magnified page goes away with its tool or its file", async ({
      page,
    }) => {
      const other = tools.find(({ id }) => id !== tool.id)!;

      await open(page, other, pdf("report.pdf", 6));
      await page.goto(`/#${tool.id}`);
      await expect(tile(page, tool, 1).locator("canvas")).toBeVisible();
      await magnifyButton(page, tool, 1).click();
      await expect(magnified(page)).toBeVisible();

      // Back in the other tool, everything can be used.
      await page.goBack();
      await expect(page.locator("dialog")).toHaveCount(0);
      await tile(page, other, 3).locator(".page-tile__page").click();
      await expect(
        tile(page, other, 3).locator(".page-tile__page"),
      ).toHaveAttribute("aria-pressed", "true");
      await page.goForward();
      await expect(tile(page, tool, 1).locator("canvas")).toBeVisible();
      await expect(page.locator("dialog")).toHaveCount(0);

      // Another file, chosen while a page of the first one is shown.
      await page.getByRole("button", { name: "Clear files" }).click();
      await page.goto(`/#${tool.id}`);

      const input = page.locator(`#${tool.id}-file-input`);

      await input.setInputFiles(pdf("one.pdf", 4));
      await expect(tile(page, tool, 1).locator("canvas")).toBeVisible();
      await magnifyButton(page, tool, 1).click();
      await expect(magnified(page)).toBeVisible();
      await input.setInputFiles(pdf("two.pdf", 5));
      await expect(page.locator("dialog")).toHaveCount(0);
      await expect(page.locator(`#${tool.id} .page-tile`)).toHaveCount(5);
    });
  });
}

test("a magnified page is turned as it is in the new document", async ({
  page,
}) => {
  const [, organize] = tools;

  await open(page, organize, pdf("report.pdf", 6));

  /** The corner of the screen picture that has the colored square. */
  const findCorner = (target: Locator) =>
    target.evaluate((canvas: HTMLCanvasElement) => {
      const { data, height, width } = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height);
      const isRed = (x: number, y: number) =>
        data[(y * width + x) * 4] > 200 && data[(y * width + x) * 4 + 1] < 90;
      const [x, y] = (
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const
      ).find(([right, down]) =>
        isRed(right < 0 ? 9 : width - 10, down < 0 ? 9 : height - 10),
      )!;
      const { a, b, c, d } = new DOMMatrix(
        getComputedStyle(canvas.closest(".page-picture") ?? canvas).transform,
      );

      return [Math.sign(a * x + c * y), Math.sign(b * x + d * y)];
    });

  for (const [turns, corner] of [
    [0, [-1, 1]],
    [1, [-1, -1]],
    [1, [1, -1]],
    [1, [1, 1]],
  ] as const) {
    for (let turn = 0; turn < turns; turn += 1) {
      await tile(page, organize, 1).hover();
      await button(page, organize, "Rotate page 1 right").click();
    }

    await page.mouse.move(0, 0);
    await magnifyButton(page, organize, 1).click();
    await expect(magnified(page)).toBeVisible();
    expect(await findCorner(magnified(page))).toEqual(corner);

    const { height, width } = (await magnified(page).boundingBox())!;
    const stage = (await dialog(page).getByRole("img").boundingBox())!;

    expect(width > height).toBe(corner[0] === corner[1]);
    expect(Math.max(width / stage.width, height / stage.height)).toBeCloseTo(
      1,
      1,
    );
    await page.keyboard.press("Escape");
    await page.evaluate(() =>
      Promise.allSettled(
        document.getAnimations().map(({ finished }) => finished),
      ),
    );
    expect(await findCorner(tile(page, organize, 1).locator("canvas"))).toEqual(
      corner,
    );
  }

  // A deleted page can be looked at too, before deciding to restore it.
  await tile(page, organize, 2).locator(".page-tile__page").focus();
  await page.keyboard.press("Delete");
  await magnifyButton(page, organize, 2).click();
  await expect(dialog(page)).toHaveAccessibleName("Deleted page, was page 2");
  await expect(magnified(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: /^Restore deleted page/ }),
  ).toHaveCount(1);
});

test.describe("on a phone", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { height: 780, width: 390 },
  });

  for (const tool of tools) {
    test(`${tool.name}: sizes fit narrow screens`, async ({ page }) => {
      await open(page, tool, pdf("mixed.pdf", 12));

      for (const [width, columns] of [
        [320, [2, 1]],
        [360, [3, 2, 1]],
        [390, [3, 2, 1]],
        [780, [6, 5, 4, 3, 2, 1]],
      ] as const) {
        await page.setViewportSize({ height: 640, width });

        const smaller = button(page, tool, "Smaller pages");
        const larger = button(page, tool, "Larger pages");
        const seen: number[] = [];

        await page.evaluate(() => window.scrollTo(0, 0));
        await readTiles(page, tool);
        while ((await smaller.getAttribute("aria-disabled")) === "false") {
          await smaller.tap();
        }
        for (;;) {
          seen.push((await readTiles(page, tool)).columns);
          expect(await getOverflow(page)).toBe(0);

          const { height } = (await larger.boundingBox())!;

          expect(height).toBeGreaterThanOrEqual(42);

          if ((await larger.getAttribute("aria-disabled")) === "true") {
            break;
          }
          await larger.tap();
        }
        expect(seen).toEqual(columns);
      }
    });

    test(`${tool.name}: a page is magnified and closed by touch`, async ({
      page,
    }) => {
      await open(page, tool, pdf("report.pdf", 12));

      const before = await readState(page, tool);
      const target = (await magnifyButton(page, tool, 2).boundingBox())!;

      expect(Math.min(target.height, target.width)).toBeGreaterThanOrEqual(40);
      await magnifyButton(page, tool, 2).tap();
      await expect(magnified(page)).toBeVisible();
      expect(await getOverflow(page)).toBe(0);

      // A swipe does not move what is behind.
      const scrollY = await page.evaluate(() => window.scrollY);
      const touch = await page.context().newCDPSession(page);
      const send = (type: string, y?: number) =>
        touch.send("Input.dispatchTouchEvent", {
          touchPoints: y === undefined ? [] : [{ x: 200, y }],
          type: type as "touchStart",
        });

      await send("touchStart", 500);
      for (let y = 480; y >= 300; y -= 20) {
        await send("touchMove", y);
        await page.waitForTimeout(16);
      }
      await send("touchEnd");
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);

      await magnified(page).tap();
      await expect(dialog(page)).toHaveCount(1);

      // The space beside the page, above a page of the grid.
      const box = (await magnified(page).boundingBox())!;

      await page.touchscreen.tap(100, box.y + box.height + 30);
      await expect(page.locator("dialog")).toHaveCount(0);
      await page.waitForTimeout(400);
      expect(await readState(page, tool)).toEqual(before);
    });
  }
});
