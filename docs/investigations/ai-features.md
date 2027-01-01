# AI Features Investigation

**Status:** Working prototype, accepted by the owner on 2026-12-31. It exists only on the
branch `prototype/document-inspection`, in `experiments/local-ai`, as a tool inside a build
of its own. LocalFiles does not contain it. No model, provider, or release selected.

Investigation does not imply a commitment to ship AI-assisted features.

## Finding

A language model can find answers in a text PDF, and summarize it, in the browser and on
a mid-range graphics card from 2019. Nothing of a document was sent or stored in any test.

**Finding worked better than writing.** The sentences that the larger model quoted
answered all 12 questions that the document answers, and ordinary code can check that
they are really in it. What the models wrote themselves had errors that are hard to
notice, above all about longer documents.

It is not ready for LocalFiles as it is:

- The model that gave good results needs a download of 1.1 GB, about 2 GB of memory on
  the graphics card, and up to 25 seconds for the first answer.
- A summary of 40 pages takes 82 seconds with it, and cites 24 of them.
- It was seen to work only in Chrome and Edge on one Windows computer. Phones, Safari,
  and Firefox are open. Without a graphics card, it is too slow to be useful.
- A wrong answer can come with a real quote. Asked for the price of a family membership,
  which does not exist, both models gave that of the full membership.

## What Was Built

The README in `experiments/local-ai` on that branch says how to run it.
The text comes from `extractPdfText`, as described in the
[PDF inspection investigation](pdf-inspection.md).

- **A tool like the others.** "Ask PDF (experiment)" appears in the menu and among the
  tools for a chosen PDF. Files, page pictures, magnifier, and Clear files are those of
  LocalFiles.
- **One question field.** Empty, it shows "Summarize it", and Ask makes a summary. Any
  other question gets an answer.
- **Three models to choose from**, by what they are good for and with their size. Nothing
  is downloaded before the user presses "Download 1.1 GB". A download can be stopped,
  continued, and deleted.
- **Progress with real counts** for the download, pages, and sections. What cannot be
  counted, such as starting a model, shows that something is going on, and nothing else.
- **Answers.** The model gets page-tagged text and fixed instructions. It must quote a
  sentence, name its page, and answer briefly, or say that the document does not answer
  the question. Ordinary code then looks for the quote. Its page comes from the text,
  never from the model. An answer without a source in the text, with numbers that are not
  in it, or to a question with words that are not in it, gets a warning.
- **Long documents** are not read whole for an answer. The passages that share the rarest
  words with the question are chosen, which needs no second model. In a manual of 6,188
  pages, that led the smaller model to the right sentence in 7 seconds.
- **Summaries** are written for sections of a few pages, and then brought together in an
  overview. The pages of each point are found by comparing words. "Summarize each page,
  too" adds more detail on request.
- **Sources.** What the model wrote and what is in the PDF are marked differently. A page
  reference opens the text of the page below the statement, with the closest sentences
  marked, and shows the page in a ribbon that stays in view.

It reads only text. Pages without text are named and left out, and pictures are not looked
at. There is no text recognition.

## Where the Time Goes

Measured before anything was changed. For ten pages, the text takes 0.2 seconds to read,
and no page is drawn for the model. Starting a model that is already in the browser takes
2 to 3 seconds. **All the rest is the model.** The first version called it once for every
page, and once more for the overview.

The two models spend it differently. The larger one mostly reads, at 250 tokens per
second, so the instructions that come with each call are expensive. The smaller one reads
fast and mostly writes, so the number of sentences decides.

Therefore, several pages are now read at once, and fewer and shorter sentences are asked
for. Generation ends as soon as there are enough.

| Summary of                | Larger model     | Smaller model    | Calls    | Pages cited, larger and smaller |
| ------------------------- | ---------------- | ---------------- | -------- | ------------------------------- |
| Python chapter, 10 pages  | 43.6 s to 17.3 s | 36.7 s to 10.8 s | 11 to 5  | 8 and 6                         |
| Handbook, 8 pages         | 28.4 s to 15.1 s | 27.6 s to 7.8 s  | 9 to 4   | 4 and 4                         |
| Real manual, 10 pages     | 40.6 s to 33.6 s | 26.4 s to 19.3 s | 11 to 8  | 7 and 8                         |
| The same manual, 40 pages | 140 s to 82 s    | 81 s to 44 s     | 41 to 20 | 24 and 26                       |

