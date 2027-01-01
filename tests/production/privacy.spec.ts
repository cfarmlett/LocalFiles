import { addLeak, networkLeaks, storageLeaks } from "./leaks";
import { marker, richPdf } from "./pdfs";
import { findPrivacyProblems } from "./privacy";
import { expect, openTool, test, warmUp, workflows } from "./visit";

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

// The security policy would stop many of these. So they run without it, to show that the
// tests do not depend on it.
for (const leak of [...networkLeaks, ...storageLeaks]) {
  test(`the tests notice ${leak.label}`, async ({ visit }) => {
    const session = await visit({ changeFile: addLeak(leak), headers: {} });

    await session.page.goto(`${session.server.origin}/`);
    test.skip(
      leak.feature !== undefined &&
        !(await session.page.evaluate(leak.feature)),
      "This browser does not have the feature.",
    );

    const tool = await openTool(session.page, "Remove Metadata", richPdf);

    await expect(tool).toContainText(`${marker} title`);

    expect(await findPrivacyProblems(session, [])).toContainEqual(
      expect.stringMatching(leak.finding),
    );
  });
}
