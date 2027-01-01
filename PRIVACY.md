# LocalFiles Privacy and Processing Model

LocalFiles is designed so that you can work with your files without sending them
to a document-processing server.

## What Happens to a Document

When you choose a file, the LocalFiles application reads and processes it in your
browser. The implemented Organize Pages, Split, Merge, and Metadata Removal tools
operate in browser memory. Organize Pages, Split, and Merge also draw pictures of the
pages there, small ones and, if you magnify a page, a large one. They do not run
scripts that a PDF contains.

Inspect PDF also works in browser memory. It reads what a PDF contains and the text of
its pages, and draws pictures of them. It does not change the PDF, run its scripts or
actions, or open its links or attached files.

The basic flow is:

```text
Your file -> Browser memory -> Local processing -> Download you choose
```

LocalFiles does not upload your files, their contents, their names, or their
metadata to a LocalFiles server. Generated PDFs and ZIP files are prepared in
the browser and saved only when you choose to download them.

## Network Activity

Your browser must download the LocalFiles HTML, CSS, and JavaScript files when
you open the hosted site. Those normal page requests do not contain your files.

When you first open a PDF in Organize Pages, Split, or Merge, your browser downloads two
more application files, which draw the pages. In Merge, that is as soon as it has PDFs, to
show their first pages. They are the same files for all three tools and for
every PDF. The requests can show the host that one of these tools is used, but nothing
about your PDF.

When you first open a PDF in Inspect PDF, your browser downloads those two files too, unless
it already has them, and a third one. Only Inspect PDF uses that one, so the request can
show the host that you use it. They are the same for every PDF and say nothing about yours.

The current application code does not send file data or workflow activity
to remote APIs. It includes no analytics, telemetry, advertising, tracking,
external fonts, or CDN-loaded application assets.

The site is hosted by Cloudflare. Like any web host, Cloudflare receives the
information your browser sends when it requests the site, such as your IP
address, browser type, and the page requested, and handles it under its own
[privacy policy](https://www.cloudflare.com/privacypolicy/). It uses these
requests to provide aggregate traffic and availability figures. Cloudflare's
analytics script, which would run in your browser, is turned off for this site.

Cloudflare also asks browsers that support it to report failed connections to the
site, for up to seven days after a visit. This is done by the hosting service,
not the application, and does not include your files.

## Storage and Retention

Selected documents, page pictures, text read from them, and generated results are held in browser memory
for the current page session. The application does not put documents into local
storage, session storage, IndexedDB, cloud storage, or a LocalFiles account.

If Organize Pages stops because it cannot separate shared content, it keeps the
bytes it read in memory while you decide. If you confirm, it uses those same
bytes once, even if the file on disk has changed. Split PDF uses the copy it
already holds. Cancelling, leaving the tool or changing the request discards
the pending choice. Processing you already confirmed can finish in another
view. Nothing is downloaded automatically.

Using Clear files takes your documents, page pictures, text, and results out of the
application. The browser then frees that memory when it chooses. Until you close or
reload the page, small parts can stay in memory: the browser's reference to a file you
chose, and names that a PDF uses inside, such as those of fonts, which the PDF library
keeps. LocalFiles does not overwrite memory and cannot promise secure erasure. Reset
tool discards one tool's changes and results but keeps your files selected.

If you clear files, reset a tool, or change its files while it is processing,
the work already started may finish in the background, in your browser. Until
it does, the file it is using can stay in memory. Its result is discarded: it is
not shown, downloaded, or stored. Closing or reloading the page stops the work.

A file you download is stored wherever your browser and operating system
normally save downloads; LocalFiles does not control that location or delete
downloaded files for you.

## What LocalFiles Does Not Protect Against

Local processing cannot protect documents from a compromised device, a
malicious browser extension, browser or operating-system vulnerabilities, or
someone who already has access to your files.

Remove Metadata clears the title, author, subject, keywords, creator, producer, and the
dates of creation and change. A value stays if another part of the PDF uses it too, such
as a bookmark with the same text. Everything else stays: other properties, XMP metadata,
data that other programs stored, and properties left over from an earlier saved version of
the PDF. Any of them can have the very value that was removed, and it can be recovered. It is
not a forensic sanitization guarantee.

Split PDF and Organize Pages try to leave out content used only by excluded pages.
By default, if they cannot tell which pages need some shared content, they stop
without creating any files. **Review risk** lets you confirm one retry that keeps
that uncertain content to avoid damaging the pages you keep. Someone could recover
text or pictures from excluded pages even if the PDF looks right. Split identifies
the affected files, including their copies in the ZIP. **Cancel if the excluded
pages must stay private.**

Even without this exception, neither tool guarantees removal of all traces of other
pages. They do not redact or sanitize a document. Everything that belongs to a page you keep stays
in the new file, even if it is hidden or cropped. What stays can include traces of other
pages, such as the fonts they shared or editing data that another program stored with
the page. Do not rely on these tools to remove hidden information from a sensitive
document.

A damaged PDF may display less content in the preview than in other PDF viewers. Content
referenced by pages you keep can remain in the exported file even when the preview stops
displaying it.

Some PDFs hide content on layers. LocalFiles is made to keep the settings that hide them,
but the content stays in the new file. Anyone who has the file can make it visible, and PDF
programs do not all follow these settings in the same way. Split PDF and Merge PDF do not
keep actions or scripts of a document, so a layer that only those hide is shown. If Merge
PDF cannot be sure to keep the layers of several PDFs as they are, it stops and creates no
file.

Split PDF and Merge PDF before version 1.7.0, and the former Delete Pages and Reorder
Pages tools, did not keep these settings. Content that was hidden in the original can be
visible in files made with them; make them again from the original. Before version 1.7.1,
every tool could also show such content if the PDF writes internal names or settings of its
layers in an unusual way.

When you delete pages, Organize Pages also leaves out files attached to the document
and scripts of the document. This does not clean the pages you keep: files attached to
a comment on them stay, and so do scripts of the pages, their form fields, and their
links. The title, author, and other document properties stay too, and can mention pages
you deleted. If you only move or rotate pages, all content of the PDF stays, including
attached files and scripts.

Files made with Split PDF, Organize Pages, or the former Delete Pages tool before version
1.7.1 can contain more of the pages you left out. This is most likely in files made
before version 1.5.1. Files made with Remove Metadata before version 1.7.1 can still
contain values that it removed from view. In both cases, the content is not shown but can
be recovered; make such files again from the original.

Inspect PDF helps you to look into a PDF. It does not prove that a PDF is safe or free of
hidden content. It does not check whether a digital signature is valid, read text in
pictures, or look inside attached files. If it notices that parts of a PDF cannot be read,
it still shows what it found and says that there may be more. It cannot notice all damage.

Browser redaction is intentionally unavailable. Hiding content visually is not
enough to guarantee that sensitive information has been removed from a PDF.

For technical details, see the [security policy](SECURITY.md) and
[threat model](docs/security/threat-model.md).
