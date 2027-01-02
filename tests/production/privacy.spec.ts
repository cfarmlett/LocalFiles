import {
  addLeak,
  exitLeaks,
  historyLeaks,
  networkLeaks,
  serviceWorker,
  storageLeaks,
} from "./leaks";
import { marker, richPdf } from "./pdfs";
import { findPrivacyProblems, sections } from "./privacy";
import { expect, openTool, test, warmUp, workflows, type Visit } from "./visit";

for (const workflow of workflows) {
  test(`${workflow.name} sends and stores nothing`, async ({ visit }) => {
    const session = await visit();

    await session.page.goto(`${session.server.origin}/`);
    await workflow.run(session.page);

    expect(await findPrivacyProblems(session, workflow.engine)).toEqual([]);
  });

  test(`${workflow.name} works without a network once it is loaded`, async ({
    visit,
  }) => {
    const { page, server } = await visit();

    await page.goto(`${server.origin}/`);
    await warmUp(page, workflow);
    server.goOffline();

    const loaded = server.requests.length;

    await workflow.run(page);

    expect(server.requests.slice(loaded).map(({ url }) => url)).toEqual([]);
  });
}

test("the tests notice what is missing without a network", async ({
  visit,
}) => {
  const { page, server } = await visit();

  await page.goto(`${server.origin}/`);
  server.goOffline();

  const loaded = server.requests.length;
  const tool = await openTool(page, "Inspect PDF", richPdf);

  await expect(tool.getByRole("alert")).toContainText(
    "Inspect PDF could not be loaded. Check your connection",
  );
  expect(server.requests.length).toBeGreaterThan(loaded);
});

test("moving around in the application is not taken for a problem", async ({
  visit,
}) => {
  const session = await visit();
  const { addresses, page, server } = session;

  // An address from before 1.6.0.
  await page.goto(`${server.origin}/#rotate`);

  const menu = page.getByRole("button", { name: "More Tools" });
  const tools = page.locator("#tool-menu-list a");

  await page.getByRole("link", { exact: true, name: "Privacy" }).click();

  for (let index = 0; index < (await tools.count()); index += 1) {
    await menu.click();
    await tools.nth(index).click();
  }

  await page.evaluate(() => (window.location.hash = "redact"));
  await page.getByRole("link", { name: "LocalFiles.org" }).first().click();

  // A new section has to be added to the list on purpose.
  expect(
    await page
      .locator('a[href^="#"]')
      .evaluateAll(
        (links, known) =>
          links
            .map((link) => link.getAttribute("href")!.slice(1))
            .filter((id) => !known.includes(id)),
        sections,
      ),
  ).toEqual([]);

  await page.goBack();
  await page.goForward();

  const visited = addresses.map((address) => new URL(address).hash.slice(1));

  for (const id of sections.slice(0, 8)) {
    expect(visited).toContain(id);
  }

  expect(await findPrivacyProblems(session, [])).toEqual([]);
});

/** Chooses the file with the name that leaks. Nothing of this may fail on its own. */
async function startLeak({ page, server }: Visit, feature?: string) {
  await page.goto(`${server.origin}/`);
  test.skip(
    feature !== undefined && !(await page.evaluate(feature)),
    "This browser does not have the feature.",
  );

  const tool = await openTool(page, "Remove Metadata", richPdf);

  await expect(tool).toContainText(`${marker} title`);
}

/** Whether it has happened, without the code that has to notice it. */
const isTrue = (page: Visit["page"], proof: string) =>
  page.evaluate(
    ({ name, proof }) =>
      (new Function("name", `return ${proof}`) as (name: string) => boolean)(
        name,
      ),
    { name: richPdf.name, proof },
  );

// The security policy would stop many of these. So they run without it, to show that the
// tests do not depend on it.
for (const leak of [...networkLeaks, ...storageLeaks]) {
  test(`the tests notice ${leak.label}`, async ({ visit }) => {
    const session = await visit({ changeFile: addLeak(leak), headers: {} });

    await startLeak(session, leak.feature);

    if (leak.proof !== undefined) {
      expect(await isTrue(session.page, leak.proof)).toBe(true);
    }

    expect(await findPrivacyProblems(session, [])).toContainEqual(
      expect.stringMatching(leak.finding),
    );
  });
}

for (const leak of [...exitLeaks, ...historyLeaks]) {
  test(`the tests notice what is written on leaving: ${leak.label}`, async ({
    visit,
  }) => {
    const options = { changeFile: addLeak(leak), headers: {} };
    const proof = leak.proof ?? "false";

    // First without the code that has to notice it: it happens, and only on leaving.
    const { page, server } = await visit(options);

    await startLeak({ page, server } as Visit);
    expect(await isTrue(page, proof)).toBe(false);
    await page.goto(`${server.origin}/third-party-licenses.txt`);

    if (historyLeaks.includes(leak)) {
      await page.goBack();
    }

    expect(await isTrue(page, proof)).toBe(true);

    const session = await visit(options);

    await startLeak(session);
    expect(await findPrivacyProblems(session, [])).toContainEqual(
      expect.stringMatching(leak.finding),
    );
  });
}

test(`the tests notice ${serviceWorker.label}`, async ({ visit }) => {
  const session = await visit({
    changeFile: addLeak(serviceWorker),
    extraFiles: serviceWorker.file,
    headers: {},
  });
  const { page, server } = session;

  await startLeak(session, serviceWorker.feature);

  // It is really there, whatever the code says that has to notice it.
  const scope = `${server.origin}/`;

  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await navigator.serviceWorker.getRegistrations()).map(
          ({ active, scope }) => [scope, active?.scriptURL, active?.state],
        ),
      ),
    )
    .toEqual([[scope, `${server.origin}${serviceWorker.path}`, "activated"]]);
  expect(server.requests.map(({ url }) => url)).toContain(
    `${server.origin}${serviceWorker.path}`,
  );

  const problems = await findPrivacyProblems(session, []);

  expect(problems).toContain(`request: GET ${serviceWorker.path}`);
  expect(problems).toContain(`service worker: ${scope}`);
});
