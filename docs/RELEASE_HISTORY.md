# LocalFiles Release History

This file summarizes major milestones. [`CHANGELOG.md`](../CHANGELOG.md) remains
the detailed source for verifiable release-by-release changes.

## Current Status

LocalFiles is public at [localfiles.org](https://localfiles.org), which serves
the latest `main`. This release is version `1.8.1`.

The existing `v1.5.0-rc2` tag was created during the pre-public LocalFiles
rename, but its tagged commit still declares version `1.5.0-rc1`. It is retained
as historical tag metadata rather than treated as a separate release. The root
`package.json` remains authoritative.

## 1.8.1

Released on 2027-01-01 from `a4888ad`, tagged `v1.8.1`.

Maintenance. No tool creates other files than before.

- [UX-015](FEATURE_BACKLOG.md#ux-015-web-links-and-page-references-in-inspect-pdf): web links and page
  references in Inspect PDF.
- [PRIV-002](FEATURE_BACKLOG.md#priv-002-stricter-automated-privacy-checks) and the character maps:
  [tests of the production build](../tests/production/README.md). They run within the required
  check `Playwright E2E`.
- [SEC-001](FEATURE_BACKLOG.md#sec-001-content-security-policy): a
  [content security policy](security/content-security-policy.md).

### Independent reviews for 1.8.1

The review of `79efa08a0382d94cbfa653875fc52f7d109d95e4` was a conditional pass. The corrections follow.
The new tests for leaving, for the path, and for both findings in Inspect PDF fail on that commit:

- **Written on leaving.** The privacy tests read storage only before the page was left. A build that
  wrote the filename to local storage on `pagehide` passed. Now storage is sampled again after
  leaving the page, and after going back to it.
- **Path of the address.** They compared only what follows the path, and took any lowercase word for a
  section. A build that put the filename in the path passed. Now each address that the browser
  reports for the main frame must be one of a fixed list.
- **Service worker.** The control registered a text file, which browsers refuse, so it only showed
  that the request is noticed. Now a valid worker is registered in all three browsers. The test looks
  it up by itself, and both the request and the registration have to be reported.
- **Former address of a link.** Inspect PDF took the address that a link had before it was changed
  (`/PA`) for a second action of the link. It is now labeled as former and counted apart, also if it
  is a script or another action. It is no longer a reason to say that a link starts more than one
  action.
- **Bookmarks.** Anything with a title and a parent was called a bookmark. Now only what the outline
  of the document leads to is one. Other web links stay in the list, and say that their
  place could not be determined. This includes bookmarks behind a damaged part of the outline.

The closure review passed at `a1f788ca6d0779fc08c61e1040fc2341fc1c62b7`. Its one finding, which did
not block the release, was that the privacy tests were described as more complete than they are.
The [description](../tests/production/README.md) now says what they sample and what they can miss.
The tests themselves are unchanged.

Found on the way and deferred: [UX-016](FEATURE_BACKLOG.md#ux-016-form-fields-recognized-by-their-entries-alone).

### Preview acceptance

The owner accepted the Cloudflare preview at `fb5514dea5a63184ddae3650f9f29fb89a478309` on
2027-01-01. The manual smoke checks were satisfactory, except for the two deferred ones below.

- All seven public files of the preview matched the local build byte for byte.
- The [policy](security/content-security-policy.md#to-check-on-a-preview-and-on-the-live-site)
  arrived once and unchanged, with the page and with every file. Cloudflare added nothing to the
  page, and did not serve the contents of `_headers`.
- In Chromium, Firefox, and WebKit, all five tools worked with network access blocked after loading,
  and made no further requests. Nothing was found in the storage of the browser afterwards.
- Japanese, Chinese, and Korean text was read, and scans stored as JBIG2 and JPEG 2000 were drawn.
- Open PDF worked in Chromium and Firefox, and in the installed Chrome and Edge.

The [GitHub checks](https://github.com/cfarmlett/LocalFiles/actions/runs/53229836250) passed for the
same commit. This was the first run of the tests of the production build on Linux.

### Deferred checks

The owner decided that these two do not block the release. Neither has been done:

- **Open PDF in Safari on an Apple device**, until an Apple laptop is available. No automated test
  covers this, because WebKit on Windows has no PDF viewer. If it fails there, reconsider the policy.
- **A scanned PDF of the owner's own** in Inspect PDF. The automated checks of scans passed, as above.

### Production verification

After the rebase and merge, all seven public files served by localfiles.org matched the accepted build
byte for byte, including the 168 character maps. The policy arrived once and unchanged, with the page
and with every file, and the browsers enforced it. Cloudflare added nothing to the page, and did
not serve the contents of `_headers`.

In Chromium, Firefox, and WebKit, all five tools worked with network access blocked after loading,
including downloads of PDFs and ZIPs and the confirmed retries that keep shared content. They made no
further requests, and nothing was found in the storage of the browser afterwards. Japanese, Chinese,
and Korean text was read, and scans stored as JBIG2 and JPEG 2000 were drawn. Open PDF worked in
Chromium and Firefox, and in the installed Chrome and Edge.

The two [deferred checks](#deferred-checks) are still to be done.

### WebKit tests that never end

The test that failed in the first run for 1.8.0 was examined again on a desktop computer with
Windows. It did not end in 1 of 200 runs, again after all of its checks had passed.

- WebKit's main process had ended, but its process for network requests remained. Playwright
  waits until every process has let go of the output of the browser. After its own time limit, it
  only tries to end the main process, and then waits on.
- **LocalFiles is not involved.** A script that only opens WebKit with a page of a few words and
  closes it again hung in 3 of 1,642 runs. Once, the process for network requests remained. Twice,
  the main process did.
- Windows still listed the remaining network processes afterwards, and could not end them.

The failure on GitHub, on Linux, looked the same, but its processes could not be examined. Sharing one
browser between tests would only make this rarer. Ignoring a failure to close, or repeating failed
tests automatically, could hide real failures. So the tests are unchanged, and this is
[deferred](FEATURE_BACKLOG.md#ci-001-webkit-tests-that-never-end).

## 1.8.0

Released on 2027-01-01 from `c6db90f`, tagged `v1.8.0`.

Adds Inspect PDF, a read-only tool. Beside the pages, it shows document properties and XMP
metadata, attached files, links, annotations, layers, form fields, scripts and other actions,
signatures, and signs of earlier saved versions. It also shows the text of each page. All
of it is read in the browser. Scripts, actions, links, and attached files are never run or
opened.

**Finding a signature is not verifying it, and the inspection is not a comprehensive
forensic analysis.** It does not prove that a PDF is safe or free of hidden content. Text in
pictures is not read (OCR). If LocalFiles notices that a part cannot be read, the result says
that it may be incomplete. Not all damage can be noticed. The
[investigation](investigations/pdf-inspection.md) lists what can be detected, and how
reliably.

Ask PDF, an experiment with local AI, is not part of this release.

### Independent reviews

- Codex Sol reviewed the candidate at `1282d7c783ac590c3a1a1e659238525dca0e3ce8` and failed
  it. The app broke on a PDF without pages. Unreadable annotations were shown as "None found",
  and partly readable pages as complete. Certification was stated as a fact, and a cut
  list of XMP properties gave a wrong number.
- `5dc5e62f387b2beb24a46f55b968ceafaef279af` corrects these five findings.
- `b16e8c76e1d8d2c4aba003bbf6d9bd94081bf853` corrects three related gaps: cut lists of added
  standard properties, form fields that cannot be read, and actions that cannot be read.
- Codex Sol passed the closure review at `b16e8c76e1d8d2c4aba003bbf6d9bd94081bf853`. All eight
  corrections held in the production build, and nothing in the other tools got worse. The
  review asked for a check that the release build contains the character maps for
  Japanese, Chinese, and Korean text.

### Character maps in the release build

Without these maps, such text would be lost without notice. In the closure review, two builds in
a deep scratch directory lacked them, without an error, and one in a shorter directory had them.
This could not be reproduced. Clean builds of `b16e8c7` in directories of 75, 105, and 130
characters, and a build from the reviewer's own copy, all had the 168 maps. The cause is most
likely in the environment of those two builds, and is not known.

The build for 1.8.0 has all 168 maps, and reads Japanese, Chinese, and Korean test PDFs with the
network blocked. The same test fails for a copy of the build without the maps. The usual browser
tests use the development server, so they would not notice missing maps. Repeat this test on the
preview and on the live site. The preview of `10b4d2c` passed it.

### First run of the GitHub checks

One of 290 browser tests failed for `10b4d2c`: "WebKit keeps the warning start and actions
visible on short phones" ran into its time limit. Repeated 80 times on a desktop computer, the
same test also did so once with the released 1.7.2. There, all of its checks had passed, and
closing the test browser never ended. The application is not involved. The test was not
changed, so this can happen again. All 290 tests passed for `530c324`.

### Preview acceptance

The owner completed all smoke checks and accepted the Cloudflare preview at
`530c32457bc76ce4d5c6cb563908f9a80a92a824` on 2027-01-01. All seven preview files matched the
local build byte for byte. In Chromium, Firefox, and WebKit, all five tools worked with network
access blocked after loading, made no further requests, and stored nothing.

The owner noticed that the page picture of a Japanese sample PDF is blank, although its text is
listed. The PDF does not contain its font. An independent viewer shows the text of the same PDF
once the appropriate font is installed. So this is a limitation of drawing the page picture,
not a loss of visible content: Inspect PDF does not change the PDF.

### Production verification

After the rebase and merge, all seven files served by localfiles.org matched the accepted build
byte for byte, including the 168 character maps, with no added scripts. In Chromium, Firefox,
and WebKit, Japanese, Chinese, and Korean text was read correctly, and all five tools worked with
network access blocked after loading. They made no further requests and stored nothing.

## 1.7.2

Released on 2027-01-01 from `ffa5205`, tagged `v1.7.2`.

Split PDF and Organize Pages refuse uncertain shared content by default. Only
after an explicit warning and confirmation can the same request be retried
with uncertain resources retained. Split names each affected position, even
for repeated ranges, and warns beside those results and Download ZIP.
Organize uses the exact bytes the worker read and warns beside its result.
The decision is used once. Processing stays local and downloads remain manual.

**Excluded text or pictures may be recoverable even when invisible.** Cancel
if excluded pages must stay private. Neither path guarantees sanitization.
The [privacy model](../PRIVACY.md) explains other limitations. Technical errors
still stop processing. Merge still refuses incompatible layer settings.
[Future feasibility work](investigations/protective-refusals.md) is deferred.

Split avoids a redundant archive-sized allocation. Production builds avoid
repeated TypeScript checks and Vitest avoids duplicate workspace discovery.
The mobile dialog keeps its actions visible while the warning scrolls. Long
filenames wrap without pushing the main action off screen.

### Independent reviews

- Claude passed the maintenance cleanup at
  `975d96bb210dfde35fa85243b9e0f06f800b00f4` and reviewed the UX-011 design.
- Claude passed the implementation at
  `a0bc0b5adde4d76d6d6a41b27a415340b8747b82`. In 636 comparisons, 476 ordinary
  outputs were byte-identical, 151 protective refusals remained the default
  and the other nine failures were unchanged. The review identified mobile
  layout and regression coverage improvements.
- Claude passed the focused closure review at
  `63961dc83dc8acef94c6f8aaa5d402c3bcc2a2cb`. The corrections cover WebKit
  dialog scrolling, long filenames, navigation during review or processing,
  and distinguishing copying failures from protective refusals.

### Preview acceptance

After closure review, Linux CI exposed overflow in the Organize Pages toolbar.
The CSS correction lets labels and controls wrap on narrow screens. Both the
width and height checks passed without changing the tests.

The owner completed all smoke checks and accepted the Cloudflare preview at
`5963d2878b5d1e2de063e7c4c29e4b88f5db36c1`. All five preview files matched
the local build byte for byte. All four tools worked in Chromium, Firefox
and WebKit with network access blocked after loading. Checks covered the
default refusal, cancellation, confirmed exports and warnings beside affected
results and ZIP downloads.

### Production verification

After the rebase and merge, all five files served by localfiles.org matched
the accepted build byte for byte, with no added scripts. All four tools
created files in Chromium, Firefox and WebKit with network access blocked
after loading. Split and Organize produced no file on the default refusal
or cancellation. After explicit confirmation, warnings stayed beside the
affected results and the Split ZIP download. The 13 focused regression
checks passed on the live site.

## 1.7.1

Released on 2026-12-31 from `2bf8846`, tagged `v1.7.1`.

Corrects defects that an independent review of 1.7.0 found. Some of them left content in new
files that these do not show. A second review covered the corrections as of `2a44e93`, and a
third one those as of `133ebcb`. Neither passed them, for the reasons given below. The third
one accepted all but how patterns are treated. After that was corrected, the independent
closure review of `18f58ec` (`18f58ec484111f91cc78d3bcf34cc57a42f29586`) passed on 2026-12-31,
with no finding that prevents a release. Since then, only documents and the version number have
changed.

Files made with earlier versions are not corrected. They have to be made again from the
originals.

"Confirmed" means that a local build of that version, or of its PDF code, showed the defect
with synthetic PDFs, in the project's own tests, an independent review, or both. The
application itself was only tried in 1.7.0. All other versions are inferred from the code or
were not checked.

| Defect                                                                             | Tools                                      | Confirmed in    |
| ---------------------------------------------------------------------------------- | ------------------------------------------ | --------------- |
| Content of pages that were left out stays recoverable                              | Split PDF, Delete Pages                    | 1.5.0 and 1.5.1 |
|                                                                                    | Split PDF, Organize Pages after a deletion | 1.6.0 and 1.7.0 |
| Lower-case codes in names make hidden layers visible                               | Remove Metadata, Rotate Pages              | 1.5.0 and 1.5.1 |
|                                                                                    | Remove Metadata, Organize Pages            | 1.6.0           |
|                                                                                    | All tools                                  | 1.7.0           |
| Lower-case codes in names make pictures disappear                                  | All tools                                  | 1.5.0 to 1.7.0  |
| Metadata values in objects of their own stay                                       | Remove Metadata                            | 1.5.0 to 1.7.0  |
| An invalid date makes the page go blank                                            | Remove Metadata                            | 1.7.0           |
| A date in another form, or a title that is not text, prevents opening the PDF      | See below                                  | 1.5.0 to 1.7.0  |
| A date that does not exist, such as February 30, is shown as another one in Chrome | Remove Metadata                            | 1.5.0 to 1.7.0  |
| The previous merged PDF is offered while PDFs are opened                           | Merge PDF                                  | 1.7.0           |
| A merged PDF is lost if none of the PDFs added in Merge PDF itself can be used     | Merge PDF                                  | 1.7.0           |

Before 1.5.1, Split PDF and Delete Pages kept such content of removed pages in any case.

Two different defects can make a hidden layer visible. Up to 1.6.0, Split PDF and Merge PDF,
and up to 1.5.1, Delete Pages and Reorder Pages, did not copy the settings of layers at all,
so any hidden layer became visible. 1.7.0 corrected that. The tools in the table did copy
them, but names with lower-case codes no longer matched.

In 1.5.0 to 1.6.0, the invalid date is read in the same way as in 1.7.0, so the page probably
goes blank there as well. That was not tried. In 1.7.0, a PDF whose date has another form or
whose title is not text could not be chosen on the start page, or in Split PDF, Merge PDF, or
Remove Metadata. When it was chosen in Organize Pages itself, it could be opened and saved.

**Content of pages that were left out.** To find out which shared pictures and drawings a
kept page uses, the tools searched its content for names such as `/Im2 Do`. They also found
them in text, comments, lists, and the data of inline images, where they mean nothing. The
content of the removed page then stayed in the new file, not shown but recoverable. The
tools now read page content by the rules of PDF. No existing parser could be used: PDF.js
does not offer its own and leaves out the names, and that of pdf-lib reads objects, not
drawing commands.

The first correction, `091fb60`, was not enough. The second review showed two mistakes, both
in PDFs made for that purpose:

- It took what looked like the end of an inline image for its end, if what followed looked
  like valid commands. The data of an image can contain both. So a name in it counted as
  certainly used, and the drawing of a removed page stayed in the new file.
- It joined the streams of a page with line breaks. A line break ends a comment, but PDFium
  and Poppler go on with the comment in the next stream, and PDF.js does not. So the page
  could mean something else to the tools than to some viewers. Content of a removed page
  could stay, and a drawing that the kept page shows in PDFium and Poppler could be missing
  from the new file without a message. 1.7.0 does not lose drawings in this way.

The rule became stricter. A name is meant to count as used if any of the viewers that were
compared would use it, but as certainly used only if all of them are known to. The end of an
inline image is certain only if the size that follows from its entries, its encoding, and the
first text that looks like an end all agree. After an image for which they do not, nothing
counts as certain. The tools know where one stream ends and the next one starts, and read the
page in both ways if a comment may go on. As before, they create no file if a removed page
uses something that a kept page uses only perhaps, unless another kept page certainly uses the
same object. Then it belongs in the new file anyway.

The third review showed that `133ebcb` did not follow this rule for patterns, which fill an
area with a repeated drawing or a shading. A page selects one by its name, after a color space
for patterns and, for a pattern without colors of its own, a color. The tools took any such
name as certainly used, whatever the color space was and however many numbers preceded it. With
32 numbers in a color space for gray, no viewer in the review showed the pattern, but the
drawing stayed in the new file. With one number too many, viewers differed.

The tools do not interpret colors in general. A pattern now counts as certainly used only if it
is selected in one of the usual ways: one with colors, or a shading, in the color space for
patterns without a number; one without colors in a color space for patterns that is based on
gray, RGB, or CMYK, with as many numbers as that has. The color space has to be set in the same
content, with no other color and no return to an earlier state since. In every other case the
pattern is only perhaps used. It stays if no removed page uses it, or if another kept page
certainly does. Otherwise no file is created. Three related mistakes, found while this was
corrected, are corrected as well:

- A name that a pattern uses but does not have in its own list of resources counted as
  certainly used. PDFium and Poppler show nothing for it.
- So did a pattern within a pattern without colors, or within a character of a font that has
  none.
- A pattern that is selected with `sc` or `SC`, which only MuPDF accepts, was missing from the
  new file.

**Names with lower-case codes.** PDF allows `/In#6b` and `/In#6B` for `/Ink`. pdf-lib 1.17.1
understands only the second. It wrote the first as a different name, so what referred to
it no longer matched. This affected every kind of name: the internal names by which pages
refer to layers, pictures, and graphics states, and the keys of the settings themselves. A
layer was shown although it is hidden in the original, for example, if the PDF writes the
key `/OFF`, which lists the hidden layers, as `/#4fFF`. The name of a layer that a user sees
does not matter. The project now applies a small patch to pdf-lib,
`patches/pdf-lib@1.17.1.patch`, which pnpm installs and checks like the library. Names with a
`#` that no code follows are not valid, and viewers read them in different ways. They are
written exactly as they were.

**Metadata.** Remove Metadata deleted the fields, but not values that the PDF stores as
objects of their own. It now deletes those that only the removed fields use. What
something else uses stays, for example a title that is also the text of a bookmark, or a
value that an earlier saved version of the PDF uses as well. The tool now says so next to
its button and its result.

Every part of a date is now checked. A date that does not exist is shown as one that cannot
be read. Before, Chrome showed March 2 for February 30, and Safari could not read it.

**How this was checked.** All of it with synthetic PDFs:

- New files were searched after decompressing all of their content with pypdf and qpdf, and
  compared as images in PDFium, Poppler, and MuPDF. 86 PDFs made for this, some of them
  after the description of those in the second review, went through Split PDF and Organize
  Pages. 50 of them also went through the application in Chromium and WebKit, with the ZIP of
  Split PDF. No new file had a drawing of the removed page that the kept page does not show,
  and all kept pages looked the same.
- What the reader finds was compared with the drawings that PDFium, Poppler, MuPDF, and
  PDF.js paint, on random pages full of misleading and invalid content, but without patterns.
  In earlier runs, this found faults, which were corrected. In the last 20,000 pages, the
  reader missed nothing that any of them painted, and nothing that it treated as certain was
  missing in one of them. The reader of `2a44e93` had 818 faults on 2,500 pages. It had only
  been compared with what at least one viewer found, which does not show that all agree.
- The use of patterns was compared in the same four viewers in 93 ways to select one, valid and
  invalid. `133ebcb` took 39 of them as certain although a viewer did not show the pattern. The
  corrected version still does for two of them, which are named below. 32 pairs of PDFs, with
  the examples of the third review among them, went through both tools and through the
  application in Chromium and WebKit, once with one list of resources for both pages and once
  with separate lists that refer to the same pattern. If the removed page uses the pattern as
  well, no new file had it unless both PDFium and Poppler show it on the kept page.
- 14 PDFs with ordinary patterns on three pages, six of them made by Chromium, were separated
  in every way. All pages looked the same in PDFium and Poppler. One of them is now refused, with
  a pattern in a color space based on an ICC profile.
- About 7,400 older synthetic PDFs gave exactly the same files, or the same refusals, in
  `133ebcb` as in `2a44e93`, except for five with an invalid command, `/Im1 (a) Do`. PDFium
  takes the text for the name of the picture. Four of them are now refused, and one new file
  keeps more of its own page. The correction for patterns changed the result for 49 others: all
  are now refused, because a pattern lacks what it uses in its own list, or is used within a
  character of a font.
- The closure review made its own 59 PDFs with two pages and checked 104 files that the
  application had created in Split PDF, its ZIP, and Organize Pages. None had content
  of the removed page that it should not have, and all kept pages looked the same in PDFium and
  Poppler. It accepted two of the limitations below: content that is validly selected but
  cannot be seen, and PDF.js stopping at a pattern that does not exist.

The files of the Cloudflare preview were identical to those of the reviewed build, with no
added scripts. All four tools worked there in Chromium, Firefox, and WebKit, requested only
the site's own files, and stored nothing in the browser. In Chromium and Firefox, the new files
were created with the network switched off once the tool had loaded. The owner's own checks
passed as well, and the owner accepted the preview for release.

After the release, localfiles.org served files identical to the reviewed build, with no
added scripts. All four tools created their files there in the same three browsers, under
the same conditions and with the same results as in the preview. Split PDF and Organize Pages
refused the PDF for which it is unclear what the kept page uses, and created no file.

Known limitations:

- None of this is redaction, sanitization, or a forensic guarantee. "Certain" describes what
  the tools assume. It is based on tests with the kinds of content named here, not a proof for
  every PDF, and two reviews found content for which it was wrong. That viewers agree was
  tried with the four named above. Adobe Acrobat and Apple's viewers were not compared. That
  they read such content in one of the same ways is an assumption.
- Remove Metadata clears eight common fields. Other fields, XMP metadata, and data of other
  programs stay, as before. So do values that something else in the PDF uses, and those of an
  earlier saved version of the PDF, if that version is still in the file. That can be the
  same value that the tool showed. Organize Pages keeps earlier versions as well if no page is
  deleted.
- What a kept page refers to by a valid command stays, also if nothing of it can be seen, for
  example, because it is outside the page, or because a pattern is selected but nothing is
  painted with it or its own area is empty.
- A damaged PDF may display less content in the preview than in other PDF viewers. Content
  referenced by pages you keep can remain in the exported file even when the preview stops
  displaying it. PDF.js, which draws the preview, stops at some damaged resources, such as a
  pattern that does not exist. This does not make it unclear what the page uses: the other
  viewers show what follows, so it counts as certainly used. In the review, the new file looked
  the same as the original in PDF.js, PDFium, and Poppler.
- More PDFs are refused when pages are left out. This only happens if a page that is left out
  uses a picture, drawing, pattern, or other such object that a kept page might use as well,
  but not certainly, and no other kept page certainly uses it. Both pages have to refer to the
  same object. It does not matter whether they do so in one list of resources that they share,
  or each in its own. Then a kept page is refused if it selects a pattern in an unusual way, as
  described above. This includes some valid ways, such as a color space based on an ICC profile
  or a pattern within a character of a font. It is also refused if something follows
  - an inline image that is compressed in the way of a photo or a fax, with LZW or run
    lengths, or with prediction, that has colors that the page defines, whose data starts
    after a line break of two characters, has another size than it should, or contains what
    looks like its end,
  - a comment at the end of a stream without a line break, if the next stream goes on in the
    same line,
  - or an invalid command.
- An inline image without a valid size makes the whole page unclear, because some viewers run
  its data as commands.
- Leaving out pages takes longer, up to about twice as long as in 1.7.0 for PDFs with very much
  page content. 20 MB of it took 2.3 seconds instead of 1.4 in one test, and 63 MB took 3.8
  seconds instead of 1.8 in another, before the correction for patterns.

## 1.7.0

Released on 2026-12-31 from `a5386be`, tagged `v1.7.0`.

Split PDF and Merge PDF show pages in the same way as Organize Pages:

- In Split PDF, a click or tap on a page starts a new file there, and groups of pages can
  be left out. An interval or typed ranges fill in the same groups.
- In Merge PDF, PDFs are put in order by their first pages. A removed PDF keeps its place,
  can be restored, and stays selected for the other tools.
- Both have undo and redo. Thumbnails can be resized and pages magnified in all three
  tools. This never changes the document or a new PDF.

Previews never decide what is created. If the pages of a PDF cannot be shown, it can still
be split by page numbers, and merged.

Both tools now keep hidden layers hidden (PDF-LAYERS-001). Which layers are hidden is a
setting of the document, not of its pages, and up to 1.6.0 these tools copied only pages.
Content on a hidden layer could become visible in the new file. Files made that way have
to be made again from the originals.

- Split PDF copies the settings of the layers that the pages of each file use, and no
  names of other layers.
- Merge PDF keeps the settings of a PDF that is the only one with layers. For several, it
  gives each layer the state it has in its own document, and joins the lists of layers,
  exclusive groups, locks, and rules for the screen and for print.
- Merge PDF refuses to combine several PDFs with layers if one of them has alternative
  layer configurations. They cannot be kept, and Chrome can use one instead of the
  default, so hidden content could become visible there. PDFs that take different kinds
  of layers into account are refused as well.
- Only entries that layer settings are made of are copied, never a private entry, or a
  page or stream that a setting refers to by mistake. This also applies to deleting pages
  in Organize Pages, where such PDFs could give an unreadable file in 1.6.0.

Organize Pages no longer creates a file from the wrong PDF. This fault came with 1.6.0. When
another PDF was chosen while one was being opened, the previous one could finish opening in
the few milliseconds before the tool had taken in the choice. This could happen when a PDF
was opened for the first time, when it was opened again after returning to the tool, and
when the other PDF had been chosen in another tool:

- If both had the same number of pages, the new file was made from the previous PDF, while
  the page showed the name and the pages of the chosen one. In all cases that were
  reproduced, the new file was named after the previous PDF. If both PDFs had the same
  filename, the name did not reveal the mistake.
- If the numbers differed, an error that named the previous PDF appeared, and the chosen one
  was not opened. No file was created.

This took a coincidence of milliseconds. In tests with fast automatic clicks, about one
switch in a hundred went wrong. How often it happened in ordinary use is not known. Files
were always processed locally, but a file made this way could hold the content of a PDF that
the user did not mean to use. Files made in 1.6.0 after switching between PDFs are worth
checking. Now the tool compares the very file that was opened with the one chosen last, not
its name or number of pages.

An independent review of that correction passed. It found a second, similar gap. The page
names a newly chosen PDF at once, but a tool takes it in slightly later: 1 to 5
milliseconds, and up to about 185 on a simulated slow device. Until then, the tool still
worked with the previous PDF:

- If the button that creates the file was pressed in the gap after another PDF was chosen, the
  new file was made from the previous PDF, and stayed available. The page showed the name of
  the chosen PDF. The file itself was named after the previous one, or `page-1.pdf` and so on
  in Split PDF. This affected Split PDF and Remove Metadata in 1.5.1 and 1.6.0, Organize
  Pages in 1.6.0, and Reorder Pages, Rotate Pages, and Delete Pages in 1.5.1.
- If Merge PDFs was pressed in the gap after a PDF was added, the merged PDF could lack it, in
  1.5.1 and 1.6.0. The page said, for example, that it was using 3 PDFs, but offered a merged
  PDF of only two, and that file stayed available. Its name is always the same, so only its
  pages show this. No case was found in which a merged PDF contained a PDF that had been
  removed.
- Remove Metadata, and Reorder Pages, Rotate Pages, and Delete Pages in 1.5.1, could also go on
  saying that they were reading the PDF until they were reset.
- A file made before the choice changed was still offered during the gap, in every tool.

Tests that slowed the page down showed this in local builds of 1.5.1 and 1.6.0. For Merge PDF,
the reviewer also reproduced it with real mouse clicks aimed at the gap: on a browser slowed
six times, about half of the attempts left a wrong file. At normal speed, four clicks hit the gap in
1.6.0, and none did. How often it happened in ordinary use is not known. Versions before 1.5.1
were not checked. Files made in 1.5.1 or 1.6.0 shortly after choosing or adding a PDF are worth
checking.

Now every tool compares the very files it holds with those chosen, each time it is shown. If
they differ, it creates and offers nothing until it has taken in the new choice. Merge PDF
compares all its files. A PDF that is left out of the merge is still one of them, and a file
that cannot be opened does not block the others.

An independent closure review of this correction passed for all four tools, in Chromium,
Firefox, and WebKit. Every file it created held only the chosen PDFs. Its one condition was
that the release texts had to describe the fault of Merge PDF correctly, which they now do.

For PDFs without layers, files from Split PDF and Merge PDF were identical to those of
1.6.0 when the time and random values were fixed.

The owner tested Split PDF, Merge PDF, and the parts they share with Organize Pages on a
desktop computer and on a real Android phone in Chrome, and accepted them. The correction
for layers and the final changes to the text of the site came later. The owner accepted
the text separately.

An independent review found nothing that prevents a release. It led to three corrections:
dragging in WebKit could stop working in Merge PDF, unusual layer settings could make a
new PDF unreadable, and typed Split ranges could be lost without a way back. An independent
closure review confirmed all three. It found one minor side effect, listed below as
SPLIT-004.

The owner checked pages 1 and 4 of a merged PDF with hidden layers in Adobe Acrobat, and
they were displayed as expected. A separate check with Ghostscript 10.05.1 also passed:
the pages looked exactly like those of the originals, on the screen and in print, each
layer could be switched on by itself, and the layers and their locks were right.

The files of the Cloudflare preview were identical to those of a local build, with no added
scripts. All tools requested only the site's own files there and stored nothing in the
browser. The owner then accepted the preview. After that, a failed test in CI led to the
corrections for replaced PDFs in all four tools, which that preview did not contain. The
same checks passed for the final preview, and the owner accepted it for release.

After the release, localfiles.org served files identical to the reviewed build, with no
added scripts. All four tools created their files there in Chromium, Firefox, and WebKit.
In Chromium and Firefox this was done with the network switched off once the tool had
loaded and, except in Remove Metadata, pages were shown. The only requests were for the
site's own files, and nothing was stored in the browser. The tests for replaced PDFs passed
there in Chromium.

Known limitations:

- Not tested on an iPhone, in Safari itself, or with a screen reader. WebKit, the browser
  engine of Safari, was tested on Windows. Large PDFs may need more memory than a phone
  has.
- Keeping a layer hidden is not redaction. Its content stays in the file, and anyone who
  has the file can make it visible.
- Split PDF and Merge PDF do not keep actions or scripts of the document, so a layer that
  only they hide is shown. The page previews show it too.
- PDF programs do not all follow layer settings in the same way. For example, Chrome shows
  annotations on hidden layers, also in the original.
- MuPDF 1.26.11 misinterprets layers that have the same name in a merged PDF, which can
  happen if two PDFs each have a layer with that name. In a copy in which one of the two
  had another name, it did not. Acrobat and Ghostscript display the merged PDF correctly.
- Merge PDF refuses alternative layer configurations also if they would change nothing. If
  both PDFs that the message names have the same filename, it does not show which is which.
- If the pages of a PDF cannot be shown, Split PDF has no undo. Choosing an interval of
  several pages and then Custom Ranges fills in single pages instead of ranges. The new
  files match what the field shows. The [feature backlog](FEATURE_BACKLOG.md) records this
  as SPLIT-004.
- If the part of the site that draws pages cannot be loaded, for example without a
  connection, Split PDF and Merge PDF say that the pages of the PDF cannot be shown,
  although nothing is wrong with the PDF.
- On a narrow screen with a font much wider than those of phones, the bar at the bottom of
  Merge PDF can cover the lower edge of the form that moves a PDF to a position. Scrolling
  uncovers it.
- If a short PDF finishes opening while the list of Use a different PDF is shown, choosing
  it again can leave the area for its pages empty until the size of the window changes. No
  wrong file is created. 1.6.0 does this in Organize Pages as well. The backlog records it
  as UX-010.
- For about a tenth of a second after returning to a tool, the control that magnifies a
  page does nothing.
- Splitting a PDF with thousands of pages into very many files can freeze the page for
  several seconds.
- The limitations of 1.6.0 about previews, dragging by touch, and turning an Android phone
  also apply to Split PDF and Merge PDF. Those of 1.5.1 about both tools still apply,
  apart from the one about hidden layers.
- Found after the release: Split PDF and Organize Pages can keep recoverable content of
  pages that were left out, every tool can show hidden layers if internal names in the PDF
  contain lower-case character codes, and Remove Metadata can keep recoverable values. See
  [the corrections for 1.7.1](#171).

## 1.6.0

Released on 2026-12-30 from `686058a`, tagged `v1.6.0`.

Organize Pages replaces Reorder Pages, Rotate Pages, and Delete Pages. It shows the
pages as thumbnails and does all three jobs in one place. The
[investigation](investigations/organize-pages.md) describes the design, the checks,
and the measurements.

How the new PDF is made depends on whether pages are deleted:

- If every page stays, a copy of the document is changed in place, so everything in it
  stays, apart from custom page labels when pages move.
- If pages are deleted, the kept pages go into a new document, as in 1.5.1, with the
  same refusal when shared content cannot be told apart. Document features are then
  added back from a fixed list: bookmarks, form fields, layers, named destinations,
  properties such as title and author, and viewer settings. Anything not on the list is
  left out. That includes attached files and scripts of the document, because nothing
  shows which pages they are about.

Organize Pages is not a redaction, metadata removal, or sanitization tool. The kept
pages stay as they are, including files attached to a comment and scripts of the page,
a form field, or a link. Document properties can mention deleted pages.

Merge PDF, Split PDF, and Metadata Removal are unchanged. For the same documents, their
files were identical to those of 1.5.1 when the time and random values were fixed.

An independent review of the application found it ready for release and reported two
minor limitations, which are listed below. The owner then tested the same build on a
desktop computer and on a real Android phone in Chrome, and approved it for release.

After the release, localfiles.org served files identical to the approved build, with no
added scripts. All four tools created their files there in Chromium, Firefox, and
WebKit. In Chromium and Firefox this was done with the network switched off once the
tool had loaded and, for Organize Pages, a PDF was open. The only requests were for the
site's own files, and nothing was stored in the browser.

Known limitations:

- Found after the release and corrected in 1.7.0: in rare cases, the new PDF is made from
  the previous PDF if another one is chosen just as the previous one finishes opening.
- Found after the release and corrected in 1.7.0: if the button that creates the file is
  pressed within milliseconds after another PDF was chosen, Organize Pages, Split PDF, and
  Metadata Removal can use the previous one. If it is pressed that soon after a PDF was
  added, the file from Merge PDF can lack it.
- Organize Pages was not tested on an iPhone, in Safari itself, or with a screen reader.
  Large PDFs may need more memory than a phone has.
- On an Android phone, after turning it from landscape back to portrait, the page
  sometimes fills only part of the width of the screen until the next swipes.
- A page can be held and dragged by touch only once the view is at rest. If it still
  glides after a swipe, the browser goes on scrolling and the page stays in its place.
  This was found in an emulated phone.
- When pages are deleted, the new PDF has no accessibility tags, attached files, or
  scripts of the document. The tool says so if the PDF has any. Forms that rely on these
  scripts may stop calculating or checking values.
- When pages are deleted, bookmarks stay only if they lead to a kept page, another file,
  or a web address, or run a simple viewer command such as going to the next page.
  Others are removed, for example those that run a script, send a form, or switch
  layers. A bookmark that opens an attached file can stay and still name that file, but
  the file is gone.
- In a malformed PDF, the color or style entry of a bookmark can hold an attached file.
  If that bookmark stays after pages are deleted, so does the file.
- The message that attached files were not kept is about files attached to the document.
  It does not say that the same file can stay in the new PDF because a comment, a link,
  or a page that is kept also uses it.
- When pages are deleted, the new PDF also has no custom page labels, article threads,
  XMP metadata, or XFA form data. The tool does not say so. If the title and author are
  only in the XMP metadata, and not in the usual document properties, they are lost.
- A digital signature is no longer valid in any new PDF. The signature field stays.
- Links that give their target as a page number instead of a page keep that number, so
  they can lead to the wrong page after pages are moved or deleted. If pages are moved
  and none is deleted, this also applies to bookmarks and to the page on which the PDF
  opens.
- Thumbnails can miss Chinese, Japanese, and Korean text whose font is not embedded.
  The new PDF is not affected.
- The first PDF opened in Organize Pages needs a connection, because the browser then
  downloads the part that draws pages. After that the tool works offline until the page
  is reloaded.
- The limitations of 1.5.1 about refused, damaged, and unusual PDFs also apply to
  Organize Pages. Those about Split PDF and Merge PDF still apply.

## 1.5.1

Released on 2026-12-29 from `464692d`, tagged `v1.5.1`.

A correction to Split PDF and Delete Pages. Their files could still contain
content of the pages that were left out: not shown, but recoverable. The defect was
in every earlier version. It was found during development, not through a report.

The tools copied each page together with everything it referred to. That could be
another page, a form field or comment on another page, or a list of pictures and
other content that several pages share. Such lists can belong to the pages or to
anything drawn on them, such as stamps, patterns, and some fonts. Now the tools
follow what the kept pages draw, and leave out what only other pages use. Merge
PDF, Reorder Pages, Rotate Pages, and Metadata Removal keep every page, so they
were not affected.

Sometimes it is impossible to tell whether a kept page uses content that a removed
page also uses. This happens if part of the kept page cannot be read, or if
something drawn on it uses a name that it does not define and that PDF viewers look
up in different places. Split PDF and Delete Pages then stop with an explanation and
create no file, because the result could either keep content of a removed page or
lose content of a kept one. Split PDF creates none of its files if one of them is
affected. Saving the PDF again with another program may help, but only if that
program rewrites the content of the pages.

Generated files, including those in ZIP downloads, were checked by searching all of
their decompressed content for text, pictures, comments, and form values of removed
pages, using tools that share no code with the application. Kept pages were
compared with the original as images from three independent PDF renderers and as
text. All documents were synthetic. An independent review of the final version had
no open findings.

After the release, localfiles.org served files identical to the reviewed build, with
no added scripts. The browser tests of the correction passed there in Chromium,
Firefox, and WebKit, and all six tools worked with the network switched off.

What changed for kept pages:

- Links between kept pages work again. A link to a removed page stays visible but
  does nothing.
- A form field that spans several pages keeps only its parts on the kept pages.
- Article threads and document-part data are no longer copied.

Known limitations:

- Found after the release: if the name of something that only a removed page uses appears in
  text, a comment, or picture data on a kept page, it can still stay in the new file, not
  shown but recoverable. See
  [the corrections for 1.7.1](#171).
- Found after the release and corrected in 1.7.0: if the button that creates the file is
  pressed within milliseconds after another PDF was chosen, every tool except Merge PDF
  can use the previous one. If it is pressed that soon after a PDF was added, the file from
  Merge PDF can lack it.
- This is not redaction or sanitization. Whatever belongs to a kept page stays,
  including hidden or cropped content, whole fonts that were shared with removed
  pages, and data that other software stored with the page. Such data may describe
  the whole original document.
- A page that the original holds but no longer lists is left out. Parts of it, such
  as its text or a comment, stay if a kept page refers to them directly.
- If a kept page cannot be read and nothing shows that it shares content with a
  removed page, everything it refers to stays. That can include its own copy of
  something that a removed page has as well.
- As before, content on a layer that the original hides can become visible in files
  made with Split PDF, Delete Pages, Merge PDF, and Reorder Pages. Which layers are
  hidden is a setting of the document, and these tools do not copy it. Version 1.7.0
  corrects this (PDF-LAYERS-001).
- Some PDFs are refused, as described above, although viewers can show them.
- As before, files that Split PDF and Delete Pages make from a damaged or malformed
  PDF may not keep everything that the original shows, and the tools may not warn
  about it. If a damaged part refers to other parts of the PDF, those references are
  not copied correctly. A picture inside a damaged drawing can then disappear, for
  example. Compare such files with the original before relying on them, and keep the
  original. The other tools were not tested for this.
- As before, pictures and other resources can disappear in files made with any of
  the tools if their names contain character codes written in lower case, such as
  `#6b`. Found later: a hidden layer with such a name can become visible.
- Split PDF and Delete Pages now read what each kept page draws, so pages with very
  much content need more time and memory. In a test, a page with 30 MB of drawing
  commands took about 2 seconds and 1.2 GB of memory, compared with 0.1 seconds and
  0.2 GB in 1.5.0. With 120 MB, it took about 14 seconds and 4.4 GB.
- Files made with earlier versions are not corrected by the update or by the other
  tools. They have to be made again from the original.
- As before, files from Split PDF and Delete Pages have no bookmarks or
  accessibility tags, their form fields may not be fillable, and links that use
  named destinations do nothing.
- In files made with Reorder Pages and Merge PDF, links between pages can lead to
  the wrong page. These tools can also fail on long documents whose pages link to
  each other. Neither problem exposes content.

## 1.5.0

Released on 2026-12-29 from `836e588`, tagged `v1.5.0`.

File-first entry (FILE-WS-001) is the main addition. Users can choose files
first, see the tools that suit them, and keep the same files while moving between
tools. Choosing a tool first still works, and when several files are selected, a
tool that takes one PDF asks which to use.

Other improvements since `1.5.0-rc1`:

- Changing the PDF, its pages, or the file order while a tool is running cancels
  that run instead of showing an outdated result.
- Gave every tool the same two ways back. Reset tool undoes the work in that tool
  and keeps the files. Clear files ends the whole session and returns to the home
  page.
- Simplified Split PDF to two plain-language modes: a page interval that
  defaults to one page, and custom ranges.
- Added zero-padded sequence numbers to single-page Split PDF outputs and
  sortable `part-N-` prefixes to range-based outputs so generated files retain
  their intended order in lexicographic sorting and ZIP archives.
- Added natural numeric filename sorting for newly selected Merge PDF batches
  without changing existing or manually arranged file order.
- Added a shared professional PDF file picker across the implemented workflows,
  preserving native file input behavior while improving drag-and-drop and
  keyboard accessibility.
- Refined the app shell with hash navigation correctness, a clearer header
  hierarchy, a more compact hero, and a shared content rail for the header,
  hero, workflows, Redact limitation, and Privacy section.
- Made trust and limitation cues easier to verify through prominent Privacy
  access, source/license/privacy/security links, and an explicit unavailable
  state for Redact PDF.

Manual checks of the release candidate at `671387e` were done on Windows, with
Adobe Acrobat Reader, and on Android. Of 14 checks, 13 passed. The other, using a
tool by keyboard with a screen reader, was skipped.

Reset tool, the current Clear files behavior, and the marked Privacy section came
out of those checks. They were then covered by eight targeted manual checks at
`4136b1b`, including checks on Android, and all eight passed. The position of
Clear files, the smaller second line of the home page headline, and the removal
of a repeated privacy notice from the home page came later. The owner approved
them in a final visual check.

After the release, localfiles.org served files identical to a build of `836e588`,
with no added scripts. The automated browser tests that can run on a deployed
site passed there, and all six tools worked with the network switched off.

Known limitations:

- LocalFiles has not been tested with a screen reader.
- LocalFiles has not been checked in Safari on an Apple device.
- If a second file finishes opening while a single-PDF tool is using the only
  one available, the tool asks which PDF to use and keyboard focus is lost. Work
  returns when the first PDF is chosen again. The same question can appear
  briefly when an older file opens before the one just picked.
- While other files are opening, a file that cannot be read may be reported both
  in the tool and above it.
- Cancelling discards the result, but the PDF work already started may still
  finish in the background.

## Foundation and Prototype

The project began as LocalDocs with a privacy-first premise: useful document
workflows should run locally whenever feasible, with no surprise uploads.

The foundation established:

- a pnpm monorepo with application, domain, PDF, UI, and configuration
  boundaries;
- a static React/Vite browser application;
- the `PdfAdapter` boundary around PDF implementation details;
- automated format, type, lint, unit, browser, and build checks;
- a threat model and an accepted local-first processing decision; and
- review practices for privacy-sensitive changes.

The fuller foundation narrative is preserved in
[`archive/project-history.md`](archive/project-history.md).

## V1 Core PDF Toolkit

The initial product milestone delivered local browser workflows for:

- Merge PDF
- Split PDF
- Reorder Pages
- Rotate Pages
- Delete Pages
- Metadata Removal

The product also established conservative limits: Metadata Removal is not
described as forensic sanitization, and browser redaction remains unavailable
because the current stack cannot provide the required guarantee.

The completed V1 specification is archived at
[`archive/v1-product-spec.md`](archive/v1-product-spec.md).

## V1.5 Workflow Polish and Release Candidate

The V1.5 milestone focused on making the existing toolkit easier to use before
external feedback. It added or completed:

- persistent export result panels;
- clear-document and reset-order actions;
- collapsible feature content;
- drag-and-drop page reordering with button alternatives;
- Split PDF ZIP export with stale-output and ZIP32 safeguards;
- stronger Split range validation;
- Metadata Removal suffix idempotency; and
- wording, label, and status-announcement polish.

The resulting `1.5.0-rc1` candidate passes the repository's automated release
checks documented at the time of the milestone. The final release followed as
`1.5.0`.

The detailed plan is preserved in
[`archive/v1.5-product-spec.md`](archive/v1.5-product-spec.md).

## Pre-Public-Launch Rename

The project was renamed from LocalDocs to LocalFiles before public launch to
support a broader future of privacy-first local file processing. Current code,
packages, copy, and domain branding use LocalFiles. Historical commits,
tags, and release records retain their original context where useful.