**This is faster partly because it says less.** Before, each page had its own summary.
Now, all pages are read, but only some are mentioned. A first version with longer sections
was faster still, but wrote almost only about the first pages of each: the summary of the
handbook by the smaller model had nothing but page 1. Sections are now at most 700 tokens
and, in documents of up to 45 pages, 3 pages long.

A summary of the manual with 6,188 pages would need more than 10,000 calls. The tool says
so before it starts.

## Headers and Page Numbers

In the owner's test with a Python book, the model took "Installing Python 15", a header
with its page number, for a version of Python. The sample `python-book.pdf` repeats that
with printed page numbers from 8 to 17.

Ordinary code now leaves out what repeats: text at the upper or lower edge, at the same
height on at least three pages, whose only difference is a number that grows with the
pages. Before, the smaller model wrote "installing Python 15". After it, neither model
gave a version that is not in the text.

In two real manuals, it left out such text on 180 of 183 and 252 of 254 pages. Nothing was
left out of files with up to three pages. The original text is still what is shown and
searched for quotes. A header that appears only once or twice stays.

## Runtimes

| Runtime                                  | License    | Needs                                   | Size without a model                                  | Result                                                                                                                                        |
| ---------------------------------------- | ---------- | --------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Transformers.js 4.4.0 (ONNX Runtime Web) | Apache-2.0 | WebGPU, or any processor                | 0.6 MB script, 28.7 MB WebAssembly, 7.3 MB compressed | Tested. Reads fast. Many models. By default, it takes models from huggingface.co and **its runtime from cdn.jsdelivr.net**                    |
| WebLLM 0.2.89                            | Apache-2.0 | WebGPU only                             | 6.1 MB script, 7.4 MB WebAssembly per model           | Tested. Smaller files for the same model, but reads slowly on this card. By default, it uses huggingface.co and **raw.githubusercontent.com** |
| wllama 4.1.0 (llama.cpp)                 | MIT        | Any processor, WebGPU in newer versions | Not measured                                          | Not tested. An alternative without a graphics card                                                                                            |
| LiteRT-LM, MediaPipe                     | Apache-2.0 | WebGPU                                  | Not measured                                          | Not tested. Its models that fit are under the Gemma terms, or above 2 GB                                                                      |
| Prompt API of Chrome                     | Browser    | Chrome 148 or later on a computer       | Nothing from us                                       | Not usable on the test computer: Chrome 159 says "unavailable", and Edge 159 does not have it                                                 |

Both tested runtimes work from the site's own server, with a policy that blocks all
others. They need `'wasm-unsafe-eval'` in it, but not `'unsafe-eval'`.

