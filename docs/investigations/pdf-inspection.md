# PDF Inspection and Text Investigation

**Status:** The owner accepted the prototype on 2026-12-31. Inspect PDF is part of 1.8.0, and
[its independent closure review passed](../RELEASE_HISTORY.md#180).

Investigation does not imply a commitment to ship.

## Question

What can LocalFiles tell about a PDF reliably, in the browser, with the two PDF
libraries it already has? What must it leave uncertain?

## Approach

Each library sees what the other one does not:

- **pdf-lib** keeps every object of the file, also those that nothing leads to any
  more. The inspection uses it for the structure:
  `packages/pdf/src/inspect.ts`.
- **PDF.js** interprets fonts and drawing commands. The text comes from it:
  `packages/pdf/src/text.ts`.

PDF.js gives empty text for a page with missing or damaged commands, without an error. Only
both together can tell such a page from an empty or a scanned one, and only if the damage
is [noticed](#incomplete-results).

A count of zero means "none" only if every object could be read. If not, Inspect PDF
says that the PDF may contain some. A PDF is never changed, its scripts never run, and
its links are shown as text only. A PDF without any pages is refused as unreadable.

### Incomplete Results

What was read is always kept, and marked as incomplete where a read failed:

- **Annotations and form fields** are found through the list of each page. If a list or
  one of its entries is missing, is something else, or does not say its kind, neither
  search says "none", and a count is given as "at least". Scripts, files, addresses, and
  signatures are searched for in all objects, so they do not depend on these lists.
- **Form fields** are also uncertain if the form, its list of fields, or a list within a
  field is there but leads to nothing or to something else. If the whole form is lost, so
  are scripts, because an XFA form could have some. A form with an empty list, or without
  one, has no fields.
- **Scripts, addresses, and other actions** are all uncertain if an action that the document
  names cannot be read or does not say what it does, because it could be of any kind. This
  covers actions on opening, those of the document, pages, links, form fields, and
  bookmarks, named scripts, and actions that follow another one. If only the script or the
  file of an action cannot be read, the action is listed and says so.
- **Words of a comment** that cannot be read are told from a comment without words.
- **Text of a page** is called "Maybe incomplete" if any part of the commands of the
  page, or any drawing that the page lists, is missing or cannot be decompressed. It is not
  checked whether the page uses that drawing, so this can be too cautious.
- **Properties** that were added to the eight standard ones are listed up to 200, and so are
  XMP properties. Both come with their full number, because all of them are read before the
  list is cut. XMP metadata that is too long or not written as it should be is
  not listed, and no number is given.

Not noticed, so nothing is said about it:

- Damage that can still be decompressed, such as changed letters or commands.
- References to objects that are not in the file, other than those above. For example, if all
  standard properties or all bookmarks are missing, it looks as if there were none. A form
  field whose value is missing counts as not filled in.
- Actions of a kind that the format does not define, unless they have a script.

## What Can Be Detected

"Reliable" means that the format says it in a fixed place, and that the search covers
all objects of the file. It always assumes that every object can be read.

| Area                     | Reliable                                                                     | Best effort                                                                                                    | Not supported                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Pages                    | Count, rotation, size as shown                                               | A picture on a page suggests a scan, but does not prove one                                                    | Whether something visible is covered                                                                       |
| Properties               | The eight standard ones, and added ones                                      | Dates that do not follow the format are shown as written                                                       |                                                                                                            |
| XMP metadata             | Whether there is some, for the document and for each object that has its own | Names and values, in both common ways of writing them. Which pages show the object                             | The meaning of company-specific entries                                                                    |
| Attached files           | In the list, behind comments, and as associated files                        | Left-over ones that nothing leads to                                                                           | What is inside of them                                                                                     |
| Layers                   | Names, and which are hidden at first, by the default settings                | Layers missing in the list                                                                                     | What content is on a layer; rules for printing                                                             |
| Forms                    | Kinds of fields, and how many are filled in                                  | Fields missing in the list                                                                                     | XFA forms: only that there is one                                                                          |
| Comments and annotations | Kinds, pages, words, which are hidden, and where links lead                  | Words of formatted comments, without their format. Stated authors                                              | Which words on the page are highlighted or linked. For further actions of a link, only that there are some |
| Signatures               | That there is a signature, and which bytes it says it covers                 | The stated name and date, and that the PDF is certified and permits some changes. Anyone can write these there | **Whether it is valid.** Who signed or certified, and whether only permitted changes were made             |
| Actions and scripts      | Scripts, what starts them, addresses, and programs to start                  | Actions of a kind that the format does not define                                                              | What a script does                                                                                         |
| Earlier versions         |                                                                              | How often the file was added to, from its structure                                                            | What the earlier versions contained                                                                        |
| Encryption, restrictions | That a PDF is encrypted, which LocalFiles refuses                            |                                                                                                                | Which restrictions, or anything else about it                                                              |
| Text                     | Pages whose fonts say which characters they use                              | Order of columns and tables; right-to-left writing; fonts without that information                             | Text in pictures (OCR); text drawn as shapes                                                               |

LocalFiles refuses encrypted PDFs in all tools. Inspect PDF does not change that.

### Page References

Since 1.8.1, everything that certainly belongs to a page leads to it. What is on several pages leads
to the first one and names the others. A page is never guessed:

| Area                                     | Its pages                                                                                                |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Comments and annotations                 | The page whose list has them                                                                             |
| Links to web addresses                   | The same, also for form fields and for actions of a page. One entry for each place, even for one address |
| Scripts and other actions                | The pages whose links, fields, or own actions start them                                                 |
| Form fields, by kind, and signatures     | The pages that show them. A field that no page shows has none                                            |
| Attached files                           | The pages whose comments or associated files they are. Files in the list of the document have none       |
| XMP metadata of objects                  | The pages that use the object                                                                            |
| Layers                                   | None. What is on a layer is not examined, so a page would be a guess                                     |
| Properties, versions, actions on opening | None. They belong to the document                                                                        |

- A web link in a bookmark is named with the title of the bookmark. Bookmarks are only what the
  outline of the document leads to, from the first to the next and to those below. Something else
  with a title and a parent is not one.
- The address from before a link was changed (`/PA`) is listed with the page of the link, as a
  former address. It is not counted as a link, and a viewer does not open it. The same holds if it is a
  script or another action. Only links have such an entry.
- A web link that something in the PDF leads to, but not in one of these ways, says that its place
  could not be determined. One that nothing leads to is called left over.
- Of a chain of actions that follow each other, only the first 21 are connected with their place.
  Any further ones are still listed, without a page.
- Up to 5,000 web links are listed, with the full number. If there are more, ordinary links on
  pages are left out first.
- A web link is only left out of Comments and annotations if it has nothing but its address.

### What PDF.js Alone Would Miss

Tested with synthetic PDFs. Its ready-made functions are not enough for an
inspection, because they leave out without notice:

- `getAttachments`: associated files, and files behind comments.
- `getJSActions`: scripts of pages.
- `getOpenAction`: an action that starts a program.
- `getMetadata`: XMP that is written as attributes, which is common.
- Signatures whose stated byte range is unusual.

## Text

`extractPdfText` returns one entry per page, in page order: its number, whether it has
text, and the text. It can be cancelled, and then frees the document and its worker.
Nothing is stored or sent.

| Case                                     | Result                                                                                                                |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Latin, Greek, Cyrillic, Hindi, ligatures | Right                                                                                                                 |
| Japanese, Chinese, Korean                | Right, but only with the character maps of PDF.js. Without them, the text is silently lost                            |
| Arabic, Hebrew                           | Often in the wrong order. Inspect PDF calls such text doubtful                                                        |
| Several columns                          | In the order of the file, usually column by column. Nothing is guessed                                                |
| Turned text                              | Right, as a paragraph of its own                                                                                      |
| Tables                                   | Row by row, without the structure                                                                                     |
| Fonts that do not name their characters  | Wrong letters. Detected, and called doubtful                                                                          |
| Scanned pages                            | No text. Called "Picture, no text"                                                                                    |
| Damaged pages                            | If the damage is noticed: called unreadable, not empty. If not: can look like a page without text, or have wrong text |
| Pages damaged in part                    | The text that can be read. Called "Maybe incomplete"                                                                  |

Time for a dense PDF, as measured on the production build on a desktop computer:

| Browser engine | Pages | Inspection | Text  |
| -------------- | ----- | ---------- | ----- |
| Chromium 148   | 2,000 | 0.2 s      | 3.6 s |
| Firefox 150    | 2,000 | 0.2 s      | 6.2 s |
| WebKit 26.4    | 200   | 0.2 s      | 7.3 s |

WebKit took about 36 ms per page, some 20 times as long as Chromium. This is the
Windows build of WebKit, so it says little about Safari. The page shows its progress
and can be left at any time.

The character maps add 1.5 MB to the part of the app that only Inspect PDF loads
(1.2 MB compressed for the whole part). Other tools do not load it. A test checks that
the requests are the same for an English and a Japanese PDF, because a request for a
single map would reveal the language. Since 1.8.1, another one reads Japanese, Chinese, and Korean text
with the built application, and fails if the maps are missing.

## Observations About the Released Tools

No defect of confidentiality or integrity was found. Two observations:

- The page pictures of the released tools do not have the character maps. Text in a
  Chinese, Japanese, or Korean font that is not embedded can be missing in them. The
  created files are not affected.
- The early notices of Organize Pages depend in part on the PDF.js functions above, so
  they can come later than possible. The result is checked separately.

## Open After 1.8.0

- Test with real PDFs from common programs, and in Safari on a Mac and an iPhone.
- Decide whether the page pictures of the other tools should get the character maps.