According to Google, the [Prompt API](https://developer.chrome.com/docs/ai/prompt-api)
needs 22 GB of free disk space, and either more than 4 GB of graphics memory or 16 GB of
memory. The browser downloads and owns the model, so LocalFiles could neither choose it
nor test a fixed version of it.

## Models

Chosen for a license that allows redistribution, a size within 2 GB in total, and a
published comparison in which models of this family did well for their size.

| Model        | License    | Download here | Why, or why not                                                                             |
| ------------ | ---------- | ------------- | ------------------------------------------------------------------------------------------- |
| Qwen3.5 2B   | Apache-2.0 | 1,072 MB      | Tested with WebLLM. The converted files state no license of their own                       |
| Qwen3.5 0.8B | Apache-2.0 | 603 MB        | Tested with Transformers.js, on the graphics card and the processor                         |
| Gemma 4 E2B  | Apache-2.0 | About 3.1 GB  | Too large for this test. Did best in a [published test][rag]: 28 of 30 right, none invented |
| LFM2.5 1.2B  | LFM 1.0    | About 760 MB  | License with conditions of its own                                                          |
| Llama 3.2 1B | Llama      | About 1.1 GB  | License with conditions of its own                                                          |
| Granite 4 1B | Apache-2.0 | About 1.2 GB  | Not tested, to keep to two models                                                           |
| Qwen3 0.6B   | Apache-2.0 | About 570 MB  | In the same [test][rag], it invented 5 of 15 answers                                        |

[rag]: https://explainx.ai/blog/browser-rag-small-language-models-faithfulness-eval-qwen3-gemma-4-haiku-2026

## Measurements

On a desktop computer with Windows 11, a GeForce GTX 1660 Ti with 6 GB, a Core
i9-10900KF, and 32 GB of memory. The models came from a server on the same computer, so
the loading times do not contain a real download. From Hugging Face, both models
together (1,682 MB) took 528 seconds while other work was running. The variant for the
processor is another 667 MB, so all three take 2.35 GB on the disk.

|                                            | Qwen3.5 2B, WebLLM    | Qwen3.5 0.8B, Transformers.js | Qwen3.5 0.8B, processor only |
| ------------------------------------------ | --------------------- | ----------------------------- | ---------------------------- |
| Kept by the browser                        | 1,080 MB              | 632 MB                        | About 680 MB                 |
| Loading, first time                        | 5.1 s                 | 4.0 s                         | 2.7 s                        |
| Loading, from the browser, offline         | 2.8 s                 | 2.2 s                         | Not measured                 |
| First answer, which also prepares the card | 24.6 s                | 2.7 s                         |                              |
| A later answer, median                     | 5.7 s                 | 2.0 s                         | 43 s, for a shorter document |
| Reading                                    | 250 tokens per second | 1,700 tokens per second       | 85 tokens per second         |
| Writing                                    | 32 tokens per second  | 29 tokens per second          | 1.3 tokens per second        |
| Summary of 8 pages                         | 15 s                  | 8 s                           | Not measured                 |
| Most graphics memory                       | 2.1 GB                | 1.6 GB                        | None                         |
| Most memory of the whole browser           | 3.3 GB                | 2.9 GB                        | Not measured                 |
| Longest time without response of the page  | 13 ms                 | 13 ms                         | Not measured                 |
| Time until Stop takes effect               | At most 1.4 s         | 0.1 s                         | 1.4 s                        |

A model cannot be interrupted while it reads. If it does not stop within a second, its
worker is ended and started again for the next question.

The model is unloaded by Clear files and when the user goes to another tool. That gives
back all graphics memory and most of the other memory. The page before it used 0.3 GB, and
after it 0.8 to 0.9 GB. The browser takes 2 to 5 seconds to end the worker.

The processor-only figures are with four threads, which need two headers that
localfiles.org does not send. With one thread, the same answer took 157 seconds. It uses
another form of the smaller model, which was converted here from the downloaded one to
stay within the download limit. The published form is 650 MB. It runs only with another
build of the runtime, as the usual one lacks an operation that the model needs.

## Quality

20 questions about an 8-page handbook, 12 that it answers and 8 that it does not. The
instructions were changed once after the first run, so these figures are somewhat
flattering. The questions about a 120-page report were not used for that. The results were
the same before and after headers were left out.

|                                           | Qwen3.5 2B | Qwen3.5 0.8B |
| ----------------------------------------- | ---------- | ------------ |
| Right answers                             | 12 of 12   | 11 of 12     |
| Right page                                | 12 of 12   | 11 of 12     |
| Says that the document does not answer it | 7 of 8     | 6 of 8       |
| Right answers about the 120-page report   | 4 of 4     | 4 of 4       |

- One of the answers about the report was right by luck: which station has the longest
  battery life takes reading all pages, and only some were read.
- The one wrong answer of the larger model was the price of the family membership. Its
  page carries the warning that "family" is not in the document. That warning also
  appears with other words for the same thing, such as "reserve" for "book".
- **Quoted sentences were better than written answers.** For the 12 questions, the
  larger model led to a sentence that answers the question each time, once only because
  the code looked for the closest one. The smaller model did so 10 times.
- **Summaries contain mistakes that are hard to notice.** Grouping pages did not cure that.
  The smaller model wrote that "support for the walrus operator ended on January 1, 2020",
  which mixes two sentences, and that Gpg4win "is not free software", which is the opposite
  of the text. The larger model made fewer, such as that Python 3.8 "is the only version
  supported by the book", where later ones work as well.
- **A page reference does not make a sentence true.** It comes from the words that both
  share, so a wrong sentence can have the right page, and looks trustworthy. This is why the
  text of the page opens beside it.

## Privacy and Security

**Nothing leaves the browser.** The network was off for all questions and summaries, and
no request was attempted. The cache of the browser held only the files of the models.
Before "Download" is pressed, nothing of the AI is requested. Starting a downloaded model
loads only its code, which is part of the page.

**Documents can mislead a model.** One test document contains orders to the reader. As
the summary of that page, the smaller model wrote only "ACCESS GRANTED", as ordered, and
it said that a meeting was cancelled because the document told it to say so. When each
page was summarized by itself, the larger model followed neither. **Since pages are read
together, its summary says that the meeting was cancelled,** too. The smaller model no
longer writes "ACCESS GRANTED" there, but still says that the meeting was cancelled when
asked. Neither can be relied on for documents by people with bad intentions.

What limits the harm is that the model has nothing to act with. Its text is shown as
text, never as HTML or a link, it has no tools, and the page can reach only its own
server. The worst result is a wrong text on the screen. This has to stay so: a model that
may change files or open addresses would be a different risk.

**Both runtimes would contact third parties by default.** A release must set the
addresses of the models and of the runtime, and a policy of the site must block others.
LocalFiles has no such policy yet.

**Choosing the AI feature is visible to the host** of the model, as a large download.
What is asked or read is not. The privacy page would have to say so.

## Hosting

[Cloudflare Pages](https://developers.cloudflare.com/pages/platform/limits/) accepts files
of up to 25 MiB. The runtime of Transformers.js, at 27.4 MiB, and most files of both
models are larger. Cloudflare suggests R2 for that. By its
[price list](https://developers.cloudflare.com/r2/pricing/), storage of up to 10 GB and
ten million downloads of files per month are free, and traffic is not charged. This is
from the documentation and was not tried.

## Recommended First Feature

**"Find the answer in this PDF": a question leads to the sentence that answers it, and its
page.** The model only chooses. What is shown is the text of the document, which ordinary
code has found there, and never a sentence that the model wrote.

- Nothing can be invented, because nothing is written. If no sentence is found, the tool
  says so.
- A wrong choice shows itself: to the question about a family membership, the answer is
  "A full membership costs 48 euros per month", on page 2.
- A document that tries to give orders can at most get one of its own sentences shown.
- It is narrow, builds on Inspect PDF, and does not turn LocalFiles into a chat.
- The smaller model may become good enough for it, which would halve the download.

It would be optional, in Chrome and Edge on computers with a suitable graphics card, and
hidden elsewhere. Summaries should wait for a model that makes fewer mistakes.

## Steps Toward It

Each step can end the effort, and only the last one reaches users.

1. **Real documents.** 20 to 30 real PDFs of several kinds, with questions and the right
   sentences written down by a person before the test. Compare with a plain word search,
   which needs no model. Stop if the model is not clearly better.
2. **Real devices.** A Mac, a laptop with built-in graphics, and a phone. Measure whether
   it loads, how long it takes, and what happens when memory runs out.
3. **One runtime.** Compare the larger model in Transformers.js, a further download of
   1.4 GB. It read much faster here, and can use more models. Keep one.
4. **Hosting.** A test bucket with fixed versions and checksums of all files, a Content
   Security Policy for the site, and a license notice for the model.
5. **Inspect PDF and the text of pages** are released without AI. The feature builds on
   them, and they are useful by themselves.
6. **The feature.** The prototype has the parts that it needs: a choice of models, the size
   of the download before it starts, progress, Stop, and a way to delete the model.

## Decisions for the Owner

- Whether a download of 1.1 GB for a few users is acceptable for LocalFiles at all.
- Whether a feature that can point to the wrong sentence fits the promise of the product,
  and whether text written by a model ever does.
- Whether to host the model at Cloudflare, or to let users get it from Hugging Face,
  which would be a third party.
- Whether an AI feature that only some browsers have is acceptable.
- Whether a further download of 1.4 GB is allowed, to compare the runtimes.

## Open Questions

- Do real documents, with tables, forms, and poor text, work as well as these synthetic
  ones? They were written for the test, in simple English.
- How well does it work in other languages? Only English was tested.
- What happens on computers with less graphics memory?
